// Celá hra přes REST s boty a dvěma lidmi: sabotáže (dělové koule) i trest pro posledního.
// Čas řídí ruční hodiny — žádné reálné čekání.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState, PlayerGameState, PublicGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'test-admin-token';
const example = JSON.parse(readFileSync(new URL('../../docs/priklad-kviz.json', import.meta.url), 'utf8')) as Record<string, unknown>;

let dir: string;
let app: FastifyInstance;
const clock: ManualClock = createManualClock();

async function call<T = any>(method: 'GET' | 'POST' | 'PATCH', url: string, opts: { body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: T }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  return { status: res.statusCode, json: res.json() as T };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anketovac-mech-'));
  app = await buildApp({ dbPath: join(dir, 'test.db'), adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(11), rateLimit: false });
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('hra s boty: sabotáže a trest pro posledního', () => {
  let gameId = '';
  let code = '';
  const humans: Record<'anna' | 'boris', { token: string; id: string }> = { anna: { token: '', id: '' }, boris: { token: '', id: '' } };
  const seen = new Set<string>();

  const admin = async (): Promise<AdminGameState> => (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
  const asPlayer = async (who: 'anna' | 'boris'): Promise<PlayerGameState> => (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans[who].token })).json;
  const act = async (action: string) => call<AdminGameState>('POST', `/games/${gameId}/actions`, { body: { action } });

  /** Jedna otázka od intra po scoreboard: Anna správně, Boris špatně (Boris je poslední z lidí). */
  async function playQuestion(): Promise<void> {
    let s = await admin();
    expect(s.status).toBe('question_intro');
    clock.advance(s.config.introSec * 1000);
    s = await admin();
    expect(s.status).toBe('answering');
    const correct = s.adminQuestion!.correctIndexes[0] as number;
    clock.advance(400);
    for (const [who, idx] of [['anna', correct], ['boris', (correct + 1) % s.question!.answerCount]] as const) {
      const r = await call('POST', `/games/${gameId}/answers`, { token: humans[who].token, body: { answerIndex: idx, questionIndex: s.questionIndex } });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
    }
    clock.advance(s.question!.timeLimitSec * 1000);
    expect((await admin()).status).toBe('reveal');
    expect((await act('next')).json.status).toBe('scoreboard');
  }

  it('založí hru, připojí dva lidi a 4 boty (boti střílí a hlasují vždy)', async () => {
    const quiz = await call('POST', '/quizzes/import', { body: example });
    const created = await call<AdminGameState>('POST', '/games', {
      body: { quizId: quiz.json.quiz.id, config: { introSec: 3, sabotageBotFireChance: 1, punishmentBotYesChance: 1, finalSkipScoreboard: false, ordersEnabled: false, powerupsEnabled: false, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0 } },
    });
    gameId = created.json.id;
    code = created.json.code;
    for (const who of ['anna', 'boris'] as const) {
      const r = await call('POST', '/join', { token: null, body: { code, name: who === 'anna' ? 'Anna' : 'Boris' } });
      humans[who] = { token: r.json.token, id: r.json.player.id };
    }
    const bots = await call('POST', `/games/${gameId}/bots`, { body: { count: 4, accuracy: 1, reactionMinMs: 1000, reactionMaxMs: 3000 } });
    expect(bots.status).toBe(201);
    const s = await admin();
    expect(s.config.sabotageEnabled).toBe(true);
    expect(s.config.punishmentEnabled).toBe(true);
    expect(s.sabotage).toBeNull();
    expect(s.sabotageShots).toEqual([]);
    expect((await act('start')).json.status).toBe('question_intro');
  });

  it('Q1–Q3: Anna má sérii 3 → náboj; vystřelí ve scoreboardu na hráče před sebou', async () => {
    for (let i = 0; i < 3; i++) {
      await playQuestion();
      if (i < 2) expect((await act('next')).json.status).toBe('question_intro');
    }
    const anna = await asPlayer('anna');
    expect(anna.me.sabotage.charges).toBe(1);
    expect(anna.me.lastResult?.sabotageChargeGained).toBe(true);
    expect(anna.me.sabotage.canFire).toBe(true);
    const target = anna.me.sabotage.target!;
    expect(target.playerId).not.toBe(humans.anna.id);
    // Boris náboj nemá
    const boris = await asPlayer('boris');
    expect(boris.me.sabotage.charges).toBe(0);
    expect((await call('POST', `/games/${gameId}/sabotage`, { token: humans.boris.token, body: {} })).json.error.code).toBe('NO_CHARGE');

    const fired = await call('POST', `/games/${gameId}/sabotage`, { token: humans.anna.token, body: {} });
    expect(fired.status, JSON.stringify(fired.json)).toBe(201);
    expect(fired.json.shot.target.playerId).toBe(target.playerId);
    expect(fired.json.shot.questionIndex).toBe(3);
    expect(fired.json.chargesLeft).toBe(0);
    seen.add('anna_fired');

    // Plátno (veřejný stav bez tokenu) vidí výstřel, ale ne pořadí tlačítek
    const pub = (await call<PublicGameState>('GET', `/games/${gameId}`, { token: null })).json;
    expect(pub.sabotage?.shooter.name).toBe('Anna');
    expect(pub.sabotage?.kind).toBe(fired.json.shot.effect);
    expect(JSON.stringify(pub)).not.toContain('"order"');
  });

  it('po 3. otázce: Enter spustí trest Borise (poslední člověk), hlasování, bonus 1000 (záchrana z prkna)', async () => {
    const s = await admin();
    expect(s.punishmentDue).toBe(true);
    const pointsBefore = s.players.find((p) => p.id === humans.boris.id)!.points;
    const started = await act('next');
    expect(started.json.status).toBe('punishment');
    expect(started.json.punishment?.player.playerId).toBe(humans.boris.id);
    expect(started.json.punishment?.phase).toBe('voting');
    expect(started.json.punishment?.voterCount).toBe(5);

    const boris = await asPlayer('boris');
    expect(boris.me.punishment).toEqual({ isPunished: true, myVote: null, canVote: false });
    expect((await call('POST', `/games/${gameId}/punishment/vote`, { token: humans.boris.token, body: { vote: 'yes' } })).json.error.code).toBe('PUNISHED_CANNOT_VOTE');

    // Kapitán přelosuje úkol
    const rerolled = await call<AdminGameState>('POST', `/games/${gameId}/punishment/reroll`);
    expect(rerolled.status).toBe(200);
    expect(rerolled.json.punishment?.rerolls).toBe(1);
    expect(rerolled.json.punishment?.task).not.toBe(started.json.punishment?.task);

    const vote = await call('POST', `/games/${gameId}/punishment/vote`, { token: humans.anna.token, body: { vote: 'yes' } });
    expect(vote.status).toBe(201);
    expect((await asPlayer('anna')).me.punishment?.myVote).toBe('yes');

    // Boti dohlasují (všichni hlasovali → výsledek hned)
    clock.advance(4000);
    const result = await admin();
    expect(result.punishment?.phase).toBe('result');
    expect(result.punishment?.passed).toBe(true);
    expect(result.punishment?.yes).toBe(5);
    expect(result.players.find((p) => p.id === humans.boris.id)!.points).toBe(pointsBefore + 1000);

    // Enter pokračuje další otázkou; boti s nábojem v úvodu střílí
    const next = await act('next');
    expect(next.json.status).toBe('question_intro');
    expect(next.json.questionIndex).toBe(3);
    expect(next.json.sabotageShots.length).toBeGreaterThanOrEqual(2);
    expect(next.json.sabotageShots.some((x) => x.shooter.playerId !== humans.anna.id)).toBe(true);
  });

  it('Q4: zásah vidí jen cíl, v úvodu i při odpovídání; nic o správné odpovědi', async () => {
    const s = await admin();
    clock.advance(3000);
    for (const who of ['anna', 'boris'] as const) {
      const me = (await asPlayer(who)).me;
      const shot = s.sabotageShots.find((x) => x.target.playerId === humans[who].id);
      if (shot) {
        expect(me.sabotage.hit?.shotId).toBe(shot.id);
        expect(me.sabotage.hit?.activeFrom).not.toBeNull();
        expect(Object.keys(me.sabotage.hit ?? {}).sort()).toEqual(['activeFrom', 'durationMs', 'effect', 'from', 'order', 'questionIndex', 'reflected', 'shotId']);
      } else {
        expect(me.sabotage.hit).toBeNull();
      }
    }
    // Vypnutí sabotáží za běhu
    const off = await call('PATCH', `/games/${gameId}/features`, { body: { sabotageEnabled: false } });
    expect(off.json).toMatchObject({ sabotageEnabled: false, punishmentEnabled: true });
    expect((await call('POST', `/games/${gameId}/sabotage/grant`, { body: { playerId: humans.boris.id } })).json.charges).toBe(1);
    expect((await call('POST', `/games/${gameId}/sabotage`, { token: humans.boris.token, body: {} })).json.error.code).toBe('SABOTAGE_DISABLED');
    await call('PATCH', `/games/${gameId}/features`, { body: { sabotageEnabled: true } });
    // Admin vystřelí za Borise s konkrétním efektem
    const fired = await call('POST', `/games/${gameId}/sabotage/fire`, { body: { shooterId: humans.boris.id, targetId: humans.anna.id, effect: 'ink' } });
    if (fired.status === 201) expect(fired.json.shot.effect).toBe('ink');
    else expect(['TARGET_ALREADY_HIT', 'TARGET_ANSWERED']).toContain(fired.json.error.code);
    // dohraje otázku
    const st = await admin();
    const correct = st.adminQuestion!.correctIndexes[0] as number;
    await call('POST', `/games/${gameId}/answers`, { token: humans.anna.token, body: { answerIndex: correct, questionIndex: st.questionIndex } });
    await call('POST', `/games/${gameId}/answers`, { token: humans.boris.token, body: { answerIndex: (correct + 1) % st.question!.answerCount, questionIndex: st.questionIndex } });
    clock.advance(st.question!.timeLimitSec * 1000);
    expect((await act('next')).json.status).toBe('scoreboard');
  });

  it('Q5–Q6, po 6. otázce kapitán trest přeskočí; Q7–Q9, po 9. ukončí hlasování; Q10 → podium', async () => {
    await act('next');
    await playQuestion(); // Q5
    await act('next');
    await playQuestion(); // Q6
    expect((await admin()).punishmentDue).toBe(true);
    const skipped = await call<AdminGameState>('POST', `/games/${gameId}/punishment/skip`);
    expect(skipped.json.status).toBe('scoreboard');
    expect(skipped.json.punishmentDue).toBe(false);
    expect((await act('next')).json.status).toBe('question_intro');
    for (let i = 0; i < 3; i++) {
      await playQuestion(); // Q7–Q9
      if (i < 2) await act('next');
    }
    expect((await act('next')).json.status).toBe('punishment');
    const ended = await call<AdminGameState>('POST', `/games/${gameId}/punishment/end-vote`);
    expect(ended.json.punishment?.phase).toBe('result');
    expect(ended.json.punishment?.passed).toBe(false); // nikdo nestihl hlasovat
    expect((await act('next')).json.questionIndex).toBe(9);
    await playQuestion(); // Q10 = poslední: žádný trest
    const last = await admin();
    expect(last.punishmentDue).toBe(false);
    expect((await act('next')).json.status).toBe('podium'); // s finalSkipScoreboard: false přes poslední pořadí
  });

  it('události sabotáže a trestu jsou v proudu událostí', async () => {
    const game = app.anketovac.manager.get(gameId);
    const types = new Set(game.eventsAfter(0).map((e) => e.type));
    for (const t of ['sabotage_fired', 'punishment_started', 'punishment_vote', 'punishment_ended']) expect(types, t).toContain(t);
    expect(seen.has('anna_fired')).toBe(true);
  });
});
