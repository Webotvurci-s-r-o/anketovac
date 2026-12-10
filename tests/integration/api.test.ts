// REST API: kvízy, chyby, rate limit, hlášení, systém, kvízy ze souborů.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState, PlayerGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'admin-token-xyz';

let app: FastifyInstance;
let clock: ManualClock;
let tmp: string;

async function start(extra: Partial<BuildAppOptions> = {}): Promise<void> {
  clock = createManualClock();
  app = await buildApp({ adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(1), rateLimit: false, ...extra });
}

async function call<T = any>(method: string, url: string, opts: { body?: unknown; token?: string | null; raw?: string } = {}): Promise<{ status: number; json: T; text: string }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await app.inject({
    method: method as 'GET',
    url: `/api/v1${url}`,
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
  return { status: res.statusCode, json, text: res.body };
}

const quizBody = (extra: Record<string, unknown> = {}) => ({
  title: 'Rychlý kvíz',
  questions: [
    { type: 'choice', text: 'Kolik je 1+1?', answers: [{ text: '1' }, { text: '2', correct: true }, { text: '3' }], timeLimitSec: 10 },
    { type: 'truefalse', text: 'Voda je mokrá.', correct: true },
    { type: 'choice', text: 'Káva?', answers: [{ text: 'Ano', correct: true }, { text: 'Ne' }] },
  ],
  ...extra,
});

beforeEach(async () => {
  await start();
});

afterEach(async () => {
  await app.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = '';
});

describe('kvízy', () => {
  it('CRUD, export, duplicate a otázky', async () => {
    const created = await call('POST', '/quizzes', { body: quizBody() });
    expect(created.status).toBe(201);
    const id = created.json.id;
    expect(created.json.slug).toBe('rychly-kviz');
    expect(created.json.questions).toHaveLength(3);
    expect(created.json.defaults).toEqual({ timeLimitSec: 20, pointsMultiplier: 1 });

    expect((await call('GET', '/quizzes')).json.quizzes).toHaveLength(1);
    expect((await call('GET', `/quizzes/${id}`)).json.title).toBe('Rychlý kvíz');
    expect((await call('GET', '/quizzes/rychly-kviz')).json.id).toBe(id); // i podle slugu
    expect((await call('GET', '/quizzes/nope')).json.error.code).toBe('QUIZ_NOT_FOUND');

    const added = await call('POST', `/quizzes/${id}/questions?position=0`, { body: { type: 'truefalse', text: 'První?', correct: false } });
    expect(added.status).toBe(201);
    expect(added.json.questionCount).toBe(4);
    const qid = added.json.question.id;
    expect((await call('GET', `/quizzes/${id}`)).json.questions[0].id).toBe(qid);

    const updated = await call('PUT', `/quizzes/${id}/questions/${qid}`, { body: { type: 'truefalse', text: 'Upravená?', correct: true } });
    expect(updated.json.question).toMatchObject({ id: qid, text: 'Upravená?', correct: true });

    const order = (await call('GET', `/quizzes/${id}`)).json.questions.map((q: { id: string }) => q.id).reverse();
    const reordered = await call('POST', `/quizzes/${id}/questions/reorder`, { body: { order } });
    expect(reordered.json.questions.map((q: { id: string }) => q.id)).toEqual(order);
    expect((await call('POST', `/quizzes/${id}/questions/reorder`, { body: { order: order.slice(1) } })).json.error.code).toBe('INVALID_ORDER');

    expect((await call('DELETE', `/quizzes/${id}/questions/${qid}`)).json.questionCount).toBe(3);
    expect((await call('DELETE', `/quizzes/${id}/questions/${qid}`)).status).toBe(404);

    const exported = await call('GET', `/quizzes/${id}/export`);
    expect(exported.json.title).toBe('Rychlý kvíz');
    expect(JSON.stringify(exported.json)).not.toContain('"id"');
    expect((await call('POST', '/quizzes/validate', { body: exported.json })).json.valid).toBe(true);

    const dup = await call('POST', `/quizzes/${id}/duplicate`, { body: { title: 'Kopie' } });
    expect(dup.status).toBe(201);
    expect(dup.json.title).toBe('Kopie');
    expect(dup.json.id).not.toBe(id);

    const put = await call('PUT', `/quizzes/${id}`, { body: quizBody({ title: 'Přejmenovaný', description: 'Popis' }) });
    expect(put.json).toMatchObject({ title: 'Přejmenovaný', description: 'Popis', slug: 'rychly-kviz' });

    expect((await call('DELETE', `/quizzes/${id}`)).json.deleted).toBe(true);
    expect((await call('GET', `/quizzes/${id}`)).status).toBe(404);
  });

  it('kolize slugu: create vrací 409 s návrhem, import řeší onConflict', async () => {
    await call('POST', '/quizzes', { body: quizBody() });
    const clash = await call('POST', '/quizzes', { body: quizBody({ slug: 'rychly-kviz' }) });
    expect(clash.status).toBe(409);
    expect(clash.json.error).toMatchObject({ code: 'SLUG_TAKEN', suggestion: 'rychly-kviz-2' });

    const renamed = await call('POST', '/quizzes/import', { body: quizBody({ slug: 'rychly-kviz' }) });
    expect(renamed.status).toBe(201);
    expect(renamed.json.quiz.slug).toBe('rychly-kviz-2');

    const replaced = await call('POST', '/quizzes/import?onConflict=replace', { body: quizBody({ slug: 'rychly-kviz', title: 'Nahrazený' }) });
    expect(replaced.status).toBe(200);
    expect(replaced.json).toMatchObject({ replaced: true });
    expect(replaced.json.quiz.title).toBe('Nahrazený');

    expect((await call('POST', '/quizzes/import?onConflict=error', { body: quizBody({ slug: 'rychly-kviz' }) })).status).toBe(409);
  });

  it('validate vždy vrací 200 s čitelnými chybami', async () => {
    const bad = await call('POST', '/quizzes/validate', {
      body: { title: 'x', questions: [{ type: 'choice', text: 'a'.repeat(201), answers: [{ text: 'jen' }] }] },
    });
    expect(bad.status).toBe(200);
    expect(bad.json.valid).toBe(false);
    expect(bad.json.errors.map((e: { path: string }) => e.path)).toEqual(expect.arrayContaining(['questions[0].text', 'questions[0].answers']));
    const notObject = await call('POST', '/quizzes/validate', { body: 'ahoj' });
    expect(notObject.json.valid).toBe(false);
  });

  it('nevalidní vstup → 400 VALIDATION_ERROR česky s cestou; špatný JSON → INVALID_JSON', async () => {
    const res = await call('POST', '/quizzes', { body: { title: 'T', questions: [{ type: 'choice', text: '', answers: [] }] } });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
    expect(res.json.error.message).toContain('questions[0]');
    expect(res.json.error.details.length).toBeGreaterThan(0);
    const broken = await call('POST', '/quizzes', { raw: '{nejson' });
    expect(broken.status).toBe(400);
    expect(broken.json.error.code).toBe('INVALID_JSON');
  });

  it('typ otázky poll (anketa) je odebraný: API vrací 400 s českou zprávou', async () => {
    const body = { title: 'Anketa', questions: [{ type: 'poll', text: 'Káva?', answers: [{ text: 'Ano' }, { text: 'Ne' }] }] };
    const res = await call('POST', '/quizzes', { body });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_ERROR');
    expect(res.json.error.message).toMatch(/anketa.*už není podporovaný/);
    const validated = await call('POST', '/quizzes/validate', { body });
    expect(validated.json.valid).toBe(false);
  });

  it('hra z prázdného kvízu nejde založit (QUIZ_EMPTY), neznámý kvíz je 404', async () => {
    const empty = await call('POST', '/quizzes', { body: { title: 'Prázdný', questions: [] } });
    expect((await call('POST', '/games', { body: { quizId: empty.json.id } })).json.error.code).toBe('QUIZ_EMPTY');
    expect((await call('POST', '/games', { body: { quizId: 'nope' } })).status).toBe(404);
  });

  it('předvolby: GET /presets, výchozí Standard, preset při založení a config nad ním', async () => {
    const list = await call('GET', '/presets');
    expect(list.status).toBe(200);
    expect(list.json.default).toBe('standard');
    expect(list.json.presets.map((p: { id: string }) => p.id)).toEqual(['classic', 'standard', 'party']);
    const quiz = await call('POST', '/quizzes', { body: quizBody() });
    const cfgOf = async (body: Record<string, unknown>) => (await call<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id, ...body } })).json.config;
    const std = await cfgOf({});
    expect([std.sabotageEnabled, std.punishmentEnabled, std.casinoEnabled, std.twistsEnabled, std.ordersEnabled, std.teamMode]).toEqual([true, true, false, false, false, 'solo']);
    const classic = await cfgOf({ preset: 'classic' });
    expect([classic.sabotageEnabled, classic.punishmentEnabled]).toEqual([false, false]);
    const party = await cfgOf({ preset: 'party', config: { twistsEnabled: false } });
    expect([party.casinoEnabled, party.ordersEnabled, party.twistsEnabled, party.teamMode]).toEqual([true, true, false, 'vote']);
    expect((await call('POST', '/games', { body: { quizId: quiz.json.id, preset: 'mega' } })).status).toBe(400);
  });
});

describe('hra: správa hráčů a řízení', () => {
  async function newGame(config: Record<string, unknown> = {}) {
    const quiz = await call('POST', '/quizzes', { body: quizBody() });
    const game = (await call<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id, config: { introSec: 3, ...config } } })).json;
    return game;
  }

  it('vyhození hráče zneplatní jeho token; přejmenování adminem; zamčená hra', async () => {
    const game = await newGame();
    const join = (name: string) => call('POST', '/join', { token: null, body: { code: game.code, name } });
    const a = (await join('Anna')).json;
    const b = (await join('Boris')).json;

    const renamed = await call('PATCH', `/games/${game.id}/players/${a.player.id}`, { body: { name: 'Anička', emoji: '🦈' } });
    expect(renamed.json).toMatchObject({ name: 'Anička', emoji: '🦈' });
    expect((await call('PATCH', `/games/${game.id}/players/${a.player.id}`, { body: { name: 'Boris' } })).json.error.code).toBe('NAME_TAKEN');

    await call('POST', `/games/${game.id}/actions`, { body: { action: 'lock' } });
    const locked = await join('Cyril');
    expect(locked.status).toBe(403);
    expect(locked.json.error.code).toBe('GAME_LOCKED');
    // už přihlášený hráč se do zamčené hry vrací s tokenem
    expect((await call('POST', '/join', { token: b.token, body: { code: game.code } })).json.rejoined).toBe(true);
    await call('POST', `/games/${game.id}/actions`, { body: { action: 'unlock' } });
    expect((await join('Cyril')).status).toBe(201);

    expect((await call('DELETE', `/games/${game.id}/players/${b.player.id}`)).json.removed).toBe(true);
    expect((await call('GET', '/me', { token: b.token })).status).toBe(401);
    expect((await call('GET', `/games/${game.id}`, { token: b.token })).status).toBe(401);
    expect((await call('GET', `/games/${game.id}/players`)).json.players).toHaveLength(2);
  });

  it('odpověď: hráč jiné hry, bez tokenu, špatný index', async () => {
    const g1 = await newGame();
    const g2 = await newGame();
    const p1 = (await call('POST', '/join', { token: null, body: { code: g1.code, name: 'Jedna' } })).json;
    await call('POST', '/join', { token: null, body: { code: g2.code, name: 'Dvě' } });
    expect((await call('POST', `/games/${g1.id}/answers`, { token: null, body: { answerIndex: 0, questionIndex: 0 } })).status).toBe(401);
    expect((await call('POST', `/games/${g2.id}/answers`, { token: p1.token, body: { answerIndex: 0, questionIndex: 0 } })).json.error.code).toBe('WRONG_GAME');
    expect((await call('POST', `/games/${g1.id}/answers`, { token: ADMIN, body: { answerIndex: 0, questionIndex: 0 } })).status).toBe(401); // admin neodpovídá
    await call('POST', `/games/${g1.id}/actions`, { body: { action: 'start' } });
    clock.advance(3000);
    expect((await call('POST', `/games/${g1.id}/answers`, { token: p1.token, body: { answerIndex: 17, questionIndex: 0 } })).json.error.code).toBe('INVALID_ANSWER');
    expect((await call('POST', `/games/${g1.id}/answers`, { token: p1.token, body: { answerIndex: 1, questionIndex: 3 } })).json.error.code).toBe('QUESTION_MISMATCH');
    expect((await call('POST', `/games/${g1.id}/answers`, { token: p1.token, body: { answerIndex: 1, questionIndex: 0 } })).status).toBe(201);
  });

  it('GET /games/:id: veřejný, hráčský a admin pohled; podle kódu i ID; seznam her', async () => {
    const game = await newGame();
    const p = (await call('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    const pub = (await call('GET', `/games/${game.code}`, { token: null })).json;
    expect(pub.id).toBe(game.id);
    expect(pub.me).toBeUndefined();
    expect(pub.adminQuestion).toBeUndefined();
    const mine = (await call<PlayerGameState>('GET', `/games/${game.id}`, { token: p.token })).json;
    expect(mine.me.name).toBe('Anna');
    const admin = (await call<AdminGameState>('GET', `/games/${game.id}`)).json;
    expect(admin.allowedActions).toContain('start');
    expect((await call('GET', '/games')).json.games).toHaveLength(1);
    expect((await call('GET', '/games', { token: null })).status).toBe(401);
    expect((await call('DELETE', `/games/${game.id}`)).json.deleted).toBe(true);
    expect((await call('GET', `/games/${game.id}`, { token: null })).json.error.code).toBe('GAME_NOT_FOUND');
  });

  it('hlášení: limit 140 znaků, fronta, nepřekrývá otázky, cílení na plátno/hráče', async () => {
    const game = await newGame();
    const p = (await call('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } })).json;
    expect((await call('POST', `/games/${game.id}/announce`, { body: { text: 'x'.repeat(141) } })).status).toBe(400);
    const one = await call('POST', `/games/${game.id}/announce`, { body: { text: 'Ahoj posádko!', durationSec: 5, style: 'hype' } });
    expect(one.status).toBe(201);
    expect(one.json.queued).toBe(true);
    await call('POST', `/games/${game.id}/announce`, { body: { text: 'Jen pro mobily', durationSec: 5, target: 'players' } });

    const screen = (await call('GET', `/games/${game.id}`, { token: null })).json;
    expect(screen.announcement).toMatchObject({ text: 'Ahoj posádko!', style: 'hype', target: 'screen' });
    expect((await call<PlayerGameState>('GET', `/games/${game.id}`, { token: p.token })).json.announcement).toBeNull(); // cíl screen

    clock.advance(5000);
    const next = (await call<PlayerGameState>('GET', `/games/${game.id}`, { token: p.token })).json;
    expect(next.announcement?.text).toBe('Jen pro mobily');
    expect((await call('GET', `/games/${game.id}`, { token: null })).json.announcement).toBeNull();

    // během otázky se nezobrazuje, po reveal se vrátí z fronty
    await call('POST', `/games/${game.id}/announce`, { body: { text: 'Počká', durationSec: 5, target: 'all' } });
    await call('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    expect((await call<AdminGameState>('GET', `/games/${game.id}`)).json.announcement).toBeNull();
    clock.advance(3000);
    expect((await call<AdminGameState>('GET', `/games/${game.id}`)).json.announcement).toBeNull();
    clock.advance(10_000);
    const reveal = (await call<AdminGameState>('GET', `/games/${game.id}`)).json;
    expect(reveal.status).toBe('reveal');
    expect(['Jen pro mobily', 'Počká']).toContain(reveal.announcement?.text);
  });

  it('reakce a odpovědi mají vlastní limity; boti odpovídají přes stejnou logiku (isBot)', async () => {
    const game = await newGame({ introSec: 1 });
    const bots = await call('POST', `/games/${game.id}/bots`, { body: { count: 5, accuracy: 1, reactionMinMs: 2000, reactionMaxMs: 2000 } });
    expect(bots.json.added).toHaveLength(5);
    await call('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    clock.advance(1000);
    clock.advance(2000);
    const state = (await call<AdminGameState>('GET', `/games/${game.id}`)).json;
    expect(state.answeredCount).toBe(5);
    expect(state.status).toBe('reveal'); // všichni odpověděli
    expect(state.players.every((p) => p.isBot)).toBe(true);
    const lb = (await call('GET', `/games/${game.id}/leaderboard`, { token: null })).json.leaderboard;
    expect(lb).toHaveLength(5);
    expect(lb.every((e: { points: number; isBot: boolean }) => e.points === 900 && e.isBot)).toBe(true); // 1000 × (1 − 0,5 × 2/10)
  });
});

describe('systém', () => {
  it('health je veřejné, info jen pro admina; OpenAPI a docs', async () => {
    expect((await call('GET', '/health', { token: null })).json.ok).toBe(true);
    expect((await call('GET', '/info', { token: null })).status).toBe(401);
    const info = (await call('GET', '/info')).json;
    expect(info).toMatchObject({ name: 'Anketovač', publicUrlSource: 'auto' });
    expect(Array.isArray(info.addresses)).toBe(true);

    const spec = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(spec.openapi).toMatch(/^3\./);
    for (const path of ['/games/{id}/actions', '/join', '/quizzes/validate', '/games/{id}/announce', '/games/{id}/bots', '/games/{id}/events', '/games/{id}/join-info', '/system/public-url']) {
      expect(spec.paths, path).toHaveProperty([path]);
    }
    expect(spec.components.securitySchemes.bearerAuth).toBeTruthy();
    expect((await app.inject({ method: 'GET', url: '/api/docs/' })).statusCode).toBe(200);

    const unknown = await app.inject({ method: 'GET', url: '/api/v1/nic' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('NOT_FOUND');
  });

  it('veřejná adresa pro QR: přepis adminem > env PUBLIC_URL > automaticky', async () => {
    await app.close();
    await start({ publicUrl: 'http://env.example:3000/' });
    const quiz = await call('POST', '/quizzes', { body: quizBody() });
    const game = (await call<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id } })).json;
    const info1 = (await call('GET', `/games/${game.id}/join-info`, { token: null })).json;
    expect(info1.url).toBe(`http://env.example:3000/?k=${game.code}`);
    const set = await call('PUT', '/system/public-url', { body: { address: '192.168.1.20' } });
    expect(set.json).toMatchObject({ publicUrlSource: 'admin' });
    const info2 = (await call('GET', `/games/${game.id}/join-info`, { token: null })).json;
    expect(info2.url).toBe(`http://192.168.1.20:3000/?k=${game.code}`);
    await call('PUT', '/system/public-url', { body: {} });
    expect((await call('GET', `/games/${game.id}/join-info`, { token: null })).json.url).toBe(`http://env.example:3000/?k=${game.code}`);
    expect((await call('PUT', '/system/public-url', { token: null, body: {} })).status).toBe(401);
  });

  it('rate limit na join: po překročení 429 RATE_LIMITED v jednotném tvaru', async () => {
    await app.close();
    await start({ rateLimit: { join: { max: 3, timeWindow: '1 minute' } } });
    const quiz = await call('POST', '/quizzes', { body: quizBody() });
    const game = (await call<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id } })).json;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await call('POST', '/join', { token: null, body: { code: game.code, name: `Hráč ${i}` } });
      statuses.push(res.status);
      if (res.status === 429) expect(res.json.error.code).toBe('RATE_LIMITED');
    }
    expect(statuses).toEqual([201, 201, 201, 429, 429]);
  });

  it('s povoleným loopbackem unese i 100 hráčů z jedné IP (zátěžový test, E2E)', async () => {
    await app.close();
    await start({ rateLimit: { allowLoopback: true } });
    const quiz = await call('POST', '/quizzes', { body: quizBody() });
    const game = (await call<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id } })).json;
    for (let i = 0; i < 100; i++) {
      const res = await call('POST', '/join', { token: null, body: { code: game.code, name: `Hráč ${i}` } });
      expect(res.status).toBe(201);
    }
  });
});

describe('kvízy jako soubory', () => {
  it('při startu naimportuje quizzes/*.json, chybné soubory hlásí a sleduje změny', async () => {
    await app.close();
    tmp = mkdtempSync(join(tmpdir(), 'anketovac-quizzes-'));
    writeFileSync(join(tmp, 'dobry.json'), JSON.stringify(quizBody({ slug: 'z-disku' })));
    writeFileSync(join(tmp, 'rozbity.json'), '{ tohle není JSON');
    writeFileSync(join(tmp, 'spatny.json'), JSON.stringify({ title: 'Špatný', questions: [{ type: 'choice', text: 'x', answers: [{ text: 'a' }] }] }));
    writeFileSync(join(tmp, 'anketa.json'), JSON.stringify({ title: 'Stará anketa', questions: [{ type: 'poll', text: 'Káva?', answers: [{ text: 'Ano' }, { text: 'Ne' }] }] }));
    writeFileSync(join(tmp, 'poznamky.txt'), 'ignorovat');
    await start({ quizzesDir: tmp, watchQuizzes: true });

    const list = (await call('GET', '/quizzes')).json.quizzes;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slug: 'z-disku', source: 'file', fileName: 'dobry.json', questionCount: 3 });
    const errors = (await call('GET', '/info')).json.quizFileErrors.map((e: { file: string }) => e.file).sort();
    expect(errors).toEqual(['anketa.json', 'rozbity.json', 'spatny.json']);
    const pollError = (await call('GET', '/info')).json.quizFileErrors.find((e: { file: string }) => e.file === 'anketa.json');
    expect(pollError.message).toMatch(/anketa.*už není podporovaný/);

    // soubor je zdroj pravdy → přes API se needituje
    const edit = await call('PUT', `/quizzes/${list[0].id}`, { body: quizBody() });
    expect(edit.status).toBe(409);
    expect(edit.json.error.code).toBe('QUIZ_READONLY');

    // změna souboru se projeví bez restartu; nový soubor se naimportuje
    writeFileSync(join(tmp, 'dobry.json'), JSON.stringify(quizBody({ slug: 'z-disku', title: 'Změněný na disku' })));
    writeFileSync(join(tmp, 'novy.json'), JSON.stringify(quizBody({ slug: 'novy', title: 'Nový' })));
    await vi.waitFor(
      async () => {
        const now = (await call('GET', '/quizzes')).json.quizzes as Array<{ slug: string; title: string }>;
        expect(now.find((q) => q.slug === 'z-disku')?.title).toBe('Změněný na disku');
        expect(now.find((q) => q.slug === 'novy')).toBeTruthy();
      },
      { timeout: 4000, interval: 100 },
    );
    // kvíz zůstal tentýž (ID se při změně souboru nemění)
    expect((await call('GET', '/quizzes')).json.quizzes.filter((q: { slug: string }) => q.slug === 'z-disku')).toHaveLength(1);
  });
});
