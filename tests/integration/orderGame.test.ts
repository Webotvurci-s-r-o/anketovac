// Celá hra přes REST s order otázkami („Seřaď odpovědi“): boti + člověk, validace, tajnost pořadí, výsledky, OpenAPI.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState, PlayerGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'test-admin-token';
let dir: string;
let app: FastifyInstance;
const clock = createManualClock();

async function call<T = any>(method: 'GET' | 'POST', url: string, opts: { body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: T; text: string }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
  let json = undefined as T;
  try {
    json = res.json() as T;
  } catch {
    // CSV
  }
  return { status: res.statusCode, json, text: res.body };
}

const QUIZ = {
  title: 'Seřazovačka',
  questions: [
    {
      type: 'order',
      text: 'Seřaď od nejstaršího po nejmladší',
      items: [{ text: 'Pyramidy v Gíze' }, { text: 'Koloseum' }, { text: 'Karlův most' }, { text: 'Eiffelova věž' }],
      orderLabels: { first: 'Nejstarší', last: 'Nejmladší' },
      explanation: 'Gíza ~2560 př. n. l., Koloseum 80 n. l., Karlův most 1357, Eiffelovka 1889.',
    },
    { type: 'choice', text: 'Mezihra', answers: [{ text: 'A', correct: true }, { text: 'B' }] },
    { type: 'order', text: 'Seřaď podle velikosti', items: [{ text: 'Myš' }, { text: 'Kočka' }, { text: 'Kůň' }], timeLimitSec: 15 },
  ],
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anketovac-order-'));
  app = await buildApp({ dbPath: join(dir, 'test.db'), adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(11), rateLimit: false });
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('order otázky přes REST', () => {
  it('OpenAPI zná typ order a pole order v odpovědi', async () => {
    const spec = (await call('GET', '/openapi.json', { token: null })).text;
    expect(spec).toContain('"order"');
    expect(spec).toContain('orderLabels');
    expect(spec).toContain('INVALID_ORDER');
  });

  it('celá hra s boty: zamíchané položky, validace, body, statistiky, výsledky', async () => {
    const quiz = await call('POST', '/quizzes', { body: QUIZ });
    expect(quiz.status, JSON.stringify(quiz.json)).toBe(201);
    const game = await call('POST', '/games', { body: { quizId: quiz.json.id, config: { punishmentEnabled: false, sabotageEnabled: false, ordersEnabled: false, rulesEnabled: false, twistsEnabled: false, casinoEnabled: false } } });
    const gameId = game.json.id as string;
    const human = await call('POST', '/join', { token: null, body: { code: game.json.code, name: 'Lenka' } });
    const token = human.json.token as string;
    expect((await call('POST', `/games/${gameId}/bots`, { body: { count: 12, accuracy: 0.5, reactionMinMs: 200, reactionMaxMs: 2000 } })).status).toBe(201);

    expect((await call('POST', `/games/${gameId}/actions`, { body: { action: 'start' } })).status).toBe(200);
    clock.advance(5000);
    const me = (await call<PlayerGameState>('GET', '/me', { token })).json as unknown as { game: PlayerGameState };
    const pq = me.game.question!;
    expect(pq.type).toBe('order');
    expect(pq.timeLimitSec).toBe(30);
    expect(pq.answers.map((a) => a.text)).not.toEqual(QUIZ.questions[0]!.items!.map((i) => i.text));
    expect(JSON.stringify(me)).not.toContain('correctOrder');

    // Špatné tvary odpovědi.
    expect((await call('POST', `/games/${gameId}/answers`, { token, body: { answerIndex: 0, questionIndex: 0 } })).json.error.code).toBe('ORDER_REQUIRED');
    expect((await call('POST', `/games/${gameId}/answers`, { token, body: { order: [0, 0, 1, 2], questionIndex: 0 } })).json.error.code).toBe('INVALID_ORDER');
    expect((await call('POST', `/games/${gameId}/answers`, { token, body: { questionIndex: 0 } })).status).toBe(400);
    expect((await call('POST', `/games/${gameId}/answers`, { token, body: { order: [0, 1, 2, 3], answerIndex: 1, questionIndex: 0 } })).status).toBe(400);

    // Člověk pošle správné pořadí (spočítané z textů — v testu je známe).
    const right = QUIZ.questions[0]!.items!.map((it) => pq.answers.find((a) => a.text === it.text)!.index);
    const ok = await call('POST', `/games/${gameId}/answers`, { token, body: { order: right, questionIndex: 0 } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.order).toEqual(right);

    clock.advance(30_000);
    let admin = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(admin.status).toBe('reveal');
    expect(admin.reveal?.correctOrder).toEqual(right);
    expect(admin.reveal?.orderStats?.exactCount).toBeGreaterThanOrEqual(1);
    expect(admin.reveal?.answeredCount).toBeGreaterThan(5);
    const after = (await call('GET', '/me', { token })).json as { game: PlayerGameState };
    expect(after.game.me.lastResult?.correct).toBe(true);
    expect(after.game.me.lastResult?.correctPositions).toBe(4);

    // Mezihra (choice) a druhá order otázka s vlastním limitem 15 s.
    for (const _ of [1, 2]) {
      await call('POST', `/games/${gameId}/actions`, { body: { action: 'next' } });
      await call('POST', `/games/${gameId}/actions`, { body: { action: 'next' } });
      clock.advance(5000);
      admin = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
      expect(admin.status).toBe('answering');
      clock.advance(admin.question!.timeLimitSec * 1000);
    }
    admin = (await call<AdminGameState>('GET', `/games/${gameId}`)).json;
    expect(admin.question?.timeLimitSec).toBe(15);
    expect(admin.reveal?.orderStats?.itemCount).toBe(3);

    const results = (await call('GET', `/games/${gameId}/results`)).json;
    expect(results.questions[0].orderStats.exactCount).toBeGreaterThanOrEqual(1);
    expect(results.questions[0].answers[0].text).toBe('Pyramidy v Gíze');
    const csv = (await call('GET', `/games/${gameId}/results.csv`)).text;
    expect(csv).toContain('Pyramidy v Gíze › Koloseum › Karlův most › Eiffelova věž');
  });
});
