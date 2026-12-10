// REST: health, info, veřejná adresa pro QR kód, stav Cloudflare tunelu, branding.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PublicUrlBodySchema } from '../../shared/schemas.ts';
import { lanAddresses } from '../net.ts';
import { adminHook } from './auth.ts';
import type { AppContext } from './context.ts';
import type { TunnelStatus } from '../tunnel.ts';

const SECURITY = [{ bearerAuth: [] }];

export function systemRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/health', { schema: { tags: ['Systém'], summary: 'Server žije' } }, async () => ({ ok: true, version: ctx.version, uptimeSec: Math.round((Date.now() - ctx.startedAt) / 1000) }));

  const tunnelStatus = (): TunnelStatus =>
    ctx.tunnel?.status() ?? { mode: 'off', state: 'off', url: null, connections: 0, restarts: 0, message: 'Tunel je vypnutý (TUNNEL=off), hra běží jen v místní síti.', since: null, pid: null };

  r.get(
    '/branding',
    { schema: { tags: ['Systém'], summary: 'Vzhled nasazení: název akce, logo, barvy (veřejné)' } },
    async () => ctx.branding,
  );

  r.get(
    '/system/tunnel',
    {
      onRequest: adminHook(ctx),
      schema: {
        tags: ['Systém'],
        summary: 'Stav Cloudflare tunelu (veřejná adresa, spojení, restarty)',
        description:
          'Režim z env `TUNNEL` (quick | named | off). `state`: off, starting, connected, restarting, unavailable (cloudflared chybí), stopped. Token tunelu se nikdy nevrací.',
        security: SECURITY,
      },
    },
    async () => tunnelStatus(),
  );

  function info() {
    const port = ctx.getPort();
    const resolved = ctx.publicUrl.resolve();
    return {
      name: 'Anketovač',
      version: ctx.version,
      node: process.version,
      uptimeSec: Math.round((Date.now() - ctx.startedAt) / 1000),
      port,
      publicUrl: resolved.url,
      publicUrlSource: resolved.source,
      addresses: lanAddresses(port),
      games: ctx.manager
        .list()
        .filter((g) => g.status !== 'finished')
        .map((g) => ctx.manager.summary(g)),
      quizCount: ctx.quizzes.count(),
      quizFileErrors: ctx.quizFiles ? [...ctx.quizFiles.errors.values()] : [],
      tunnel: tunnelStatus(),
      branding: ctx.branding,
    };
  }

  r.get('/info', { onRequest: adminHook(ctx), schema: { tags: ['Systém'], summary: 'LAN adresy, verze, běžící hry, veřejná adresa', security: SECURITY } }, async () => info());

  r.put(
    '/system/public-url',
    {
      onRequest: adminHook(ctx),
      schema: {
        tags: ['Systém'],
        summary: 'Kapitán vybere rozhraní / adresu pro QR kód',
        description:
          'Pořadí priorit: tenhle přepis > env `PUBLIC_URL` > první LAN adresa. Pošli `address` (IP z `GET /info`) nebo `url`; prázdné tělo (nebo `null`) přepis zruší.',
        security: SECURITY,
        body: PublicUrlBodySchema,
      },
    },
    async (req) => {
      const { url, address } = req.body;
      if (url) ctx.publicUrl.set(url);
      else if (address) ctx.publicUrl.set(`http://${address}:${ctx.getPort()}`);
      else ctx.publicUrl.set(null);
      return info();
    },
  );
}
