// Regrese z revize jádra na úrovni REST / Socket.IO / souborů.
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'review-admin';
let app: FastifyInstance | undefined;
let base = '';
const sockets: Socket[] = [];
let tmp = '';
const clock = createManualClock();

async function start(extra: Partial<BuildAppOptions> = {}, listen = false): Promise<FastifyInstance> {
  app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(5), rateLimit: false, ...extra });
  if (listen) {
    await app.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  }
  return app;
}

async function http<T = any>(method: string, path: string, opts: { body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: T }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) };
  if (base) {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => undefined)) as T };
  }
  const res = await app!.inject({ method: method as 'GET', url: `/api/v1${path}`, headers, ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}) });
  let json: T = undefined as T;
  try {
    json = res.json() as T;
  } catch {
    // ne-JSON
  }
  return { status: res.statusCode, json };
}

const quizBody = (extra: Record<string, unknown> = {}) => ({
  title: 'Revize',
  questions: [
    { type: 'choice', text: 'Q1?', answers: [{ text: 'a', correct: true }, { text: 'b' }], timeLimitSec: 10 },
    { type: 'choice', text: 'Q2?', answers: [{ text: 'a' }, { text: 'b', correct: true }], timeLimitSec: 10 },
  ],
  ...extra,
});

async function newGame(config: Record<string, unknown> = { introSec: 3 }): Promise<AdminGameState> {
  const quiz = await http('POST', '/quizzes', { body: quizBody() });
  return (await http<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id, config } })).json;
}

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await app?.close();
  app = undefined;
  base = '';
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = '';
});

describe('2. questionIndex v odpovědi je povinný', () => {
  it('chybějící → 400, nesoulad → 409 QUESTION_MISMATCH', async () => {
    await start();
    const game = await newGame();
    const p = (await http('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    clock.advance(3000);
    const missing = await http('POST', `/games/${game.id}/answers`, { token: p.token, body: { answerIndex: 0 } });
    expect(missing.status).toBe(400);
    expect(missing.json.error.code).toBe('VALIDATION_ERROR');
    const stale = await http('POST', `/games/${game.id}/answers`, { token: p.token, body: { answerIndex: 0, questionIndex: 7 } });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('QUESTION_MISMATCH');
    expect((await http('POST', `/games/${game.id}/answers`, { token: p.token, body: { answerIndex: 0, questionIndex: 0 } })).status).toBe(201);
  });
});

describe('3. /wait po obnově serveru', () => {
  it('sinceSeq vyšší než aktuální seq (klient z doby před restartem) se nezasekne', async () => {
    await start();
    const game = await newGame();
    const res = await http('GET', `/games/${game.id}/wait?sinceSeq=999999&timeoutSec=5`);
    expect(res.json.timedOut).toBe(false);
    expect(res.json.eventSeq).toBeLessThan(999999);
  });
});

describe('4. přechody stavu se neztrácejí v throttlu snapshotů', () => {
  it('rychlé skip → skip pošle plátnu všechny fáze', async () => {
    await start({}, true);
    const game = await newGame();
    await http('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } });
    const screen = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(screen);
    const statuses: string[] = [];
    screen.on('state', (s: { status: string }) => statuses.push(s.status));
    await vi.waitFor(() => expect(screen.connected).toBe(true));
    await screen.emitWithAck('subscribe', { gameId: game.id, role: 'screen' });
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'skip' } });
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'skip' } });
    await vi.waitFor(() => expect(statuses.at(-1)).toBe('reveal'), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 250));
    const dedup = statuses.filter((s, i) => s !== statuses[i - 1]);
    expect(dedup).toEqual(['lobby', 'question_intro', 'answering', 'reveal']);
  });
});

describe('1. replay po restartu hry neprozradí správnou odpověď', () => {
  it('plátno po restartu a znovu rozběhnuté otázce nedostane staré question_closed', async () => {
    await start({}, true);
    const game = await newGame();
    const p = (await http('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    clock.advance(3000);
    await http('POST', `/games/${game.id}/answers`, { token: p.token, body: { answerIndex: 0, questionIndex: 0 } }); // reveal Q1
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'restart' } });
    await http('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    clock.advance(3000); // Q1 znovu v answering

    const screen = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(screen);
    const events: Array<{ type: string; data: Record<string, unknown> }> = [];
    screen.on('event', (e) => events.push(e));
    await vi.waitFor(() => expect(screen.connected).toBe(true));
    await screen.emitWithAck('subscribe', { gameId: game.id, role: 'screen', lastEventSeq: 0 });
    await new Promise((r) => setTimeout(r, 100));
    expect(events.length).toBeGreaterThan(0); // něco se dohrálo (např. join)
    expect(events.some((e) => e.type === 'question_closed')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('correctIndexes');
  });
});

describe('7. smazání souboru z quizzes/', () => {
  it('kvíz zmizí z DB (i při dalším startu), běžící hra přežije s vlastní kopií otázek; API kvíz ze souboru nesmaže', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'anketovac-review-'));
    writeFileSync(join(tmp, 'a.json'), JSON.stringify(quizBody({ slug: 'a-kviz' })));
    writeFileSync(join(tmp, 'b.json'), JSON.stringify(quizBody({ slug: 'b-kviz', title: 'B' })));
    const dbDir = mkdtempSync(join(tmpdir(), 'anketovac-review-db-'));
    const dbPath = join(dbDir, 'x.db');
    try {
      await start({ dbPath, quizzesDir: tmp, watchQuizzes: true });
      const quizzes = (await http('GET', '/quizzes')).json.quizzes as Array<{ id: string; slug: string }>;
      expect(quizzes).toHaveLength(2);
      const a = quizzes.find((q) => q.slug === 'a-kviz')!;
      expect((await http('DELETE', `/quizzes/${a.id}`)).json.error.code).toBe('QUIZ_READONLY');

      const game = (await http<AdminGameState>('POST', '/games', { body: { quizId: a.id, config: { introSec: 3 } } })).json;
      const pl = (await http('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
      await http('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });

      unlinkSync(join(tmp, 'a.json'));
      await vi.waitFor(async () => {
        const now = (await http('GET', '/quizzes')).json.quizzes as Array<{ slug: string }>;
        expect(now.map((q) => q.slug)).toEqual(['b-kviz']);
      }, { timeout: 4000, interval: 100 });

      // běžící hra nespadla a jde dohrát
      clock.advance(3000);
      const answered = await http('POST', `/games/${game.id}/answers`, { token: pl.token, body: { answerIndex: 0, questionIndex: 0 } });
      expect(answered.status).toBe(201);
      const state = (await http<AdminGameState>('GET', `/games/${game.id}`)).json;
      expect(state.status).toBe('reveal');
      expect(state.questionCount).toBe(2);

      // „startovní import“ také zohlední chybějící soubor
      writeFileSync(join(tmp, 'c.json'), JSON.stringify(quizBody({ slug: 'c-kviz', title: 'C' })));
      await vi.waitFor(async () => expect(((await http('GET', '/quizzes')).json.quizzes as unknown[]).length).toBe(2), { timeout: 4000, interval: 100 });
      await app!.close();
      unlinkSync(join(tmp, 'b.json'));
      await start({ dbPath, quizzesDir: tmp });
      const after = (await http('GET', '/quizzes')).json.quizzes as Array<{ slug: string }>;
      expect(after.map((q) => q.slug)).toEqual(['c-kviz']);
      expect((await http('GET', `/games/${game.id}`, { token: null })).status).toBe(200); // hra stále existuje
    } finally {
      rmSync(dbDir, { recursive: true, force: true });
    }
  });
});
