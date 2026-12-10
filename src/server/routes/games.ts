// REST: hry, řízení, hráči, výsledky, hlášení, boti, join-info.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { FixedWindowLimiter } from '../ipLimiter.ts';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ActionBodySchema,
  AnnounceBodySchema,
  BotsBodySchema,
  CreateGameBodySchema,
  KickPlayersBodySchema,
  PatchProfileSchema,
} from '../../shared/schemas.ts';
import { DEFAULT_GAME_PRESET, GAME_PRESETS, presetConfig } from '../../shared/config.ts';
import type { AdminGameState, GameStatus, JoinInfo, PlayerGameState, PublicGameState, RejoinLink } from '../../shared/types.ts';
import type { Game } from '../engine/game.ts';
import { buildAdminPlayers, buildAdminState, buildPlayerState, buildPublicState } from '../engine/views.ts';
import { makeQr } from '../net.ts';
import { buildCsv, buildResults } from '../results.ts';
import { isLoopbackAddress } from '../net.ts';
import { adminHook, bearerToken, invalidPlayerToken, isAdminToken } from './auth.ts';
import type { AppContext } from './context.ts';

const SECURITY = [{ bearerAuth: [] }];
const GameParams = z.object({ id: z.string().min(1).describe('ID hry (g_…) nebo 6místný kód') });
const PlayerParams = GameParams.extend({ pid: z.string().min(1) });

export function gameRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const onlyAdmin = { onRequest: adminHook(ctx) };
  // Veřejné čtení podle krátkého kódu: limit na IP (ověřený hráč má vlastní klíč, admin a povolený loopback výjimku),
  // ať nejde kódy hromadně zkoušet a sledovat cizí akce.
  const limits = ctx.rateLimit;
  // Jedno společné okno pro všechny veřejné lookupy podle kódu (stav, pořadí, join-info).
  const publicReads = limits ? new FixedWindowLimiter(limits.publicRead.max, limits.publicRead.windowMs) : null;
  const publicReadLimit = {
    onRequest: async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (!limits || !publicReads) return;
      const token = bearerToken(req);
      if (isAdminToken(ctx, token) || (limits.allowLoopback && isLoopbackAddress(req.ip))) return;
      const key = token && ctx.manager.findPlayerByToken(token) ? `p:${token}` : `ip:${req.ip}`;
      if (publicReads.hit(key)) return;
      await reply
        .code(429)
        .header('retry-after', String(Math.ceil(publicReads.resetInMs() / 1000)))
        .send({ error: { code: 'RATE_LIMITED', message: 'Příliš mnoho dotazů na hru, zkus to za chvíli.' } });
    },
  };

  /** Stav hry podle toho, kdo se ptá: admin / hráč této hry / veřejnost. */
  function stateFor(game: Game, token: string | null): AdminGameState | PlayerGameState | PublicGameState {
    if (token === null) return buildPublicState(game, 'screen');
    if (isAdminToken(ctx, token)) return buildAdminState(game);
    const player = game.playerByToken(token);
    if (player) {
      game.markSeen(player.id);
      return buildPlayerState(game, player);
    }
    throw invalidPlayerToken(ctx, token);
  }

  // --- předvolby mechanik ---
  r.get(
    '/presets',
    { ...onlyAdmin, schema: { tags: ['Hry'], summary: 'Předvolby mechanik pro zakládání hry (classic, standard, party) a výchozí předvolba', security: SECURITY } },
    async () => ({ default: DEFAULT_GAME_PRESET, presets: Object.values(GAME_PRESETS) }),
  );

  // --- hry ---
  r.get('/games', { ...onlyAdmin, schema: { tags: ['Hry'], summary: 'Seznam her', security: SECURITY } }, async () => {
    return { games: ctx.manager.list().map((g) => ctx.manager.summary(g)) };
  });

  r.post(
    '/games',
    { ...onlyAdmin, schema: { tags: ['Hry'], summary: 'Založí hru z kvízu', security: SECURITY, body: CreateGameBodySchema } },
    async (req, reply) => {
      const quiz = ctx.quizzes.get(req.body.quizId);
      // Pořadí síly: výchozí < kvíz < předvolba < config < autopilot.
      const override = { ...presetConfig(req.body.preset), ...(req.body.config ?? {}), ...(req.body.autopilot !== undefined ? { autopilot: req.body.autopilot } : {}) };
      const game = ctx.manager.create(quiz, override);
      return reply.code(201).send(buildAdminState(game));
    },
  );

  r.get(
    '/games/:id',
    {
      ...publicReadLimit,
      schema: {
        tags: ['Hry'],
        summary: 'Kompletní stav hry (podle tokenu: admin / hráč / veřejný), vždy s `allowedActions`',
        description:
          'Bez tokenu vrací veřejný stav (jako plátno). S admin tokenem navíc `adminQuestion` (se správnou odpovědí). S tokenem hráče navíc `me`.',
        security: [{}, ...SECURITY],
        params: GameParams,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      return stateFor(game, bearerToken(req));
    },
  );

  r.delete('/games/:id', { ...onlyAdmin, schema: { tags: ['Hry'], summary: 'Smaže hru', security: SECURITY, params: GameParams } }, async (req) => {
    const game = ctx.manager.get(req.params.id);
    ctx.manager.delete(game.id);
    return { deleted: true, id: game.id };
  });

  r.post(
    '/games/:id/actions',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Řízení hry'],
        summary: 'Akce: start | next | skip | pause | resume | lock | unlock | finish | restart',
        description:
          'Povolené akce pro aktuální stav vrací `allowedActions` v `GET /games/:id`. Nepovolená akce → 409 `ACTION_NOT_ALLOWED`. ' +
          'Odpověď je nový stav hry a navíc `transition: { action, from, to }` (stav před a po akci). ' +
          '`skip` ukončí aktuální fázi: `question_intro` → `answering` (zkrátí úvod), `answering` → `reveal` (okamžitě ukončí odpovídání!). ' +
          'Pozor: s `introSec: 0` úvod trvá 0 ms a hra přejde do `answering` sama, takže `skip` hned po `start` už ukončí odpovídání.',
        security: SECURITY,
        params: GameParams,
        body: ActionBodySchema,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      const from = game.status;
      game.act(req.body.action);
      return { ...buildAdminState(game), transition: { action: req.body.action, from, to: game.status } };
    },
  );

  // --- hráči ---
  r.get('/games/:id/players', { ...onlyAdmin, schema: { tags: ['Hráči'], summary: 'Seznam hráčů', security: SECURITY, params: GameParams } }, async (req) => {
    const game = ctx.manager.get(req.params.id);
    return { players: buildAdminPlayers(game) };
  });

  r.patch(
    '/games/:id/players/:pid',
    { ...onlyAdmin, schema: { tags: ['Hráči'], summary: 'Přejmenuje hráče / změní ikonku či barvu', security: SECURITY, params: PlayerParams, body: PatchProfileSchema } },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      game.updatePlayer(req.params.pid, req.body);
      return buildAdminPlayers(game).find((p) => p.id === req.params.pid);
    },
  );

  r.delete(
    '/games/:id/players/:pid',
    { ...onlyAdmin, schema: { tags: ['Hráči'], summary: 'Vyhodí hráče z hry', security: SECURITY, params: PlayerParams } },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      game.removePlayer(req.params.pid, { kicked: true });
      game.persist();
      return { removed: true, playerCount: game.playerCount };
    },
  );

  r.post(
    '/games/:id/players/:pid/rejoin-link',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Hráči'],
        summary: 'Odkaz a QR pro návrat hráče do hry (jednorázový)',
        description:
          'Pro hráče, který přišel o připojení (jiný telefon, smazaný prohlížeč, převzetí jménem nejde, protože je „pořád online“). ' +
          'Odkaz `…/?k=<kód>&r=<ticket>` platí 15 minut a jen jednou; nový odkaz ruší předchozí. Po otevření dostane hráč nový token, ' +
          'starý přestane platit (`PLAYER_REPLACED`), body a série zůstanou. Bot → 400 `PLAYER_IS_BOT`, neexistující/vyhozený hráč → 404.',
        security: SECURITY,
        params: PlayerParams,
      },
    },
    async (req, reply): Promise<RejoinLink> => {
      const game = ctx.manager.get(req.params.id);
      const player = game.getPlayer(req.params.pid);
      const { ticket, expiresAt } = game.createRejoinTicket(player.id);
      const { url: publicUrl } = ctx.publicUrl.resolve();
      const url = `${publicUrl}/?k=${game.code}&r=${encodeURIComponent(ticket)}`;
      const qr = await makeQr(url);
      reply.code(201);
      return { playerId: player.id, name: player.name, code: game.code, ticket, url, expiresAt, qrSvg: qr.svg, qrPng: qr.png };
    },
  );

  r.delete(
    '/games/:id/players',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Hráči'],
        summary: 'Hromadně vyhodí hráče z hry',
        description:
          'Tělo `{ "playerIds": string[] }`. Vrací `{ removed }` = počet skutečně vyhozených (neznámá id se přeskočí). ' +
          'Nevratné: hráč zmizí z výsledků a dostane socketovou událost `kicked`; jeho token pak vrací 401 `PLAYER_KICKED`.',
        security: SECURITY,
        params: GameParams,
        body: KickPlayersBodySchema,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      const removed = game.kickPlayers(req.body.playerIds);
      return { removed, playerCount: game.playerCount };
    },
  );

  // --- výsledky ---
  r.get(
    '/games/:id/leaderboard',
    { ...publicReadLimit, schema: { tags: ['Výsledky'], summary: 'Průběžné pořadí (veřejné; mění se až při vyhodnocení otázky)', params: GameParams } },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      return { status: game.status as GameStatus, questionIndex: game.questionIndex, leaderboard: game.leaderboard() };
    },
  );

  r.get(
    '/games/:id/results',
    { ...onlyAdmin, schema: { tags: ['Výsledky'], summary: 'Kompletní výsledky (pořadí, ocenění, otázky, odpovědi hráčů)', security: SECURITY, params: GameParams } },
    async (req) => buildResults(ctx.manager.get(req.params.id)),
  );

  r.get(
    '/games/:id/results.csv',
    { ...onlyAdmin, schema: { tags: ['Výsledky'], summary: 'Výsledky jako CSV (jeden řádek na hráče)', security: SECURITY, params: GameParams } },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="anketovac-${game.code}.csv"`)
        .send(buildCsv(game));
    },
  );

  // --- hlášení, boti ---
  r.post(
    '/games/:id/announce',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Plátno'],
        summary: 'Hlášení z můstku na plátno / mobily (fronta, nepřekrývá otázky)',
        description:
          'Hlášení se nezobrazují ve stavech `question_intro` a `answering`; čekají ve frontě do dalšího `reveal`/`scoreboard`/lobby/podia. ' +
          'Odpověď říká, jestli se zobrazuje hned (`shownNow`), nebo kdy přijde na řadu (`willShow`: `now` | `after_question` | `after_previous`) a na které pozici fronty je.',
        security: SECURITY,
        params: GameParams,
        body: AnnounceBodySchema,
      },
    },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const { id, position } = game.announce(req.body);
      const shownNow = game.isAnnouncementActive(id);
      const willShow = shownNow ? 'now' : game.announcementsAreBlocked ? 'after_question' : 'after_previous';
      return reply.code(201).send({ id, queued: true, shownNow, willShow, position, queueLength: game.announcementQueueLength });
    },
  );

  r.delete(
    '/games/:id/announce',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Plátno'],
        summary: 'Vyprázdní frontu hlášení (včetně právě zobrazeného)',
        security: SECURITY,
        params: GameParams,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      const cleared = game.clearAnnouncements();
      return { cleared, queueLength: game.announcementQueueLength };
    },
  );

  r.post(
    '/games/:id/bots',
    { ...onlyAdmin, schema: { tags: ['Boti'], summary: 'Přidá N simulovaných hráčů', security: SECURITY, params: GameParams, body: BotsBodySchema } },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const { count, ...settings } = req.body;
      const added = game.bots.add(count, settings);
      return reply.code(201).send({
        added: added.map((p) => ({ id: p.id, name: p.name, emoji: p.emoji, color: p.color })),
        playerCount: game.playerCount,
      });
    },
  );

  r.delete(
    '/games/:id/bots',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Boti'],
        summary: 'Odebere všechny boty (nebo posledních `count`)',
        security: SECURITY,
        params: GameParams,
        querystring: z.object({ count: z.coerce.number().int().min(1).optional() }),
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      const removed = game.removeBots(req.query.count);
      return { removed, playerCount: game.playerCount };
    },
  );

  // --- připojení ---
  r.get(
    '/games/:id/join-info',
    {
      ...publicReadLimit,
      schema: {
        tags: ['Hry'],
        summary: 'URL pro připojení, kód a QR kód (SVG string i PNG data URL)',
        params: GameParams,
      },
    },
    async (req): Promise<JoinInfo> => {
      const game = ctx.manager.get(req.params.id);
      const { url: publicUrl } = ctx.publicUrl.resolve();
      const url = `${publicUrl}/?k=${game.code}`;
      const qr = await makeQr(url);
      return { gameId: game.id, code: game.code, url, publicUrl, screenUrl: `${publicUrl}/screen/${game.id}`, qrSvg: qr.svg, qrPng: qr.png };
    },
  );
}
