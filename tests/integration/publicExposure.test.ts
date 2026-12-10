// Druhý audit před veřejným nasazením (rozhodnutí 141–154): limity před autentizací, Socket.IO limity, SSE ticket
// a backpressure, maskování citlivých parametrů v logu, MCP autorizace před tělem, retence dokončených her, práva souborů.
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, maskTokenInUrl } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { Db } from '../../src/server/db.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import { GameManager } from '../../src/server/engine/manager.ts';
import { restrictSecretFile } from '../../src/server/env.ts';
import { createSseWriter } from '../../src/server/sseWriter.ts';
import { registerMcp } from '../../src/server/mcpHttp.ts';
import { QuizStore } from '../../src/server/quizStore.ts';
import { clientIpFrom, compileTrust } from '../../src/server/security.ts';
import type { AdminGameState } from '../../src/shared/types.ts';
import { simpleQuiz } from '../helpers.ts';

const ADMIN = 'public-exposure-admin-token';
const apps: FastifyInstance[] = [];
const sockets: Socket[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const a of apps.splice(0)) await a.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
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

async function call<T = any>(app: FastifyInstance, method: string, url: string, opts: { body?: unknown; token?: string | null; ip?: string } = {}) {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method: method as 'GET',
    url: url.startsWith('/api') || url.startsWith('/mcp') ? url : `/api/v1${url}`,
    remoteAddress: opts.ip ?? '203.0.113.9',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  let json: T = undefined as T;
  try {
    json = res.json() as T;
  } catch {
    // ne-JSON
  }
  return { status: res.statusCode, json, headers: res.headers };
}

const quizBody = {
  title: 'Veřejně',
  questions: [{ type: 'choice', text: 'Kolik je 1+1?', answers: [{ text: '1' }, { text: '2', correct: true }], timeLimitSec: 20 }],
};

async function newGame(app: FastifyInstance): Promise<AdminGameState> {
  const quiz = await call(app, 'POST', '/quizzes', { body: quizBody });
  return (await call<AdminGameState>(app, 'POST', '/games', { body: { quizId: quiz.json.id } })).json;
}

const until = async (fn: () => boolean, ms = 3000): Promise<void> => {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('Čekání na podmínku vypršelo');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('HTTP limity před autentizací', () => {
  it('globální strop na IP: 429 po překročení, ověřený admin token je výjimka, jiná IP má vlastní počítadlo', async () => {
    const app = await make({ rateLimit: { httpPerIpPerMinute: 3 } });
    for (let i = 0; i < 3; i++) expect((await call(app, 'GET', '/health', { token: null })).status).toBe(200);
    const over = await call(app, 'GET', '/health', { token: null });
    expect(over.status).toBe(429);
    expect(over.json.error.code).toBe('RATE_LIMITED');
    expect(over.headers['retry-after']).toBeDefined();
    // vymyšlený token nepomůže, admin ano
    expect((await call(app, 'GET', '/health', { token: 'vymysleny' })).status).toBe(429);
    expect((await call(app, 'GET', '/health')).status).toBe(200);
    expect((await call(app, 'GET', '/health', { token: null, ip: '198.51.100.7' })).status).toBe(200);
    // statika a healthz se nepočítají
    expect((await app.inject({ method: 'GET', url: '/healthz', remoteAddress: '203.0.113.9' })).statusCode).toBe(200);
  });

  it('limit odpovědí se klíčuje až po ověření tokenu: střídání vymyšlených tokenů jde na IP', async () => {
    const app = await make({ rateLimit: { answers: { max: 3, timeWindow: '1 minute' }, httpPerIpPerMinute: 0 } });
    const game = await newGame(app);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await call(app, 'POST', `/games/${game.id}/answers`, { token: `falesny-${i}`, body: { answerIndex: 0, questionIndex: 0 } })).status);
    }
    expect(statuses.slice(0, 3).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });

  it('veřejné čtení stavu podle kódu má limit na IP; hráč s platným tokenem a admin mají vlastní klíč / výjimku', async () => {
    const app = await make({ rateLimit: { publicRead: { max: 2, windowMs: 60_000 }, httpPerIpPerMinute: 0 } });
    const game = await newGame(app);
    const p = await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Lída' } });
    expect((await call(app, 'GET', `/games/${game.code}`, { token: null })).status).toBe(200);
    expect((await call(app, 'GET', `/games/${game.code}/join-info`, { token: null })).status).toBe(200);
    expect((await call(app, 'GET', `/games/${game.code}`, { token: null })).status).toBe(429);
    expect((await call(app, 'GET', `/games/${game.code}`, { token: p.json.token })).status).toBe(200);
    expect((await call(app, 'GET', `/games/${game.code}`)).status).toBe(200);
  });

  it('/mcp ověří admin token před načtením těla (anonymní 9 MB → 401, ne 413)', async () => {
    const app = await make({ rateLimit: false, extend: (a, ctx) => registerMcp(a, ctx) });
    const res = await app.inject({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ pad: 'x'.repeat(9 * 1024 * 1024) }) });
    expect(res.statusCode).toBe(401);
  });
});

describe('maskování citlivých parametrů v logu', () => {
  it('token, ticket, r i URL-enkódované názvy; ostatní zůstane', () => {
    expect(maskTokenInUrl('/api/v1/x?token=TAJNE&foo=1')).toBe('/api/v1/x?token=***&foo=1');
    expect(maskTokenInUrl('/?k=123456&r=TICKET')).toBe('/?k=123456&r=***');
    expect(maskTokenInUrl('/x?%74oken=TAJNE')).not.toContain('TAJNE');
    expect(maskTokenInUrl('/x?TICKET=abc&Token=def')).not.toMatch(/abc|def/);
    expect(maskTokenInUrl('/x')).toBe('/x');
  });

  it('v záznamu požadavku není admin token ani návratový ticket', async () => {
    const lines: string[] = [];
    const app = await make({ rateLimit: false, logger: { level: 'info', stream: { write: (m: string) => void lines.push(m) } } });
    await app.inject({ method: 'GET', url: `/api/v1/health?%74oken=${ADMIN}` });
    await app.inject({ method: 'GET', url: `/?k=123456&r=NAVRATOVY-TICKET` });
    const log = lines.join('');
    expect(log).not.toContain(ADMIN);
    expect(log).not.toContain('NAVRATOVY-TICKET');
  });
});

describe('SSE: Bearer, krátký ticket, strop streamů, pomalý odběratel', () => {
  it('ve veřejném režimu neprojde ?token=, projde Bearer a ticket vázaný na jednu hru', async () => {
    const app = await make({ rateLimit: false, sseQueryToken: false, realtimeLimits: { sseMaxStreams: 2 } });
    const a = await newGame(app);
    const b = await newGame(app);
    const base = await listen(app);

    expect((await fetch(`${base}/api/v1/games/${a.id}/events?token=${ADMIN}`)).status).toBe(401);
    expect((await call(app, 'POST', `/games/${a.id}/events/ticket`, { token: null })).status).toBe(401);
    const t = await call(app, 'POST', `/games/${a.id}/events/ticket`);
    expect(t.status).toBe(201);
    expect(t.json.url).toContain(`/games/${a.id}/events?ticket=`);
    expect((await fetch(`${base}/api/v1/games/${b.id}/events?ticket=${t.json.ticket}`)).status).toBe(401);

    const ctrl = new AbortController();
    const s1 = await fetch(`${base}${t.json.url}`, { signal: ctrl.signal });
    expect(s1.status).toBe(200);
    const s2 = await fetch(`${base}/api/v1/games/${a.id}/events`, { headers: { authorization: `Bearer ${ADMIN}` }, signal: ctrl.signal });
    expect(s2.status).toBe(200);
    const s3 = await fetch(`${base}/api/v1/games/${a.id}/events`, { headers: { authorization: `Bearer ${ADMIN}` } });
    expect(s3.status).toBe(503);
    expect((await s3.json()).error.code).toBe('TOO_MANY_STREAMS');
    ctrl.abort();
    await until(() => app.anketovac.sseClosers.size === 0);
    const s4 = await fetch(`${base}/api/v1/games/${a.id}/events`, { headers: { authorization: `Bearer ${ADMIN}` } });
    expect(s4.status).toBe(200);
    await s4.body?.cancel();
  });

  it('zápis respektuje drain a pomalého odběratele po přetečení fronty odpojí', () => {
    let accept = true;
    const written: string[] = [];
    let drain: () => void = () => undefined;
    const sink = {
      writableLength: 0,
      write(chunk: string) {
        written.push(chunk);
        return accept;
      },
      on(_e: 'drain', l: () => void) {
        drain = l;
      },
    };
    let overflow = 0;
    const write = createSseWriter(sink, 100, () => overflow++);
    write('a');
    accept = false;
    write('b'); // socket plný → čekáme na drain
    write('c');
    write('d');
    expect(written).toEqual(['a', 'b']);
    accept = true;
    drain();
    expect(written).toEqual(['a', 'b', 'c', 'd']);
    accept = false;
    write('e');
    write('x'.repeat(200)); // fronta nad limit → odpojit
    expect(overflow).toBe(1);
    write('f');
    expect(overflow).toBe(1);
  });
});

describe('Socket.IO limity', () => {
  const open = (base: string): Promise<Socket | Error> =>
    new Promise((resolve) => {
      const s = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
      sockets.push(s);
      s.on('connect', () => resolve(s));
      s.on('connect_error', (e) => resolve(e));
    });

  it('strop spojení na IP i celkem', async () => {
    const app = await make({ rateLimit: false, realtimeLimits: { socketMaxPerIp: 2 } });
    const base = await listen(app);
    expect(await open(base)).not.toBeInstanceOf(Error);
    expect(await open(base)).not.toBeInstanceOf(Error);
    expect(await open(base)).toBeInstanceOf(Error);

    const app2 = await make({ rateLimit: false, realtimeLimits: { socketMaxPerIp: 0, socketMaxTotal: 1 } });
    const base2 = await listen(app2);
    expect(await open(base2)).not.toBeInstanceOf(Error);
    expect(await open(base2)).toBeInstanceOf(Error);
  });

  it('opakovaný subscribe dostane ack vždy, snapshot nejvýš jednou za interval a replay jen jednou; záplava zpráv odpojí', async () => {
    const app = await make({ rateLimit: false, realtimeLimits: { socketMessagesPer10s: 8, resubscribeMinIntervalMs: 60_000 } });
    const game = await newGame(app);
    await call(app, 'POST', '/join', { token: null, body: { code: game.code, name: 'Ota' } });
    const base = await listen(app);
    const s = (await open(base)) as Socket;
    const states: unknown[] = [];
    const events: unknown[] = [];
    s.on('state', (st) => states.push(st));
    s.on('event', (e) => events.push(e));
    const sub = () => new Promise<any>((resolve) => s.emit('subscribe', { gameId: game.id, role: 'captain', token: ADMIN, lastEventSeq: 0 }, resolve));
    expect((await sub()).ok).toBe(true);
    await until(() => states.length === 1);
    const replayed = events.length;
    expect(replayed).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) expect((await sub()).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(states.length).toBe(1);
    expect(events.length).toBe(replayed);

    let disconnected = false;
    s.on('disconnect', () => (disconnected = true));
    for (let i = 0; i < 10; i++) s.emit('subscribe', { gameId: game.id, role: 'screen' });
    await until(() => disconnected);
  });

  it('velká zpráva nad maxHttpBufferSize spojení ukončí', async () => {
    const app = await make({ rateLimit: false, realtimeLimits: { socketMaxMessageBytes: 1024 } });
    const base = await listen(app);
    const s = (await open(base)) as Socket;
    let disconnected = false;
    s.on('disconnect', () => (disconnected = true));
    s.emit('subscribe', { gameId: 'x'.repeat(4096), role: 'screen' });
    await until(() => disconnected);
  });
});

describe('retence dokončených her', () => {
  it('stará dokončená hra se po restartu nenačte do paměti, ale jde načíst podle ID; za běhu se uvolní', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anketovac-ret-'));
    dirs.push(dir);
    const dbPath = join(dir, 'db.sqlite');
    const clock = createManualClock();
    const db = new Db(dbPath);
    const store = new QuizStore(db);
    const quiz = store.create(simpleQuiz(1));
    const HOUR = 3_600_000;
    const m1 = new GameManager({ db, clock, finishedRetentionMs: 72 * HOUR });
    const old = m1.create(quiz);
    const fresh = m1.create(quiz);
    old.act('finish');
    old.act('finish');
    clock.advance(73 * HOUR);
    fresh.act('finish');
    fresh.act('finish');
    m1.persistAll();
    m1.shutdown();

    const m2 = new GameManager({ db, clock, finishedRetentionMs: 72 * HOUR });
    expect(m2.restoreAll()).toBe(1);
    expect(m2.list().map((g) => g.id)).toEqual([fresh.id]);
    // na vyžádání podle ID (výsledky, export) se načte z DB
    expect(m2.find(old.id)?.status).toBe('finished');
    expect(m2.list()).toHaveLength(2);
    clock.advance(1000);
    expect(m2.evictFinished()).toBe(1);
    expect(m2.list().map((g) => g.id)).toEqual([fresh.id]);
    m2.shutdown();
    db.close();
  });
});

describe('práva souborů s tajemstvím', () => {
  it.skipIf(process.platform === 'win32')('existující .env s 0644 se zpřísní na 0600; DB soubor je 0600, nový datový adresář 0700', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anketovac-perm-'));
    dirs.push(dir);
    const env = join(dir, '.env');
    writeFileSync(env, 'ADMIN_TOKEN=x\n', { mode: 0o644 });
    restrictSecretFile(env, () => undefined);
    expect(statSync(env).mode & 0o777).toBe(0o600);

    const db = new Db(join(dir, 'data', 'a.db'));
    expect(statSync(join(dir, 'data')).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'data', 'a.db')).mode & 0o077).toBe(0);
    db.close();
  });
});

describe('skutečná IP pro Socket.IO a SSE', () => {
  it('CF-Connecting-IP jen od důvěryhodné proxy', () => {
    const trust = compileTrust(['loopback']);
    expect(clientIpFrom({ 'cf-connecting-ip': '198.51.100.1' }, '127.0.0.1', trust)).toBe('198.51.100.1');
    expect(clientIpFrom({ 'cf-connecting-ip': '198.51.100.1' }, '192.168.1.5', trust)).toBe('192.168.1.5');
    expect(clientIpFrom({ 'x-forwarded-for': '1.1.1.1, 198.51.100.2' }, '::ffff:127.0.0.1', trust)).toBe('198.51.100.2');
    expect(clientIpFrom({ 'cf-connecting-ip': '198.51.100.1' }, '127.0.0.1', null)).toBe('127.0.0.1');
  });
});
