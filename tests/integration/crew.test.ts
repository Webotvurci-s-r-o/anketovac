// Dvě celé hry přes REST jen „Enterem“ (akce, kterou by poslalo plátno), se dvěma lidmi a boty:
// 1) v posádkách (hlasování) s kapitánskými rozkazy, truhlami a Králem moří, který vydá výnos;
// 2) každý sám, kde výnos platí na 1. otázku. Čas řídí ruční hodiny.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState, OrderType, PlayerGameState, PublicGameState } from '../../src/shared/types.ts';
import { advanceAction } from '../../src/web/screen/nextStep.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'test-admin-token';
const example = JSON.parse(readFileSync(new URL('../../docs/priklad-kviz.json', import.meta.url), 'utf8')) as Record<string, unknown>;

let dir: string;
let app: FastifyInstance;
const clock: ManualClock = createManualClock();

async function call<T = any>(method: 'GET' | 'POST' | 'DELETE', url: string, opts: { body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: T }> {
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
  dir = mkdtempSync(join(tmpdir(), 'anketovac-crew-'));
  app = await buildApp({ dbPath: join(dir, 'test.db'), adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(21), rateLimit: false });
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Human {
  token: string;
  id: string;
}

interface Played {
  statuses: Set<string>;
  orders: Array<{ choice: OrderType | null; source: string; chooser: string; by: string | null }>;
  teamsSeen: boolean;
  kingName: string | null;
}

/** Odehraje hru jen akcemi „Enter“; lidé hrají přes hráčské REST. Anna odpovídá správně a rychle, Boris špatně. */
async function playByEnter(gameId: string, humans: { anna: Human; boris: Human }, decree: boolean): Promise<Played> {
  const played: Played = { statuses: new Set(), orders: [], teamsSeen: false, kingName: null };
  const admin = async (): Promise<AdminGameState> => (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
  const me = async (h: Human): Promise<PlayerGameState> => (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: h.token })).json;
  let answeredQ = -1;
  const seenOrders = new Set<string>();
  for (let step = 0; step < 400; step++) {
    const s = await admin();
    played.statuses.add(s.status);
    if (s.teams.resolved === 'teams' && s.teams.standings.length > 0) played.teamsSeen = true;
    if (s.status === 'finished') return played;
    const o = s.captainOrder;
    if (o?.phase === 'chosen' && !seenOrders.has(o.id)) {
      seenOrders.add(o.id);
      played.orders.push({ choice: o.choice, source: o.source, chooser: o.chooser.name, by: o.chosenBy });
    }
    if (s.status === 'answering' && answeredQ !== s.questionIndex) {
      answeredQ = s.questionIndex;
      const correct = s.adminQuestion!.correctIndexes[0] as number;
      clock.advance(3100); // mlha z rozkazu trvá 3 s
      for (const [h, idx] of [[humans.anna, correct], [humans.boris, (correct + 1) % s.question!.answerCount]] as const) {
        const r = await call('POST', `/games/${gameId}/answers`, { token: h.token, body: { answerIndex: idx, questionIndex: s.questionIndex } });
        // Kraken mohl hráči sebrat čas — pak je odpověď pozdě, jinak musí projít.
        if (r.status !== 201) expect(r.json.error.code).toBe('QUESTION_CLOSED');
      }
      clock.advance(s.question!.timeLimitSec * 1000);
      continue;
    }
    if (s.status === 'scoreboard' && s.captainOrder?.phase === 'choosing') {
      const chooser = [humans.anna, humans.boris].find((h) => h.id === s.captainOrder?.chooser.playerId);
      if (chooser) {
        const mine = await me(chooser);
        expect(mine.me.captainOrder?.canChoose).toBe(true);
        const r = await call('POST', `/games/${gameId}/order`, { token: chooser.token, body: { order: s.captainOrder.options[0] } });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        continue;
      }
      // bot vybírá sám za 1,5–3 s
      clock.advance(3100);
      continue;
    }
    if (s.status === 'punishment' && s.punishment?.phase === 'voting') {
      for (const h of [humans.anna, humans.boris]) {
        if (h.id !== s.punishment.player.playerId) await call('POST', `/games/${gameId}/punishment/vote`, { token: h.token, body: { vote: 'yes' } });
      }
      clock.advance(s.config.punishmentVoteSec * 1000);
      continue;
    }
    if (s.status === 'podium' && s.king) {
      played.kingName = s.king.name;
      if (decree && s.king.decree === null) {
        const king = [humans.anna, humans.boris].find((h) => h.id === s.king?.playerId) as Human;
        const mine = await me(king);
        expect(mine.me.king?.canChoose).toBe(true);
        const pick = s.king.options.find((o) => o === 'kraken') ?? s.king.options[0];
        const r = await call('POST', `/games/${gameId}/decree`, { token: king.token, body: { decree: pick } });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        continue;
      }
    }
    if (s.status === 'question_intro') {
      clock.advance(s.config.introSec * 1000);
      continue;
    }
    if (s.status === 'rules') {
      // Enter přes všechny karty (poslední karta „Vyplouváme!“ pustí hru sama)
      const card = s.rules?.cards[s.rules.index];
      if (card?.kind === 'launch') {
        clock.advance(s.config.rulesLaunchSec * 1000);
        continue;
      }
    }
    const action = advanceAction(s as unknown as PublicGameState);
    expect(action, `Enter nemá co dělat ve stavu ${s.status}`).not.toBeNull();
    const r = await call('POST', `/games/${gameId}/actions`, { body: { action } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  }
  throw new Error('Hra neskončila');
}

async function newGame(config: Record<string, unknown>): Promise<{ gameId: string; anna: Human; boris: Human }> {
  const quizzes = await call<{ quizzes: Array<{ id: string; slug: string }> }>('GET', '/quizzes');
  let quizId = quizzes.json.quizzes[0]?.id;
  if (!quizId) quizId = (await call('POST', '/quizzes/import', { body: example })).json.quiz.id;
  const created = await call<AdminGameState>('POST', '/games', { body: { quizId, preset: 'party', config: { introSec: 3, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0, ...config } } });
  expect(created.status).toBe(201);
  const gameId = created.json.id;
  const join = async (name: string): Promise<Human> => {
    const r = await call('POST', '/join', { token: null, body: { code: created.json.code, name } });
    return { token: r.json.token, id: r.json.player.id };
  };
  const anna = await join('Anna');
  const boris = await join('Boris');
  await call('POST', `/games/${gameId}/bots`, { body: { count: 6, accuracy: 0.6, reactionMinMs: 3500, reactionMaxMs: 9000 } });
  return { gameId, anna, boris };
}

describe('celá hra v posádkách a pak sólo, jen Enterem', () => {
  let firstKing: string | null = null;
  let decreeChoice: OrderType | null = null;

  it('posádky: hlasování → rozdělení → rozkazy → stupně posádek → Král moří vydá výnos', async () => {
    const { gameId, anna, boris } = await newGame({ powerupChestChance: 0.5 });
    // hlasování v lobby (boti nehlasují)
    expect((await call('POST', `/games/${gameId}/team-vote`, { token: anna.token, body: { choice: 'teams' } })).status).toBe(201);
    const v = await call('POST', `/games/${gameId}/team-vote`, { token: boris.token, body: { choice: 'solo' } });
    expect(v.json).toMatchObject({ teams: 1, solo: 1, voters: 2 });
    const pub = (await call<PublicGameState>('GET', `/games/${gameId}`, { token: null })).json;
    expect(pub.teams.vote).toEqual({ teams: 1, solo: 1, voters: 2 });
    expect(pub.teams.resolved).toBeNull();

    // Enter v lobby → pravidla, první karta odhalí posádky
    expect((await call('POST', `/games/${gameId}/actions`, { body: { action: 'rules' } })).status).toBe(200);
    const s = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(s.teams.resolved).toBe('teams');
    expect(s.teams.teamCount).toBe(2);
    expect(s.rules?.cards[0]?.id).toBe('teams');
    expect(s.rules?.cards.map((c) => c.id)).toEqual(expect.arrayContaining(['captain_order', 'powerups', 'king']));
    const annaView = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: anna.token })).json;
    expect(annaView.me.team?.genitive).toMatch(/Krabů|Žraloků/);
    // Kapitán může v pravidlech přerozdělit
    const reshuffled = await call('POST', `/games/${gameId}/teams`, { body: { reshuffle: true } });
    expect(reshuffled.status).toBe(200);
    expect(reshuffled.json.teams.standings).toHaveLength(2);

    const played = await playByEnter(gameId, { anna, boris }, true);
    expect(played.teamsSeen).toBe(true);
    expect([...played.statuses]).toEqual(expect.arrayContaining(['rules', 'question_intro', 'answering', 'reveal', 'scoreboard', 'punishment', 'podium', 'finished']));
    // 10 otázek, rozkaz po 2., 4., 6., 8. otázce
    expect(played.orders.length).toBeGreaterThanOrEqual(4);
    const final = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(final.podium?.teams).toHaveLength(2);
    expect(final.podium?.teams[0]?.rank).toBe(1);
    firstKing = played.kingName;
    expect(firstKing).toBe('Anna');
    const pending = await call('GET', '/king-decree');
    expect(pending.json.pending?.kingName).toBe('Anna');
    decreeChoice = pending.json.pending?.decree ?? null;
    // výsledky obsahují posádky
    const results = await call('GET', `/games/${gameId}/results`);
    expect(results.status).toBe(200);
  });

  it('sólo: hlasování pro každý sám, výnos Krále moří platí na 1. otázku a spotřebuje se', async () => {
    const { gameId, anna, boris } = await newGame({});
    expect((await call('GET', '/king-decree')).json.pending).toBeNull();
    await call('POST', `/games/${gameId}/team-vote`, { token: anna.token, body: { choice: 'solo' } });
    await call('POST', `/games/${gameId}/team-vote`, { token: boris.token, body: { choice: 'solo' } });
    await call('POST', `/games/${gameId}/actions`, { body: { action: 'rules' } });
    const s = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(s.teams.resolved).toBe('solo');
    const ids = s.rules?.cards.map((c) => c.id) ?? [];
    expect(ids[0]).toBe('solo');
    expect(ids).toContain('decree');
    await call('POST', `/games/${gameId}/actions`, { body: { action: 'skip' } });
    const q1 = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(q1.status).toBe('question_intro');
    expect(q1.captainOrder).toMatchObject({ source: 'king', choice: decreeChoice, phase: 'chosen' });
    expect(q1.captainOrder?.chooser.name).toBe('Anna');
    const played = await playByEnter(gameId, { anna, boris }, false);
    expect(played.teamsSeen).toBe(false);
    expect(played.orders[0]?.source).toBe('king');
    const final = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(final.podium?.teams).toEqual([]);
    // Kapitán výnos zahodí
    expect((await call('DELETE', '/king-decree')).json.cleared).toBe(false);
  });
});
