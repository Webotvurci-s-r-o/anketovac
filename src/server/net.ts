// LAN adresy, veřejná adresa pro QR kód a generování QR.
import { networkInterfaces } from 'node:os';
import QRCode from 'qrcode';
import type { Db } from './db.ts';

export interface LanAddress {
  name: string;
  address: string;
  /** Soukromá (RFC 1918) adresa — pravděpodobně Wi-Fi/LAN. */
  private: boolean;
  url: string;
}

const VIRTUAL_PREFIXES = ['utun', 'bridge', 'docker', 'vmnet', 'veth', 'awdl', 'llw', 'gif', 'stf', 'anpi', 'br-', 'vboxnet', 'tailscale', 'zt'];

function isPrivate(address: string): boolean {
  return /^10\./.test(address) || /^192\.168\./.test(address) || /^172\.(1[6-9]|2\d|3[01])\./.test(address);
}

/** IPv4 adresy lokálních rozhraní, nejlepší kandidát na Wi-Fi/LAN první. */
export function lanAddresses(port: number): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      out.push({ name, address: info.address, private: isPrivate(info.address), url: `http://${info.address}:${port}` });
    }
  }
  const score = (a: LanAddress): number => {
    let s = 0;
    if (a.private) s += 10;
    if (!VIRTUAL_PREFIXES.some((p) => a.name.startsWith(p))) s += 5;
    if (/^(en0|eth0|wlan0|wlp)/.test(a.name)) s += 3;
    return s;
  };
  return out.sort((a, b) => score(b) - score(a));
}

const PUBLIC_URL_KEY = 'public_url';

export type PublicUrlSource = 'admin' | 'tunnel' | 'env' | 'auto';

export class PublicUrl {
  private readonly db: Db;
  private readonly port: () => number;
  private readonly envUrl: string | undefined;
  private readonly tunnelUrl: (() => string | null) | undefined;

  constructor(db: Db, port: () => number, envUrl?: string, tunnelUrl?: () => string | null) {
    this.db = db;
    this.port = port;
    this.tunnelUrl = tunnelUrl;
    this.envUrl = envUrl && envUrl.trim() !== '' ? envUrl.trim().replace(/\/+$/, '') : undefined;
  }

  /** Přepis: admin (nastavený přes API) > běžící Cloudflare tunel > env PUBLIC_URL > první LAN adresa > localhost. */
  resolve(): { url: string; source: PublicUrlSource } {
    const admin = this.db.getSetting(PUBLIC_URL_KEY);
    if (admin) return { url: admin, source: 'admin' };
    const tunnel = this.tunnelUrl?.();
    if (tunnel) return { url: tunnel, source: 'tunnel' };
    if (this.envUrl) return { url: this.envUrl, source: 'env' };
    const first = lanAddresses(this.port())[0];
    return { url: first ? first.url : `http://localhost:${this.port()}`, source: 'auto' };
  }

  set(url: string | null): void {
    this.db.setSetting(PUBLIC_URL_KEY, url ? url.replace(/\/+$/, '') : null);
  }
}

const qrCache = new Map<string, { svg: string; png: string }>();

export async function makeQr(text: string): Promise<{ svg: string; png: string }> {
  const cached = qrCache.get(text);
  if (cached) return cached;
  const [svg, png] = await Promise.all([
    QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
    QRCode.toDataURL(text, { margin: 1, width: 640, errorCorrectionLevel: 'M' }),
  ]);
  if (qrCache.size > 200) qrCache.clear();
  const value = { svg, png };
  qrCache.set(text, value);
  return value;
}

/** 127.0.0.0/8, ::1 a jejich IPv4-mapped tvar (::ffff:127.x.x.x). */
export function isLoopbackAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return ip === '::1' || /^127\.\d+\.\d+\.\d+$/.test(v4);
}
