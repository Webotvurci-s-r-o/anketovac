// Cílový scénář z kap. 7.3 jen přes MCP (Streamable HTTP na /mcp): kvíz o 10 otázkách → hra → boti místo lidí → moderace → výsledky.
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { registerMcp } from '../../src/server/mcpHttp.ts';

const ADMIN = 'mcp-test-token';
let app: FastifyInstance;
let url: URL;
let client: Client;

async function call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; data: T; isError: boolean; content: any[] }> {
  const res = (await client.callTool({ name, arguments: args })) as { content: any[]; isError?: boolean };
  const text = (res.content.find((c) => c.type === 'text')?.text as string) ?? '';
  const jsonStart = text.indexOf('\n\n');
  let data: any;
  try {
    data = jsonStart >= 0 ? JSON.parse(text.slice(jsonStart + 2)) : undefined;
  } catch {
    data = undefined;
  }
  return { text, data, isError: res.isError === true, content: res.content };
}

beforeAll(async () => {
  app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, rateLimit: false, extend: (a, ctx) => registerMcp(a, ctx) });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as { port: number }).port;
  url = new URL(`http://127.0.0.1:${port}/mcp`);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${ADMIN}` } } }));
});

afterAll(async () => {
  await client.close();
  await app.close();
});

function tenQuestions() {
  return Array.from({ length: 10 }, (_, i) => ({
    type: 'choice' as const,
    text: `Otázka číslo ${i + 1} o mořeplavbě?`,
    answers: [{ text: 'Správně', correct: true }, { text: 'Špatně 1' }, { text: 'Špatně 2' }, { text: 'Špatně 3' }],
    timeLimitSec: 20,
    explanation: `Vysvětlení ${i + 1}`,
  }));
}

describe('MCP /mcp', () => {
  it('odmítne požadavek bez tokenu', async () => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    expect(res.status).toBe(401);
  });

  it('nabízí všechny nástroje z kap. 7.3 a paritní doplňky', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of [
      'list_quizzes', 'get_quiz', 'create_quiz', 'update_quiz', 'add_question', 'update_question', 'delete_question', 'validate_quiz', 'delete_quiz',
      'create_game', 'get_game_state', 'control_game', 'wait_for_state', 'list_players', 'kick_player', 'rename_player', 'get_leaderboard', 'get_results',
      'announce', 'add_bots', 'get_join_info', 'remove_bots', 'list_games', 'delete_game', 'import_quiz', 'export_quiz', 'duplicate_quiz', 'reorder_questions',
      'set_public_url', 'get_info', 'fire_sabotage', 'grant_sabotage', 'set_features', 'start_punishment', 'reroll_punishment', 'skip_punishment', 'end_punishment_vote', 'create_rejoin_link',
      'grant_powerup', 'set_teams', 'captain_order', 'king_decree',
    ]) {
      expect(names, n).toContain(n);
    }
    for (const t of tools) expect(t.description, t.name).toBeTruthy();
  });

  it('chybu API vrací jako isError s českou zprávou', async () => {
    const r = await call('get_game_state', { gameId: 'neexistuje' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Chyba /);
  });

  it('validate_quiz ohlásí chyby bez uložení', async () => {
    const r = await call('validate_quiz', { quiz: { title: 'X', questions: [{ type: 'choice', text: 'a', answers: [{ text: 'a' }, { text: 'b' }] }] } });
    expect(r.isError).toBe(false);
    expect(r.data.valid).toBe(false);
    expect(r.data.errors.length).toBeGreaterThan(0);
  });

  it('scénář: kvíz o 10 otázkách → hra → boti → moderace → výsledky', async () => {
    // 1) kvíz jedním voláním
    const created = await call('create_quiz', { title: 'Mořeplavba', description: 'Test přes MCP', questions: tenQuestions() });
    expect(created.isError, created.text).toBe(false);
    expect(created.data.questionCount).toBe(10);
    const quizId = created.data.id as string;

    // 2) hra s krátkými časy
    const game = await call('create_game', { quizId, config: { introSec: 0, revealSec: 1, scoreboardSec: 1, ordersEnabled: false, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0 } });
    expect(game.isError, game.text).toBe(false);
    const gid = game.data.id as string;
    expect(game.data.allowedActions).not.toContain('start'); // bez hráčů se startovat nedá

    // 3) připojení: QR jako obrázek
    const join = await call('get_join_info', { gameId: gid });
    expect(join.content.some((c) => c.type === 'image' && c.mimeType === 'image/png' && c.data.length > 100)).toBe(true);
    expect(join.data.qrPngDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(join.data.url).toContain(game.data.code);

    // 4) místo lidí boti (rychlé reakce)
    const bots = await call('add_bots', { gameId: gid, count: 8, accuracy: 0.8, reactionMinMs: 20, reactionMaxMs: 150 });
    expect(bots.data.playerCount).toBe(8);
    const players = await call('list_players', { gameId: gid });
    expect(players.data).toHaveLength(8);
    expect((await call('get_game_state', { gameId: gid })).data.allowedActions).toContain('start');

    // wait_for_state vrací hned, když podmínka platí; v lobby jen zkrátka vyprší
    const idle = await call('wait_for_state', { gameId: gid, status: ['podium'], timeoutSec: 0.2 });
    expect(idle.data.timedOut).toBe(true);

    // 5) moderace: start a pro každou otázku počkat na reveal, pak next, next
    await call('announce', { gameId: gid, text: 'Vyplouváme, posádko!', style: 'hype' });
    expect((await call('control_game', { gameId: gid, action: 'start' })).isError).toBe(false);
    for (let q = 0; q < 10; q++) {
      const w = await call('wait_for_state', { gameId: gid, status: ['reveal'], timeoutSec: 20 });
      expect(w.data.timedOut, `otázka ${q + 1}`).toBe(false);
      expect(w.data.state.questionIndex).toBe(q);
      expect(w.data.state.allowedActions).toContain('next');
      const last = q === 9;
      // Po poslední otázce rovnou stupně vítězů (finalSkipScoreboard), jinak pořadí a další otázka.
      expect((await call('control_game', { gameId: gid, action: 'next' })).data.status).toBe(last ? 'podium' : 'scoreboard');
      const board = await call('get_leaderboard', { gameId: gid, limit: 3 });
      expect(board.data.leaderboard.length).toBeGreaterThan(0);
      if (!last) expect((await call('control_game', { gameId: gid, action: 'next' })).isError).toBe(false);
    }
    const podium = await call('wait_for_state', { gameId: gid, status: ['podium'], timeoutSec: 5 });
    expect(podium.data.state.status).toBe('podium');
    expect(podium.data.state.podium.stage).toBe('stands');
    expect((await call('control_game', { gameId: gid, action: 'next' })).data.podium.stage).toBe('table');
    // finish z podia hru uzavře hned (bez ocenění na plátně)
    expect((await call('control_game', { gameId: gid, action: 'finish' })).data.status).toBe('finished');

    // 6) výsledky
    const results = await call('get_results', { gameId: gid });
    expect(results.isError).toBe(false);
    expect(results.data.leaderboard ?? results.data.ranking ?? results.data).toBeTruthy();
    expect(JSON.stringify(results.data)).toContain('Otázka číslo 10');
    const csv = await call('get_results', { gameId: gid, format: 'csv' });
    expect(csv.content.at(-1).text.split('\n').length).toBeGreaterThanOrEqual(9);
    const board = await call('get_leaderboard', { gameId: gid });
    expect(board.data.leaderboard).toHaveLength(8);
  });

  it('správa kvízu: add/update/reorder/delete otázky, duplicate, export, delete', async () => {
    const created = await call('create_quiz', { title: 'Editace', questions: tenQuestions().slice(0, 2) });
    const id = created.data.id as string;
    const [q1, q2] = created.data.questionIds as string[];
    const added = await call('add_question', { quizId: id, question: { type: 'truefalse', text: 'Voda je mokrá?', correct: true } });
    expect(added.data.questionCount).toBe(3);
    const upd = await call('update_question', { quizId: id, questionId: q1, question: { type: 'truefalse', text: 'Změněno?', correct: false } });
    expect(upd.isError, upd.text).toBe(false);
    const re = await call('reorder_questions', { quizId: id, order: [added.data.question.id, q2, q1] });
    expect(re.data[0].id).toBe(added.data.question.id);
    expect((await call('delete_question', { quizId: id, questionId: q2 })).data.questionCount).toBe(2);
    const exp = await call('export_quiz', { id });
    expect(exp.data.questions).toHaveLength(2);
    const dup = await call('duplicate_quiz', { id, title: 'Kopie' });
    expect(dup.data.title).toBe('Kopie');
    const imp = await call('import_quiz', { quiz: exp.data });
    expect(imp.isError, imp.text).toBe(false);
    expect((await call('delete_quiz', { id })).isError).toBe(false);
    expect((await call('get_quiz', { id })).isError).toBe(true);
  });

  it('hry: seznam, kick, rename, remove_bots, delete, info', async () => {
    const quiz = await call('create_quiz', { title: 'Hry', questions: tenQuestions().slice(0, 2) });
    const g = await call('create_game', { quizId: quiz.data.id });
    const gid = g.data.id as string;
    await call('add_bots', { gameId: gid, count: 3 });
    const players = (await call('list_players', { gameId: gid })).data as Array<{ id: string }>;
    expect((await call('rename_player', { gameId: gid, playerId: players[0]!.id, name: 'Kapitán Bot' })).data.name).toBe('Kapitán Bot');
    expect((await call('kick_player', { gameId: gid, playerId: players[1]!.id })).data.playerCount).toBe(2);
    expect((await call('remove_bots', { gameId: gid })).data.playerCount).toBe(0);
    expect(((await call('list_games')).data as unknown[]).length).toBeGreaterThan(0);
    expect((await call('get_info')).data.version).toBeTruthy();
    expect((await call('delete_game', { gameId: gid })).isError).toBe(false);
  });

  it('předvolby: list_presets a create_game s preset', async () => {
    const presets = await call('list_presets');
    expect(presets.isError).toBe(false);
    expect(presets.data.default).toBe('standard');
    const quiz = await call('create_quiz', { title: 'Předvolby', questions: tenQuestions().slice(0, 2) });
    const g = await call('create_game', { quizId: quiz.data.id, preset: 'classic' });
    const state = await call('get_game_state', { gameId: g.data.id, brief: false });
    expect([state.data.config.sabotageEnabled, state.data.config.punishmentEnabled]).toEqual([false, false]);
  });
});
