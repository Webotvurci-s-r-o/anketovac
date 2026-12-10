// Socket.IO nad událostmi enginu (docs/ARCHITEKTURA.md, sekce Realtime).
//
// Klient po připojení emitne `subscribe` { gameId, role: 'player'|'screen'|'captain', token?, lastEventSeq? }.
// Server odpoví (ack i událost `subscribed`) a hned pošle `state`; potom posílá:
//   - `state`  — kompletní snapshot uzpůsobený roli, po každé změně (s krátkou propustností, viz níže)
//   - `event`  — { seq, type, data, at } (kapitán všechny; plátno všechny a `announcement` s cílem screen/all; hráči jen `announcement` s cílem players/all)
// Při chybě přijde `subscribe_error` { code, message } (a ack { ok: false, error }).
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import type { GameEvent, GameRole } from '../shared/types.ts';
import type { Game } from './engine/game.ts';
import { buildAdminState, buildPlayerState, buildPublicState, isReplayableToPublic, redactEvent } from './engine/views.ts';
import type { AppContext } from './routes/context.ts';
import { isAdminToken } from './routes/auth.ts';
import { isLoopbackAddress } from './net.ts';

/** Minimální rozestup mezi dvěma snapshoty stejné hry (leading + trailing throttle). */
export const BROADCAST_INTERVAL_MS = 100;

interface SocketData {
  gameId?: string;
  role?: GameRole;
  playerId?: string;
  /** `gameId:role:playerId` posledního úspěšného subscribe a kdy dostal snapshot (throttling opakovaného subscribe). */
  subKey?: string;
  subStateAt?: number;
  /** Hry, pro které už socket dostal dohrání historie (replay jen jednou). */
  replayed?: Set<string>;
}

/** Odhad nevyřízených bajtů spojení: fronta Engine.IO (klient nestíhá / nepolluje) + buffer WebSocketu. */
function pendingBytes(socket: Socket): number {
  const conn = socket.conn as unknown as { writeBuffer?: Array<{ data?: unknown }>; transport?: { socket?: { bufferedAmount?: number } } };
  let bytes = conn.transport?.socket?.bufferedAmount ?? 0;
  for (const p of conn.writeBuffer ?? []) {
    const d = p.data;
    if (typeof d === 'string') bytes += d.length;
    else if (d && typeof (d as { byteLength?: unknown }).byteLength === 'number') bytes += (d as { byteLength: number }).byteLength;
  }
  return bytes;
}

interface Throttle {
  timer: ReturnType<typeof setTimeout> | null;
  pending: boolean;
  /** `transitionKey` naposledy odeslaného snapshotu. */
  lastKey: string;
}

const room = {
  screen: (gameId: string) => `game:${gameId}:screen`,
  captain: (gameId: string) => `game:${gameId}:captain`,
  player: (gameId: string, playerId: string) => `game:${gameId}:player:${playerId}`,
  players: (gameId: string) => `game:${gameId}:players`,
};

export interface Realtime {
  io: Server;
  /** Odešle aktuální stav všem klientům hry hned (mimo throttle). */
  flush(gameId: string): void;
  close(): void;
}

export function attachRealtime(app: FastifyInstance, ctx: AppContext): Realtime {
  const rl = ctx.realtimeLimits;
  const exemptLoopback = (ip: string): boolean => ctx.rateLimit !== false && ctx.rateLimit.allowLoopback && isLoopbackAddress(ip);
  /** Počet otevřených Engine.IO spojení na IP. */
  const perIp = new Map<string, number>();
  const ipOf = (req: { headers: import('node:http').IncomingHttpHeaders; socket?: { remoteAddress?: string } }): string =>
    ctx.clientIp(req.headers, req.socket?.remoteAddress);

  const io = new Server(app.server, {
    path: '/socket.io',
    serveClient: false,
    // Vlastní origin CORS nepotřebuje; cizí jen ze seznamu CORS_ORIGINS (`*` = kdokoli). Autorizace je token v subscribe, ne cookie.
    cors: { origin: ctx.corsOrigins.includes('*') ? true : ctx.corsOrigins },
    // Hráči na slabé Wi-Fi: pingy, ať se odpojení pozná rychle.
    pingInterval: 10_000,
    pingTimeout: 8_000,
    // Klient posílá jen malé `subscribe`; velké zprávy nejsou potřeba (výchozí 1 MB).
    maxHttpBufferSize: rl.socketMaxMessageBytes,
    // Strop spojení celkem a na IP — kontroluje se jen při navázání (handshake bez `sid`), ne u každého pollu.
    allowRequest: (req, callback) => {
      const sid = new URL(req.url ?? '/', 'http://x').searchParams.get('sid');
      if (sid) return callback(null, true);
      if (rl.socketMaxTotal > 0 && io.engine.clientsCount >= rl.socketMaxTotal) return callback('Server je plný, zkus to za chvíli.', false);
      const ip = ipOf(req);
      if (rl.socketMaxPerIp > 0 && !exemptLoopback(ip) && (perIp.get(ip) ?? 0) >= rl.socketMaxPerIp) {
        return callback('Příliš mnoho spojení z tvé adresy.', false);
      }
      callback(null, true);
    },
  });

  io.engine.on('connection', (raw: { request: { headers: import('node:http').IncomingHttpHeaders; socket?: { remoteAddress?: string } }; once: (e: string, f: () => void) => void }) => {
    const ip = ipOf(raw.request);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    raw.once('close', () => {
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n <= 0) perIp.delete(ip);
      else perIp.set(ip, n);
    });
  });

  // Pomalí klienti: když se jim hromadí neodeslaná data (zaseknutý mobil, úmyslně nečtoucí klient), odpojit.
  const slowSweep = setInterval(() => {
    for (const socket of io.sockets.sockets.values()) {
      if (pendingBytes(socket) > rl.socketMaxBufferBytes) {
        app.log.warn({ component: 'realtime' }, 'Pomalý Socket.IO klient — odpojuju.');
        socket.disconnect(true);
      }
    }
  }, 5_000);
  slowSweep.unref?.();

  const throttles = new Map<string, Throttle>();

  function sendStates(game: Game): void {
    const gameId = game.id;
    const hasScreen = (io.sockets.adapter.rooms.get(room.screen(gameId))?.size ?? 0) > 0;
    const hasCaptain = (io.sockets.adapter.rooms.get(room.captain(gameId))?.size ?? 0) > 0;
    const hasPlayers = (io.sockets.adapter.rooms.get(room.players(gameId))?.size ?? 0) > 0;
    if (hasScreen) io.to(room.screen(gameId)).emit('state', buildPublicState(game, 'screen'));
    if (hasCaptain) io.to(room.captain(gameId)).emit('state', buildAdminState(game));
    if (hasPlayers) {
      const base = buildPublicState(game, 'players');
      const board = game.leaderboard();
      for (const player of game.players.values()) {
        if ((io.sockets.adapter.rooms.get(room.player(gameId, player.id))?.size ?? 0) === 0) continue;
        io.to(room.player(gameId, player.id)).emit('state', buildPlayerState(game, player, base, board));
      }
    }
  }

  function scheduleBroadcast(game: Game): void {
    let t = throttles.get(game.id);
    if (!t) throttles.set(game.id, (t = { timer: null, pending: false, lastKey: '' }));
    const state = t;
    const key = game.transitionKey;
    const arm = (): void => {
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = null;
        if (state.pending) {
          state.pending = false;
          const g = ctx.manager.find(game.id);
          if (g) {
            state.lastKey = g.transitionKey;
            sendStates(g);
            arm();
          }
        }
      }, BROADCAST_INTERVAL_MS);
      state.timer.unref?.();
    };
    // Přechod fáze / otázky / pauzy se posílá okamžitě a nikdy se nesluče s předchozím (jinak by rychlé `next` spolklo fázi).
    // Jen průběžné změny (počítadlo odpovědí, příchody hráčů) čekají na konec okna.
    if (state.timer !== null && key === state.lastKey) {
      state.pending = true;
      return;
    }
    state.lastKey = key;
    state.pending = false;
    sendStates(game);
    arm();
  }

  const offChange = ctx.manager.onChange((game) => scheduleBroadcast(game));

  const offEvent = ctx.manager.onEvent((game, event: GameEvent) => {
    const gameId = game.id;
    io.to(room.captain(gameId)).emit('event', event);
    if (event.type === 'player_left' && (event.data as { kicked?: boolean }).kicked) {
      // Vyhozený hráč se to dozví (`kicked`) a pak se jeho sockety odpojí od jmenného prostoru (klient se sám znovu nepřipojí).
      const mine = room.player(gameId, (event.data as { playerId: string }).playerId);
      io.to(mine).emit('kicked', { reason: 'kicked' });
      io.in(mine).disconnectSockets(false);
    }
    if (event.type === 'player_rejoined') {
      // Hráč se vrátil jinde (podle jména / odkazem od Kapitána): staré sockety s neplatným tokenem se dozví proč a odpojí se.
      const mine = room.player(gameId, (event.data as { playerId: string }).playerId);
      io.to(mine).emit('replaced', { reason: 'replaced' });
      io.in(mine).disconnectSockets(false);
    }
    if (event.type === 'announcement') {
      // Hlášení jde jen tam, kam míří (cíl screen | players | all).
      const target = (event.data as { target?: string }).target;
      if (target === 'screen' || target === 'all') io.to(room.screen(gameId)).emit('event', event);
      if (target === 'players' || target === 'all') io.to(room.players(gameId)).emit('event', event);
      return;
    }
    io.to(room.screen(gameId)).emit('event', redactEvent(event));
  });

  function fail(socket: Socket, ack: unknown, code: string, message: string): void {
    const error = { code, message };
    socket.emit('subscribe_error', error);
    if (typeof ack === 'function') (ack as (r: unknown) => void)({ ok: false, error });
  }

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;

    // Limit zpráv na socket (pevné okno 10 s); kdo ho překročí, je odpojený.
    let windowStart = Date.now();
    let messages = 0;
    socket.use((_packet, next) => {
      const now = Date.now();
      if (now - windowStart >= 10_000) {
        windowStart = now;
        messages = 0;
      }
      if (++messages > rl.socketMessagesPer10s) {
        socket.emit('rate_limited', { code: 'RATE_LIMITED', message: 'Příliš mnoho zpráv, spojení končí.' });
        socket.disconnect(true);
        return;
      }
      next();
    });

    socket.on('subscribe', (payload: unknown, ack?: unknown) => {
      const p = (payload ?? {}) as { gameId?: unknown; role?: unknown; token?: unknown; lastEventSeq?: unknown };
      if (typeof p.gameId !== 'string' || (p.role !== 'player' && p.role !== 'screen' && p.role !== 'captain')) {
        return fail(socket, ack, 'VALIDATION_ERROR', 'Pošli { gameId, role: "player" | "screen" | "captain", token? }.');
      }
      const game = ctx.manager.find(p.gameId);
      if (!game) return fail(socket, ack, 'GAME_NOT_FOUND', 'Hra nebyla nalezena.');
      const token = typeof p.token === 'string' ? p.token : null;
      const admin = isAdminToken(ctx, token);
      const role = p.role;

      let player = undefined as ReturnType<Game['playerByToken']>;
      if (role === 'captain' && !admin) return fail(socket, ack, 'UNAUTHORIZED', 'Kapitán potřebuje admin token.');
      if (role === 'player') {
        player = token ? game.playerByToken(token) : undefined;
        if (!player) {
          if (token && game.isKickedToken(token)) return fail(socket, ack, 'PLAYER_KICKED', 'Kapitán tě vyhodil ze hry.');
          if (token && game.isReplacedToken(token)) {
            return fail(socket, ack, 'PLAYER_REPLACED', 'Do hry ses vrátil z jiného zařízení, tady už tvoje připojení neplatí.');
          }
          return fail(socket, ack, 'UNAUTHORIZED', 'Token hráče je neplatný — možná hra skončila.');
        }
      }
      if (role === 'screen' && token !== null && !admin) {
        return fail(socket, ack, 'UNAUTHORIZED', 'Neplatný admin token plátna.');
      }

      const subKey = `${game.id}:${role}:${player?.id ?? ''}:${admin ? 'a' : ''}`;
      const now = Date.now();
      const repeated = data.subKey === subKey && data.gameId === game.id;
      const sendSnapshot = !repeated || now - (data.subStateAt ?? 0) >= rl.resubscribeMinIntervalMs;

      if (!repeated) leave(socket);
      data.subKey = subKey;
      data.gameId = game.id;
      data.role = role;
      if (!repeated) {
        if (role === 'captain') void socket.join(room.captain(game.id));
        else if (role === 'screen') void socket.join(room.screen(game.id));
        else if (player) {
          data.playerId = player.id;
          void socket.join([room.players(game.id), room.player(game.id, player.id)]);
          game.setConnected(player.id, 1);
        }
      } else if (player) {
        game.markSeen(player.id);
      }

      const result = { ok: true, gameId: game.id, role, ...(player ? { playerId: player.id } : {}) };
      socket.emit('subscribed', result);
      if (typeof ack === 'function') (ack as (r: unknown) => void)(result);
      // Opakovaný subscribe téže hry (probuzený mobil ověřuje spojení) dostane ack hned, snapshot nejvýš jednou za interval.
      if (sendSnapshot) {
        data.subStateAt = now;
        socket.emit('state', role === 'captain' ? buildAdminState(game) : role === 'player' && player ? buildPlayerState(game, player) : buildPublicState(game, 'screen'));
      }

      // Dohrání zmeškaných událostí po výpadku (plátno / kapitán) — na jednom socketu pro jednu hru jen jednou.
      const replayed = (data.replayed ??= new Set());
      if (role !== 'player' && typeof p.lastEventSeq === 'number' && !replayed.has(game.id)) {
        replayed.add(game.id);
        for (const e of game.eventsAfter(p.lastEventSeq)) {
          if (role === 'captain') socket.emit('event', e);
          else if (isReplayableToPublic(game, e)) socket.emit('event', redactEvent(e));
        }
      }
    });

    socket.on('disconnect', () => leave(socket));
  });

  function leave(socket: Socket): void {
    const data = socket.data as SocketData;
    if (data.gameId && data.role === 'player' && data.playerId) {
      ctx.manager.find(data.gameId)?.setConnected(data.playerId, -1);
    }
    for (const r of socket.rooms) if (r.startsWith('game:')) void socket.leave(r);
    delete data.gameId;
    delete data.role;
    delete data.playerId;
    delete data.subKey;
    delete data.subStateAt;
  }

  function flush(gameId: string): void {
    const game = ctx.manager.find(gameId);
    if (game) sendStates(game);
  }

  function close(): void {
    clearInterval(slowSweep);
    offChange();
    offEvent();
    for (const t of throttles.values()) if (t.timer !== null) clearTimeout(t.timer);
    throttles.clear();
    io.local.disconnectSockets(true);
    void io.close();
  }

  return { io, flush, close };
}
