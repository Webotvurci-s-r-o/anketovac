// REST: kolo štěstí (kasino) a zvraty „Bouře na obzoru!“. Rozhodnutí „Dynamika“ v docs/ROZHODNUTI.md.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CasinoSpinBodySchema, CasinoStartBodySchema, TwistTriggerBodySchema } from '../../shared/schemas.ts';
import { buildAdminState } from '../engine/views.ts';
import { adminHook, bearerToken, requirePlayerOf } from './auth.ts';
import type { AppContext } from './context.ts';

const SECURITY = [{ bearerAuth: [] }];
const GameParams = z.object({ id: z.string().min(1).describe('ID hry (g_…) nebo 6místný kód') });

export const CASINO_RULES =
  'Kolo štěstí: hráč získá roztočení za sérii `config.casinoEveryStreak` (výchozí 5, 10, 15…) správných odpovědí v řadě (`me.casino.spins`). ' +
  'Ve `scoreboard` (po výběru rozkazu) `next` spustí kolo pro nejlépe umístěného hráče s roztočením (`state.casino.phase = waiting`); hráč ťukne „Roztočit“ (`POST /games/:id/casino/spin`), ' +
  'jinak se kolo roztočí samo po `casinoAutoSpinSec` (nebo dalším `next`). Výsledek rozhodne server podle `casinoWeights` (`jackpot`, `coins`, `double_next`, `cannonball`, `shield`, `shark`) ' +
  'a pošle `state.casino.segment` (výseč `CASINO_WHEEL`), klienti jen animují dojezd. Další `next` pokračuje (další kolo, zvrat, trest, otázka). Po poslední otázce se netočí.';

export const TWIST_RULES =
  'Zvrat „Bouře na obzoru!“: ve `scoreboard` po otázce (ne před první ani poslední otázkou, s odstupem `config.twistEvery`) padne se šancí `twistChance` náhodný zvrat z `twistTypes` na PŘÍŠTÍ otázku ' +
  '(`state.twist.phase = announce`, další `next` pokračuje). Zvraty: `gold_rain` (spodní polovina ×`twistGoldMultiplier`), `reverse_helm` (plné body bez ohledu na rychlost), `bottle` (`twistBottleCount` náhodných hráčů dostane dělovou kouli hned), ' +
  '`mutiny` (bez bonusu za sérii a rozkazů), `treasure_map` (+`twistTreasurePoints` za správnou), `lightning` (`twistLightningSec` s, body ×`twistLightningMultiplier`), `fog_all` (odpovědi všem zakryté `twistFogMs`), `ghost` (hráč zmizí z tabulky na plátně, jen vizuálně).';

export function dynamicsRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const onlyAdmin = { onRequest: adminHook(ctx) };
  const limits = ctx.rateLimit;
  const keyByToken = (req: FastifyRequest): string => bearerToken(req) ?? req.ip;

  // --- kasino: hráč ---
  r.post(
    '/games/:id/casino/spin',
    {
      config: limits ? { rateLimit: { ...limits.answers, keyGenerator: keyByToken } } : { rateLimit: false },
      schema: {
        tags: ['Hráč'],
        summary: 'Roztočí kolo štěstí (jen hráč, na kterého kolo čeká)',
        description: `${CASINO_RULES} Chyby (409): \`CASINO_NOT_WAITING\`, \`NOT_CASINO_PLAYER\`, \`GAME_PAUSED\`.`,
        security: SECURITY,
        params: GameParams,
      },
    },
    async (req, reply) => {
      const { game, player } = requirePlayerOf(ctx, req, req.params.id);
      const casino = game.spinCasino(player.id);
      return reply.code(201).send({ casino });
    },
  );

  // --- kasino a zvraty: admin ---
  const adminRoute = <B extends z.ZodType | null>(path: string, tag: string, summary: string, description: string, body: B, run: (game: ReturnType<AppContext['manager']['get']>, body: B extends z.ZodType ? z.infer<B> : undefined) => void): void => {
    r.post(
      path,
      { ...onlyAdmin, schema: { tags: [tag], summary, description, security: SECURITY, params: GameParams, ...(body ? { body } : {}) } },
      async (req) => {
        const game = ctx.manager.get((req.params as { id: string }).id);
        const from = game.status;
        run(game, (req.body ?? {}) as never);
        return { ...buildAdminState(game), transition: { from, to: game.status } };
      },
    );
  };

  adminRoute('/games/:id/casino/start', 'Kasino', 'Spustí kolo štěstí hned (ve scoreboardu; hráč bez roztočení ho dostane zdarma)', `Bez \`playerId\` hráč s čekajícím roztočením, jinak lídr. Chyby (409): \`CASINO_NOT_ALLOWED\`. ${CASINO_RULES}`, CasinoStartBodySchema, (g, b) =>
    g.startCasinoManually(b.playerId),
  );
  adminRoute('/games/:id/casino/admin-spin', 'Kasino', 'Roztočí kolo za hráče (volitelně vynucený výsledek)', `Jen když kolo čeká (\`CASINO_NOT_WAITING\`). ${CASINO_RULES}`, CasinoSpinBodySchema, (g, b) => g.spinCasinoAsAdmin(b.outcome));
  adminRoute('/games/:id/casino/cancel', 'Kasino', 'Zruší kolo štěstí (čekající roztočení se hráči vrátí)', `Chyby (409): \`NO_CASINO\`. ${CASINO_RULES}`, null, (g) => g.cancelCasino());
  adminRoute('/games/:id/twist', 'Zvraty', 'Vyvolá zvrat na příští otázku hned (ve scoreboardu, ne před poslední otázkou)', `Bez \`type\` los z \`config.twistTypes\`. Chyby (409): \`TWIST_NOT_ALLOWED\`. ${TWIST_RULES}`, TwistTriggerBodySchema, (g, b) => {
    g.triggerTwist(b.type);
  });
  adminRoute('/games/:id/twist/cancel', 'Zvraty', 'Zruší oznámený / běžící zvrat', `Chyby (409): \`NO_TWIST\`, \`TWIST_RUNNING\` (během odpovídání otázky, na kterou zvrat platí, zrušit nejde — Bleskové kolo / mlha by změnily limit, okno i bodování rozjeté otázky). ${TWIST_RULES}`, null, (g) => g.cancelTwist());
}
