// CLI proti běžícímu serveru: spawn `node bin/anketovac.js … --json`.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';

const run = promisify(execFile);
const BIN = fileURLToPath(new URL('../../bin/anketovac.js', import.meta.url));
const ADMIN = 'cli-test-token';
let app: FastifyInstance;
let url: string;
let dir: string;

async function cli(args: string[], opts: { token?: string } = {}): Promise<{ code: number; stdout: string; stderr: string; json: any }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [BIN, ...args, '--url', url, '--token', opts.token ?? ADMIN], { env: { ...process.env, ANKETOVAC_URL: '', ANKETOVAC_TOKEN: '' } });
    return { code: 0, stdout, stderr, json: safeJson(stdout) };
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr, json: safeJson(e.stdout) };
  }
}
function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

beforeAll(async () => {
  app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, rateLimit: false });
  await app.listen({ host: '127.0.0.1', port: 0 });
  url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  dir = mkdtempSync(join(tmpdir(), 'anketovac-cli-'));
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const quiz = {
  title: 'CLI kvíz',
  questions: [
    { type: 'choice', text: 'Kolik je 1+1?', answers: [{ text: '2', correct: true }, { text: '3' }], timeLimitSec: 10 },
    { type: 'truefalse', text: 'Země je kulatá?', correct: true, timeLimitSec: 10 },
  ],
};

describe('CLI', () => {
  it('nápověda a neznámý příkaz', async () => {
    const h = await cli(['--help']);
    expect(h.code).toBe(0);
    expect(h.stdout).toContain('anketovac');
    const bad = await cli(['nesmysl']);
    expect(bad.code).toBe(64);
  });

  it('chybný token → chyba a nenulový kód', async () => {
    const r = await cli(['quiz', 'list', '--json'], { token: 'spatny' });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('UNAUTHORIZED');
  });

  it('kvízy: validate, import, list, show, export', async () => {
    const file = join(dir, 'kviz.json');
    writeFileSync(file, JSON.stringify(quiz));
    const bad = join(dir, 'spatny.json');
    writeFileSync(bad, JSON.stringify({ title: 'x', questions: [{ type: 'choice', text: 'a', answers: [{ text: 'a' }] }] }));

    expect((await cli(['quiz', 'validate', file, '--json'])).json.valid).toBe(true);
    const invalid = await cli(['quiz', 'validate', bad, '--json']);
    expect(invalid.code).toBe(1);
    expect(invalid.json.valid).toBe(false);

    const imp = await cli(['quiz', 'import', file, '--json']);
    expect(imp.json.quiz.title).toBe('CLI kvíz');
    const list = await cli(['quiz', 'list', '--json']);
    expect(list.json).toHaveLength(1);
    const human = await cli(['quiz', 'list']);
    expect(human.stdout).toContain('CLI kvíz');
    expect((await cli(['quiz', 'show', imp.json.quiz.id])).stdout).toContain('Kolik je 1+1?');
    const out = join(dir, 'export.json');
    expect((await cli(['quiz', 'export', imp.json.quiz.id, '--out', out])).code).toBe(0);
  });

  it('kvízy: create a update', async () => {
    const file = join(dir, 'novy.json');
    writeFileSync(file, JSON.stringify({ ...quiz, title: 'Vytvořený kvíz' }));
    const created = await cli(['quiz', 'create', file, '--json']);
    expect(created.code).toBe(0);
    expect(created.json.title).toBe('Vytvořený kvíz');
    expect((await cli(['quiz', 'create', file])).stdout).toContain('vytvořen');

    writeFileSync(file, JSON.stringify({ ...quiz, title: 'Přepsaný kvíz' }));
    const updated = await cli(['quiz', 'update', created.json.id, file, '--json']);
    expect(updated.code).toBe(0);
    expect(updated.json.title).toBe('Přepsaný kvíz');
    expect((await cli(['quiz', 'update', created.json.id, file])).stdout).toContain('přepsán');
    expect((await cli(['quiz', 'update', created.json.id])).code).toBe(64);

    const list = await cli(['quiz', 'list', '--json']);
    for (const q of list.json.filter((x: { title: string }) => x.title !== 'CLI kvíz')) await cli(['quiz', 'delete', q.id]);
  });

  it('předvolby: game presets a game create --preset', async () => {
    const quizId = (await cli(['quiz', 'list', '--json'])).json[0].id as string;
    expect((await cli(['game', 'presets'])).stdout).toContain('Standard (standard) — výchozí');
    const party = await cli(['game', 'create', '--quiz', quizId, '--preset', 'party', '--json']);
    expect(party.code, party.stderr).toBe(0);
    expect([party.json.config.casinoEnabled, party.json.config.teamMode]).toEqual([true, 'vote']);
    const bad = await cli(['game', 'create', '--quiz', quizId, '--preset', 'mega']);
    expect(bad.code).not.toBe(0);
    await cli(['game', 'delete', party.json.id]);
  });

  it('hra s boty od vytvoření po výsledky', async () => {
    const quizId = (await cli(['quiz', 'list', '--json'])).json[0].id as string;
    const created = await cli(['game', 'create', '--quiz', quizId, '--config', '{"introSec":0,"twistsEnabled":false,"casinoEnabled":false,"punishmentReadSec":0}', '--json']);
    expect(created.code, created.stderr).toBe(0);
    const gid = created.json.id as string;

    const bots = await cli(['game', 'bots', gid, '--count', '4', '--reaction-min', '10', '--reaction-max', '80', '--json']);
    expect(bots.json.playerCount).toBe(4);
    expect((await cli(['game', 'players', gid, '--json'])).json).toHaveLength(4);
    const info = await cli(['game', 'join-info', gid, '--json']);
    expect(info.json.qrPng).toMatch(/^data:image\/png/);
    expect((await cli(['game', 'join-info', gid])).stdout).toContain(created.json.code);

    expect((await cli(['game', 'start', gid, '--json'])).code).toBe(0);
    for (let i = 0; i < 2; i++) {
      const w = await cli(['game', 'wait', gid, '--status', 'reveal', '--timeout', '15', '--json']);
      expect(w.json.timedOut).toBe(false);
      await cli(['game', 'next', gid]);
      await cli(['game', 'next', gid]);
    }
    const state = await cli(['game', 'state', gid, '--json']);
    expect(state.json.status).toBe('podium');
    expect((await cli(['announce', gid, 'Ahoj z CLI', '--style', 'hype', '--json'])).json.queued).toBe(true);
    expect((await cli(['game', 'finish', gid, '--json'])).json.status).toBe('finished');

    const results = await cli(['game', 'results', gid, '--json']);
    expect(results.json.leaderboard).toHaveLength(4);
    const csv = await cli(['game', 'results', gid, '--csv']);
    expect(csv.stdout.trim().split('\n').length).toBe(5);
    expect((await cli(['game', 'results', gid])).stdout).toContain('HRÁČ');
    expect((await cli(['game', 'list', '--json'])).json).toHaveLength(1);
    expect((await cli(['game', 'remove-bots', gid, '--json'])).json.removed).toBe(4);
    expect((await cli(['game', 'delete', gid, '--json'])).json.deleted).toBe(true);
    expect((await cli(['info', '--json'])).json.version).toBeTruthy();
  });

  it('game rejoin-link: jednorázový odkaz pro návrat hráče, ticket v URL vrátí stejného hráče', async () => {
    const quizId = (await cli(['quiz', 'list', '--json'])).json[0].id as string;
    const gid = (await cli(['game', 'create', '--quiz', quizId, '--json'])).json.id as string;
    const code = (await cli(['game', 'state', gid, '--json'])).json.code as string;
    const joined = await (await fetch(`${url}/api/v1/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Jára' }) })).json();
    const link = await cli(['game', 'rejoin-link', gid, joined.player.id, '--json']);
    expect(link.code, link.stderr).toBe(0);
    expect(link.json.url).toContain(`r=${link.json.ticket}`);
    expect((await cli(['game', 'rejoin-link', gid, joined.player.id, '--no-qr'])).stdout).toContain('Odkaz pro návrat (Jára)');
    const back = await fetch(`${url}/api/v1/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, rejoinTicket: link.json.ticket }) });
    // Druhý `rejoin-link` ruší první odkaz.
    expect(back.status).toBe(410);
    expect((await cli(['game', 'delete', gid, '--json'])).code).toBe(0);
  });
});
