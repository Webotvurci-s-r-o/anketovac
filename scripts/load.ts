// Zátěžový test proti běžícímu serveru: `npm run load -- [--url http://localhost:3200] [--token T] [--players 100] [--questions 5] [--limit-ms 300]`.
// Vytvoří kvíz a hru, připojí N hráčů (POST /join + socket role player), hráči odpovídají přes REST.
// Měří: žádná ztracená odpověď (přijaté na serveru == odeslané) a latenci přechodu stavu u všech klientů
// (od `at` události state_changed na serveru po přijetí `state` u klienta) — limit p100 300 ms.
import { parseArgs } from 'node:util';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { AnketovacClient } from '../src/mcp/client.ts';
import { resolveConnection } from '../src/mcp/connection.ts';
import type { GameStatus } from '../src/shared/types.ts';

const { values } = parseArgs({
  options: { url: { type: 'string' }, token: { type: 'string' }, players: { type: 'string' }, questions: { type: 'string' }, 'limit-ms': { type: 'string' } },
});
const conn = resolveConnection({ url: values.url, token: values.token });
const PLAYERS = Number(values.players ?? 100);
const QUESTIONS = Number(values.questions ?? 5);
const LIMIT_MS = Number(values['limit-ms'] ?? 300);
const client = new AnketovacClient(conn);

interface Pl {
  token: string;
  socket: Socket;
  sent: number;
  accepted: number;
  rejected: number;
  seen: Map<string, number>; // klíč `status:index` → čas přijetí (Date.now)
  answeredQ: Set<number>;
}

const key = (status: string, q: number): string => `${status}:${q}`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pct = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;

async function main(): Promise<number> {
  await client.health();
  const quiz = await client.createQuiz({
    title: `Zátěžový test ${new Date().toISOString()}`,
    questions: Array.from({ length: QUESTIONS }, (_, i) => ({
      type: 'choice' as const,
      text: `Zátěžová otázka ${i + 1}`,
      answers: [{ text: 'A', correct: true }, { text: 'B' }, { text: 'C' }, { text: 'D' }],
      timeLimitSec: 20,
    })),
  });
  const game = await client.createGame({ quizId: quiz.id, config: { introSec: 1, revealSec: 1, scoreboardSec: 1 } });
  console.log(`Hra ${game.code} (${game.id}), ${PLAYERS} hráčů, ${QUESTIONS} otázek, server ${conn.baseUrl}`);

  // Kapitán: zdroj časů přechodů stavu na serveru.
  const captain = io(conn.baseUrl, { transports: ['websocket'] });
  const serverAt = new Map<string, number>();
  const order: string[] = [];
  captain.on('event', (e: { type: string; at: number; data: { status: GameStatus; questionIndex: number; paused: boolean } }) => {
    if (e.type !== 'state_changed' || e.data.paused) return;
    const k = key(e.data.status, e.data.questionIndex);
    if (!serverAt.has(k)) {
      serverAt.set(k, e.at);
      order.push(k);
    }
  });
  await new Promise<void>((resolve, reject) => {
    captain.on('connect', () => captain.emit('subscribe', { gameId: game.id, role: 'captain', token: conn.token }, (r: { ok: boolean }) => (r.ok ? resolve() : reject(new Error('captain subscribe')))));
    captain.on('connect_error', reject);
  });

  // Připojení hráčů.
  const players: Pl[] = [];
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: PLAYERS }, async (_, i) => {
      const j = await client.join({ code: game.code, name: `Hráč${String(i + 1).padStart(3, '0')}` });
      const socket = io(conn.baseUrl, { transports: ['websocket'], reconnection: false });
      const p: Pl = { token: j.token, socket, sent: 0, accepted: 0, rejected: 0, seen: new Map(), answeredQ: new Set() };
      socket.on('state', (s: { status: GameStatus; questionIndex: number; paused: boolean; question: { answers: unknown[] } | null }) => {
        const k = key(s.status, s.questionIndex);
        if (!s.paused && !p.seen.has(k)) p.seen.set(k, Date.now());
        if (s.status === 'answering' && !s.paused && !p.answeredQ.has(s.questionIndex)) {
          p.answeredQ.add(s.questionIndex);
          p.sent++;
          const idx = Math.floor(Math.random() * (s.question?.answers.length || 4));
          client
            .answer(game.id, p.token, idx, s.questionIndex)
            .then(() => p.accepted++)
            .catch((err: Error) => {
              p.rejected++;
              console.error(`  odpověď zamítnuta: ${err.message}`);
            });
        }
      });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`hráč ${i} se nepřipojil socketem`)), 15000);
        socket.on('connect', () =>
          socket.emit('subscribe', { gameId: game.id, role: 'player', token: j.token }, (r: { ok: boolean }) => {
            clearTimeout(timer);
            if (r.ok) resolve();
            else reject(new Error('player subscribe'));
          }),
        );
        socket.on('connect_error', reject);
      });
      players.push(p);
    }),
  );
  console.log(`Připojeno ${players.length} hráčů za ${Date.now() - t0} ms`);
  await sleep(500);

  // Moderace.
  await client.act(game.id, 'start');
  for (let q = 0; q < QUESTIONS; q++) {
    const w = await client.wait(game.id, { status: ['reveal'], timeoutSec: 60 });
    if (w.timedOut || w.state.questionIndex !== q) throw new Error(`Otázka ${q + 1}: reveal nenastal včas (stav ${w.state.status}/${w.state.questionIndex})`);
    await client.act(game.id, 'next'); // scoreboard
    await client.act(game.id, 'next'); // další otázka nebo podium
  }
  await client.wait(game.id, { status: ['podium'], timeoutSec: 30 });
  await sleep(500);

  // Vyhodnocení.
  const results = (await client.results(game.id)) as { players: Array<{ answers: Array<{ answered: boolean }> }> };
  const serverReceived = results.players.reduce((n, p) => n + p.answers.filter((a) => a.answered).length, 0);
  const sent = players.reduce((n, p) => n + p.sent, 0);
  const accepted = players.reduce((n, p) => n + p.accepted, 0);
  const rejected = players.reduce((n, p) => n + p.rejected, 0);

  const latencies: number[] = [];
  let missing = 0;
  let coalesced = 0;
  const perTransition = new Map<string, number[]>();
  for (const [i, k] of order.entries()) {
    const at = serverAt.get(k)!;
    for (const p of players) {
      let got = p.seen.get(k);
      if (got === undefined) {
        // Přechody blíž než 100 ms se slučují do jednoho snapshotu (rozhodnutí 17): počítá se první pozdější stav, který klient dostal.
        const later = order.slice(i + 1).find((x) => p.seen.has(x));
        if (later === undefined) {
          missing++;
          continue;
        }
        got = p.seen.get(later)!;
        coalesced++;
      }
      const lat = Math.max(0, got - at);
      latencies.push(lat);
      const arr = perTransition.get(k) ?? [];
      arr.push(lat);
      perTransition.set(k, arr);
    }
  }
  latencies.sort((a, b) => a - b);
  const worst = [...perTransition.entries()].map(([k, l]) => ({ k, max: Math.max(...l) })).sort((a, b) => b.max - a.max).slice(0, 3);

  console.log('\n=== Report ===');
  console.log(`Odpovědi: odesláno ${sent}, přijato (HTTP 201) ${accepted}, zamítnuto ${rejected}, zapsáno na serveru ${serverReceived}`);
  console.log(`Přechodů stavu: ${serverAt.size}, měření: ${latencies.length}, sloučených (doručeno až pozdějším stavem): ${coalesced}, nedoručených: ${missing}`);
  console.log(`Latence přechodu (ms): p50 ${pct(latencies, 50)}, p95 ${pct(latencies, 95)}, p99 ${pct(latencies, 99)}, p100 ${pct(latencies, 100)} (limit ${LIMIT_MS})`);
  console.log(`Nejhorší přechody: ${worst.map((w) => `${w.k}=${w.max} ms`).join(', ')}`);

  const failures: string[] = [];
  if (sent !== PLAYERS * QUESTIONS) failures.push(`odesláno ${sent}, čekáno ${PLAYERS * QUESTIONS}`);
  if (accepted !== sent || rejected > 0) failures.push('některá odpověď nebyla přijata');
  if (serverReceived !== sent) failures.push(`server zapsal ${serverReceived} odpovědí, odesláno ${sent}`);
  if (missing) failures.push(`${missing} přechodů nedorazilo ke klientovi`);
  if (pct(latencies, 100) > LIMIT_MS) failures.push(`p100 latence ${pct(latencies, 100)} ms > ${LIMIT_MS} ms`);

  for (const p of players) p.socket.disconnect();
  captain.disconnect();
  await client.deleteGame(game.id).catch(() => {});
  await client.deleteQuiz(quiz.id).catch(() => {});

  if (failures.length) {
    console.log(`\nNESPLNĚNO:\n  - ${failures.join('\n  - ')}`);
    return 1;
  }
  console.log('\nSPLNĚNO: žádná ztracená odpověď, všechny přechody do limitu.');
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`Zátěžový test selhal: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  },
);
