// Společný kontext předávaný do všech route modulů.
import type { Db } from '../db.ts';
import type { GameManager } from '../engine/manager.ts';
import type { PublicUrl } from '../net.ts';
import type { QuizFiles } from '../quizFiles.ts';
import type { QuizStore } from '../quizStore.ts';
import type { PublicBranding } from '../branding.ts';
import type { TunnelStatus } from '../tunnel.ts';

/** Co z Cloudflare tunelu potřebuje API (stav bez tokenu) a výpočet veřejné adresy. */
export interface TunnelInfo {
  status(): TunnelStatus;
  activeUrl(): string | null;
}

export interface RateLimitSettings {
  max: number;
  timeWindow: string;
}

/** Všechny limity naráz (výchozí hodnoty a přepisy: `buildApp({ rateLimit })`, viz `app.ts`). */
export interface RateLimits {
  /** `POST /join`: počet pokusů na IP za okno. */
  join: RateLimitSettings;
  /** `POST /games/:id/answers`: na token hráče. */
  answers: RateLimitSettings;
  /** `POST /games/:id/reactions`: na token hráče. */
  reactions: RateLimitSettings;
  /** Reakce na celou hru za okno (jeden skript s mnoha tokeny tak nezahltí plátno). */
  reactionsPerGame: { max: number; windowMs: number };
  /** Nejvíc lidských hráčů z jedné IP v jedné hře (0 = bez stropu). */
  maxPlayersPerIp: number;
  /** Loopback (127.0.0.1, ::1) se nelimituje: zátěžový test, E2E a vývoj z jednoho stroje. */
  allowLoopback: boolean;
  /** Veřejné čtení podle kódu (`GET /games/:id`, `/leaderboard`, `/join-info`) — společné okno na IP, resp. na ověřený token hráče. */
  publicRead: { max: number; windowMs: number };
  /** Globální strop požadavků na /api a /mcp na skutečnou IP za minutu (před autentizací, admin token výjimka); 0 = vypnuto. */
  httpPerIpPerMinute: number;
}

/** Limity realtime kanálů (Socket.IO a SSE). */
export interface RealtimeLimits {
  /** Nejvíc Socket.IO spojení z jedné IP (0 = bez stropu). */
  socketMaxPerIp: number;
  /** Nejvíc Socket.IO spojení celkem (0 = bez stropu). */
  socketMaxTotal: number;
  /** Zpráv od klienta na jeden socket za 10 s (víc → odpojení). */
  socketMessagesPer10s: number;
  /** Maximální velikost jedné zprávy od klienta (bajty, Engine.IO `maxHttpBufferSize`). */
  socketMaxMessageBytes: number;
  /** Nevyřízená data pomalého klienta (bajty); víc → odpojení. */
  socketMaxBufferBytes: number;
  /** Opakovaný `subscribe` téže hry na stejném socketu pošle snapshot nejvýš jednou za tolik ms. */
  resubscribeMinIntervalMs: number;
  /** Nejvíc souběžných SSE streamů (0 = bez stropu). */
  sseMaxStreams: number;
  /** Nevyřízená data pomalého SSE odběratele (bajty); víc → ukončení streamu. */
  sseMaxBufferBytes: number;
  /** Platnost ticketu pro SSE (`?ticket=`), ms. */
  sseTicketTtlMs: number;
}

export interface AppContext {
  db: Db;
  manager: GameManager;
  quizzes: QuizStore;
  quizFiles: QuizFiles | null;
  adminToken: string;
  publicUrl: PublicUrl;
  /** Port, na kterém server skutečně běží (po listen). */
  getPort: () => number;
  version: string;
  startedAt: number;
  rateLimit: RateLimits | false;
  /** Zavírače SSE spojení — app je volá při vypnutí. */
  sseClosers: Set<() => void>;
  /** Povolené cizí originy pro CORS (`['*']` = kdokoli). */
  corsOrigins: string[];
  /** Vlastní vzhled nasazení (veřejná část). */
  branding: PublicBranding;
  /** Cloudflare tunel (jen když ho spouští index.ts). */
  tunnel?: TunnelInfo;
  realtimeLimits: RealtimeLimits;
  /** Smí se SSE autorizovat admin tokenem v `?token=` (jen LAN režim; jinak Bearer nebo krátký `?ticket=`). */
  sseQueryToken: boolean;
  /** Krátkodobé tickety pro SSE (EventSource neumí hlavičky): ticket → hra a platnost. */
  sseTickets: Map<string, { gameId: string; expiresAt: number }>;
  /** Skutečná IP klienta z raw požadavku (stejná logika důvěry k proxy jako Fastify `req.ip`). */
  clientIp: (headers: import('node:http').IncomingHttpHeaders, remoteAddress: string | undefined) => string;
}
