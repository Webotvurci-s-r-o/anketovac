// REST: posádky (hlasování a rozdělení), kapitánský rozkaz, power-upy a královský výnos. Rozhodnutí 103–105.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AdminOrderChooseBodySchema,
  DecreeBodySchema,
  GrantPowerupBodySchema,
  OrderChoiceBodySchema,
  TeamVoteBodySchema,
  TeamsBodySchema,
} from '../../shared/schemas.ts';
import { buildAdminState } from '../engine/views.ts';
import { adminHook, bearerToken, requirePlayerOf } from './auth.ts';
import type { AppContext } from './context.ts';
import { DECREE_RULES, ORDER_RULES, POWERUP_RULES, TEAM_RULES } from '../../shared/crew.ts';

const SECURITY = [{ bearerAuth: [] }];
const GameParams = z.object({ id: z.string().min(1).describe('ID hry (g_…) nebo 6místný kód') });

export function crewRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const onlyAdmin = { onRequest: adminHook(ctx) };
  const limits = ctx.rateLimit;
  const keyByToken = (req: FastifyRequest): string => bearerToken(req) ?? req.ip;

  // --- posádky ---
  r.post(
    '/games/:id/team-vote',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Hlas v lobby: chci hrát v posádkách / každý sám (jde změnit do startu)',
        description: `${TEAM_RULES} Chyby (409): \`TEAM_VOTE_CLOSED\`.`,
        security: SECURITY,
        params: GameParams,
        body: TeamVoteBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const tally = game.voteTeams(player.id, req.body.choice);
      return reply.code(201).send({ accepted: true, choice: req.body.choice, ...tally });
    },
  );

  r.post(
    '/games/:id/teams',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Posádky'],
        summary: 'Přepíše režim posádek / počet posádek / znovu rozdělí (jen v lobby a při pravidlech)',
        description: `${TEAM_RULES} Ve stavu \`rules\` se rozdělení hned přepočítá. Chyby (409): \`TEAMS_LOCKED\`.`,
        security: SECURITY,
        params: GameParams,
        body: TeamsBodySchema,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      game.configureTeams(req.body);
      return { teams: game.teamsInfo(), config: { teamMode: game.config.teamMode, teamCount: game.config.teamCount } };
    },
  );

  // --- kapitánský rozkaz ---
  r.post(
    '/games/:id/order',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Lídr vybere kapitánský rozkaz na příští otázku',
        description: `${ORDER_RULES} Chyby: 409 \`ORDER_NOT_CHOOSING\`, \`NOT_ORDER_CHOOSER\`, \`GAME_PAUSED\`; 400 \`INVALID_ORDER\`.`,
        security: SECURITY,
        params: GameParams,
        body: OrderChoiceBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const order = game.chooseOrder(player.id, req.body.order);
      return reply.code(201).send({ order });
    },
  );

  const orderAction = (path: string, summary: string, description: string, body: typeof AdminOrderChooseBodySchema | null, run: (game: ReturnType<AppContext['manager']['get']>, order?: string) => void): void => {
    r.post(
      `/games/:id/orders/${path}`,
      {
        ...onlyAdmin,
        schema: { tags: ['Kapitánský rozkaz'], summary, description: `${description} ${ORDER_RULES}`, security: SECURITY, params: GameParams, ...(body ? { body } : {}) },
      },
      async (req) => {
        const game = ctx.manager.get(req.params.id);
        const from = game.status;
        run(game, (req.body as { order?: string } | undefined)?.order);
        return { ...buildAdminState(game), transition: { from, to: game.status } };
      },
    );
  };
  orderAction('offer', 'Nabídne lídrovi rozkaz hned (ve scoreboardu, i mimo pravidelné kolo)', 'Jen ve `scoreboard` a ne po poslední otázce (`ORDER_NOT_ALLOWED`); ne během čekajícího kola štěstí (`INTERLUDE_BUSY`).', null, (g) => g.offerOrderManually());
  orderAction('choose', 'Vybere rozkaz za lídra (bez `order` náhodně z nabídky)', 'Jen ve fázi `choosing` (`ORDER_NOT_CHOOSING`).', AdminOrderChooseBodySchema, (g, order) =>
    g.chooseOrderAsAdmin(order as Parameters<typeof g.chooseOrderAsAdmin>[0]),
  );
  orderAction('cancel', 'Zruší nabízený i vybraný rozkaz (na příští otázku nic neplatí)', 'Chyba 409 `NO_ORDER`, když žádný není.', null, (g) => g.cancelOrder());

  // --- power-upy ---
  r.post(
    '/games/:id/powerups/grant',
    {
      ...onlyAdmin,
      schema: { tags: ['Sabotáže'], summary: 'Dá hráči power-up (štít / zrcadlo; nahradí, co držel)', description: POWERUP_RULES, security: SECURITY, params: GameParams, body: GrantPowerupBodySchema },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      return { playerId: req.body.playerId, powerup: game.grantPowerup(req.body.playerId, req.body.type) };
    },
  );

  // --- královský výnos ---
  r.post(
    '/games/:id/decree',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Král moří (vítěz) vybere výnos pro příští hru',
        description: `${DECREE_RULES} Chyby: 409 \`DECREE_NOT_NOW\`, \`NOT_KING\`, \`DECREE_ALREADY_CHOSEN\`; 400 \`INVALID_ORDER\`.`,
        security: SECURITY,
        params: GameParams,
        body: DecreeBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const king = game.chooseDecree(player.id, req.body.decree);
      return reply.code(201).send({ king, pending: ctx.manager.pendingDecree() });
    },
  );

  r.get(
    '/king-decree',
    { ...onlyAdmin, schema: { tags: ['Kapitánský rozkaz'], summary: 'Výnos Krále moří, který čeká na příští hru (nebo null)', description: DECREE_RULES, security: SECURITY } },
    async () => ({ pending: ctx.manager.pendingDecree() }),
  );

  r.delete(
    '/king-decree',
    { ...onlyAdmin, schema: { tags: ['Kapitánský rozkaz'], summary: 'Zahodí čekající výnos (příští hra začne bez něj)', description: DECREE_RULES, security: SECURITY } },
    async () => ({ cleared: ctx.manager.clearDecree() }),
  );
}
