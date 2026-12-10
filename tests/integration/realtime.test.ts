// Socket.IO + SSE nad reálně naslouchajícím serverem (hodiny hry jsou ruční, takže test je rychlý).
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { createManualClock } from '../../src/server/engine/clock.ts';
import type { AdminGameState, GameEvent, PlayerGameState, PublicGameState } from '../../src/shared/types.ts';
import { seededRng } from '../helpers.ts';

const ADMIN = 'rt-admin';
const clock = createManualClock();
let app: FastifyInstance;
let base: string;
const sockets: Socket[] = [];

async function api<T = any>(method: string, path: string, opts: { body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: T }> {
  const token = opts.token === undefined ? ADMIN : opts.token;
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  return { status: res.status, json: (await res.json().catch(() => undefined)) as T };
}

function client(): Socket {
  const s = connect(base, { transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(s);
  return s;
}

function collect(socket: Socket) {
  const states: any[] = [];
  const events: GameEvent[] = [];
  socket.on('state', (s) => states.push(s));
  socket.on('event', (e) => events.push(e));
  return { states, events };
}

const until = async (fn: () => boolean, ms = 3000): Promise<void> => {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('Čekání na podmínku vypršelo');
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function subscribe(socket: Socket, payload: Record<string, unknown>): Promise<any> {
  if (!socket.connected) await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket.emitWithAck('subscribe', payload);
}

beforeAll(async () => {
  app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, clock, rng: seededRng(3), rateLimit: false });
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${app.server.address() && typeof app.server.address() === 'object' ? (app.server.address() as { port: number }).port : 0}`;
});

afterAll(async () => {
  for (const s of sockets) s.close();
  await app.close();
});

describe('Socket.IO', () => {
  it('snapshot per role po subscribe i po změně; správná odpověď nikde před reveal; answer_received bez obsahu pro plátno', async () => {
    const quiz = await api('POST', '/quizzes', {
      body: {
        title: 'RT',
        questions: [{ type: 'choice', text: 'Kolik nohou má pavouk?', answers: [{ text: '6' }, { text: '8', correct: true }], timeLimitSec: 10 }],
      },
    });
    const game = (await api<AdminGameState>('POST', '/games', { body: { quizId: quiz.json.id, config: { introSec: 3, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0 } } })).json;
    const join = await api('POST', '/join', { token: null, body: { code: game.code, name: 'Anna' } });
    const joinB = await api('POST', '/join', { token: null, body: { code: game.code, name: 'Boris' } });
    const tokenA = join.json.token as string;

    const screen = client();
    const captain = client();
    const player = client();
    const screenAck = await subscribe(screen, { gameId: game.id, role: 'screen' });
    const captainAck = await subscribe(captain, { gameId: game.id, role: 'captain', token: ADMIN });
    const playerAck = await subscribe(player, { gameId: game.id, role: 'player', token: tokenA });
    expect(screenAck).toMatchObject({ ok: true, role: 'screen' });
    expect(captainAck.ok).toBe(true);
    expect(playerAck).toMatchObject({ ok: true, playerId: join.json.player.id });
    const s = collect(screen);
    const c = collect(captain);
    const p = collect(player);

    // špatné přihlášení
    const bad = client();
    expect(await subscribe(bad, { gameId: game.id, role: 'captain', token: 'nope' })).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
    const bad2 = client();
    expect(await subscribe(bad2, { gameId: 'g_neexistuje', role: 'screen' })).toMatchObject({ ok: false, error: { code: 'GAME_NOT_FOUND' } });

    // presence hráče
    const players = (await api('GET', `/games/${game.id}/players`)).json.players;
    expect(players.find((x: { name: string }) => x.name === 'Anna').connected).toBe(true);
    expect(players.find((x: { name: string }) => x.name === 'Boris').connected).toBe(false);

    // start → plátno, kapitán i hráč dostanou nový snapshot
    await api('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    await until(() => s.states.at(-1)?.status === 'question_intro' && c.states.at(-1)?.status === 'question_intro' && p.states.at(-1)?.status === 'question_intro');
    expect((p.states.at(-1) as PlayerGameState).me.name).toBe('Anna');
    expect((c.states.at(-1) as AdminGameState).adminQuestion).toBeTruthy();
    expect((s.states.at(-1) as PublicGameState & { adminQuestion?: unknown }).adminQuestion).toBeUndefined();

    clock.advance(3000);
    await until(() => s.states.at(-1)?.status === 'answering' && p.states.at(-1)?.status === 'answering');
    // správná odpověď ani v jednom snapshotu pro plátno a hráče
    for (const st of [s.states.at(-1), p.states.at(-1)]) expect(JSON.stringify(st)).not.toMatch(/"correct(Indexes)?"\s*:/);
    expect(JSON.stringify(c.states.at(-1))).toMatch(/"correctIndexes":\[1\]/); // kapitán ji vidí

    // odpověď: událost answer_received bez obsahu pro plátno, s obsahem pro kapitána
    clock.advance(1000);
    expect((await api('POST', `/games/${game.id}/answers`, { token: tokenA, body: { answerIndex: 1, questionIndex: 0 } })).status).toBe(201);
    await until(() => s.events.some((e) => e.type === 'answer_received') && c.events.some((e) => e.type === 'answer_received'));
    const forScreen = s.events.find((e) => e.type === 'answer_received')!;
    const forCaptain = c.events.find((e) => e.type === 'answer_received')!;
    expect(forScreen.data).not.toHaveProperty('answerIndex');
    expect(forScreen.data).toMatchObject({ answeredCount: 1, playerCount: 2 });
    expect(forCaptain.data).toMatchObject({ answerIndex: 1, timeMs: 1000 });
    await until(() => p.states.at(-1)?.me.answered === true);

    // druhý hráč odpoví → reveal; snapshoty nesou správnou odpověď
    expect((await api('POST', `/games/${game.id}/answers`, { token: joinB.json.token, body: { answerIndex: 0, questionIndex: 0 } })).status).toBe(201);
    await until(() => s.states.at(-1)?.status === 'reveal' && p.states.at(-1)?.status === 'reveal');
    expect((s.states.at(-1) as PublicGameState).reveal?.correctIndexes).toEqual([1]);
    expect((p.states.at(-1) as PlayerGameState).me.lastResult).toMatchObject({ correct: true, points: 950 });
    expect(s.events.map((e) => e.type)).toEqual(expect.arrayContaining(['state_changed', 'question_closed', 'leaderboard_updated']));
    // seq roste o 1
    const seqs = c.events.map((e) => e.seq);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]!);

    // hlášení na mobily dostane i hráč jako událost
    await api('POST', `/games/${game.id}/announce`, { body: { text: 'Pozor!', target: 'players', durationSec: 3 } });
    await until(() => p.events.some((e) => e.type === 'announcement') && c.events.some((e) => e.type === 'announcement'));
    expect(s.events.some((e) => e.type === 'announcement')).toBe(false); // plátno ho nechtělo

    // odpojení hráče → connected false
    player.close();
    await until(() => c.states.at(-1)?.players.find((x: { name: string }) => x.name === 'Anna')?.connected === false);
  });

  it('reakce z lobby dorazí na plátno jako událost reaction; reconnect dohraje zmeškané události', async () => {
    const quiz = (await api('GET', '/quizzes')).json.quizzes[0];
    const game = (await api<AdminGameState>('POST', '/games', { body: { quizId: quiz.id } })).json;
    const j = await api('POST', '/join', { token: null, body: { code: game.code, name: 'Cyril' } });
    const screen = client();
    await subscribe(screen, { gameId: game.id, role: 'screen' });
    const s = collect(screen);
    expect((await api('POST', `/games/${game.id}/reactions`, { token: j.json.token, body: { emoji: '🎉' } })).status).toBe(201);
    await until(() => s.events.some((e) => e.type === 'reaction'));
    expect(s.events.find((e) => e.type === 'reaction')!.data).toMatchObject({ emoji: '🎉', name: 'Cyril' });
    const lastSeq = s.events.at(-1)!.seq;
    screen.close();

    await api('POST', `/games/${game.id}/reactions`, { token: j.json.token, body: { emoji: '🔥' } }); // zmeškaná
    const again = client();
    const a = collect(again);
    await subscribe(again, { gameId: game.id, role: 'screen', lastEventSeq: lastSeq });
    await until(() => a.events.some((e) => e.type === 'reaction'));
    expect(a.events[0]!.data).toMatchObject({ emoji: '🔥' });
    expect(a.states.length).toBeGreaterThanOrEqual(0);
  });
});

describe('SSE', () => {
  it('admin stream: snapshot, události, Last-Event-ID; bez tokenu 401', async () => {
    const quiz = (await api('GET', '/quizzes')).json.quizzes[0];
    const game = (await api<AdminGameState>('POST', '/games', { body: { quizId: quiz.id } })).json;
    expect((await fetch(`${base}/api/v1/games/${game.id}/events`)).status).toBe(401);

    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/v1/games/${game.id}/events`, { headers: { authorization: `Bearer ${ADMIN}` }, signal: ctrl.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const read = async (until: (b: string) => boolean): Promise<string> => {
      while (!until(buffer)) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      return buffer;
    };
    await read((b) => b.includes('event: snapshot'));
    await api('POST', '/join', { token: null, body: { code: game.code, name: 'Dana' } });
    await read((b) => b.includes('event: player_joined'));
    const joined = /id: (\d+)\nevent: player_joined\ndata: (.+)\n/.exec(buffer)!;
    const parsed = JSON.parse(joined[2]!) as GameEvent;
    expect(parsed).toMatchObject({ type: 'player_joined', seq: Number(joined[1]) });
    ctrl.abort();

    // po výpadku: Last-Event-ID = 0 → server dohraje vše, co proběhlo
    await api('POST', '/join', { token: null, body: { code: game.code, name: 'Eda' } });
    const ctrl2 = new AbortController();
    const res2 = await fetch(`${base}/api/v1/games/${game.id}/events?token=${ADMIN}`, { headers: { 'last-event-id': String(parsed.seq) }, signal: ctrl2.signal });
    const reader2 = res2.body!.getReader();
    let buf2 = '';
    while (!buf2.includes('Eda')) {
      const { value, done } = await reader2.read();
      if (done) break;
      buf2 += decoder.decode(value, { stream: true });
    }
    expect(buf2).toContain('event: player_joined');
    const replayed = [...buf2.matchAll(/event: player_joined\ndata: (.+)\n/g)].map((m) => (JSON.parse(m[1]!) as GameEvent).data.name);
    expect(replayed).toEqual(['Eda']); // Dana je starší než Last-Event-ID
    ctrl2.abort();
  });
});

describe('long-poll /wait', () => {
  it('vrací hned, když podmínka platí; jinak počká na změnu nebo vyprší timeout', async () => {
    const quiz = (await api('GET', '/quizzes')).json.quizzes[0];
    const game = (await api<AdminGameState>('POST', '/games', { body: { quizId: quiz.id, config: { introSec: 3, twistsEnabled: false, casinoEnabled: false, punishmentReadSec: 0 } } })).json;
    await api('POST', '/join', { token: null, body: { code: game.code, name: 'Wait' } });

    const now = await api('GET', `/games/${game.id}/wait?status=lobby`);
    expect(now.json).toMatchObject({ timedOut: false, state: { status: 'lobby' } });
    const timeout = await api('GET', `/games/${game.id}/wait?status=reveal&timeoutSec=0`);
    expect(timeout.json).toMatchObject({ timedOut: true });
    expect((await api('GET', `/games/${game.id}/wait`, { token: null })).status).toBe(401);

    const pending = api('GET', `/games/${game.id}/wait?status=answering&timeoutSec=10`);
    await new Promise((r) => setTimeout(r, 50));
    await api('POST', `/games/${game.id}/actions`, { body: { action: 'start' } });
    clock.advance(3000);
    const res = await pending;
    expect(res.json).toMatchObject({ timedOut: false, state: { status: 'answering' } });

    // sinceSeq: počká na událost novější než seq
    const seq = res.json.eventSeq as number;
    const next = api('GET', `/games/${game.id}/wait?sinceSeq=${seq}&timeoutSec=10`);
    await new Promise((r) => setTimeout(r, 50));
    await api('POST', `/games/${game.id}/actions`, { body: { action: 'pause' } });
    expect((await next).json.state.paused).toBe(true);
  });
});

