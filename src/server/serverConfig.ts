// Konfigurace serveru z prostředí (.env / env proměnné). Čistá funkce → testovatelné bez spouštění serveru.
// Herní konstanty sem nepatří (ty jsou v src/shared/config.ts); tady je jen provoz: síť, tunel, limity, vzhled.
import { isAbsolute, resolve } from 'node:path';
import { GameConfigOverrideSchema } from '../shared/schemas.ts';
import type { GameConfigOverride } from '../shared/schemas.ts';

export type TunnelMode = 'quick' | 'named' | 'off';

export interface Branding {
  /** Název aplikace/akce v titulku stránky a na plátně (výchozí „Anketovač · Webotvůrci“). */
  name: string;
  /** URL loga (absolutní https://… nebo cesta na tomto serveru). Prázdné = výchozí logo Webotvůrců. */
  logoUrl: string | null;
  /** Lokální soubor s logem (servíruje se na /branding/logo). */
  logoFile: string | null;
  /** Hlavní (akcentová) barva, #rrggbb. */
  accentColor: string | null;
  /** Barva pozadí, #rrggbb. */
  backgroundColor: string | null;
}

export interface ServerConfig {
  production: boolean;
  /**
   * Veřejný režim: `NODE_ENV=production` NEBO běžící tunel (quick/named). Platí bezpečné výchozí hodnoty nezávisle
   * na NODE_ENV: slabý token zastaví start, token do logu jen zkráceně, CORS jen vlastní origin, strop her,
   * návrat podle jména vypnutý, admin token v query SSE nepovolený.
   */
  secure: boolean;
  /** Návrat odpojeného hráče jen podle jména (REJOIN_BY_NAME). Výchozí jen v LAN režimu (bez tunelu, mimo produkci). */
  rejoinByName: boolean;
  /** Retence dokončených her v paměti (hodiny, FINISHED_GAME_RETENTION_HOURS; 0 = bez limitu). Data zůstávají v DB. */
  finishedGameRetentionHours: number;
  /** Timeouty HTTP serveru (ms). */
  http: { requestTimeoutMs: number; connectionTimeoutMs: number };
  port: number;
  host: string;
  dbPath: string;
  publicUrl: string | undefined;
  logLevel: string;
  tunnel: {
    mode: TunnelMode;
    /** Token pojmenovaného tunelu (jen `named`). Nikdy do logu ani do API. */
    token: string | undefined;
    /** Spustitelný soubor cloudflared. */
    binary: string;
  };
  /**
   * Komu věřit hlavičky X-Forwarded-* / CF-Connecting-IP (adresy/CIDR, `loopback`, `private`). `[]` = nikomu.
   * Výchozí: s tunelem `loopback` (cloudflared běží na stejném stroji), bez tunelu nikomu.
   */
  trustProxy: string[];
  /** Povolené cizí originy pro CORS na /api. `[]` = jen vlastní origin (výchozí v produkci), `['*']` = kdokoli. */
  corsOrigins: string[];
  limits: {
    joinPerMinute: number | undefined;
    maxPlayersPerIp: number | undefined;
    allowLoopback: boolean;
    /** Nejvíc rozehraných (neskončených) her naráz; 0 = bez stropu. */
    maxActiveGames: number;
    /** Tvrdý strop hráčů v jedné hře (přebije config kvízu i hry); 0 = bez stropu. */
    maxPlayersPerGame: number;
    /** Globální limit požadavků na /api a /mcp na skutečnou IP za minutu (před autentizací; admin token je výjimka). 0 = vypnuto. */
    httpPerIpPerMinute: number | undefined;
    /** Veřejné čtení stavu hry podle kódu/ID na IP (resp. ověřený token hráče) za minutu. */
    publicReadPerMinute: number | undefined;
    /** Socket.IO: strop spojení z jedné IP / celkem, zpráv na socket za 10 s, max. bufferu pomalého klienta (kB). */
    socketMaxPerIp: number | undefined;
    socketMaxTotal: number | undefined;
    socketMessagesPer10s: number | undefined;
    socketMaxBufferKb: number | undefined;
    /** SSE: strop souběžných streamů a bufferu pomalého odběratele (kB). */
    sseMaxStreams: number | undefined;
    sseMaxBufferKb: number | undefined;
  };
  branding: Branding;
  /** Výchozí nastavení her (GAME_DEFAULTS, JSON) — pod konfigurací kvízu i přepisem při zakládání hry. */
  gameDefaults: GameConfigOverride | undefined;
  /** Kam uložit vygenerovaný ADMIN_TOKEN (výchozí .env v kořeni repa). */
  adminTokenFile: string | undefined;
  warnings: string[];
}

const TRUE = /^(1|true|yes|on|ano)$/i;
const FALSE = /^(0|false|no|off|ne)$/i;
const HEX = /^#[0-9a-f]{6}$/i;

export const DEFAULT_BRAND_NAME = 'Anketovač · Webotvůrci';

export function parseServerConfig(env: NodeJS.ProcessEnv, repoRoot: string): ServerConfig {
  const warnings: string[] = [];
  const str = (name: string): string | undefined => {
    const v = env[name]?.trim();
    return v ? v : undefined;
  };
  const int = (name: string): number | undefined => {
    const raw = str(name);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) {
      warnings.push(`Proměnná ${name}=${raw} není celé nezáporné číslo, ignoruju ji.`);
      return undefined;
    }
    return n;
  };
  const path = (p: string): string => (isAbsolute(p) ? p : resolve(repoRoot, p));

  const production = str('NODE_ENV') === 'production';

  // --- tunel ---
  const rawTunnel = (str('TUNNEL') ?? 'quick').toLowerCase();
  let mode: TunnelMode;
  if (rawTunnel === 'quick' || rawTunnel === 'named') mode = rawTunnel;
  else if (FALSE.test(rawTunnel) || rawTunnel === 'lan') mode = 'off';
  else {
    warnings.push(`TUNNEL=${rawTunnel} neznám (quick | named | off), běžím bez tunelu.`);
    mode = 'off';
  }
  const token = str('CLOUDFLARE_TUNNEL_TOKEN') ?? str('TUNNEL_TOKEN');
  const publicUrl = str('PUBLIC_URL')?.replace(/\/+$/, '');
  if (mode === 'named' && !token) {
    warnings.push('TUNNEL=named potřebuje CLOUDFLARE_TUNNEL_TOKEN — tunel nespouštím, běžím jen v LAN.');
    mode = 'off';
  }
  if (mode === 'named' && !publicUrl) warnings.push('TUNNEL=named: nastav PUBLIC_URL na svou doménu (https://kviz.example.cz), jinak QR kód povede na LAN adresu.');

  // Veřejný režim: produkce, nebo hra vystavená tunelem na internet (i bez NODE_ENV).
  const secure = production || mode !== 'off';

  // --- proxy ---
  const rawTrust = str('TRUST_PROXY');
  let trustProxy: string[];
  if (rawTrust === undefined) trustProxy = mode === 'off' ? [] : ['loopback'];
  else if (FALSE.test(rawTrust)) trustProxy = [];
  else if (TRUE.test(rawTrust)) trustProxy = ['all'];
  else trustProxy = rawTrust.split(',').map((s) => s.trim()).filter(Boolean);

  // --- CORS ---
  const rawCors = str('CORS_ORIGINS');
  const corsOrigins = rawCors === undefined ? (secure ? [] : ['*']) : rawCors.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

  // --- vzhled ---
  const color = (name: string): string | null => {
    const v = str(name);
    if (!v) return null;
    if (!HEX.test(v)) {
      warnings.push(`${name}=${v} není barva ve tvaru #rrggbb, ignoruju ji.`);
      return null;
    }
    return v.toLowerCase();
  };
  const logoUrl = str('BRAND_LOGO_URL') ?? null;
  if (logoUrl && !/^(https?:\/\/|\/)/i.test(logoUrl)) warnings.push(`BRAND_LOGO_URL musí začínat https:// nebo / — ignoruju ji.`);
  const branding: Branding = {
    name: (str('BRAND_NAME') ?? DEFAULT_BRAND_NAME).slice(0, 80),
    logoUrl: logoUrl && /^(https?:\/\/|\/)/i.test(logoUrl) ? logoUrl : null,
    logoFile: str('BRAND_LOGO_FILE') ? path(str('BRAND_LOGO_FILE') as string) : null,
    accentColor: color('BRAND_ACCENT_COLOR'),
    backgroundColor: color('BRAND_BACKGROUND_COLOR'),
  };

  // --- výchozí nastavení her ---
  let gameDefaults: GameConfigOverride | undefined;
  const rawDefaults = str('GAME_DEFAULTS');
  if (rawDefaults) {
    try {
      const parsed = GameConfigOverrideSchema.safeParse(JSON.parse(rawDefaults));
      if (parsed.success) gameDefaults = parsed.data;
      else warnings.push(`GAME_DEFAULTS neprošlo kontrolou (${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}), ignoruju ho.`);
    } catch {
      warnings.push('GAME_DEFAULTS není platný JSON, ignoruju ho.');
    }
  }

  const rawRejoin = str('REJOIN_BY_NAME');
  let rejoinByName = !secure;
  if (rawRejoin !== undefined) {
    if (TRUE.test(rawRejoin)) rejoinByName = true;
    else if (FALSE.test(rawRejoin)) rejoinByName = false;
    else warnings.push(`REJOIN_BY_NAME=${rawRejoin} neznám (1 | 0), nechávám výchozí (${rejoinByName ? 'zapnuto' : 'vypnuto'}).`);
  }
  if (rejoinByName && secure) warnings.push('REJOIN_BY_NAME=1 na veřejném serveru: odpojeného hráče může převzít kdokoli, kdo zná jeho jméno.');

  return {
    production,
    secure,
    rejoinByName,
    finishedGameRetentionHours: int('FINISHED_GAME_RETENTION_HOURS') ?? 72,
    http: {
      requestTimeoutMs: int('HTTP_REQUEST_TIMEOUT_MS') ?? 30_000,
      connectionTimeoutMs: int('HTTP_CONNECTION_TIMEOUT_MS') ?? 180_000,
    },
    port: int('PORT') || 3000,
    host: str('HOST') ?? '0.0.0.0',
    dbPath: path(str('DB_PATH') ?? 'data/anketovac.db'),
    publicUrl,
    logLevel: str('LOG_LEVEL') ?? (production ? 'info' : 'warn'),
    tunnel: { mode, token: mode === 'named' ? token : undefined, binary: str('CLOUDFLARED_BIN') ?? 'cloudflared' },
    trustProxy,
    corsOrigins,
    limits: {
      // Přes tunel sdílí celá kancelář/Wi-Fi jednu veřejnou IP (NAT) → štědřejší výchozí limity než v LAN.
      joinPerMinute: int('JOIN_RATE_LIMIT') || (mode !== 'off' ? 120 : undefined),
      maxPlayersPerIp: int('MAX_PLAYERS_PER_IP') ?? (mode !== 'off' ? 200 : undefined),
      allowLoopback: TRUE.test(str('RATE_LIMIT_ALLOW_LOOPBACK') ?? ''),
      maxActiveGames: int('MAX_ACTIVE_GAMES') ?? (secure ? 20 : 0),
      maxPlayersPerGame: int('MAX_PLAYERS_PER_GAME') ?? 0,
      httpPerIpPerMinute: int('HTTP_RATE_LIMIT'),
      publicReadPerMinute: int('PUBLIC_READ_RATE_LIMIT') || undefined,
      socketMaxPerIp: int('SOCKET_MAX_PER_IP'),
      socketMaxTotal: int('SOCKET_MAX_TOTAL'),
      socketMessagesPer10s: int('SOCKET_MSG_RATE_LIMIT') || undefined,
      socketMaxBufferKb: int('SOCKET_MAX_BUFFER_KB') || undefined,
      sseMaxStreams: int('SSE_MAX_STREAMS'),
      sseMaxBufferKb: int('SSE_MAX_BUFFER_KB') || undefined,
    },
    branding,
    gameDefaults,
    adminTokenFile: str('ADMIN_TOKEN_FILE') ? path(str('ADMIN_TOKEN_FILE') as string) : undefined,
    warnings,
  };
}

/** Admin token pro veřejné nasazení: aspoň 24 znaků a ne zjevně slabý. Vrací důvod, proč je slabý, nebo null. */
export function adminTokenWeakness(token: string): string | null {
  if (token.length < 24) return `má jen ${token.length} znaků (potřeba aspoň 24)`;
  if (new Set(token).size < 8) return 'má málo různých znaků';
  if (/^(changeme|password|heslo|admin|secret|token)/i.test(token)) return 'vypadá jako výchozí/ukázková hodnota';
  return null;
}

/** Zkrácená podoba tajemství pro log: prvních 4 znaky a délka. */
export function maskSecret(secret: string): string {
  return `${secret.slice(0, 4)}…(${secret.length} znaků)`;
}
