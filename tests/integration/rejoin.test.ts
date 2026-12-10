// Znovupřipojení hráče: návrat s tokenem, návrat bez tokenu podle jména (jen odpojený člověk), odkaz od Kapitána,
// vyhozený zůstává venku, strop hráčů na IP vs. návrat, „všichni odpověděli“ bez odpojených a restart serveru.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';
import { PRESENCE } from '../../src/shared/config.ts';
import type { AdminGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'rejoin-admin';
const apps: FastifyInstance[] = [];
const sockets: Socket[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Ctx {
  app: FastifyInstance;
  clock: ManualClock;
  base: string;
}

async function make(extra: Partial<BuildAppOptions> = {}, clock = createManualClock()): Promise<Ctx> {
  const app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, rng: seededRng(7), rateLimit: false, clock, rejoinByName: true, ...extra });
  apps.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, clock, base: `http://127.0.0.1:${(app.server.address() as { port: number }).port}` };
}

async function call<T = any>(app: FastifyInstance, method: string, url: string, opts: { body?: unknown; token?: string | null; ip?: string } = {}) {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method: method as 'GET',
    url: `/api/v1${url}`,
    ...(opts.ip ? { remoteAddress: opts.ip } : {}),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  return { status: res.statusCode, json: res.json() as T };
}

const quizBody = {
  title: 'Návrat',
  questions: [
    { type: 'choice', text: 'Kolik je 1+1?', answers: [{ text: '1' }, { text: '2', correct: true }], timeLimitSec: 20 },
    { type: 'truefalse', text: 'Voda je mokrá.', correct: true, timeLimitSec: 20 },
  ],
};

async function newGame(app: FastifyInstance, config: Record<string, unknown> = {}): Promise<AdminGameState> {
  const quiz = await call(app, 'POST', '/quizzes', { body: quizBody });
  return (await call<AdminGameState>(app, 'POST', '/games', { body: { quizId: quiz.json.id, config: { introSec: 1, autopilot: false, rulesEnabled: false, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0, ...config } } })).json;
}

const until = async (fn: () => boolean | Promise<boolean>, ms = 3000): Promise<void> => {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > ms) throw new Error('Čekání na podmínku vypršelo');
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function playerSocket(base: string, gameId: string, token: string): Promise<{ socket: Socket; states: any[]; ack: any; kicked: string[] }> {
  const socket = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(socket);
  const states: any[] = [];
  const kicked: string[] = [];
  socket.on('state', (s) => states.push(s));
  socket.on('kicked', (k: { reason: string }) => kicked.push(k.reason));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  const ack = await socket.emitWithAck('subscribe', { gameId, role: 'player', token });
  return { socket, states, ack, kicked };
}

/** Přehraje otázku do reveal: všichni z `tokens` odpoví správně. */
async function playFirstQuestion(c: Ctx, game: AdminGameState, tokens: string[]): Promise<void> {
  await call(c.app, 'POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
  c.clock.advance(1100);
  for (const t of tokens) await call(c.app, 'POST', `/games/${game.id}/answers`, { token: t, body: { answerIndex: 1, questionIndex: 0 } });
}

async function players(app: FastifyInstance, gameId: string): Promise<any[]> {
  return (await call(app, 'GET', `/games/${gameId}/players`)).json.players;
}

describe('Znovupřipojení hráče', () => {
  it('návrat s tokenem: stejný hráč, body zůstanou, socket po odpojení dostane stav znovu', async () => {
    const c = await make();
    const game = await newGame(c.app);
    const a = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára' } });
    const b = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Bára' } });
    await playFirstQuestion(c, game, [a.json.token, b.json.token]);

    const s1 = await playerSocket(c.base, game.id, a.json.token);
    expect(s1.ack.ok).toBe(true);
    s1.socket.close();

    const again = await call(c.app, 'POST', '/join', { token: a.json.token, body: { code: game.code } });
    expect(again.status).toBe(200);
    expect(again.json.rejoined).toBe(true);
    expect(again.json.player.id).toBe(a.json.player.id);

    const s2 = await playerSocket(c.base, game.id, a.json.token);
    expect(s2.ack.ok).toBe(true);
    await until(() => s2.states.length > 0);
    expect(s2.states.at(-1).me.points).toBeGreaterThan(0);
  });

  it('návrat bez tokenu podle jména: jen odpojený člověk, po krátké prodlevě; vydá nový token a starý zneplatní', async () => {
    const c = await make();
    const game = await newGame(c.app);
    const a = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára', emoji: '🦊' } });
    const b = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Bára' } });
    await playFirstQuestion(c, game, [a.json.token, b.json.token]);
    const points = (await players(c.app, game.id)).find((p) => p.id === a.json.player.id).points;
    expect(points).toBeGreaterThan(0);

    // Online hráč: jméno je obsazené, převzít nejde.
    const live = await playerSocket(c.base, game.id, a.json.token);
    c.clock.advance(PRESENCE.reclaimAfterMs + 1000);
    const taken = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'jara' } });
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe('NAME_TAKEN');
    expect(taken.json.error.reclaim).toMatchObject({ available: false, name: 'Jára' });
    const steal = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára', reclaim: true } });
    expect(steal.status).toBe(409);
    expect(steal.json.error.code).toBe('PLAYER_ONLINE');

    // Odpojí se → hned po odpojení ještě ne (krátká prodleva), po ní ano.
    live.socket.close();
    await until(async () => (await players(c.app, game.id)).find((p) => p.id === a.json.player.id).connected === false);
    const tooSoon = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára', reclaim: true } });
    expect(tooSoon.json.error.code).toBe('PLAYER_ONLINE');
    c.clock.advance(PRESENCE.reclaimAfterMs);

    const offer = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'JARA' } });
    expect(offer.status).toBe(409);
    expect(offer.json.error.reclaim).toEqual({ available: true, byName: true, name: 'Jára', emoji: '🦊', color: a.json.player.color });

    const back = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'jára', reclaim: true } });
    expect(back.status).toBe(200);
    expect(back.json.rejoined).toBe(true);
    expect(back.json.player.id).toBe(a.json.player.id);
    expect(back.json.token).not.toBe(a.json.token);
    expect(back.json.game.me.points).toBe(points);

    const old = await call(c.app, 'GET', '/me', { token: a.json.token });
    expect(old.status).toBe(401);
    expect(old.json.error.code).toBe('PLAYER_REPLACED');
    expect((await call(c.app, 'GET', '/me', { token: back.json.token })).status).toBe(200);
    expect(await players(c.app, game.id)).toHaveLength(2);
  });

  it('návrat podle jména vypnutý (výchozí buildApp / veřejný server): jen token nebo odkaz od Kapitána', async () => {
    const c = await make({ rejoinByName: false });
    const game = await newGame(c.app);
    const a = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára', emoji: '🦊' } });
    c.clock.advance(PRESENCE.reclaimAfterMs + 1000);

    const taken = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára' } });
    expect(taken.status).toBe(409);
    expect(taken.json.error.reclaim).toMatchObject({ available: false, byName: false, name: 'Jára' });
    const steal = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára', reclaim: true } });
    expect(steal.status).toBe(403);
    expect(steal.json.error.code).toBe('REJOIN_BY_NAME_DISABLED');
    expect(steal.json.error.message).toMatch(/Kapitána o odkaz pro návrat/);
    // Původní token pořád platí, Kapitán vidí, že návrat podle jména je vypnutý.
    expect((await call(c.app, 'GET', '/me', { token: a.json.token })).status).toBe(200);
    expect((await call<AdminGameState>(c.app, 'GET', `/games/${game.id}`)).json.rejoinByName).toBe(false);
    // Odkaz od Kapitána funguje dál.
    const link = await call(c.app, 'POST', `/games/${game.id}/players/${a.json.player.id}/rejoin-link`);
    const back = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, rejoinTicket: link.json.ticket } });
    expect(back.status).toBe(200);
    expect(back.json.player.id).toBe(a.json.player.id);
  });

  it('bota převzít nejde; vyhozený hráč se jako původní nevrátí (ani odkazem)', async () => {
    const c = await make();
    const game = await newGame(c.app);
    const bots = await call(c.app, 'POST', `/games/${game.id}/bots`, { body: { count: 1 } });
    const botName = bots.json.added[0].name as string;
    c.clock.advance(PRESENCE.reclaimAfterMs + 1000);
    const asBot = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: botName, reclaim: true } });
    expect(asBot.status).toBe(409);
    expect(asBot.json.error.code).toBe('NAME_TAKEN');
    expect(asBot.json.error.reclaim).toBeUndefined();
    const link = await call(c.app, 'POST', `/games/${game.id}/players/${bots.json.added[0].id}/rejoin-link`);
    expect(link.status).toBe(400);

    const k = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Kuba' } });
    await call(c.app, 'POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    c.clock.advance(1100);
    await call(c.app, 'POST', `/games/${game.id}/answers`, { token: k.json.token, body: { answerIndex: 1, questionIndex: 0 } });
    await call(c.app, 'DELETE', `/games/${game.id}/players/${k.json.player.id}`);
    c.clock.advance(PRESENCE.reclaimAfterMs + 1000);

    const reclaim = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Kuba', reclaim: true } });
    expect(reclaim.status).toBe(409);
    expect(reclaim.json.error.code).toBe('PLAYER_NOT_FOUND');
    const withToken = await call(c.app, 'POST', '/join', { token: k.json.token, body: { code: game.code } });
    expect(withToken.status).toBe(401);
    expect(withToken.json.error.code).toBe('PLAYER_KICKED');
    expect((await call(c.app, 'POST', `/games/${game.id}/players/${k.json.player.id}/rejoin-link`)).status).toBe(404);
  });

  it('strop hráčů z jedné IP neblokuje návrat existujícího hráče (ani v zamčené hře)', async () => {
    const c = await make({ rateLimit: {} });
    const game = await newGame(c.app);
    const ip = '10.20.0.5';
    const tokens: string[] = [];
    for (const name of ['Ája', 'Bob', 'Cyril', 'Dana']) {
      const r = await call(c.app, 'POST', '/join', { token: null, ip, body: { code: game.code, name } });
      expect(r.status).toBe(201);
      tokens.push(r.json.token);
    }
    expect((await call(c.app, 'POST', '/join', { token: null, ip, body: { code: game.code, name: 'Eva' } })).json.error.code).toBe('TOO_MANY_PLAYERS_FROM_IP');
    await call(c.app, 'POST', `/games/${game.id}/actions`, { body: { action: 'lock' } });

    // S tokenem: návrat i z plné IP.
    expect((await call(c.app, 'POST', '/join', { token: tokens[0], ip, body: { code: game.code } })).status).toBe(200);
    // Bez tokenu (jiný prohlížeč): podle jména.
    c.clock.advance(PRESENCE.reclaimAfterMs + 1000);
    const back = await call(c.app, 'POST', '/join', { token: null, ip, body: { code: game.code, name: 'Bob', reclaim: true } });
    expect(back.status).toBe(200);
    expect(back.json.rejoined).toBe(true);
    // Nový hráč do zamčené hry pořád neprojde.
    expect((await call(c.app, 'POST', '/join', { token: null, ip: '10.20.0.6', body: { code: game.code, name: 'Nový' } })).json.error.code).toBe('GAME_LOCKED');
  });

  it('odkaz pro návrat od Kapitána: jednorázový, funguje i pro připojeného hráče, starý socket dostane `replaced`', async () => {
    const c = await make();
    const game = await newGame(c.app);
    const a = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára' } });
    const live = await playerSocket(c.base, game.id, a.json.token);
    const replaced: string[] = [];
    live.socket.on('replaced', () => replaced.push('x'));

    const link = await call(c.app, 'POST', `/games/${game.id}/players/${a.json.player.id}/rejoin-link`);
    expect(link.status).toBe(201);
    expect(link.json.url).toContain(`k=${game.code}`);
    expect(link.json.qrSvg).toContain('<svg');
    const ticket = new URL(link.json.url).searchParams.get('r') as string;
    expect(ticket).toBe(link.json.ticket);

    const back = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, rejoinTicket: ticket } });
    expect(back.status).toBe(200);
    expect(back.json.player.id).toBe(a.json.player.id);
    await until(() => replaced.length > 0 && !live.socket.connected);
    expect((await call(c.app, 'GET', '/me', { token: a.json.token })).json.error.code).toBe('PLAYER_REPLACED');

    const twice = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, rejoinTicket: ticket } });
    expect(twice.status).toBe(410);
    expect(twice.json.error.code).toBe('REJOIN_LINK_INVALID');

    const link2 = await call(c.app, 'POST', `/games/${game.id}/players/${a.json.player.id}/rejoin-link`);
    c.clock.advance(PRESENCE.rejoinLinkTtlMs + 1);
    const expired = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, rejoinTicket: link2.json.ticket } });
    expect(expired.json.error.code).toBe('REJOIN_LINK_INVALID');
    // Bez admin tokenu odkaz nevznikne.
    expect((await call(c.app, 'POST', `/games/${game.id}/players/${a.json.player.id}/rejoin-link`, { token: null })).status).toBe(401);
  });

  it('„všichni odpověděli“ nečeká na odpojené hráče, ale čeká na připojené a na hráče jen přes REST (agenty)', async () => {
    const c = await make();
    const game = await newGame(c.app);
    const a = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Online' } });
    const b = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Spáč' } });
    const agent = await call(c.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Agent' } });
    const sa = await playerSocket(c.base, game.id, a.json.token);
    const sb = await playerSocket(c.base, game.id, b.json.token);
    expect(sa.ack.ok && sb.ack.ok).toBe(true);
    await call(c.app, 'POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    c.clock.advance(1100);

    // Spáč zhasne mobil a je pryč déle než awayAfterMs.
    sb.socket.close();
    await until(async () => (await players(c.app, game.id)).find((p) => p.id === b.json.player.id).connected === false);
    c.clock.advance(PRESENCE.awayAfterMs + 100);

    await call(c.app, 'POST', `/games/${game.id}/answers`, { token: a.json.token, body: { answerIndex: 1, questionIndex: 0 } });
    expect((await call(c.app, 'GET', `/games/${game.id}`)).json.status).toBe('answering'); // agent ještě neodpověděl
    await call(c.app, 'POST', `/games/${game.id}/answers`, { token: agent.json.token, body: { answerIndex: 0, questionIndex: 0 } });
    expect((await call(c.app, 'GET', `/games/${game.id}`)).json.status).toBe('reveal');
  });

  it('restart serveru: token platí dál, body zůstanou, převzetí jménem i nahrazený token přežijí', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anketovac-rejoin-'));
    dirs.push(dir);
    const dbPath = join(dir, 'db.sqlite');
    const clock = createManualClock();
    const c1 = await make({ dbPath }, clock);
    const game = await newGame(c1.app);
    const a = await call(c1.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Jára' } });
    const b = await call(c1.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Bára' } });
    await playFirstQuestion(c1, game, [a.json.token, b.json.token]);
    clock.advance(PRESENCE.reclaimAfterMs + 1000);
    const moved = await call(c1.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Bára', reclaim: true } });
    expect(moved.status).toBe(200);
    const before = await players(c1.app, game.id);
    await c1.app.close();
    apps.splice(apps.indexOf(c1.app), 1);

    const c2 = await make({ dbPath }, clock);
    const me = await call(c2.app, 'GET', '/me', { token: a.json.token });
    expect(me.status).toBe(200);
    expect(me.json.game.me.points).toBe(before.find((p) => p.id === a.json.player.id).points);
    expect((await call(c2.app, 'GET', '/me', { token: moved.json.token })).status).toBe(200);
    expect((await call(c2.app, 'GET', '/me', { token: b.json.token })).json.error.code).toBe('PLAYER_REPLACED');
    const s = await playerSocket(c2.base, game.id, a.json.token);
    expect(s.ack.ok).toBe(true);

    // Po restartu je každý chvíli „čerstvě viděný“; pak jde převzít jménem.
    clock.advance(PRESENCE.reclaimAfterMs + 1000);
    const back = await call(c2.app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Bára', reclaim: true } });
    expect(back.status).toBe(200);
    expect(back.json.player.id).toBe(b.json.player.id);
  });
});
