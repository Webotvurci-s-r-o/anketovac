// Oprava po auditu: limity proti zaplavení hry, hromadné vyhození + `kicked`, reakce, body limit, maskování tokenu v logu,
// bezpečnostní hlavičky, MCP (brief, minPlayers, announce, zrušení při odpojení) a CLI (kód 64, kick, announce-clear).
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { registerMcp } from '../../src/server/mcpHttp.ts';
import { contentSecurityPolicy } from '../../src/server/security.ts';
import { AnketovacApiError, AnketovacClient, callSignal } from '../../src/mcp/client.ts';
import { REACTION_EMOJIS } from '../../src/shared/avatars.ts';
import type { AdminGameState } from '../../src/shared/types.ts';

const ADMIN = 'hardening-token';
const apps: FastifyInstance[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
});

async function make(extra: Partial<BuildAppOptions> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, ...extra });
  apps.push(app);
  return app;
}

async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  return `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
}

async function call<T = any>(
  app: FastifyInstance,
  method: string,
  url: string,
  opts: { body?: unknown; token?: string | null; ip?: string; raw?: string } = {},
): Promise<{ status: number; json: T; headers: Record<string, unknown> }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method: method as 'GET',
    url: url.startsWith('/') && !url.startsWith('/api') && !url.startsWith('/mcp') ? `/api/v1${url}` : url,
    ...(opts.ip ? { remoteAddress: opts.ip } : {}),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.body !== undefined || opts.raw !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(opts.raw !== undefined ? { payload: opts.raw } : opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  let json: T = undefined as T;
  try {
    json = res.json() as T;
  } catch {
    // ne-JSON
  }
  return { status: res.statusCode, json, headers: res.headers };
}

async function spa(app: FastifyInstance): Promise<{ status: number; headers: Record<string, unknown> }> {
  const res = await app.inject({ method: 'GET', url: '/' });
  return { status: res.statusCode, headers: res.headers };
}

const quizBody = {
  title: 'Hardening',
  questions: [
    { type: 'choice', text: 'Kolik je 1+1?', answers: [{ text: '1' }, { text: '2', correct: true }], timeLimitSec: 10 },
    { type: 'truefalse', text: 'Voda je mokrá.', correct: true },
  ],
};

async function newGame(app: FastifyInstance, config: Record<string, unknown> = {}): Promise<AdminGameState> {
  const quiz = await call(app, 'POST', '/quizzes', { body: quizBody });
  return (await call<AdminGameState>(app, 'POST', '/games', { body: { quizId: quiz.json.id, config } })).json;
}

const until = async (fn: () => boolean | Promise<boolean>, ms = 3000): Promise<void> => {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > ms) throw new Error('Čekání na podmínku vypršelo');
    await new Promise((r) => setTimeout(r, 10));
  }
};

// ---------------------------------------------------------------------------------------------------------------------
describe('A1: zaplavení hry falešnými joiny', () => {
  it('výchozí strop: 4 hráči z jedné IP, pátý dostane 429 TOO_MANY_PLAYERS_FROM_IP; jiná IP projde; rejoin s tokenem se nepočítá', async () => {
    const app = await make({ rateLimit: {} });
    const game = await newGame(app);
    const tokens: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await call(app, 'POST', '/join', { token: null, ip: '10.9.0.1', body: { code: game.code, name: `Hráč ${i}` } });
      expect(r.status).toBe(201);
      tokens.push(r.json.token);
    }
    const fifth = await call(app, 'POST', '/join', { token: null, ip: '10.9.0.1', body: { code: game.code, name: 'Pátý' } });
    expect(fifth.status).toBe(429);
    expect(fifth.json.error.code).toBe('TOO_MANY_PLAYERS_FROM_IP');
    const rejoin = await call(app, 'POST', '/join', { token: tokens[0] as string, ip: '10.9.0.1', body: { code: game.code } });
    expect(rejoin.status).toBe(200);
    const other = await call(app, 'POST', '/join', { token: null, ip: '10.9.0.2', body: { code: game.code, name: 'Jiná IP' } });
    expect(other.status).toBe(201);
    // hra není plná, takže ostatní se dostanou dovnitř
    expect((await call<AdminGameState>(app, 'GET', `/games/${game.id}`)).json.playerCount).toBe(5);
  });

  it('strop jde nastavit a vypnout (maxPlayersPerIp: 0)', async () => {
    const app = await make({ rateLimit: { maxPlayersPerIp: 2, join: { max: 100, timeWindow: '1 minute' } } });
    const game = await newGame(app);
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await call(app, 'POST', '/join', { token: null, ip: '10.9.1.1', body: { code: game.code, name: `Hráč ${i}` } })).status);
    expect(statuses).toEqual([201, 201, 429]);

    const open = await make({ rateLimit: { maxPlayersPerIp: 0, join: { max: 100, timeWindow: '1 minute' } } });
    const g2 = await newGame(open);
    for (let i = 0; i < 8; i++) expect((await call(open, 'POST', '/join', { token: null, ip: '10.9.1.1', body: { code: g2.code, name: `Hráč ${i}` } })).status).toBe(201);
  });

  it('výchozí join limit je 10/min na IP (pak 429 RATE_LIMITED), loopback jde povolit konfigurací', async () => {
    const app = await make({ rateLimit: { maxPlayersPerIp: 0 } });
    const game = await newGame(app);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await call(app, 'POST', '/join', { token: null, ip: '10.9.2.1', body: { code: game.code, name: `Hráč ${i}` } })).status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.slice(10)).toEqual([429, 429]);

    const lo = await make({ rateLimit: { allowLoopback: true } });
    const g2 = await newGame(lo);
    for (let i = 0; i < 30; i++) expect((await call(lo, 'POST', '/join', { token: null, body: { code: g2.code, name: `Hráč ${i}` } })).status).toBe(201);
    // jiná než loopback adresa se limituje dál
    const st: number[] = [];
    for (let i = 0; i < 6; i++) st.push((await call(lo, 'POST', '/join', { token: null, ip: '10.9.2.2', body: { code: g2.code, name: `Cizí ${i}` } })).status);
    expect(st.filter((s) => s === 429)).toHaveLength(2);
  });

  it('boti přidaní interně se do stropu ani limitu nepočítají', async () => {
    const app = await make({ rateLimit: {} });
    const game = await newGame(app);
    const r = await call(app, 'POST', `/games/${game.id}/bots`, { body: { count: 30 } });
    expect(r.status).toBe(201);
    expect(r.json.playerCount).toBe(30);
  });
});

describe('A1+B: hromadné vyhození a oznámení vyhozenému', () => {
  it('DELETE /games/:id/players {playerIds} → { removed }; neznámá id se přeskočí; validace a autorizace', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app);
    const ids: string[] = [];
    for (const n of ['Anna', 'Boris', 'Cyril', 'Dana']) ids.push((await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: n } })).json.player.id);

    expect((await call(app, 'DELETE', `/games/${game.id}/players`, { token: null, body: { playerIds: ids } })).status).toBe(401);
    expect((await call(app, 'DELETE', `/games/${game.id}/players`, { body: { playerIds: [] } })).status).toBe(400);
    expect((await call(app, 'DELETE', `/games/${game.id}/players`, { body: {} })).status).toBe(400);

    const r = await call(app, 'DELETE', `/games/${game.id}/players`, { body: { playerIds: [ids[0], ids[1], ids[1], 'p_neexistuje'] } });
    expect(r.status).toBe(200);
    expect(r.json.removed).toBe(2);
    const players = (await call(app, 'GET', `/games/${game.id}/players`)).json.players;
    expect(players.map((p: { id: string }) => p.id).sort()).toEqual([ids[2], ids[3]].sort());
    expect((await call(app, 'DELETE', `/games/${game.id}/players`, { body: { playerIds: [ids[0]] } })).json.removed).toBe(0);
  });

  it('GET /me s tokenem vyhozeného hráče → 401 PLAYER_KICKED (jednotlivý i hromadný kick), neznámý token zůstává obecné 401', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app);
    const a = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    const b = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Boris' } })).json;
    expect((await call(app, 'GET', '/me', { token: a.token })).status).toBe(200);

    await call(app, 'DELETE', `/games/${game.id}/players/${a.player.id}`);
    const me = await call(app, 'GET', '/me', { token: a.token });
    expect(me.status).toBe(401);
    expect(me.json.error.code).toBe('PLAYER_KICKED');

    await call(app, 'DELETE', `/games/${game.id}/players`, { body: { playerIds: [b.player.id] } });
    expect((await call(app, 'GET', '/me', { token: b.token })).json.error.code).toBe('PLAYER_KICKED');
    expect((await call(app, 'GET', `/games/${game.id}`, { token: b.token })).json.error.code).toBe('PLAYER_KICKED');
    expect((await call(app, 'POST', `/games/${game.id}/reactions`, { token: b.token, body: { emoji: '🎉' } })).json.error.code).toBe('PLAYER_KICKED');
    expect((await call(app, 'GET', '/me', { token: 'neznamy-token' })).json.error.code).toBe('UNAUTHORIZED');
  });

  it('server vyhozenému hráči pošle socketem `kicked` a pak ho odpojí; ostatní hráči zůstanou připojení; po kicku subscribe selže s PLAYER_KICKED', async () => {
    const app = await make({ rateLimit: false });
    const base = await listen(app);
    const game = await newGame(app);
    const a = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    const b = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Boris' } })).json;

    const open = async (token: string): Promise<{ socket: Socket; kicked: unknown[]; reasons: string[] }> => {
      const socket = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
      sockets.push(socket);
      const kicked: unknown[] = [];
      const reasons: string[] = [];
      socket.on('kicked', (p) => kicked.push(p));
      socket.on('disconnect', (reason) => reasons.push(reason));
      await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
      expect((await socket.emitWithAck('subscribe', { gameId: game.id, role: 'player', token })).ok).toBe(true);
      return { socket, kicked, reasons };
    };
    const sa1 = await open(a.token);
    const sa2 = await open(a.token); // druhé okno stejného hráče
    const sb = await open(b.token);

    await call(app, 'DELETE', `/games/${game.id}/players/${a.player.id}`);
    await until(() => sa1.reasons.length > 0 && sa2.reasons.length > 0);
    expect(sa1.kicked).toEqual([{ reason: 'kicked' }]);
    expect(sa2.kicked).toEqual([{ reason: 'kicked' }]);
    expect(sa1.socket.connected).toBe(false);
    expect(sb.kicked).toEqual([]);
    expect(sb.socket.connected).toBe(true);

    // hromadné vyhození
    await call(app, 'DELETE', `/games/${game.id}/players`, { body: { playerIds: [b.player.id] } });
    await until(() => sb.reasons.length > 0);
    expect(sb.kicked).toEqual([{ reason: 'kicked' }]);

    const late = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(late);
    await new Promise<void>((resolve) => late.once('connect', () => resolve()));
    const ack = await late.emitWithAck('subscribe', { gameId: game.id, role: 'player', token: a.token });
    expect(ack).toMatchObject({ ok: false, error: { code: 'PLAYER_KICKED' } });
  });
});

describe('A2: reakce jen z pevné sady', () => {
  it('povolí emoji ze sady, odmítne jakýkoli jiný text kolem emoji; limit na hru', async () => {
    const app = await make({ rateLimit: { reactionsPerGame: { max: 5, windowMs: 60_000 }, reactions: { max: 100, timeWindow: '1 minute' }, maxPlayersPerIp: 0, join: { max: 100, timeWindow: '1 minute' } } });
    const game = await newGame(app);
    const p = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    const q = (await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Boris' } })).json;
    for (const emoji of REACTION_EMOJIS.slice(0, 3)) expect((await call(app, 'POST', `/games/${game.id}/reactions`, { token: p.token, body: { emoji } })).status).toBe(201);
    for (const bad of ['😀', 'ahoj 🎉', '🎉🎉', '<b>🎉</b>', '🎉​', 'x', '']) {
      const r = await call(app, 'POST', `/games/${game.id}/reactions`, { token: p.token, body: { emoji: bad } });
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.json.error.code).toBe('VALIDATION_ERROR');
    }
    // limit na celou hru (5 za okno), i když posílají různí hráči
    expect((await call(app, 'POST', `/games/${game.id}/reactions`, { token: q.token, body: { emoji: '🔥' } })).status).toBe(201);
    expect((await call(app, 'POST', `/games/${game.id}/reactions`, { token: q.token, body: { emoji: '🔥' } })).status).toBe(201);
    const limited = await call(app, 'POST', `/games/${game.id}/reactions`, { token: q.token, body: { emoji: '🔥' } });
    expect(limited.status).toBe(429);
    expect(limited.json.error.code).toBe('RATE_LIMITED');
  });
});

describe('A3: jména přes REST', () => {
  it('výplňové znaky a nečitelná jména → 400 INVALID_NAME; homoglyfy → 409 NAME_TAKEN', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app);
    const join = (name: string) => call(app, 'POST', '/join', { token: null, body: { code: game.code, name } });
    expect((await join('ㅤㅤㅤ')).json.error.code).toBe('INVALID_NAME');
    expect((await join('⠀⠀')).json.error.code).toBe('INVALID_NAME');
    expect((await join('A­')).json.error.code).toBe('INVALID_NAME');
    expect((await join('. .')).json.error.code).toBe('INVALID_NAME');
    expect((await join('Eva')).status).toBe(201);
    const dup = await join('Еvа'); // cyrilické Е a а
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe('NAME_TAKEN');
    expect(dup.json.error.suggestion).toBeTruthy();
  });
});

describe('A4: limit těla požadavku', () => {
  it('globálně 64 kB (413), kvízy a /mcp až 8 MB', async () => {
    const app = await make({ rateLimit: false, extend: (a, ctx) => registerMcp(a, ctx) });
    const big = 'x'.repeat(100 * 1024);
    const join = await call(app, 'POST', '/join', { token: null, body: { code: '123456', name: big } });
    expect(join.status).toBe(413);
    expect(join.json.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect((await call(app, 'PATCH', '/me', { token: 'x', body: { name: big } })).status).toBe(413);

    // kvíz s ~1,5 MB obrázkem (data URL) projde
    const image = `data:image/jpeg;base64,${'A'.repeat(1_500_000)}`;
    const okQuiz = await call(app, 'POST', '/quizzes', { body: { title: 'S obrázkem', questions: [{ type: 'truefalse', text: 'Obrázek?', correct: true, image }] } });
    expect(okQuiz.status).toBe(201);
    expect((await call(app, 'POST', '/quizzes/validate', { body: { title: 'x'.repeat(80 * 1024) } })).status).toBe(200);
    // nad 8 MB ne
    expect((await call(app, 'POST', '/quizzes', { raw: JSON.stringify({ title: 'x'.repeat(9 * 1024 * 1024) }) })).status).toBe(413);
    // /mcp: tělo nad 64 kB projde limitem těla (odpověď může být jakákoli, jen ne 413)
    const mcp = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: big } }) });
    expect(mcp.statusCode).not.toBe(413);
  });
});

describe('A5: maskování tokenu v logu', () => {
  it('`?token=` se v záznamu požadavku nahradí, ostatní query zůstane', async () => {
    const lines: string[] = [];
    const app = await make({ rateLimit: false, logger: { level: 'info', stream: { write: (m: string) => void lines.push(m) } } });
    const game = await newGame(app);
    await app.inject({ method: 'GET', url: `/api/v1/games/${game.id}/wait?token=${ADMIN}&timeoutSec=0&status=lobby` });
    await app.inject({ method: 'GET', url: `/api/v1/health?foo=1&token=TAJNE-123` });
    const log = lines.join('');
    expect(log).toContain('incoming request');
    expect(log).not.toContain(ADMIN);
    expect(log).not.toContain('TAJNE-123');
    expect(log).toContain('token=***');
    expect(log).toContain('foo=1');
  });
});

describe('A6: bezpečnostní hlavičky', () => {
  const EXPECTED: Record<string, string> = {
    'x-frame-options': 'DENY',
    'content-security-policy': contentSecurityPolicy(),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };

  it('jsou na API, 404, chybách, swagger-ui, SPA i na hijacknutých odpovědích (SSE, /mcp); HSTS ne; swagger-ui a SPA fungují', async () => {
    const app = await make({ rateLimit: false, extend: (a, ctx) => registerMcp(a, ctx) });
    const game = await newGame(app);
    const responses = [
      await call(app, 'GET', '/health', { token: null }),
      await call(app, 'GET', '/games', { token: null }), // 401
      await call(app, 'GET', '/neexistuje', { token: null }), // 404
      await call(app, 'GET', '/openapi.json', { token: null }),
      await call(app, 'GET', '/api/docs/', { token: null }),
      await call(app, 'GET', '/api/docs/static/swagger-ui-bundle.js', { token: null }),
      await spa(app),
      await call(app, 'POST', '/mcp', { raw: '{}' }),
    ];
    for (const r of responses as Array<{ headers: Record<string, unknown> }>) {
      for (const [h, v] of Object.entries(EXPECTED)) expect(r.headers[h], h).toBe(v);
      expect(r.headers['strict-transport-security']).toBeUndefined();
    }
    expect(responses[0]?.status).toBe(200);
    expect(responses[1]?.status).toBe(401);
    expect(responses[2]?.status).toBe(404);
    expect(responses[4]?.status).toBe(200); // swagger-ui
    expect(responses[5]?.status).toBe(200); // jeho skripty nejsou blokované (CSP povoluje vlastní skripty)
    expect(responses[6]?.status).toBe(200); // SPA (dist/web je sestavený)

    // SSE a Socket.IO polling jsou hijacknuté — hlavičky musí být taky
    const base = await listen(app);
    const sse = await fetch(`${base}/api/v1/games/${game.id}/events?token=${ADMIN}`);
    for (const [h, v] of Object.entries(EXPECTED)) expect(sse.headers.get(h), h).toBe(v);
    await sse.body?.cancel();
    const poll = await fetch(`${base}/socket.io/?EIO=4&transport=polling`);
    for (const [h, v] of Object.entries(EXPECTED)) expect(poll.headers.get(h), h).toBe(v);
  });
});

describe('C: wait minPlayers, announce, transition (REST)', () => {
  it('GET /games/:id/wait?minPlayers počká, až se připojí N hráčů; vrací hned, když už platí', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app);
    expect((await call(app, 'GET', `/games/${game.id}/wait?minPlayers=1&timeoutSec=0`)).json.timedOut).toBe(true);
    const join = (name: string, delay: number) => new Promise<void>((resolve) => setTimeout(() => void call(app, 'POST', '/join', { token: null, body: { code: game.code, name } }).then(() => resolve()), delay));
    const waiting = call(app, 'GET', `/games/${game.id}/wait?minPlayers=2&timeoutSec=5`);
    void join('Anna', 30);
    void join('Boris', 80);
    const r = await waiting;
    expect(r.json.timedOut).toBe(false);
    expect(r.json.state.playerCount).toBe(2);
    expect((await call(app, 'GET', `/games/${game.id}/wait?minPlayers=2&timeoutSec=0`)).json.timedOut).toBe(false);
    expect((await call(app, 'GET', `/games/${game.id}/wait?minPlayers=3&timeoutSec=0`)).json.timedOut).toBe(true);
    expect((await call(app, 'GET', `/games/${game.id}/wait?minPlayers=0`)).status).toBe(400);
  });

  it('announce říká, kdy se zobrazí; DELETE /announce frontu vyprázdní', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app, { introSec: 0 });
    const first = await call(app, 'POST', `/games/${game.id}/announce`, { body: { text: 'Hned' } });
    expect(first.json).toMatchObject({ queued: true, shownNow: true, willShow: 'now', position: 1 });
    const second = await call(app, 'POST', `/games/${game.id}/announce`, { body: { text: 'Za ním' } });
    expect(second.json).toMatchObject({ shownNow: false, willShow: 'after_previous', position: 2, queueLength: 2 });
    expect((await call(app, 'DELETE', `/games/${game.id}/announce`, { token: null })).status).toBe(401);
    expect((await call(app, 'DELETE', `/games/${game.id}/announce`)).json).toEqual({ cleared: 2, queueLength: 0 });
    expect((await call(app, 'GET', `/games/${game.id}`)).json.announcement).toBeNull();

    await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } });
    await call(app, 'POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    const blocked = await call(app, 'POST', `/games/${game.id}/announce`, { body: { text: 'Po otázce' } });
    expect(blocked.json).toMatchObject({ shownNow: false, willShow: 'after_question', position: 1 });
  });

  it('POST /actions vrací transition { action, from, to }', async () => {
    const app = await make({ rateLimit: false });
    const game = await newGame(app, { introSec: 3 });
    await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } });
    await call(app, 'POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    expect((await call(app, 'POST', `/games/${game.id}/actions`, { body: { action: 'skip' } })).json.transition).toEqual({ action: 'skip', from: 'question_intro', to: 'answering' });
    expect((await call(app, 'POST', `/games/${game.id}/actions`, { body: { action: 'skip' } })).json.transition).toEqual({ action: 'skip', from: 'answering', to: 'reveal' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C: MCP', () => {
  async function mcp(extra: Partial<BuildAppOptions> = {}): Promise<{ app: FastifyInstance; url: URL; client: Client; text: (name: string, args?: Record<string, unknown>) => Promise<{ text: string; data: any; isError: boolean }> }> {
    const app = await make({ rateLimit: false, extend: (a, ctx) => registerMcp(a, ctx), ...extra });
    const base = await listen(app);
    const url = new URL(`${base}/mcp`);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${ADMIN}` } } }));
    const text = async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }>; isError?: boolean };
      const t = res.content.find((c) => c.type === 'text')?.text ?? '';
      const i = t.indexOf('\n\n');
      let data: any;
      try {
        data = i >= 0 ? JSON.parse(t.slice(i + 2)) : undefined;
      } catch {
        data = undefined;
      }
      return { text: t, data, isError: res.isError === true };
    };
    return { app, url, client, text };
  }

  it('nové nástroje a anotace destructiveHint', async () => {
    const { client } = await mcp();
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const n of ['kick_players', 'clear_announcements']) expect(byName.has(n), n).toBe(true);
    for (const n of ['control_game', 'kick_player', 'kick_players', 'delete_game', 'delete_quiz', 'delete_question', 'update_quiz', 'remove_bots']) {
      expect(byName.get(n)?.annotations?.destructiveHint, n).toBe(true);
    }
    expect(byName.get('get_game_state')?.annotations?.destructiveHint).not.toBe(true);
    const desc = (n: string): string => byName.get(n)?.description ?? '';
    expect(desc('control_game')).toMatch(/skip/);
    expect(desc('control_game')).toMatch(/ENDS ANSWERING/);
    expect(desc('control_game')).toMatch(/wait_for_state/);
    expect(desc('kick_player')).toMatch(/IRREVERSIBLE/);
    expect(desc('kick_players')).toMatch(/IRREVERSIBLE/);
    expect(desc('get_game_state')).toMatch(/1, 1, 3/);
    expect(desc('create_game')).toMatch(/BEFORE the game starts/);
    for (const n of ['control_game', 'wait_for_state', 'get_game_state']) expect(JSON.stringify(byName.get(n)?.inputSchema), n).toContain('brief');
    expect(JSON.stringify(byName.get('wait_for_state')?.inputSchema)).toContain('minPlayers');
  });

  it('brief je výchozí (stručný stav s top 3), brief:false vrací celý stav; remainingMs se dopočítá', async () => {
    const { text } = await mcp();
    const quiz = await text('create_quiz', quizBody);
    const g = await text('create_game', { quizId: quiz.data.id, config: { introSec: 0 } });
    const gameId = g.data.id as string;
    await text('add_bots', { gameId, count: 5, reactionMinMs: 10_000, reactionMaxMs: 10_000 });
    const started = await text('control_game', { gameId, action: 'start' });
    expect(started.text).toMatch(/\(lobby -> question_intro\)/);
    const brief = (await text('wait_for_state', { gameId, status: ['answering'], timeoutSec: 5 })).data;
    expect(Object.keys(brief.state).sort()).toEqual(
      ['allowedActions', 'answeredCount', 'code', 'id', 'locked', 'note', 'paused', 'phaseEndsAt', 'playerCount', 'question', 'questionCount', 'questionIndex', 'remainingMs', 'status', 'top3', 'punishmentDue', 'punishment', 'sabotage', 'rules', 'podium', 'teams', 'captainOrder', 'king', 'casino', 'twist'].sort(),
    );
    expect(brief.state).toMatchObject({ status: 'answering', paused: false, playerCount: 5, answeredCount: 0 });
    expect(brief.state.question).toEqual({ index: 0, type: 'choice', text: 'Kolik je 1+1?', answers: ['1', '2'] });
    expect(brief.state.remainingMs).toBeGreaterThan(0);
    expect(brief.state.remainingMs).toBeLessThanOrEqual(10_000);
    expect(brief.state.allowedActions).toContain('skip');
    expect(JSON.stringify(brief)).not.toContain('correctIndexes'); // správná odpověď není v brief výstupu

    const state = await text('get_game_state', { gameId });
    expect(state.data.question).toBeTruthy();
    expect(state.data.config).toBeUndefined();
    const full = (await text('get_game_state', { gameId, brief: false })).data;
    expect(full.config).toBeTruthy();
    expect(full.adminQuestion.correctIndexes).toEqual([1]);
    expect(full.remainingMs).toBeGreaterThan(0);
    const fullAct = await text('control_game', { gameId, action: 'skip', brief: false });
    expect(fullAct.text).toMatch(/\(answering -> reveal\)/);
    expect(fullAct.data.config).toBeTruthy();
    expect(fullAct.data.status).toBe('reveal');
    const briefAct = await text('control_game', { gameId, action: 'next' });
    expect(briefAct.data.status).toBe('scoreboard');
    expect(briefAct.data.config).toBeUndefined();
    expect(briefAct.data.top3.length).toBeGreaterThan(0);
  });

  it('wait_for_state s minPlayers čeká v lobby na příchod hráčů', async () => {
    const { text } = await mcp();
    const quiz = await text('create_quiz', quizBody);
    const gameId = (await text('create_game', { quizId: quiz.data.id })).data.id as string;
    const timedOut = await text('wait_for_state', { gameId, minPlayers: 3, timeoutSec: 0 });
    expect(timedOut.data.timedOut).toBe(true);
    setTimeout(() => void text('add_bots', { gameId, count: 3 }), 50);
    const r = await text('wait_for_state', { gameId, minPlayers: 3, timeoutSec: 5 });
    expect(r.data.timedOut).toBe(false);
    expect(r.data.state.playerCount).toBe(3);
  });

  it('kick_players vyhodí víc hráčů naráz; announce říká kdy se zobrazí; clear_announcements', async () => {
    const { text } = await mcp();
    const quiz = await text('create_quiz', quizBody);
    const gameId = (await text('create_game', { quizId: quiz.data.id })).data.id as string;
    await text('add_bots', { gameId, count: 4 });
    const players = (await text('list_players', { gameId })).data as Array<{ id: string }>;
    const kicked = await text('kick_players', { gameId, playerIds: [players[0]?.id, players[1]?.id, 'p_nope'] });
    expect(kicked.data).toMatchObject({ removed: 2, playerCount: 2 });
    expect(kicked.text).toMatch(/Vyhozeno hráčů: 2/);
    expect((await text('kick_players', { gameId, playerIds: [] })).isError).toBe(true);

    const a1 = await text('announce', { gameId, text: 'První' });
    expect(a1.text).toMatch(/zobrazuje se hned/);
    expect(a1.data).toMatchObject({ shownNow: true, willShow: 'now', position: 1 });
    const a2 = await text('announce', { gameId, text: 'Druhé' });
    expect(a2.text).toMatch(/po hlášeních před ním/);
    expect(a2.data).toMatchObject({ willShow: 'after_previous', position: 2 });
    const cleared = await text('clear_announcements', { gameId });
    expect(cleared.data).toEqual({ cleared: 2, queueLength: 0 });

    await text('control_game', { gameId, action: 'start' });
    const blocked = await text('announce', { gameId, text: 'Po otázce' });
    expect(blocked.text).toMatch(/po skončení otázky/);
    expect(blocked.data.willShow).toBe('after_question');
  });

  it('odpojení MCP klienta zruší interní long-poll /wait (žádné opuštěné spojení)', async () => {
    const aborted: string[] = [];
    const { app, url, text } = await mcp({
      extend: (a, ctx) => {
        a.addHook('onRequestAbort', async (req) => {
          aborted.push(req.url);
        });
        registerMcp(a, ctx);
      },
    });
    const quiz = await text('create_quiz', quizBody);
    const gameId = (await text('create_game', { quizId: quiz.data.id })).data.id as string;
    const ac = new AbortController();
    const pending = fetch(url, {
      method: 'POST',
      signal: ac.signal,
      headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'wait_for_state', arguments: { gameId, status: ['finished'], timeoutSec: 55 } } }),
    }).catch(() => 'aborted');
    await new Promise((r) => setTimeout(r, 300));
    expect(aborted.filter((u) => u.includes('/wait'))).toHaveLength(0); // čeká
    ac.abort();
    expect(await pending).toBe('aborted');
    await until(() => aborted.some((u) => u.includes('/wait')), 3000);
    expect(app.server.listening).toBe(true);
  });

  it('AnketovacClient: signál volání nástroje (callSignal) zruší fetch', async () => {
    const seen: AbortSignal[] = [];
    const client = new AnketovacClient({
      baseUrl: 'http://localhost:1',
      token: 't',
      fetch: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          seen.push(init?.signal as AbortSignal);
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })) as typeof fetch,
    });
    const ac = new AbortController();
    const p = callSignal.run(ac.signal, () => client.getGame('g_x'));
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AnketovacApiError);
    expect(seen[0]?.aborted).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('D: CLI', () => {
  const run = promisify(execFile);
  const BIN = fileURLToPath(new URL('../../bin/anketovac.js', import.meta.url));

  async function cli(url: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string; json: any }> {
    const full = [BIN, ...args, '--url', url, '--token', ADMIN];
    try {
      const { stdout, stderr } = await run(process.execPath, full, { env: { ...process.env, ANKETOVAC_URL: '', ANKETOVAC_TOKEN: '' } });
      return { code: 0, stdout, stderr, json: safe(stdout) };
    } catch (err) {
      const e = err as { code: number; stdout: string; stderr: string };
      return { code: e.code, stdout: e.stdout, stderr: e.stderr, json: safe(e.stdout) };
    }
  }
  const safe = (s: string): any => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };

  it('neznámá volba končí kódem 64 se srozumitelnou hláškou (bez serveru, bez stack trace)', async () => {
    for (const args of [['--bogus'], ['game', 'list', '--nope'], ['game', 'state', 'x', '--json', '--zzz'], ['game', 'list', '--url']]) {
      try {
        await run(process.execPath, [BIN, ...args]);
        throw new Error('mělo selhat');
      } catch (err) {
        const e = err as { code: number; stderr: string };
        expect(e.code, args.join(' ')).toBe(64);
        expect(e.stderr).toMatch(/Nápověda: anketovac --help/);
        expect(e.stderr).not.toMatch(/node:internal|at parseArgs|TypeError/);
      }
    }
    try {
      await run(process.execPath, [BIN, '--bogus']);
    } catch (err) {
      expect((err as { stderr: string }).stderr).toContain('Neznámá volba „--bogus“');
    }
  });

  it('game kick <id> <pid…> (jeden i víc), game wait --min-players, announce-clear', async () => {
    const app = await make({ rateLimit: false });
    const url = await listen(app);
    const game = await newGame(app);
    const ids: string[] = [];
    for (const n of ['Anna', 'Boris', 'Cyril', 'Dana']) ids.push((await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: n } })).json.player.id);

    const waited = await cli(url, ['game', 'wait', game.id, '--min-players', '4', '--timeout', '2', '--json']);
    expect(waited.code).toBe(0);
    expect(waited.json.timedOut).toBe(false);
    const notEnough = await cli(url, ['game', 'wait', game.id, '--min-players', '5', '--timeout', '0', '--json']);
    expect(notEnough.code).toBe(2);

    const one = await cli(url, ['game', 'kick', game.id, ids[0] as string, '--json']);
    expect(one.json).toMatchObject({ removed: true, playerCount: 3 });
    const many = await cli(url, ['game', 'kick', game.id, ids[1] as string, ids[2] as string, 'p_nope', '--json']);
    expect(many.code).toBe(0);
    expect(many.json).toMatchObject({ removed: 2, playerCount: 1 });
    expect((await cli(url, ['game', 'kick', game.id])).code).toBe(64);

    await cli(url, ['announce', game.id, 'Ahoj']);
    const second = await cli(url, ['announce', game.id, 'Druhé', '--json']);
    expect(second.json).toMatchObject({ shownNow: false, willShow: 'after_previous' });
    const cleared = await cli(url, ['announce-clear', game.id, '--json']);
    expect(cleared.json).toEqual({ cleared: 2, queueLength: 0 });
    expect((await cli(url, ['announce-clear'])).code).toBe(64);
  });
});
