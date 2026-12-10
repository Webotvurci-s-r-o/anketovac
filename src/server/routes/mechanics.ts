// REST: sabotáže (dělové koule) a trest pro posledního. Rozhodnutí 91 a 92 v docs/ROZHODNUTI.md.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AdminFireSabotageBodySchema,
  FeaturesBodySchema,
  FireSabotageBodySchema,
  GrantSabotageBodySchema,
  PunishmentVoteBodySchema,
} from '../../shared/schemas.ts';
import { buildAdminState } from '../engine/views.ts';
import { adminHook, bearerToken, requirePlayerOf } from './auth.ts';
import type { AppContext } from './context.ts';

const SECURITY = [{ bearerAuth: [] }];
const GameParams = z.object({ id: z.string().min(1).describe('ID hry (g_…) nebo 6místný kód') });

const SABOTAGE_RULES =
  'Náboj hráč dostane za sérii (`config.sabotageEveryStreak`, výchozí 3, 6, 9… správných v řadě; strop `sabotageMaxCharges`). ' +
  'Střílí se ve stavech `question_intro` a `answering` (na aktuální otázku, jen dokud střelec ani cíl neodpověděli) a v `reveal`, `scoreboard`, `punishment` (na příští otázku). ' +
  'Jeden výstřel na hráče a otázku; jeden cíl nejvýš `sabotageMaxHitsPerTarget` zásahů na otázku (platí pro všechny stejně, i pro lídra). ' +
  'Bez `targetId` se pálí na nejbližšího hráče před střelcem v pořadí, který ještě smí být zasažen (lídr pálí na nejbližšího za sebou). ' +
  'Efekt (`fog` mlha, `shuffle` prohozené pořadí tlačítek, `ink` inkoust) se doručí jen cíli v `me.sabotage.hit`, nikdy neprozradí správnou odpověď. ' +
  'Chyby (409): `SABOTAGE_DISABLED`, `SABOTAGE_NOT_NOW`, `NO_CHARGE`, `ALREADY_FIRED`, `SHOOTER_ANSWERED`, `TARGET_ALREADY_HIT`, `TARGET_ANSWERED`, `NO_TARGET`, `GAME_PAUSED`.';

const PUNISHMENT_RULES =
  'Trest přichází po každé `config.punishmentEvery`-té otázce (výchozí 3), nikdy po poslední: `next` ve `scoreboard` (když `punishmentDue: true`) přepne do stavu `punishment`. ' +
  'Losuje se lidský hráč s nejhorším pořadím mezi lidmi (bot nikdy, při rovnosti los) a úkol z `config.punishmentTasks`. ' +
  'Nejdřív fáze `reading` (úkol se čte `punishmentReadSec` s, velký odpočet; `next` nebo `punishment/start-vote` ji ukončí), pak ' +
  'fáze `voting` (hráči hlasují `yes`/`no` po `punishmentVoteSec`, potrestaný nehlasuje; konec časem, když hlasují všichni, nebo `next`) → fáze `result` (většina `yes` = bonus `punishmentBonus`) → `next` pokračuje další otázkou (nebo podiem).';

export function mechanicsRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const onlyAdmin = { onRequest: adminHook(ctx) };
  const limits = ctx.rateLimit;
  const keyByToken = (req: FastifyRequest): string => bearerToken(req) ?? req.ip;

  // --- sabotáže: hráč ---
  r.post(
    '/games/:id/sabotage',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Vystřelí dělovou kouli na soupeře (spotřebuje náboj)',
        description: SABOTAGE_RULES,
        security: SECURITY,
        params: GameParams,
        body: FireSabotageBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const shot = game.fireSabotage(player.id, { targetId: req.body.targetId });
      return reply.code(201).send({ shot, chargesLeft: game.chargesOf(player.id) });
    },
  );

  // --- sabotáže: admin ---
  r.post(
    '/games/:id/sabotage/fire',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Sabotáže'],
        summary: 'Vystřelí za hráče nebo bota (admin; střelec musí mít náboj)',
        description: SABOTAGE_RULES,
        security: SECURITY,
        params: GameParams,
        body: AdminFireSabotageBodySchema,
      },
    },
    async (req, reply) => {
      const game = ctx.manager.get(req.params.id);
      const shot = game.fireSabotage(req.body.shooterId, { targetId: req.body.targetId, effect: req.body.effect });
      return reply.code(201).send({ shot, chargesLeft: game.chargesOf(req.body.shooterId) });
    },
  );

  r.post(
    '/games/:id/sabotage/grant',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Sabotáže'],
        summary: 'Přidá hráči náboj(e) na sabotáž (strop config.sabotageMaxCharges)',
        security: SECURITY,
        params: GameParams,
        body: GrantSabotageBodySchema,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      const charges = game.grantSabotage(req.body.playerId, req.body.count ?? 1);
      return { playerId: req.body.playerId, charges };
    },
  );

  r.patch(
    '/games/:id/features',
    {
      ...onlyAdmin,
      schema: {
        tags: ['Sabotáže', 'Trest'],
        summary: 'Zapne / vypne mechaniky za běhu hry (sabotáže, trest, kapitánský rozkaz, power-upy, královský výnos, kolo štěstí, zvraty)',
        description: 'Mění jen `config.sabotageEnabled`, `punishmentEnabled`, `ordersEnabled`, `powerupsEnabled`, `kingDecreeEnabled`, `casinoEnabled` a `twistsEnabled`; zbytek konfigurace jde nastavit jen při založení hry (posádky přes POST /games/:id/teams).',
        security: SECURITY,
        params: GameParams,
        body: FeaturesBodySchema,
      },
    },
    async (req) => {
      const game = ctx.manager.get(req.params.id);
      game.setFeatures(req.body);
      const c = game.config;
      return { sabotageEnabled: c.sabotageEnabled, punishmentEnabled: c.punishmentEnabled, ordersEnabled: c.ordersEnabled, powerupsEnabled: c.powerupsEnabled, kingDecreeEnabled: c.kingDecreeEnabled, casinoEnabled: c.casinoEnabled, twistsEnabled: c.twistsEnabled };
    },
  );

  // --- trest: hráč ---
  r.post(
    '/games/:id/punishment/vote',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Hlas o trestu: yes = Splnil ✅, no = Nesplnil ❌ (jeden na hráče)',
        description: `${PUNISHMENT_RULES} Chyby (409): \`PUNISHMENT_VOTE_CLOSED\`, \`PUNISHED_CANNOT_VOTE\`, \`ALREADY_VOTED\`, \`GAME_PAUSED\`.`,
        security: SECURITY,
        params: GameParams,
        body: PunishmentVoteBodySchema,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const tally = game.votePunishment(player.id, req.body.vote);
      return reply.code(201).send({ accepted: true, ...tally });
    },
  );

  // --- trest: admin ---
  const adminAction = (path: string, summary: string, description: string, run: (game: ReturnType<AppContext['manager']['get']>) => void): void => {
    r.post(
      `/games/:id/punishment/${path}`,
      { ...onlyAdmin, schema: { tags: ['Trest'], summary, description: `${description} ${PUNISHMENT_RULES}`, security: SECURITY, params: GameParams } },
      async (req) => {
        const game = ctx.manager.get(req.params.id);
        const from = game.status;
        run(game);
        return { ...buildAdminState(game), transition: { from, to: game.status } };
      },
    );
  };
  adminAction(
    'start',
    'Spustí trest pro posledního hned (ve scoreboardu, i mimo pravidelné kolo)',
    'Jen ve stavu `scoreboard`; potřebuje aspoň jednoho člověka a někoho, kdo bude hlasovat (`NO_PUNISHMENT_CANDIDATE`). Ne během výběru rozkazu ani čekajícího kola štěstí (`INTERLUDE_BUSY`).',
    (g) => g.startPunishmentManually(),
  );
  adminAction('reroll', 'Přelosuje úkol (při čtení nebo hlasování; hlasy se vynulují, čtení začne znovu)', 'Jen ve fázi `reading` nebo `voting`.', (g) => g.rerollPunishment());
  adminAction('start-vote', 'Ukončí čtení úkolu a spustí hlasování', 'Stejné jako akce `next` ve fázi `reading` (`PUNISHMENT_NOT_READING`).', (g) => g.startPunishmentVoting());
  adminAction(
    'skip',
    'Přeskočí trest (bez bonusu) a pokračuje další otázkou; ve scoreboardu zruší trest, který je na řadě',
    'Ve `scoreboard` s `punishmentDue` zruší nadcházející trest; v `punishment` pokračuje rovnou další otázkou / podiem.',
    (g) => g.skipPunishment(),
  );
  adminAction('end-vote', 'Ukončí hlasování a vyhlásí výsledek', 'Stejné jako akce `next` ve fázi `voting`.', (g) => g.endPunishmentVote());
}
