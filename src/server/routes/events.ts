// SSE stream událostí hry pro agenty: GET /api/v1/games/:id/events (admin).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { GameEvent } from '../../shared/types.ts';
import { buildAdminState } from '../engine/views.ts';
import { ApiException, unauthorized } from '../errors.ts';
import { randomToken } from '../ids.ts';
import { createSseWriter } from '../sseWriter.ts';
import { adminHook, bearerToken, isAdminToken } from './auth.ts';
import type { AppContext } from './context.ts';

const HEARTBEAT_MS = 15_000;

export function eventRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const rl = ctx.realtimeLimits;
  let openStreams = 0;

  /** Platný ticket pro stream této hry (prošlé se cestou uklidí). Ticket jde použít víckrát do vypršení (reconnect EventSource). */
  const ticketValidFor = (ticket: string, gameIdOrCode: string): boolean => {
    const now = Date.now();
    for (const [t, v] of ctx.sseTickets) if (v.expiresAt <= now) ctx.sseTickets.delete(t);
    const entry = ctx.sseTickets.get(ticket);
    if (!entry) return false;
    const game = ctx.manager.find(gameIdOrCode);
    return game !== undefined && game.id === entry.gameId;
  };

  /** SSE: Bearer hlavička (doporučeno), krátký `?ticket=` z POST …/events/ticket, nebo `?token=` jen v LAN režimu. */
  const sseAuth = async (req: FastifyRequest): Promise<void> => {
    if (isAdminToken(ctx, bearerToken(req))) return;
    const q = (req.query ?? {}) as Record<string, unknown>;
    const params = (req.params ?? {}) as Record<string, unknown>;
    if (typeof q.ticket === 'string' && typeof params.id === 'string' && ticketValidFor(q.ticket, params.id)) return;
    if (ctx.sseQueryToken && typeof q.token === 'string' && isAdminToken(ctx, q.token)) return;
    throw unauthorized(
      ctx.sseQueryToken
        ? 'SSE chce admin token (Authorization: Bearer <ADMIN_TOKEN>), ?ticket= z POST /games/:id/events/ticket, nebo ?token=.'
        : 'SSE chce admin token v hlavičce (Authorization: Bearer <ADMIN_TOKEN>), nebo krátký ?ticket= z POST /games/:id/events/ticket.',
    );
  };

  r.post(
    '/games/:id/events/ticket',
    {
      onRequest: adminHook(ctx),
      schema: {
        tags: ['Události'],
        summary: 'Krátkodobý ticket pro SSE stream jedné hry (pro EventSource, který neumí hlavičky)',
        description:
          'Vrátí `{ ticket, expiresAt, url }`. Ticket platí jen pro stream této hry a jen krátce (výchozí 60 s, i pro automatické znovupřipojení EventSource v té době). ' +
          'Admin token tak nemusí do URL (logy proxy, historie prohlížeče). Po vypršení si vyžádej nový.',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().min(1) }),
      },
    },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const ticket = randomToken(18);
      const expiresAt = Date.now() + rl.sseTicketTtlMs;
      ctx.sseTickets.set(ticket, { gameId: game.id, expiresAt });
      reply.code(201);
      return { ticket, expiresAt, url: `/api/v1/games/${game.id}/events?ticket=${encodeURIComponent(ticket)}` };
    },
  );

  r.get(
    '/games/:id/events',
    {
      onRequest: sseAuth,
      schema: {
        tags: ['Události'],
        summary: 'SSE stream událostí (admin)',
        description:
          'Události `player_joined`, `player_left`, `state_changed`, `answer_received`, `question_closed`, `leaderboard_updated`, `game_finished`, `announcement`, `reaction`, `sabotage_fired`, `punishment_started`, `punishment_vote`, `punishment_ended`. ' +
          'Každá má `id:` = pořadové číslo; po výpadku pošli `Last-Event-ID` (nebo `?lastEventId=`). Po připojení přijde jednorázově `event: snapshot` s aktuálním stavem. ' +
          'Autorizace: `Authorization: Bearer <ADMIN_TOKEN>`; pro EventSource `?ticket=` z `POST /games/:id/events/ticket`; `?token=` jen v LAN režimu. ' +
          'Strop souběžných streamů (503 `TOO_MANY_STREAMS`); pomalý odběratel, kterému se hromadí neodeslaná data, se odpojí.',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().min(1) }),
        querystring: z.object({ token: z.string().optional(), ticket: z.string().optional(), lastEventId: z.coerce.number().int().min(0).optional() }),
      },
    },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const headerId = req.headers['last-event-id'];
      const lastId = req.query.lastEventId ?? (typeof headerId === 'string' && /^\d+$/.test(headerId) ? Number(headerId) : undefined);

      if (rl.sseMaxStreams > 0 && openStreams >= rl.sseMaxStreams) {
        throw new ApiException(503, 'TOO_MANY_STREAMS', `Otevřených SSE streamů je moc (${rl.sseMaxStreams}). Zavři nepoužívané, nebo použij long-poll /wait.`);
      }
      openStreams++;
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      // Backpressure: respektuje `drain`; pomalý odběratel (fronta nad `sseMaxBufferBytes`) se odpojí.
      let closed = false;
      const write = createSseWriter(raw, rl.sseMaxBufferBytes, () => {
        req.log.warn({ component: 'sse' }, 'Pomalý SSE odběratel — odpojuju.');
        close();
        raw.destroy();
      });

      write('retry: 2000\n\n');
      const send = (event: GameEvent): void => {
        write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      write(`event: snapshot\ndata: ${JSON.stringify(buildAdminState(game))}\n\n`);
      if (lastId !== undefined) for (const e of game.eventsAfter(lastId)) send(e);

      const off = game.onEvent(send);
      const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
      function close(): void {
        if (closed) return;
        closed = true;
        openStreams--;
        clearInterval(heartbeat);
        off();
        ctx.sseClosers.delete(close);
        if (!raw.writableEnded) raw.end();
      }
      ctx.sseClosers.add(close);
      req.raw.on('close', close);
    },
  );

  // --- long-poll pro agenty, kteří nechtějí parsovat SSE (MCP wait_for_state) ---
  r.get(
    '/games/:id/wait',
    {
      onRequest: adminHook(ctx),
      schema: {
        tags: ['Události'],
        summary: 'Počká na změnu stavu (long-poll) a vrátí aktuální stav',
        description:
          'Vrací hned, když podmínka už platí; jinak počká na další událost, která ji splní, nebo na `timeoutSec` (pak `timedOut: true`). ' +
          '`minPlayers` = počkej, až ve hře bude aspoň tolik hráčů (lobby: čekání na příchod hráčů; kombinuje se s `status` jako AND). ' +
          '`status` = čárkou oddělené stavy (např. `reveal,podium`); `sinceSeq` = počkej na událost s jiným (vyšším) `seq`; `sinceSeq` vyšší než aktuální (klient z doby před restartem) se bere jako „změnilo se“ a vrací hned. Bez obojího čeká na jakoukoli další událost.',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().min(1) }),
        querystring: z.object({
          status: z.string().optional(),
          sinceSeq: z.coerce.number().int().min(0).optional(),
          minPlayers: z.coerce.number().int().min(1).max(1000).optional(),
          timeoutSec: z.coerce.number().min(0).max(120).optional(),
        }),
      },
    },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const wanted = req.query.status ? new Set(req.query.status.split(',').map((x) => x.trim()).filter(Boolean)) : null;
      const minPlayers = req.query.minPlayers;
      const since = req.query.sinceSeq ?? (wanted || minPlayers !== undefined ? undefined : game.eventSeq);
      const timeoutMs = (req.query.timeoutSec ?? 30) * 1000;
      const satisfied = (): boolean =>
        (wanted ? wanted.has(game.status) : true) &&
        (minPlayers === undefined || game.playerCount >= minPlayers) &&
        (since === undefined || game.eventSeq !== since);

      if (!satisfied()) {
        await new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer);
            off();
            req.raw.off('close', done);
            resolve();
          };
          const timer = setTimeout(done, timeoutMs);
          const off = game.onEvent(() => {
            if (satisfied()) done();
          });
          req.raw.on('close', done);
        });
      }
      return reply.send({ timedOut: !satisfied(), eventSeq: game.eventSeq, state: buildAdminState(game) });
    },
  );
}
