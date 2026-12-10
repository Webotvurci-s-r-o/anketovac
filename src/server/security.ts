// Bezpečnost veřejného nasazení: hlavičky (CSP, HSTS…), důvěra k proxy (cloudflared) a CORS.
import { BlockList, isIP } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';

/** Funkce důvěry pro Fastify `trustProxy`: věří jen přímému sousedovi (hop 0) z daného seznamu. */
export type TrustFn = (address: string, hop: number) => boolean;

/**
 * Seznam z TRUST_PROXY → funkce. Podporuje `loopback`, `private` (RFC 1918 + ULA, např. síť Dockeru), `all`,
 * jednotlivé IP a CIDR (`172.16.0.0/12`). Prázdný seznam → null (proxy se nevěří vůbec).
 */
export function compileTrust(entries: string[]): TrustFn | null {
  if (entries.length === 0) return null;
  if (entries.includes('all')) return (_a, hop) => hop === 0;
  const list = new BlockList();
  for (const raw of entries) {
    const e = raw.toLowerCase();
    if (e === 'loopback') {
      list.addSubnet('127.0.0.0', 8, 'ipv4');
      list.addAddress('::1', 'ipv6');
    } else if (e === 'private' || e === 'uniquelocal') {
      list.addSubnet('10.0.0.0', 8, 'ipv4');
      list.addSubnet('172.16.0.0', 12, 'ipv4');
      list.addSubnet('192.168.0.0', 16, 'ipv4');
      list.addSubnet('fc00::', 7, 'ipv6');
    } else if (e.includes('/')) {
      const [net, bits] = e.split('/');
      const family = isIP(net ?? '');
      if (family) list.addSubnet(net as string, Number(bits), family === 6 ? 'ipv6' : 'ipv4');
      else throw new Error(`TRUST_PROXY: „${raw}“ není platná síť (CIDR).`);
    } else {
      const family = isIP(e);
      if (!family) throw new Error(`TRUST_PROXY: „${raw}“ není IP adresa, CIDR ani loopback/private/all.`);
      list.addAddress(e, family === 6 ? 'ipv6' : 'ipv4');
    }
  }
  const check = (address: string): boolean => {
    if (!address) return false;
    const v4 = address.startsWith('::ffff:') ? address.slice(7) : address;
    const family = isIP(v4);
    if (!family) return false;
    return list.check(v4, family === 6 ? 'ipv6' : 'ipv4');
  };
  return (address, hop) => hop === 0 && check(address);
}

/**
 * Za cloudflared je nejspolehlivější `CF-Connecting-IP` (Cloudflare ho na okraji přepíše, klient ho podvrhnout nemůže).
 * Když požadavek přišel od důvěryhodné proxy a hlavička je platná IP, dosadíme ji jako jediný X-Forwarded-For
 * → Fastify `req.ip` (rate limit, strop hráčů na IP) pak vrací skutečnou IP hráče. Od nedůvěryhodného zdroje se
 * forwardovací hlavičky zahodí, ať je nejde podvrhnout.
 */
export function normalizeForwardedHeaders(headers: IncomingHttpHeaders, remoteAddress: string | undefined, trust: TrustFn | null): void {
  const trusted = trust !== null && remoteAddress !== undefined && trust(remoteAddress, 0);
  if (!trusted) {
    delete headers['x-forwarded-for'];
    delete headers['x-forwarded-proto'];
    delete headers['x-forwarded-host'];
    delete headers['cf-connecting-ip'];
    return;
  }
  const cf = headers['cf-connecting-ip'];
  const ip = typeof cf === 'string' ? cf.trim() : '';
  if (ip && isIP(ip)) headers['x-forwarded-for'] = ip;
}

/**
 * Skutečná IP klienta z raw požadavku (Socket.IO a SSE běží mimo Fastify `req.ip`): od důvěryhodné proxy
 * `CF-Connecting-IP`, jinak poslední položka `X-Forwarded-For`; od nedůvěryhodného zdroje jen adresa spojení.
 */
export function clientIpFrom(headers: IncomingHttpHeaders, remoteAddress: string | undefined, trust: TrustFn | null): string {
  const remote = (remoteAddress ?? '').replace(/^::ffff:/, '');
  if (trust === null || remoteAddress === undefined || !trust(remoteAddress, 0)) return remote;
  const cf = headers['cf-connecting-ip'];
  if (typeof cf === 'string' && isIP(cf.trim())) return cf.trim();
  const xff = headers['x-forwarded-for'];
  const last = (typeof xff === 'string' ? xff : Array.isArray(xff) ? xff.join(',') : '').split(',').map((s) => s.trim()).filter(Boolean).pop();
  return last && isIP(last) ? last : remote;
}

/** Názvy query parametrů, jejichž hodnota se v logu nahrazuje (tokeny, tickety, odkaz pro návrat `r`). */
export const SENSITIVE_QUERY_PARAMS = new Set(['token', 'ticket', 'r', 'access_token', 'key', 'secret', 'password', 'rejointicket']);

/**
 * URL pro log bez tajemství: query se parsuje (i URL-enkódované názvy, např. `%74oken`) a hodnoty citlivých
 * parametrů se nahradí `***`. Neparsovatelná query se celá zahodí.
 */
export function maskSensitiveUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const path = url.slice(0, q);
  const rawQuery = url.slice(q + 1).split('#')[0] ?? '';
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(rawQuery);
  } catch {
    return `${path}?***`;
  }
  const parts: string[] = [];
  for (const [name, value] of params) {
    const sensitive = SENSITIVE_QUERY_PARAMS.has(name.trim().toLowerCase());
    parts.push(`${encodeURIComponent(name)}=${sensitive ? '***' : encodeURIComponent(value)}`);
  }
  return parts.length ? `${path}?${parts.join('&')}` : path;
}

export interface SecurityHeaderOptions {
  /** Doplňkové zdroje obrázků (origin externího loga z BRAND_LOGO_URL). */
  extraImgSrc?: string[];
}

/** CSP kompatibilní s aplikací: vlastní skripty, inline styly (React style, SVG), obrázky i data:, WebSocket. */
export function contentSecurityPolicy(opts: SecurityHeaderOptions = {}): string {
  const img = ["'self'", 'data:', 'blob:', ...(opts.extraImgSrc ?? [])].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${img}`,
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(opts: SecurityHeaderOptions = {}): Record<string, string> {
  return {
    'x-frame-options': 'DENY',
    'content-security-policy': contentSecurityPolicy(opts),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

export const HSTS_VALUE = 'max-age=15552000; includeSubDomains';

/** Origin z URL (`https://a.b:8080/x` → `https://a.b:8080`), nebo null. */
export function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
