// buildApp: složí Fastify (REST + OpenAPI + statika + Socket.IO) nad danou databází. Testovatelné přes inject.
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUI from '@fastify/swagger-ui';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Db } from './db.ts';
import type { Clock } from './engine/clock.ts';
import { GameManager } from './engine/manager.ts';
import { ApiException } from './errors.ts';
import { PublicUrl } from './net.ts';
import { BRAND_LOGO_PATH, brandIndexHtml, DEFAULT_BRANDING, loadLogoFile, publicBranding } from './branding.ts';
import { clientIpFrom, compileTrust, HSTS_VALUE, maskSensitiveUrl, normalizeForwardedHeaders, originOf, securityHeaders } from './security.ts';
import { FixedWindowLimiter } from './ipLimiter.ts';
import { isLoopbackAddress } from './net.ts';
import { bearerToken, isAdminToken } from './routes/auth.ts';
import type { Branding } from './serverConfig.ts';
import type { GameConfigOverride } from '../shared/schemas.ts';
import type { TunnelInfo } from './routes/context.ts';
import { QuizFiles } from './quizFiles.ts';
import { QuizStore } from './quizStore.ts';
import { attachRealtime } from './realtime.ts';
import type { Realtime } from './realtime.ts';
import type { AppContext, RateLimits, RealtimeLimits } from './routes/context.ts';
import { registerApiRoutes } from './routes/index.ts';

z.config(z.locales.cs());

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '..', '..');

export interface BuildAppOptions {
  /** Cesta k SQLite souboru, nebo `:memory:`. Ignoruje se, když je zadané `db`. */
  dbPath?: string;
  db?: Db;
  adminToken: string;
  /** Složka s `*.json` kvízy (výchozí `<repo>/quizzes`); `null` = vypnuto. */
  quizzesDir?: string | null;
  /** Sledovat složku kvízů (fs.watch). Výchozí false (zapíná index.ts). */
  watchQuizzes?: boolean;
  /** Přepis veřejné adresy z prostředí (PUBLIC_URL). */
  publicUrl?: string;
  /** Port pro výpočet adres před `listen` (výchozí 3000). */
  port?: number;
  /** Servírovaný frontend (výchozí `<repo>/dist/web`; statika se zapne jen pokud existuje). */
  distDir?: string;
  clock?: Clock;
  rng?: () => number;
  /** `false` vypne rate limit; jinak se dají přepsat jednotlivé limity. */
  rateLimit?: false | Partial<RateLimits>;
  logger?: FastifyServerOptions['logger'];
  /** Kam hlásit import kvízů ze souborů (výchozí log Fastify). */
  quizLog?: (message: string) => void;
  version?: string;
  /**
   * Hook pro rozšíření (Etapa 3: `/mcp` Streamable HTTP). Volá se po registraci API, před statikou a 404 handlerem.
   * Příklad: `extend: (app, ctx) => registerMcp(app, ctx)`.
   */
  extend?: (app: FastifyInstance, ctx: AppContext) => void | Promise<void>;
  /** Komu věřit X-Forwarded-* / CF-Connecting-IP (viz security.ts `compileTrust`). Výchozí: nikomu. */
  trustProxy?: string[];
  /** Povolené cizí originy pro CORS (`['*']` = kdokoli, výchozí; `[]` = jen vlastní origin). */
  corsOrigins?: string[];
  /** Vlastní vzhled (BRAND_*). */
  branding?: Branding;
  /** Stav Cloudflare tunelu (index.ts); bez něj hlásí API „tunel vypnutý“. */
  tunnel?: TunnelInfo;
  /** Nejvíc rozehraných her naráz (0 = bez stropu). */
  maxActiveGames?: number;
  /** Tvrdý strop hráčů ve hře (0 = bez stropu). */
  maxPlayersPerGame?: number;
  /** Výchozí nastavení her (pod konfigurací kvízu). */
  gameDefaults?: GameConfigOverride;
  /** Logovat IP klienta u požadavků (výchozí ano; produkce ne — osobní údaj). */
  logClientIp?: boolean;
  /** Logovat každý požadavek (incoming/completed). Výchozí ano; produkce jen s LOG_REQUESTS=1. */
  logRequests?: boolean;
  /**
   * Návrat odpojeného hráče jen podle jména (bez tokenu a bez odkazu od Kapitána). Výchozí VYPNUTO (bezpečné);
   * index.ts ho zapíná v LAN režimu (REJOIN_BY_NAME, viz serverConfig.ts).
   */
  rejoinByName?: boolean;
  /** Limity Socket.IO a SSE (přepis výchozích `DEFAULT_REALTIME_LIMITS`). */
  realtimeLimits?: Partial<RealtimeLimits>;
  /** Povolit admin token v `?token=` u SSE (výchozí ano; veřejný režim ne — jen Bearer nebo `?ticket=`). */
  sseQueryToken?: boolean;
  /** Dokončené hry starší než tolik hodin se nedrží v paměti (zůstávají v DB). 0/undefined = bez limitu. */
  finishedGameRetentionHours?: number;
  /** Timeout příjmu celého požadavku (ms, Fastify `requestTimeout`), výchozí 30 s. */
  requestTimeoutMs?: number;
  /** Timeout nečinného spojení (ms, Fastify `connectionTimeout`), výchozí 180 s (long-poll /wait až 120 s). */
  connectionTimeoutMs?: number;
}

export interface AnketovacHandle extends AppContext {
  realtime: Realtime;
}

declare module 'fastify' {
  interface FastifyInstance {
    anketovac: AnketovacHandle;
  }
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  join: { max: 10, timeWindow: '1 minute' },
  answers: { max: 60, timeWindow: '10 seconds' },
  reactions: { max: 30, timeWindow: '10 seconds' },
  reactionsPerGame: { max: 150, windowMs: 10_000 },
  maxPlayersPerIp: 4,
  allowLoopback: false,
  publicRead: { max: 120, windowMs: 60_000 },
  // Štědré: 100 hráčů za jednou NAT (firemní Wi-Fi za tunelem) × ~30 požadavků za minutu.
  httpPerIpPerMinute: 3000,
};

export const DEFAULT_REALTIME_LIMITS: RealtimeLimits = {
  socketMaxPerIp: 300,
  socketMaxTotal: 2000,
  socketMessagesPer10s: 30,
  socketMaxMessageBytes: 64 * 1024,
  socketMaxBufferBytes: 8 * 1024 * 1024,
  resubscribeMinIntervalMs: 1000,
  sseMaxStreams: 50,
  sseMaxBufferBytes: 2 * 1024 * 1024,
  sseTicketTtlMs: 60_000,
};

/** URL pro log bez tajemství (`token`, `ticket`, `r`, … i URL-enkódované). Zachovaný název kvůli testům. */
export function maskTokenInUrl(url: string): string {
  return maskSensitiveUrl(url);
}


/** Limit těla požadavku: globálně malý, velký jen tam, kde se posílají celé kvízy (obrázky jako data URL). */
export const DEFAULT_BODY_LIMIT = 64 * 1024;
export const LARGE_BODY_LIMIT = 8 * 1024 * 1024;

function withMaskedRequestLog(logger: FastifyServerOptions['logger'], logClientIp = true): FastifyServerOptions['logger'] {
  if (!logger) return logger;
  const base = logger === true ? {} : logger;
  if (typeof base !== 'object' || typeof (base as { info?: unknown }).info === 'function') return logger; // hotová instance pino
  const opts = base as { serializers?: Record<string, unknown> };
  return {
    ...opts,
    serializers: {
      ...(opts.serializers ?? {}),
      req: (req: { method?: string; url?: string; headers?: Record<string, unknown>; host?: string; ip?: string; socket?: { remotePort?: number } }) => ({
        method: req.method,
        url: req.url ? maskTokenInUrl(req.url) : req.url,
        host: req.headers?.host ?? req.host,
        // IP hráče je osobní údaj: v produkci (logClientIp=false) do logu nejde.
        ...(logClientIp ? { remoteAddress: req.ip, remotePort: req.socket?.remotePort } : {}),
      }),
    },
  } as FastifyServerOptions['logger'];
}

function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const trust = compileTrust(opts.trustProxy ?? []);
  const app = Fastify({
    logger: withMaskedRequestLog(opts.logger ?? false, opts.logClientIp ?? true),
    bodyLimit: DEFAULT_BODY_LIMIT,
    forceCloseConnections: 'idle',
    // Pomalé odesílání požadavku (slowloris) se utne; odpovědi (SSE, long-poll) to neomezuje.
    requestTimeout: opts.requestTimeoutMs ?? 30_000,
    connectionTimeout: opts.connectionTimeoutMs ?? 180_000,
    disableRequestLogging: opts.logRequests === false,
    ...(trust ? { trustProxy: trust } : {}),
  });
  // Úplně první hook: forwardovací hlavičky jen od důvěryhodné proxy, CF-Connecting-IP → req.ip.
  app.addHook('onRequest', async (req) => {
    normalizeForwardedHeaders(req.raw.headers, req.raw.socket?.remoteAddress, trust);
  });
  const branding = opts.branding ?? DEFAULT_BRANDING;
  const brandingPublic = publicBranding(branding);
  const logo = branding.logoFile ? loadLogoFile(branding.logoFile) : null;
  const logoOrigin = brandingPublic.logoUrl && /^https?:\/\//i.test(brandingPublic.logoUrl) ? originOf(brandingPublic.logoUrl) : null;
  const SECURITY_HEADERS = securityHeaders(logoOrigin ? { extraImgSrc: [logoOrigin] } : {});
  const corsOrigins = opts.corsOrigins ?? ['*'];
  // Velké tělo (až 8 MB) jen pro kvízy a MCP; všude jinde stačí 64 kB.
  app.addHook('onRoute', (route) => {
    if (route.url.startsWith('/api/v1/quizzes') || route.url === '/mcp') route.bodyLimit = LARGE_BODY_LIMIT;
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const db = opts.db ?? new Db(opts.dbPath ?? ':memory:');
  const ownsDb = !opts.db;
  const manager = new GameManager({
    db,
    ...(opts.clock ? { clock: opts.clock } : {}),
    ...(opts.rng ? { rng: opts.rng } : {}),
    ...(opts.maxActiveGames ? { maxActiveGames: opts.maxActiveGames } : {}),
    ...(opts.maxPlayersPerGame ? { maxPlayersPerGame: opts.maxPlayersPerGame } : {}),
    ...(opts.gameDefaults ? { configDefaults: opts.gameDefaults } : {}),
    rejoinByName: opts.rejoinByName ?? false,
    ...(opts.finishedGameRetentionHours ? { finishedRetentionMs: opts.finishedGameRetentionHours * 3_600_000 } : {}),
  });
  const quizzes = new QuizStore(db);
  const quizzesDir = opts.quizzesDir === undefined ? join(REPO_ROOT, 'quizzes') : opts.quizzesDir;
  const quizFiles = quizzesDir
    ? new QuizFiles({ dir: quizzesDir, store: quizzes, log: opts.quizLog ?? ((m) => app.log.info(m)) })
    : null;
  const port = opts.port ?? 3000;
  const getPort = (): number => {
    const addr = app.server.address();
    return addr && typeof addr === 'object' ? (addr as AddressInfo).port : port;
  };

  const ctx: AppContext = {
    db,
    manager,
    quizzes,
    quizFiles,
    adminToken: opts.adminToken,
    publicUrl: new PublicUrl(db, getPort, opts.publicUrl, opts.tunnel ? () => opts.tunnel?.activeUrl() ?? null : undefined),
    getPort,
    version: opts.version ?? '0.1.0',
    startedAt: Date.now(),
    rateLimit: opts.rateLimit === false ? false : { ...DEFAULT_RATE_LIMITS, ...definedOnly(opts.rateLimit ?? {}) },
    sseClosers: new Set(),
    corsOrigins,
    branding: brandingPublic,
    ...(opts.tunnel ? { tunnel: opts.tunnel } : {}),
    realtimeLimits: { ...DEFAULT_REALTIME_LIMITS, ...definedOnly(opts.realtimeLimits ?? {}) },
    sseQueryToken: opts.sseQueryToken ?? true,
    sseTickets: new Map(),
    clientIp: (headers, remoteAddress) => clientIpFrom(headers, remoteAddress, trust),
  };

  // --- globální strop požadavků na skutečnou IP (před autentizací; ověřený admin token a povolený loopback jsou výjimka) ---
  const limits = ctx.rateLimit;
  if (limits && limits.httpPerIpPerMinute > 0) {
    const perIp = new FixedWindowLimiter(limits.httpPerIpPerMinute, 60_000);
    app.addHook('onRequest', async (req, reply) => {
      const path = req.url;
      if (!path.startsWith('/api/') && !path.startsWith('/mcp')) return;
      if (limits.allowLoopback && isLoopbackAddress(req.ip)) return;
      if (isAdminToken(ctx, bearerToken(req))) return;
      if (perIp.hit(req.ip)) return;
      return reply
        .code(429)
        .header('retry-after', String(Math.ceil(perIp.resetInMs() / 1000)))
        .send({ error: { code: 'RATE_LIMITED', message: 'Příliš mnoho požadavků z tvé adresy, zkus to za chvíli.' } });
    });
  }

  // --- bezpečnostní hlavičky na všech odpovědích (i SSE a MCP, které si odpověď řídí samy) ---
  app.addHook('onRequest', async (req, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.raw.setHeader(name, value);
    // HSTS jen na HTTPS (za tunelem: X-Forwarded-Proto od důvěryhodné proxy); přes http v LAN by nedávalo smysl.
    if (req.protocol === 'https') reply.raw.setHeader('strict-transport-security', HSTS_VALUE);
  });

  // --- CORS pro API (autentizace je přes Bearer, ne cookies). Vlastní origin CORS nepotřebuje. ---
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : null;
    if (corsOrigins.includes('*')) reply.header('access-control-allow-origin', '*');
    else if (origin && corsOrigins.includes(origin)) reply.header('access-control-allow-origin', origin).header('vary', 'Origin');
    else {
      if (req.method === 'OPTIONS') return reply.code(204).send();
      return;
    }
    reply.header('access-control-expose-headers', 'content-disposition');
    if (req.method === 'OPTIONS') {
      reply
        .header('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
        .header('access-control-allow-headers', 'authorization,content-type,last-event-id')
        .header('access-control-max-age', '600')
        .code(204)
        .send();
    }
  });

  // --- jednotné chyby ---
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiException) return reply.code(err.status).send(err.toBody());
    if (hasZodFastifySchemaValidationErrors(err)) {
      const details = err.validation.map((v) => ({
        path: v.instancePath.split('/').filter(Boolean).map((p) => (/^\d+$/.test(p) ? `[${p}]` : `.${p}`)).join('').replace(/^\./, '') || '(kořen)',
        message: v.message ?? 'Neplatná hodnota',
      }));
      const message = `Neplatný vstup: ${details.map((d) => `${d.path} — ${d.message}`).join('; ')}`;
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message, details } });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    const status = e.statusCode ?? 500;
    if (status === 429) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Příliš mnoho požadavků, zkus to za chvíli.' } });
    if (e.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || e.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
      return reply.code(400).send({ error: { code: 'INVALID_JSON', message: 'Tělo požadavku není platný JSON.' } });
    }
    if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Požadavek je příliš velký.' } });
    }
    if (e.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      return reply.code(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Posílej JSON (Content-Type: application/json).' } });
    }
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: e.code ?? 'BAD_REQUEST', message: e.message ?? 'Neplatný požadavek.' } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Na serveru se něco pokazilo.' } });
  });

  // --- rate limit (jen routes s `config.rateLimit`) ---
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: () => new ApiException(429, 'RATE_LIMITED', 'Příliš mnoho požadavků, zkus to za chvíli.'),
  });

  // --- OpenAPI ---
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Anketovač API',
        description:
          'Živá kvízová hra pro Webotvůrce. Admin operace chrání `Authorization: Bearer <ADMIN_TOKEN>`, hráčské operace token z `POST /join`. ' +
          'Chyby mají jednotný tvar `{ "error": { "code", "message" } }`. Realtime: Socket.IO (`/socket.io`) a SSE `GET /games/:id/events`.',
        version: opts.version ?? '0.1.0',
      },
      servers: [{ url: '/api/v1' }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'ADMIN_TOKEN, nebo token hráče z POST /join' } } },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });
  await app.register(fastifySwaggerUI, { routePrefix: '/api/docs', uiConfig: { docExpansion: 'list', deepLinking: false } });
  app.get('/api/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  // --- healthcheck pro Docker / load balancer: bez autorizace, bez citlivých dat ---
  app.get('/healthz', { schema: { hide: true } }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return { ok: true };
  });

  // --- logo z BRAND_LOGO_FILE ---
  if (logo) {
    app.get(BRAND_LOGO_PATH, { schema: { hide: true } }, async (_req, reply) =>
      reply.type(logo.type).header('cache-control', 'public, max-age=3600').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'").send(logo.body),
    );
  }

  // --- REST API ---
  await registerApiRoutes(app, ctx);

  // --- rozšíření (MCP HTTP v Etapě 3) ---
  if (opts.extend) await opts.extend(app, ctx);

  // --- statika a SPA fallback (jen pokud existuje build) ---
  const distDir = opts.distDir ?? join(REPO_ROOT, 'dist', 'web');
  const hasDist = existsSync(join(distDir, 'index.html'));
  // index.html servíruje SPA fallback níž (s vloženým brandingem), statika jen soubory.
  if (hasDist) await app.register(fastifyStatic, { root: distDir, index: false });
  const indexHtml = (): string => brandIndexHtml(readFileSync(join(distDir, 'index.html'), 'utf8'), brandingPublic);
  if (hasDist) {
    const sendIndex = async (_req: unknown, reply: import('fastify').FastifyReply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(indexHtml());
    app.get('/', { schema: { hide: true } }, sendIndex);
    app.get('/index.html', { schema: { hide: true } }, sendIndex);
  }

  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    const isApi = path.startsWith('/api/') || path.startsWith('/socket.io') || path.startsWith('/mcp');
    if (!isApi && hasDist && (req.method === 'GET' || req.method === 'HEAD') && !/\.[a-z0-9]+$/i.test(path)) {
      return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(indexHtml());
    }
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Cesta ${req.method} ${path} neexistuje.` } });
  });

  // --- Socket.IO ---
  const realtime = attachRealtime(app, ctx);
  realtime.io.engine.on('headers', (headers: Record<string, string>) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers[name] = value;
  });
  app.decorate('anketovac', { ...ctx, realtime });

  app.addHook('preClose', async () => {
    for (const close of [...ctx.sseClosers]) close();
    realtime.io.local.disconnectSockets(true);
  });
  app.addHook('onClose', async () => {
    realtime.close();
    quizFiles?.close();
    // Snapshot všech her do SQLite (graceful shutdown) — po restartu se obnoví přesně tam, kde skončily.
    manager.persistAll();
    manager.shutdown();
    if (ownsDb) db.close();
  });

  // Načtení kvízů ze souborů a obnova her po restartu (synchronní, před přijetím požadavků).
  quizFiles?.importAll();
  if (opts.watchQuizzes) quizFiles?.watch();
  manager.restoreAll();

  return app;
}
