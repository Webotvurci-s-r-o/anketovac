// Nasazení: Cloudflare tunel (falešný proces cloudflared), konfigurace z env, důvěra k proxy, branding.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brandIndexHtml, publicBranding } from '../../src/server/branding.ts';
import { compileTrust, normalizeForwardedHeaders } from '../../src/server/security.ts';
import { adminTokenWeakness, maskSecret, parseServerConfig } from '../../src/server/serverConfig.ts';
import { CloudflareTunnel, parseQuickTunnelUrl } from '../../src/server/tunnel.ts';
import type { SpawnFn, TunnelProcess } from '../../src/server/tunnel.ts';

class FakeProcess extends EventEmitter {
  pid = 4242;
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed: string[] = [];
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed.push(signal);
    queueMicrotask(() => this.emit('exit', null, signal));
    return true;
  }
  say(line: string): void {
    this.stderr.write(`${line}\n`);
  }
}

// Skutečný výstup cloudflared 2026.x při quick tunelu (zkrácený).
const QUICK_OUTPUT = [
  '2026-12-10T15:00:00Z INF Thank you for trying Cloudflare Tunnel. Doing so, without a Cloudflare account, is a quick way to experiment and try it out.',
  '2026-12-10T15:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...',
  '2026-12-10T15:00:01Z INF +--------------------------------------------------------------------------------------------+',
  '2026-12-10T15:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |',
  '2026-12-10T15:00:01Z INF |  https://bright-otter-sails-calmly.trycloudflare.com                                        |',
  '2026-12-10T15:00:01Z INF +--------------------------------------------------------------------------------------------+',
  '2026-12-10T15:00:02Z INF Registered tunnel connection connIndex=0 connection=abc event=0 ip=198.41.200.13 location=prg01 protocol=quic',
];

function setup(opts: Partial<ConstructorParameters<typeof CloudflareTunnel>[0]> = {}) {
  const procs: FakeProcess[] = [];
  const calls: Array<{ cmd: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
  const logs: string[] = [];
  const urls: Array<string | null> = [];
  const spawn: SpawnFn = (cmd, args, o) => {
    calls.push({ cmd, args, env: o.env });
    const p = new FakeProcess();
    procs.push(p);
    return p as unknown as TunnelProcess;
  };
  const tunnel = new CloudflareTunnel({
    mode: 'quick',
    port: 3573,
    spawn,
    log: (level, m) => logs.push(`${level}: ${m}`),
    onUrl: (u) => urls.push(u),
    backoffMs: 1000,
    maxBackoffMs: 8000,
    stableMs: 60_000,
    env: { PATH: '/usr/bin', CLOUDFLARE_TUNNEL_TOKEN: 'nemá-projít' },
    ...opts,
  });
  return { tunnel, procs, calls, logs, urls };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('parseQuickTunnelUrl', () => {
  it('najde adresu v rámečku výstupu cloudflared', () => {
    expect(parseQuickTunnelUrl(QUICK_OUTPUT[4] as string)).toBe('https://bright-otter-sails-calmly.trycloudflare.com');
  });
  it('ignoruje řádky bez adresy a api.trycloudflare.com', () => {
    expect(parseQuickTunnelUrl(QUICK_OUTPUT[1] as string)).toBeNull();
    expect(parseQuickTunnelUrl('ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp')).toBeNull();
    expect(parseQuickTunnelUrl('nic')).toBeNull();
  });
});

describe('CloudflareTunnel', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
  afterEach(() => vi.useRealTimers());

  it('quick: spustí cloudflared na 127.0.0.1:PORT, z výstupu přečte veřejnou adresu a hlásí připojení', async () => {
    const { tunnel, procs, calls, urls } = setup();
    tunnel.start();
    expect(calls[0]?.cmd).toBe('cloudflared');
    expect(calls[0]?.args).toEqual(['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:3573']);
    expect(calls[0]?.env.CLOUDFLARE_TUNNEL_TOKEN).toBeUndefined();
    expect(tunnel.status()).toMatchObject({ state: 'starting', url: null, pid: 4242 });
    for (const l of QUICK_OUTPUT) procs[0]?.say(l);
    await tick();
    expect(tunnel.status()).toMatchObject({ mode: 'quick', state: 'connected', url: 'https://bright-otter-sails-calmly.trycloudflare.com', connections: 1 });
    expect(tunnel.activeUrl()).toBe('https://bright-otter-sails-calmly.trycloudflare.com');
    expect(urls).toEqual(['https://bright-otter-sails-calmly.trycloudflare.com']);
  });

  it('po pádu restartuje s exponenciálním backoffem a quick tunel dostane novou adresu', async () => {
    const { tunnel, procs, logs } = setup();
    tunnel.start();
    procs[0]?.say(QUICK_OUTPUT[4] as string);
    await tick();
    procs[0]?.emit('exit', 1, null);
    expect(tunnel.status()).toMatchObject({ state: 'restarting', restarts: 1, url: null });
    expect(logs.some((l) => l.startsWith('warn') && l.includes('další pokus za 1 s'))).toBe(true);
    vi.advanceTimersByTime(999);
    expect(procs).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(procs).toHaveLength(2);
    procs[1]?.emit('exit', 1, null);
    vi.advanceTimersByTime(1999);
    expect(procs).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(procs).toHaveLength(3);
    procs[2]?.say('INF |  https://second-url-here.trycloudflare.com  |');
    procs[2]?.say('INF Registered tunnel connection connIndex=0');
    await tick();
    expect(tunnel.status()).toMatchObject({ state: 'connected', url: 'https://second-url-here.trycloudflare.com', restarts: 2 });
    // Backoff má strop.
    for (let i = 0; i < 6; i++) {
      procs.at(-1)?.emit('exit', 1, null);
      vi.advanceTimersByTime(8000);
    }
    expect(tunnel.status().message).toContain('za 8 s');
  });

  it('stop(): SIGTERM, žádný další restart; pomalý proces dostane SIGKILL', async () => {
    const { tunnel, procs } = setup({ killTimeoutMs: 500 });
    tunnel.start();
    const stopped = tunnel.stop();
    await stopped;
    expect(procs[0]?.killed).toEqual(['SIGTERM']);
    expect(tunnel.status().state).toBe('stopped');
    vi.advanceTimersByTime(120_000);
    expect(procs).toHaveLength(1);

    const slow = setup({ killTimeoutMs: 500 });
    slow.tunnel.start();
    const p = slow.procs[0] as FakeProcess;
    p.kill = (signal: NodeJS.Signals = 'SIGTERM') => {
      p.killed.push(signal);
      if (signal === 'SIGKILL') queueMicrotask(() => p.emit('exit', null, 'SIGKILL'));
      return true;
    };
    const s2 = slow.tunnel.stop();
    vi.advanceTimersByTime(500);
    await s2;
    expect(p.killed).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('chybějící cloudflared (ENOENT) → unavailable s návodem k instalaci, bez restartů', async () => {
    const { tunnel, procs, logs } = setup();
    tunnel.start();
    const err = Object.assign(new Error('spawn cloudflared ENOENT'), { code: 'ENOENT' });
    procs[0]?.emit('error', err);
    expect(tunnel.status()).toMatchObject({ state: 'unavailable', url: null });
    expect(logs.join('\n')).toMatch(/brew install cloudflared/);
    vi.advanceTimersByTime(120_000);
    expect(procs).toHaveLength(1);
  });

  it('named: token jde jen do env TUNNEL_TOKEN, nikdy do argumentů, logu ani stavu', async () => {
    const token = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWYiLCJzIjoiWFlaIn0=';
    const { tunnel, procs, calls, logs } = setup({ mode: 'named', token, publicUrl: 'https://kviz.example.cz' });
    tunnel.start();
    expect(calls[0]?.args).toEqual(['tunnel', '--no-autoupdate', 'run']);
    expect(calls[0]?.env.TUNNEL_TOKEN).toBe(token);
    expect(calls[0]?.args.join(' ')).not.toContain(token);
    procs[0]?.say(`2026-12-10 ERR something failed token=${token}`);
    procs[0]?.say('2026-12-10 INF Registered tunnel connection connIndex=0');
    await tick();
    const status = tunnel.status();
    expect(status).toMatchObject({ mode: 'named', state: 'connected', url: 'https://kviz.example.cz' });
    expect(JSON.stringify(status)).not.toContain(token);
    expect(logs.join('\n')).not.toContain(token);
  });

  it('off: nic nespouští', () => {
    const { tunnel, calls } = setup({ mode: 'off' });
    tunnel.start();
    expect(calls).toHaveLength(0);
    expect(tunnel.status()).toMatchObject({ mode: 'off', state: 'off' });
    expect(tunnel.activeUrl()).toBeNull();
  });
});

describe('parseServerConfig', () => {
  const root = '/srv/anketovac';

  it('výchozí: quick tunel = veřejný režim i bez NODE_ENV (CORS jen vlastní origin, strop her, bez návratu podle jména)', () => {
    const c = parseServerConfig({}, root);
    expect(c.tunnel.mode).toBe('quick');
    expect(c.trustProxy).toEqual(['loopback']);
    expect(c.production).toBe(false);
    expect(c.secure).toBe(true);
    expect(c.corsOrigins).toEqual([]);
    expect(c.limits.maxActiveGames).toBe(20);
    expect(c.rejoinByName).toBe(false);
    expect(c.finishedGameRetentionHours).toBe(72);
    expect(c.http).toEqual({ requestTimeoutMs: 30_000, connectionTimeoutMs: 180_000 });
    expect(c.dbPath).toBe('/srv/anketovac/data/anketovac.db');
    expect(c.warnings).toEqual([]);
  });

  it('LAN režim (TUNNEL=off, bez produkce): vývojový CORS *, bez stropu her, návrat podle jména zapnutý', () => {
    const c = parseServerConfig({ TUNNEL: 'off' }, root);
    expect(c.secure).toBe(false);
    expect(c.corsOrigins).toEqual(['*']);
    expect(c.limits.maxActiveGames).toBe(0);
    expect(c.rejoinByName).toBe(true);
  });

  it('REJOIN_BY_NAME jde přepnout; zapnutý na veřejném serveru varuje', () => {
    expect(parseServerConfig({ TUNNEL: 'off', REJOIN_BY_NAME: '0' }, root).rejoinByName).toBe(false);
    const pub = parseServerConfig({ REJOIN_BY_NAME: '1' }, root);
    expect(pub.rejoinByName).toBe(true);
    expect(pub.warnings.join()).toMatch(/REJOIN_BY_NAME/);
    expect(parseServerConfig({ NODE_ENV: 'production', TUNNEL: 'off' }, root).rejoinByName).toBe(false);
  });

  it('limity realtime a HTTP z env', () => {
    const c = parseServerConfig({ TUNNEL: 'off', HTTP_RATE_LIMIT: '0', SOCKET_MAX_PER_IP: '50', SSE_MAX_STREAMS: '5', FINISHED_GAME_RETENTION_HOURS: '0', HTTP_REQUEST_TIMEOUT_MS: '5000' }, root);
    expect(c.limits.httpPerIpPerMinute).toBe(0);
    expect(c.limits.socketMaxPerIp).toBe(50);
    expect(c.limits.sseMaxStreams).toBe(5);
    expect(c.finishedGameRetentionHours).toBe(0);
    expect(c.http.requestTimeoutMs).toBe(5000);
  });

  it('produkce: CORS jen vlastní origin, strop her, logy info', () => {
    const c = parseServerConfig({ NODE_ENV: 'production', TUNNEL: 'off' }, root);
    expect(c.corsOrigins).toEqual([]);
    expect(c.limits.maxActiveGames).toBe(20);
    expect(c.logLevel).toBe('info');
    expect(c.trustProxy).toEqual([]);
  });

  it('named bez tokenu spadne na off s varováním; token se do configu dostane jen u named', () => {
    const noToken = parseServerConfig({ TUNNEL: 'named' }, root);
    expect(noToken.tunnel.mode).toBe('off');
    expect(noToken.warnings.join()).toMatch(/CLOUDFLARE_TUNNEL_TOKEN/);
    const named = parseServerConfig({ TUNNEL: 'named', CLOUDFLARE_TUNNEL_TOKEN: 'tok', PUBLIC_URL: 'https://kviz.example.cz/' }, root);
    expect(named.tunnel).toMatchObject({ mode: 'named', token: 'tok' });
    expect(named.publicUrl).toBe('https://kviz.example.cz');
    expect(parseServerConfig({ TUNNEL: 'quick', CLOUDFLARE_TUNNEL_TOKEN: 'tok' }, root).tunnel.token).toBeUndefined();
  });

  it('branding, GAME_DEFAULTS a limity; neplatné hodnoty se ignorují s varováním', () => {
    const c = parseServerConfig(
      {
        BRAND_NAME: 'Firemní kvíz',
        BRAND_ACCENT_COLOR: '#FF00AA',
        BRAND_BACKGROUND_COLOR: 'red;}body{display:none',
        BRAND_LOGO_URL: 'javascript:alert(1)',
        GAME_DEFAULTS: '{"maxPlayers":80,"introSec":4}',
        MAX_PLAYERS_PER_GAME: '150',
        MAX_ACTIVE_GAMES: '3',
        TRUST_PROXY: 'loopback, 172.16.0.0/12',
        CORS_ORIGINS: 'https://a.example/, https://b.example',
      },
      root,
    );
    expect(c.branding).toMatchObject({ name: 'Firemní kvíz', accentColor: '#ff00aa', backgroundColor: null, logoUrl: null });
    expect(c.gameDefaults).toEqual({ maxPlayers: 80, introSec: 4 });
    expect(c.limits).toMatchObject({ maxPlayersPerGame: 150, maxActiveGames: 3 });
    expect(c.trustProxy).toEqual(['loopback', '172.16.0.0/12']);
    expect(c.corsOrigins).toEqual(['https://a.example', 'https://b.example']);
    expect(c.warnings).toHaveLength(2);
    expect(parseServerConfig({ GAME_DEFAULTS: '{"maxPlayers":-1}' }, root).warnings.join()).toMatch(/GAME_DEFAULTS/);
  });

  it('slabý admin token se v produkci pozná; maskování nevypíše celé tajemství', () => {
    expect(adminTokenWeakness('kratky')).toMatch(/24/);
    expect(adminTokenWeakness('changeme-changeme-changeme-123')).toMatch(/výchozí/);
    expect(adminTokenWeakness('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toMatch(/různých/);
    expect(adminTokenWeakness('Zq3v9kP1xN7mB2wR8tY4uL6cH0dF5gJ')).toBeNull();
    const masked = maskSecret('Zq3v9kP1xN7mB2wR8tY4uL6cH0dF5gJ');
    expect(masked).not.toContain('Zq3v9kP1xN7mB2wR8tY4uL6cH0dF5gJ');
    expect(masked.startsWith('Zq3v')).toBe(true);
  });
});

describe('compileTrust / normalizeForwardedHeaders', () => {
  it('loopback, private a CIDR; věří jen přímému sousedovi', () => {
    const t = compileTrust(['loopback', '10.1.0.0/16']);
    expect(t?.('127.0.0.1', 0)).toBe(true);
    expect(t?.('::ffff:127.0.0.1', 0)).toBe(true);
    expect(t?.('::1', 0)).toBe(true);
    expect(t?.('10.1.2.3', 0)).toBe(true);
    expect(t?.('10.2.0.1', 0)).toBe(false);
    expect(t?.('127.0.0.1', 1)).toBe(false);
    expect(compileTrust(['private'])?.('172.18.0.5', 0)).toBe(true);
    expect(compileTrust([])).toBeNull();
    expect(() => compileTrust(['nesmysl'])).toThrow(/TRUST_PROXY/);
  });

  it('CF-Connecting-IP od důvěryhodné proxy přepíše X-Forwarded-For; od cizí adresy se hlavičky zahodí', () => {
    const trust = compileTrust(['loopback']);
    const h1: Record<string, string> = { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '1.2.3.4, 198.51.100.7' };
    normalizeForwardedHeaders(h1, '127.0.0.1', trust);
    expect(h1['x-forwarded-for']).toBe('198.51.100.7');
    const h2: Record<string, string> = { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-proto': 'https' };
    normalizeForwardedHeaders(h2, '192.168.1.50', trust);
    expect(h2).toEqual({});
    const h3: Record<string, string> = { 'cf-connecting-ip': 'nesmysl', 'x-forwarded-for': '198.51.100.8' };
    normalizeForwardedHeaders(h3, '127.0.0.1', trust);
    expect(h3['x-forwarded-for']).toBe('198.51.100.8');
  });
});

describe('brandIndexHtml', () => {
  const html = '<html><head><title>Anketovač · Webotvůrci</title></head><body></body></html>';
  it('výchozí branding nechá HTML beze změny', () => {
    expect(brandIndexHtml(html, publicBranding({ name: 'Anketovač · Webotvůrci', logoUrl: null, logoFile: null, accentColor: null, backgroundColor: null }))).toBe(html);
  });
  it('escapuje název a vloží barvy', () => {
    const out = brandIndexHtml(html, publicBranding({ name: '"><script>x</script>', logoUrl: 'https://x.example/l.png', logoFile: null, accentColor: '#112233', backgroundColor: null }));
    expect(out).not.toContain('<script>');
    expect(out).toContain('--aquamarine:#112233');
    expect(out).toContain('&quot;&gt;&lt;script&gt;');
  });
});
