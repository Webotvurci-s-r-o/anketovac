// Celá hra přes REST: 10 otázek (docs/priklad-kviz.json), 30 botů + lidé, restart serveru uprostřed hry.
// Čas řídí ruční hodiny — žádné reálné čekání.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';
import { compareRank } from '../../src/server/scoring.ts';
import type { AdminGameState, LeaderboardEntry, PlayerGameState, PublicGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'test-admin-token';
const example = JSON.parse(readFileSync(new URL('../../docs/priklad-kviz.json', import.meta.url), 'utf8')) as Record<string, unknown>;

let dir: string;
let dbPath: string;
let app: FastifyInstance;
const clock: ManualClock = createManualClock();

interface Res<T = any> {
  status: number;
  json: T;
  text: string;
  headers: Record<string, unknown>;
}

async function call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, opts: { body?: unknown; token?: string | null } = {}): Promise<Res<T>> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  let json: T = undefined as T;
  try {
    json = res.json() as T;
  } catch {
    // není JSON (CSV)
  }
  return { status: res.statusCode, json, text: res.body, headers: res.headers };
}

async function boot(): Promise<FastifyInstance> {
  return buildApp({ dbPath, adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(7), rateLimit: false });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anketovac-test-'));
  dbPath = join(dir, 'test.db');
  app = await boot();
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('celá hra přes REST', () => {
  let quizId = '';
  let gameId = '';
  let code = '';
  const humans: Record<string, { token: string; id: string }> = {};

  const adminState = async (): Promise<AdminGameState> => (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
  const act = async (action: string) => call('POST', `/games/${gameId}/actions`, { body: { action } });

  async function join(name: string): Promise<{ token: string; id: string; res: Res }> {
    const res = await call('POST', '/join', { token: null, body: { code, name } });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    return { token: res.json.token, id: res.json.player.id, res };
  }

  const answer = async (who: string, answerIndex: number) => {
    const { questionIndex } = await adminState();
    return call('POST', `/games/${gameId}/answers`, { token: humans[who]!.token, body: { answerIndex, questionIndex } });
  };

  /** Zahraje jednu otázku od intra po reveal; lidé odpovídají v daný čas od otevření otázky. */
  async function playQuestion(
    plan: Record<string, { at: number; mode: 'right' | 'wrong' }>,
  ): Promise<{ state: AdminGameState; correct: number[] }> {
    clock.advance(3000); // intro → answering
    let state = await adminState();
    expect(state.status).toBe('answering');
    const correct = state.adminQuestion!.correctIndexes;
    const count = state.question!.answerCount;
    let elapsed = 0;
    for (const [who, p] of Object.entries(plan).sort((a, b) => a[1].at - b[1].at)) {
      clock.advance(p.at - elapsed);
      elapsed = p.at;
      const idx = p.mode === 'right' ? (correct[0] ?? 0) : ((correct[0] ?? 0) + 1) % count;
      const res = await answer(who, idx);
      expect(res.status, JSON.stringify(res.json)).toBe(201);
    }
    clock.advance(state.question!.timeLimitSec * 1000 - elapsed); // vyprší limit
    state = await adminState();
    expect(state.status).toBe('reveal');
    return { state, correct };
  }

  it('importuje kvíz a založí hru; admin je chráněný', async () => {
    expect((await call('GET', '/quizzes', { token: null })).status).toBe(401);
    expect((await call('GET', '/quizzes', { token: 'špatný' })).status).toBe(401);
    // 401 má přednost před validací těla
    expect((await call('POST', '/quizzes', { token: null, body: { nic: 1 } })).status).toBe(401);
    const imported = await call('POST', '/quizzes/import', { body: example });
    expect(imported.status).toBe(201);
    quizId = imported.json.quiz.id;
    expect(imported.json.quiz.questions).toHaveLength(10);

    // Test ověřuje přesné body podle vzorce: trest pro posledního (bonus mimo otázky) je tu vypnutý, má vlastní test.
    const created = await call<AdminGameState>('POST', '/games', { body: { quizId, config: { introSec: 3, punishmentEnabled: false, ordersEnabled: false, powerupsEnabled: false, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0 } } });
    expect(created.status).toBe(201);
    gameId = created.json.id;
    code = created.json.code;
    expect(code).toMatch(/^\d{6}$/);
    expect(created.json.status).toBe('lobby');
    expect(created.json.allowedActions).toEqual(['pause', 'lock', 'finish']); // start až s hráči
  });

  it('lidé a boti se připojí; jména jsou unikátní a čištěná', async () => {
    for (const name of ['Anna', 'Boris', 'Cyril', 'Dana', '=Hack']) humans[name] = await join(name);
    const dup = await call('POST', '/join', { token: null, body: { code, name: '  anna  ' } });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe('NAME_TAKEN');
    expect(dup.json.error.suggestion).toMatch(/^anna 2$/i);
    expect((await call('POST', '/join', { token: null, body: { code, name: 'X' } })).json.error.code).toBe('INVALID_NAME');
    expect((await call('POST', '/join', { token: null, body: { code: '000000', name: 'Nikdo' } })).status).toBe(404);
    const html = await call('POST', '/join', { token: null, body: { code, name: '<b>Eva</b>' } });
    expect(html.json.player.name).toBe('bEva/b');
    await call('DELETE', `/games/${gameId}/players/${html.json.player.id}`);

    // opětovný join s tokenem vrátí stejného hráče
    const again = await call('POST', '/join', { token: humans.Anna!.token, body: { code } });
    expect(again.status).toBe(200);
    expect(again.json.player.id).toBe(humans.Anna!.id);

    // hráč mění profil v lobby
    const patched = await call('PATCH', '/me', { token: humans.Dana!.token, body: { emoji: '🐙', color: '#6aeaca' } });
    expect(patched.status).toBe(200);
    expect(patched.json.player).toMatchObject({ emoji: '🐙', color: '#6AEACA' });
    expect((await call('PATCH', '/me', { token: humans.Dana!.token, body: { emoji: '🍕' } })).json.error.code).toBe('INVALID_EMOJI');

    // reakce v lobby
    expect((await call('POST', `/games/${gameId}/reactions`, { token: humans.Anna!.token, body: { emoji: '🎉' } })).status).toBe(201);
    expect((await call('POST', `/games/${gameId}/reactions`, { token: humans.Anna!.token, body: { emoji: 'x' } })).status).toBe(400);

    // 26 botů s úspěšností 0,8 a 4 boti, kteří nikdy netrefí
    const good = await call('POST', `/games/${gameId}/bots`, { body: { count: 26, accuracy: 0.8, reactionMinMs: 1500, reactionMaxMs: 6000 } });
    expect(good.status).toBe(201);
    expect(good.json.added).toHaveLength(26);
    const bad = await call('POST', `/games/${gameId}/bots`, { body: { count: 4, accuracy: 0, reactionMinMs: 2000, reactionMaxMs: 4000 } });
    expect(bad.status).toBe(201);

    const players = await call('GET', `/games/${gameId}/players`);
    expect(players.json.players).toHaveLength(35);
    expect(players.json.players.filter((p: { isBot: boolean }) => p.isBot)).toHaveLength(30);
    expect(JSON.stringify(players.json)).not.toContain('token');
  });

  it('join-info vrací URL s kódem a QR (SVG i PNG)', async () => {
    const info = await call('GET', `/games/${gameId}/join-info`, { token: null });
    expect(info.status).toBe(200);
    expect(info.json.url).toMatch(new RegExp(`^http://[^/]+/\\?k=${code}$`));
    expect(info.json.qrSvg).toContain('<svg');
    expect(info.json.qrPng).toMatch(/^data:image\/png;base64,/);
    expect(info.json.screenUrl).toContain(`/screen/${gameId}`);
  });

  it('nepovolená akce vrací 409 s allowedActions; start spustí hru', async () => {
    const bad = await act('next');
    expect(bad.status).toBe(409);
    expect(bad.json.error.code).toBe('ACTION_NOT_ALLOWED');
    expect(bad.json.error.allowedActions).toContain('pause');
    const ok = await act('start');
    expect(ok.status).toBe(200);
    expect(ok.json.status).toBe('question_intro');
  });

  it('Q1–Q2: správná odpověď se klientům neposílá před reveal; body odpovídají vzorci', async () => {
    // Q1: intro → answering. Payload otázky nesmí obsahovat správnou odpověď.
    clock.advance(3000);
    const pub = await call<PublicGameState>('GET', `/games/${gameId}`, { token: null });
    const mine = await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token });
    for (const body of [JSON.stringify(pub.json), JSON.stringify(mine.json)]) {
      expect(body).not.toMatch(/"correct(Indexes)?"\s*:/);
    }
    expect(pub.json.status).toBe('answering');
    expect(pub.json.reveal).toBeNull();
    expect(mine.json.me.underdog).toBeNull();
    const admin = await adminState();
    expect(admin.adminQuestion!.correctIndexes).toEqual([0]);

    // dokonči Q1 (už jsme v answering)
    clock.advance(1000);
    expect((await answer('Anna', 0)).status).toBe(201);
    expect((await answer('Anna', 1)).json.error.code).toBe('ALREADY_ANSWERED');
    clock.advance(1000);
    expect((await answer('Cyril', 0)).status).toBe(201);
    expect((await answer('Boris', 3)).status).toBe(201); // špatně
    clock.advance(20_000);
    const revealed = await adminState();
    expect(revealed.status).toBe('reveal');
    expect(revealed.reveal!.correctIndexes).toEqual([0]);
    expect(revealed.reveal!.distribution).toHaveLength(4);
    expect(revealed.reveal!.answeredCount).toBeGreaterThanOrEqual(3);

    const anna = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    expect(anna.lastResult).toMatchObject({ correct: true, timeMs: 1000, points: 975, speedPoints: 975, streakBonus: 0, streakName: 'Strike' });
    const cyril = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Cyril!.token })).json.me;
    expect(cyril.lastResult).toMatchObject({ correct: true, timeMs: 2000, points: 950 }); // round(1000 × (1 − 0,5 × 2 / 20)) = 950
    const boris = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Boris!.token })).json.me;
    expect(boris.lastResult).toMatchObject({ answered: true, correct: false, points: 0 });
    const dana = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Dana!.token })).json.me;
    expect(dana.lastResult).toMatchObject({ answered: false, correct: false, points: 0 });

    await act('next');
    expect((await adminState()).status).toBe('scoreboard');
    await act('next');

    // Q2: Anna 2× správně v řadě = Double (+100)
    const q2 = await playQuestion({ Anna: { at: 1000, mode: 'right' }, Cyril: { at: 1000, mode: 'right' }, Boris: { at: 2000, mode: 'wrong' } });
    expect(q2.state.questionIndex).toBe(1);
    const a2 = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    expect(a2.lastResult).toMatchObject({ points: 1075, streak: 2, streakName: 'Double', streakBonus: 100 });
    expect(a2.streak).toBe(2);
    await act('next');
    await act('next');
  });

  it('Q3: Turkey; pak přijde pozdní hráč Eva (0 bodů) a před Q4 má odznak underdog ×2', async () => {
    const q3 = await playQuestion({ Anna: { at: 1000, mode: 'right' }, Cyril: { at: 1000, mode: 'right' } });
    expect(q3.state.questionIndex).toBe(2);
    const anna = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    // T = 15 s: round(1000 × (1 − 0,5 × 1/15)) = 967, + Turkey 200
    expect(anna.lastResult).toMatchObject({ points: 1167, streakName: 'Turkey', streakBonus: 200 });
    expect(q3.state.reveal!.streakCallouts.map((c) => c.name)).toContain(anna.name);
    await act('next');

    // Pozdní příchod během scoreboardu; profil už změnit nejde (jen v lobby).
    humans.Eva = await join('Eva');
    expect((await call('PATCH', '/me', { token: humans.Eva.token, body: { name: 'Evička' } })).json.error.code).toBe('PROFILE_LOCKED');
    const evaNow = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Eva.token })).json;
    expect(evaNow.status).toBe('scoreboard');
    expect(evaNow.me.points).toBe(0);
    await act('next');
    const evaBefore = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Eva.token })).json;
    expect(evaBefore.status).toBe('question_intro');
    expect(evaBefore.me.underdog).toEqual({ multiplier: 2 });
    const annaBefore = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json;
    expect(annaBefore.me.underdog).toBeNull();
  });

  it('Q4: underdogové (Eva, Boris) trefí ×2; Cyril trefí špatně → Žlábek', async () => {
    const q4 = await playQuestion({
      Anna: { at: 1000, mode: 'right' },
      Cyril: { at: 1000, mode: 'wrong' },
      Boris: { at: 1000, mode: 'right' },
      Eva: { at: 1000, mode: 'right' },
    });
    const cyril = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Cyril!.token })).json.me;
    expect(cyril.lastResult).toMatchObject({ correct: false, points: 0, streak: 0, streakBroken: true });
    // T = 10 s: základ round(1000 × (1 − 0,5 × 1/10)) = 950, ×2 = 1900, Strike +0
    for (const who of ['Boris', 'Eva']) {
      const me = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans[who]!.token })).json.me;
      expect(me.lastResult).toMatchObject({ correct: true, points: 1900, speedPoints: 950, underdogPoints: 950, underdogMultiplier: 2, streakBonus: 0 });
    }
    expect(q4.state.reveal!.underdogWins.map((w) => w.name)).toEqual(expect.arrayContaining(['Boris', 'Eva']));
    const anna = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    expect(anna.lastResult).toMatchObject({ points: 1250, streakName: 'Hambone', streakBonus: 300 }); // 950 + 300
    await act('next');
    await act('next');
  });

  it('Q5–Q6 a restart serveru uprostřed Q6: hra se obnoví nad stejnou DB', async () => {
    await playQuestion({ Anna: { at: 1000, mode: 'right' }, Cyril: { at: 3000, mode: 'right' } });
    await act('next');
    await act('next');

    // Q6: rozjetá otázka — Anna už odpověděla, pak „spadne server“
    clock.advance(3000);
    clock.advance(1000);
    expect((await answer('Anna', 1)).status).toBe(201); // Q6: správně je „Port“ (index 1)
    const beforeRestart = await adminState();
    expect(beforeRestart.status).toBe('answering');
    const pointsBefore = new Map(beforeRestart.players.map((p) => [p.id, p.points]));

    await app.close();
    app = await boot();

    const restored = await adminState();
    expect(restored.id).toBe(gameId);
    expect(restored.status).toBe('question_intro'); // rozjetá otázka začíná znovu od začátku
    expect(restored.questionIndex).toBe(5);
    expect(restored.players).toHaveLength(beforeRestart.players.length);
    expect(restored.answeredCount).toBe(0);
    for (const p of restored.players) expect(p.points).toBe(pointsBefore.get(p.id));
    // tokeny hráčů přežily restart
    const me = await call('GET', '/me', { token: humans.Anna!.token });
    expect(me.status).toBe(200);
    expect(me.json.player.name).toBe('Anna');

    // Q6 znovu: Anna odpovídá znovu (boti si odpovědi naplánují znovu ze svého nastavení)
    const q6 = await playQuestion({ Anna: { at: 1000, mode: 'right' }, Cyril: { at: 1000, mode: 'right' } });
    expect(q6.correct).toEqual([1]);
    await act('next');
    await act('next');
  });

  it('Q7–Q10 včetně pauzy; hra končí podiem', async () => {
    await playQuestion({ Anna: { at: 1000, mode: 'right' }, Cyril: { at: 5000, mode: 'right' } }); // Q7
    await act('next');
    await act('next');

    // Q8 s pauzou: zbývající čas se zmrazí a odpovědi se zamknou
    clock.advance(3000);
    clock.advance(500);
    const paused = await act('pause');
    expect(paused.json.paused).toBe(true);
    expect(paused.json.allowedActions).toEqual(['resume', 'lock', 'finish', 'restart']);
    expect(paused.json.remainingMs).toBe(19_500); // Q8 má 20 s, uplynulo 0,5
    expect((await answer('Anna', 2)).json.error.code).toBe('GAME_PAUSED');
    clock.advance(120_000);
    expect((await adminState()).status).toBe('answering');
    expect((await act('skip')).status).toBe(409);
    await act('resume');
    clock.advance(500);
    expect((await answer('Anna', 2)).status).toBe(201); // Q8: Magalhães = index 2; doba odpovědi 1000 ms (pauza se nepočítá)
    clock.advance(20_000);
    expect((await adminState()).status).toBe('reveal');
    const q8 = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    expect(q8.lastResult).toMatchObject({ timeMs: 1000, points: 1475 });
    await act('next');
    await act('next');

    // Q9: násobič ×2 — 975 × 2 + Six-pack (500)
    await playQuestion({ Anna: { at: 1000, mode: 'right' } });
    await act('next');
    await act('next');

    // Q10: poslední otázka (15 s), Anna odpoví správně a dotáhne Perfect Game
    const q10 = await playQuestion({ Anna: { at: 1000, mode: 'right' } });
    expect(q10.correct).toEqual([0]);
    expect(q10.state.reveal!.distribution.reduce((a, b) => a + b, 0)).toBe(q10.state.reveal!.answeredCount);

    // Po poslední otázce rovnou stupně vítězů (finalSkipScoreboard), bez mezipořadí.
    const toPodium = await act('next');
    expect(toPodium.json.status).toBe('podium');
    expect(toPodium.json.podium.stage).toBe('stands');
    expect(toPodium.json.podium.top).toHaveLength(3);
    // Hráč dostane osobní kartu „Tvoje plavba“.
    const annaView = (await call<PlayerGameState>('GET', `/games/${gameId}`, { token: humans.Anna!.token })).json.me;
    expect(annaView.voyage).toMatchObject({ rank: 1, correctCount: 10, questionCount: 10, bestStreak: 10, fastestCorrectMs: 1000 });
    expect(annaView.voyage!.awards.map((a) => a.type)).toContain('perfect_game');
  });

  it('výsledky: pořadí, streaky, ocenění a body Anny přesně podle vzorce', async () => {
    const results = (await call('GET', `/games/${gameId}/results`)).json;
    const board: LeaderboardEntry[] = results.leaderboard;
    expect(board).toHaveLength(36);

    // pořadí je seřazené: body → správné → nižší součet časů; místa 1..n bez děr před shodami
    const entries = board.map((e) => ({ id: e.playerId, points: e.points, correctCount: e.correctCount, totalCorrectTimeMs: results.players.find((p: { playerId: string }) => p.playerId === e.playerId).answers.filter((a: { correct: boolean }) => a.correct).reduce((s: number, a: { timeMs: number }) => s + a.timeMs, 0) }));
    for (let i = 1; i < entries.length; i++) expect(compareRank(entries[i - 1]!, entries[i]!)).toBeLessThanOrEqual(0);
    expect(board[0]!.rank).toBe(1);

    const anna = board.find((e) => e.name === 'Anna')!;
    // 975 + 1075 + 1167 + 1250 + 1350 + 3 × 1475 + 2450 (Q9 ×2) + 967 + 500 (Q10, série 10) = 14159
    expect(anna.points).toBe(975 + 1075 + 1167 + 1250 + 1350 + 1475 * 3 + 2450 + 967 + 500);
    expect(anna.bestStreak).toBe(10);
    expect(anna.correctCount).toBe(10);
    expect(anna.rank).toBe(1);

    const cyril = board.find((e) => e.name === 'Cyril')!;
    expect(cyril.bestStreak).toBe(3);
    const boris = board.find((e) => e.name === 'Boris')!;
    expect(boris.underdogPoints).toBe(950);
    const dana = board.find((e) => e.name === 'Dana')!;
    expect(dana.correctCount).toBe(0);
    expect(dana.points).toBe(0);

    // ocenění
    const awards: Array<{ type: string; playerName: string; value: number }> = results.awards;
    expect(awards.find((a) => a.type === 'perfect_game')?.playerName).toBe('Anna');
    expect(awards.find((a) => a.type === 'longest_streak')).toMatchObject({ playerName: 'Anna', value: 10 });
    expect(awards.find((a) => a.type === 'fastest_finger')).toMatchObject({ playerName: 'Anna', value: 1000 });
    expect(awards.find((a) => a.type === 'underdog_of_night')).toBeTruthy();

    // otázky: rozložení odpovědí, počty
    expect(results.questions).toHaveLength(10);
    expect(results.questions[0].answers[0]).toMatchObject({ correct: true });
    for (const q of results.questions) {
      expect(q.closed).toBe(true);
      expect(q.answers.reduce((s: number, a: { count: number }) => s + a.count, 0)).toBe(q.answeredCount);
    }
    // u každého hráče 10 záznamů (kromě Evy, která přišla po Q2)
    expect(results.players.find((p: { name: string }) => p.name === 'Anna').answers).toHaveLength(10);
    expect(results.players.find((p: { name: string }) => p.name === 'Anna').voyage).toMatchObject({ rank: 1, bestStreak: 10, questionCount: 10 });
    expect(results.players.find((p: { name: string }) => p.name === 'Eva').answers).toHaveLength(7);

    // veřejné pořadí je stejné
    const lb = (await call('GET', `/games/${gameId}/leaderboard`, { token: null })).json;
    expect(lb.leaderboard[0].name).toBe(board[0]!.name);
  });

  it('podium: stupně → tabulka → ocenění → finished, výsledky jdou stáhnout jako CSV', async () => {
    expect((await act('next')).json.podium.stage).toBe('table');
    expect((await act('next')).json.podium.stage).toBe('awards');
    const fin = await act('next');
    expect(fin.json.status).toBe('finished');
    expect(fin.json.allowedActions).toEqual(['restart']);
    const csv = await call('GET', `/games/${gameId}/results.csv`);
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'])).toContain('text/csv');
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.text.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 36);
    expect(lines[0]).toContain('Pořadí,Jméno');
    expect(lines[0]).toContain('Q10 body');
    expect(lines[1]).toContain('Anna');
    expect(csv.text).toContain('14159');
    expect(csv.text).toContain("'=Hack"); // ochrana proti vzorcům v tabulkách
    expect((await call('GET', `/games/${gameId}/results.csv`, { token: null })).status).toBe(401);

    // po skončení už se nikdo nepřipojí a nic nejde odpovědět
    expect((await call('POST', '/join', { token: null, body: { code, name: 'Pozdě' } })).status).toBe(409);
    expect((await answer('Anna', 0)).json.error.code).toBe('QUESTION_CLOSED');
  });

  it('restart vrátí hru do lobby, hráči zůstanou, body jsou pryč; boti jdou odebrat hromadně', async () => {
    const r = await act('restart');
    expect(r.json.status).toBe('lobby');
    expect(r.json.playerCount).toBe(36);
    const removed = await call('DELETE', `/games/${gameId}/bots`);
    expect(removed.json).toEqual({ removed: 30, playerCount: 6 });
    const board = (await call('GET', `/games/${gameId}/leaderboard`, { token: null })).json.leaderboard;
    expect(board.every((e: { points: number }) => e.points === 0)).toBe(true);
  });
});
