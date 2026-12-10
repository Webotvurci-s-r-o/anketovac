// REST: hráčské operace (join, me, odpovědi, reakce). Token hráče vydává POST /join.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AnswerBodySchema, JoinBodySchema, PatchProfileSchema, ReactionBodySchema } from '../../shared/schemas.ts';
import { buildPlayerState } from '../engine/views.ts';
import { ApiException, conflict, notFound } from '../errors.ts';
import { isLoopbackAddress } from '../net.ts';
import type { GamePlayer } from '../engine/game.ts';
import { bearerToken, playerKicked, playerReplaced, requirePlayer, requirePlayerOf } from './auth.ts';
import type { AppContext } from './context.ts';

const GameParams = z.object({ id: z.string().min(1).describe('ID hry (g_…) nebo 6místný kód') });
const PLAYER_SECURITY = [{ bearerAuth: [] }];

export function playerRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const limits = ctx.rateLimit;
  // Klíč limitu až po ověření: platný token hráče → limit na hráče; cokoli jiného (i vymyšlené tokeny) → na IP.
  const keyByToken = (req: FastifyRequest): string => {
    const token = bearerToken(req);
    return token && ctx.manager.findPlayerByToken(token) ? `p:${token}` : `ip:${req.ip}`;
  };
  const exemptLoopback = (ip: string | undefined): boolean => limits !== false && limits.allowLoopback && isLoopbackAddress(ip);
  /** Časy reakcí na celou hru (klouzavé okno). */
  const reactionTimes = new Map<string, number[]>();

  r.post(
    '/join',
    {
      config: limits
        ? { rateLimit: { ...limits.join, keyGenerator: (req: FastifyRequest) => req.ip, allowList: (req: FastifyRequest) => exemptLoopback(req.ip) } }
        : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Připojí hráče do hry podle kódu a vydá token',
        description:
          'Jméno 2–16 znaků (aspoň 2 viditelná písmena/číslice/emoji), v rámci hry unikátní i po normalizaci (velikost písmen, diakritika, cyrilice/řečtina vs. latinka; při kolizi 409 `NAME_TAKEN` s `suggestion`). Emoji a barva z palety; co chybí, se vygeneruje. ' +
          'Limity proti zaplavení hry: pokusů o join na IP za minutu (429 `RATE_LIMITED`) a strop lidských hráčů z jedné IP v jedné hře (429 `TOO_MANY_PLAYERS_FROM_IP`). ' +
          'S hlavičkou `Authorization: Bearer <token>` stávajícího hráče této hry se vrátí do hry (bez vytvoření nového hráče). ' +
          'Návrat bez tokenu (jiný prohlížeč, smazaná data): 409 `NAME_TAKEN` nese `reclaim: { available, name, emoji, color }`, když jméno patří člověku; ' +
          '`{ code, name, reclaim: true }` ho převezme, jen když je aspoň pár vteřin bez spojení (jinak 409 `PLAYER_ONLINE`), vydá nový token a starý zneplatní (401 `PLAYER_REPLACED`). ' +
          'Návrat podle jména musí povolit server (`REJOIN_BY_NAME`, výchozí jen v LAN); jinak `reclaim.byName: false` a `reclaim: true` → 403 `REJOIN_BY_NAME_DISABLED` (návrat jen s původním tokenem nebo odkazem od Kapitána). ' +
          'Odkaz od Kapitána: `{ code, rejoinTicket }` (jednorázový, jinak 410 `REJOIN_LINK_INVALID`). Návrat se nepočítá do stropu na IP a projde i zamčenou hrou.',
        body: JoinBodySchema,
      },
    },
    async (req, reply) => {
      const game = ctx.manager.findByCode(req.body.code);
      if (!game) throw notFound('GAME_NOT_FOUND', 'Hra s tímhle kódem neexistuje.');

      const rejoined = (p: GamePlayer) =>
        reply.code(200).send({ token: p.token, player: publicProfile(p), game: buildPlayerState(game, p), rejoined: true });

      // 1) Návrat s vlastním tokenem (stejný prohlížeč).
      const token = bearerToken(req);
      const existing = token ? game.playerByToken(token) : undefined;
      if (existing) {
        game.markSeen(existing.id);
        return rejoined(existing);
      }
      if (token && !req.body.name && !req.body.rejoinTicket) {
        if (game.isKickedToken(token)) throw playerKicked();
        if (game.isReplacedToken(token)) throw playerReplaced();
      }

      // 2) Odkaz pro návrat od Kapitána (jednorázový ticket).
      if (req.body.rejoinTicket) return rejoined(game.redeemRejoinTicket(req.body.rejoinTicket, req.ip));

      // 3) Jméno patří hráči, který už ve hře je: návrat bez tokenu jen pro odpojeného člověka, jinak NAME_TAKEN.
      //    Kontroluje se před stropem na IP i před zámkem hry — návrat nikoho nového nepřidává.
      const sameName = req.body.name ? game.playerByName(req.body.name) : undefined;
      if (req.body.reclaim) {
        if (!sameName) throw conflict('PLAYER_NOT_FOUND', 'Hráč s tímhle jménem ve hře není — připoj se jako nový.');
        if (!sameName.isBot) {
          if (!game.rejoinByName) {
            throw new ApiException(
              403,
              'REJOIN_BY_NAME_DISABLED',
              `Návrat jen podle jména je tady kvůli bezpečnosti vypnutý. Požádej Kapitána o odkaz pro návrat (QR) — vrátíš se ke svým bodům.`,
            );
          }
          if (!game.canReclaim(sameName)) {
            throw conflict(
              'PLAYER_ONLINE',
              `${sameName.name} je pořád připojený. Jestli jsi to ty, zavři hru na druhém zařízení a za pár vteřin to zkus znovu — nebo požádej Kapitána o odkaz pro návrat.`,
            );
          }
          return rejoined(game.reissueToken(sameName.id, { ip: req.ip, via: 'name' }));
        }
      }
      if (sameName) {
        throw conflict('NAME_TAKEN', `Jméno „${sameName.name}“ už ve hře někdo má.`, {
          suggestion: game.suggestFreeName(req.body.name as string),
          ...(sameName.isBot
            ? {}
            : { reclaim: { available: game.canReclaim(sameName), byName: game.rejoinByName, name: sameName.name, emoji: sameName.emoji, color: sameName.color } }),
        });
      }

      if (limits && limits.maxPlayersPerIp > 0 && !exemptLoopback(req.ip) && game.countPlayersFromIp(req.ip) >= limits.maxPlayersPerIp) {
        throw new ApiException(429, 'TOO_MANY_PLAYERS_FROM_IP', `Z tvé adresy už ve hře hraje ${limits.maxPlayersPerIp} hráčů, víc jich nepustím.`);
      }
      const player = game.addPlayer({ name: req.body.name, emoji: req.body.emoji, color: req.body.color }, { ip: req.ip });
      return reply.code(201).send({ token: player.token, player: publicProfile(player), game: buildPlayerState(game, player), rejoined: false });
    },
  );

  r.get(
    '/me',
    { schema: { tags: ['Hráč'], summary: 'Kdo jsem a v jakém je hra stavu (ověří token po reloadu)', security: PLAYER_SECURITY } },
    async (req) => {
      const { game, player } = requirePlayer(ctx, req);
      return { player: publicProfile(player), game: buildPlayerState(game, player) };
    },
  );

  r.patch(
    '/me',
    { schema: { tags: ['Hráč'], summary: 'Změna jména / ikonky / barvy (jen v lobby)', security: PLAYER_SECURITY, body: PatchProfileSchema } },
    async (req) => {
      const { game, player } = requirePlayer(ctx, req);
      if (game.status !== 'lobby') {
        throw conflict('PROFILE_LOCKED', 'Profil jde měnit jen v lobby.');
      }
      const updated = game.updatePlayer(player.id, req.body);
      return { player: publicProfile(updated), game: buildPlayerState(game, updated) };
    },
  );

  r.post(
    '/games/:id/answers',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Odpověď na aktuální otázku (jedna na hráče; čas měří server)',
        description:
          'Odpověď se nedá změnit. Před `reveal` se správnost nikomu neposílá. Choice / truefalse: `answerIndex`. ' +
          'Order (seřaď odpovědi): `order` = indexy zobrazených položek (`question.answers[].index`, už zamíchané) v pořadí, jak je hráč seřadil. ' +
          'Chyby: `QUESTION_CLOSED`, `ALREADY_ANSWERED`, `GAME_PAUSED`, `INVALID_ANSWER`, `INVALID_ORDER`, `ORDER_REQUIRED`.',
        security: PLAYER_SECURITY,
        params: GameParams,
        body: AnswerBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const answer = req.body.order ?? (req.body.answerIndex as number);
      const { timeMs, questionIndex } = game.submitAnswer(player.id, answer, req.body.questionIndex);
      return reply.code(201).send({
        accepted: true,
        questionIndex,
        answerIndex: req.body.answerIndex ?? null,
        ...(req.body.order ? { order: req.body.order } : {}),
        timeMs,
      });
    },
  );

  r.post(
    '/games/:id/reactions',
    {
      config: limits ? { rateLimit: { ...limits.reactions, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Emoji reakce v lobby (vylétne na plátně)',
        description: 'Jen emoji z pevné sady (`REACTION_EMOJIS` ve `src/shared/avatars.ts`), jiná hodnota → 400. Limit na token i na celou hru → 429 `RATE_LIMITED`.',
        security: PLAYER_SECURITY,
        params: GameParams,
        body: ReactionBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      if (limits) {
        const now = Date.now();
        const recent = (reactionTimes.get(game.id) ?? []).filter((t) => now - t < limits.reactionsPerGame.windowMs);
        if (recent.length >= limits.reactionsPerGame.max) {
          reactionTimes.set(game.id, recent);
          throw new ApiException(429, 'RATE_LIMITED', 'Příliš mnoho reakcí najednou, zkus to za chvíli.');
        }
        recent.push(now);
        reactionTimes.set(game.id, recent);
      }
      game.react(player.id, req.body.emoji);
      return reply.code(201).send({ sent: true });
    },
  );
}

function publicProfile(p: { id: string; name: string; emoji: string; color: string }): { id: string; name: string; emoji: string; color: string } {
  return { id: p.id, name: p.name, emoji: p.emoji, color: p.color };
}
