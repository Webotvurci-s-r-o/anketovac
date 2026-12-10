// Produkční nasazení: healthz, bezpečnostní hlavičky (CSP/HSTS), důvěra k proxy (CF-Connecting-IP), CORS,
// autorizace všech admin endpointů, branding v index.html, stav tunelu, limity her a hráčů, snapshot při vypnutí.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import type { BuildAppOptions } from '../../src/server/app.ts';
import { Db } from '../../src/server/db.ts';
import { registerMcp } from '../../src/server/mcpHttp.ts';
import { HSTS_VALUE } from '../../src/server/security.ts';
import type { TunnelStatus } from '../../src/server/tunnel.ts';
import { DEFAULT_BRAND_NAME } from '../../src/server/serverConfig.ts';

const ADMIN = 'deploy-admin-token-0123456789abcdef';
const apps: FastifyInstance[] = [];

afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
});

async function make(extra: Partial<BuildAppOptions> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ dbPath: ':memory:', adminToken: ADMIN, quizzesDir: null, ...extra });
  apps.push(app);
  return app;
}

const quizBody = {
  title: 'Nasazení',
  questions: [{ type: 'choice', text: 'Otázka?', answers: [{ text: 'A', correct: true }, { text: 'B' }] }],
};

async function newQuiz(app: FastifyInstance): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/quizzes', headers: { authorization: `Bearer ${ADMIN}` }, payload: quizBody });
  return (r.json() as { id: string }).id;
}

async function newGame(app: FastifyInstance, config: Record<string, unknown> = {}): Promise<{ status: number; json: any }> {
  const quizId = await newQuiz(app);
  const r = await app.inject({ method: 'POST', url: '/api/v1/games', headers: { authorization: `Bearer ${ADMIN}` }, payload: { quizId, config } });
  return { status: r.statusCode, json: r.json() };
}

describe('healthz', () => {
  it('odpovídá bez autorizace a neprozrazuje nic citlivého', async () => {
    const app = await make();
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).not.toContain(ADMIN);
  });
});

describe('autorizace: žádný admin endpoint bez tokenu', () => {
  // Veřejné cesty (záměrně bez admin tokenu): hráč, plátno bez ovládání, dokumentace, branding.
  const PUBLIC = new Set([
    'GET /health',
    'GET /branding',
    'GET /openapi.json',
    'POST /join',
    // Bez tokenu vrací veřejný pohled plátna (bez správných odpovědí před reveal, viz secrecy testy):
    'GET /games/{id}',
    'GET /games/{id}/leaderboard',
    'GET /games/{id}/join-info',
  ]);
  // Hráčské endpointy (token hráče se ověřuje až po validaci těla) vrátí bez tokenu 400/401 — obojí je odmítnutí.
  const REJECTED = new Set([401, 400, 403, 404]);

  it('každá cesta z OpenAPI mimo veřejný seznam odmítne požadavek bez tokenu (401), /mcp taky', async () => {
    const app = await make({ extend: (a, ctx) => registerMcp(a, ctx) });
    await app.ready();
    const spec = app.swagger() as { paths: Record<string, Record<string, unknown>> };
    const checked: string[] = [];
    const leaks: string[] = [];
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const method of Object.keys(methods)) {
        const key = `${method.toUpperCase()} ${path}`;
        if (PUBLIC.has(key)) continue;
        const url = `/api/v1${path.replace(/\{[^}]+\}/g, 'x')}`;
        const r = await app.inject({ method: method.toUpperCase() as 'GET', url, ...(method === 'get' || method === 'delete' ? {} : { payload: {} }) });
        checked.push(key);
        if (!REJECTED.has(r.statusCode)) leaks.push(`${key} → ${r.statusCode}`);
      }
    }
    expect(leaks).toEqual([]);
    expect(checked.length).toBeGreaterThan(30);
    const mcp = await app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(mcp.statusCode).toBe(401);
  });

  it('admin-only cesty dávají přesně 401 (ne 400/404) — autorizace běží před validací', async () => {
    const app = await make({ extend: (a, ctx) => registerMcp(a, ctx) });
    for (const [method, url] of [
      ['GET', '/api/v1/info'],
      ['GET', '/api/v1/system/tunnel'],
      ['PUT', '/api/v1/system/public-url'],
      ['GET', '/api/v1/games'],
      ['POST', '/api/v1/games'],
      ['GET', '/api/v1/quizzes'],
      ['POST', '/api/v1/quizzes'],
      ['GET', '/api/v1/games/x/events'],
      ['GET', '/api/v1/games/x/events?token=spatny'],
    ] as const) {
      const r = await app.inject({ method, url, ...(method === 'GET' ? {} : { payload: {} }) });
      expect(r.statusCode, `${method} ${url}`).toBe(401);
    }
  });
});

describe('stav tunelu (GET /system/tunnel)', () => {
  it('bez tunelu hlásí off; s tunelem vrací stav a veřejnou adresu jde do QR kódu; token nikde', async () => {
    const off = await make();
    const r0 = await off.inject({ method: 'GET', url: '/api/v1/system/tunnel', headers: { authorization: `Bearer ${ADMIN}` } });
    expect(r0.json()).toMatchObject({ mode: 'off', state: 'off', url: null });

    const status: TunnelStatus = { mode: 'quick', state: 'connected', url: 'https://abc-def.trycloudflare.com', connections: 4, restarts: 0, message: null, since: 1, pid: 42 };
    const app = await make({ tunnel: { status: () => status, activeUrl: () => status.url } });
    const r = await app.inject({ method: 'GET', url: '/api/v1/system/tunnel', headers: { authorization: `Bearer ${ADMIN}` } });
    expect(r.json()).toMatchObject({ mode: 'quick', state: 'connected', url: 'https://abc-def.trycloudflare.com' });
    const info = await app.inject({ method: 'GET', url: '/api/v1/info', headers: { authorization: `Bearer ${ADMIN}` } });
    expect(info.json()).toMatchObject({ publicUrl: 'https://abc-def.trycloudflare.com', publicUrlSource: 'tunnel', tunnel: { state: 'connected' } });
    // Ruční přepis Kapitána má pořád přednost.
    const put = await app.inject({ method: 'PUT', url: '/api/v1/system/public-url', headers: { authorization: `Bearer ${ADMIN}` }, payload: { url: 'http://192.168.1.5:3000' } });
    expect(put.json()).toMatchObject({ publicUrl: 'http://192.168.1.5:3000', publicUrlSource: 'admin' });
  });
});

describe('bezpečnostní hlavičky', () => {
  it('CSP s vlastními skripty, bez HSTS na http; HSTS jen přes HTTPS od důvěryhodné proxy', async () => {
    const app = await make({ trustProxy: ['loopback'] });
    const plain = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(plain.headers['content-security-policy']).toContain("script-src 'self'");
    expect(plain.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(plain.headers['x-frame-options']).toBe('DENY');
    expect(plain.headers['referrer-policy']).toBe('no-referrer');
    expect(plain.headers['strict-transport-security']).toBeUndefined();

    const viaTunnel = await app.inject({ method: 'GET', url: '/api/v1/health', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-proto': 'https' } });
    expect(viaTunnel.headers['strict-transport-security']).toBe(HSTS_VALUE);

    const spoofed = await app.inject({ method: 'GET', url: '/api/v1/health', remoteAddress: '203.0.113.9', headers: { 'x-forwarded-proto': 'https' } });
    expect(spoofed.headers['strict-transport-security']).toBeUndefined();
  });

  it('externí logo přidá svůj origin do img-src', async () => {
    const app = await make({ branding: { name: 'Akce', logoUrl: 'https://cdn.example.cz/logo.svg', logoFile: null, accentColor: null, backgroundColor: null } });
    const r = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(r.headers['content-security-policy']).toContain('img-src \'self\' data: blob: https://cdn.example.cz');
  });
});

describe('skutečná IP klienta za tunelem', () => {
  const join = (app: FastifyInstance, code: string, name: string, remoteAddress: string, cf?: string) =>
    app.inject({ method: 'POST', url: '/api/v1/join', remoteAddress, headers: cf ? { 'cf-connecting-ip': cf } : {}, payload: { code, name } });

  it('CF-Connecting-IP od cloudflared (loopback) odliší hráče; strop hráčů na IP se počítá podle skutečné IP', async () => {
    const app = await make({ trustProxy: ['loopback'], rateLimit: { maxPlayersPerIp: 1 } });
    const g = await newGame(app);
    expect((await join(app, g.json.code, 'Anna', '127.0.0.1', '198.51.100.1')).statusCode).toBe(201);
    expect((await join(app, g.json.code, 'Boris', '127.0.0.1', '198.51.100.2')).statusCode).toBe(201);
    const third = await join(app, g.json.code, 'Cyril', '127.0.0.1', '198.51.100.1');
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('TOO_MANY_PLAYERS_FROM_IP');
  });

  it('od nedůvěryhodné adresy se CF-Connecting-IP i X-Forwarded-For ignorují (nejde podvrhnout)', async () => {
    const app = await make({ trustProxy: ['loopback'], rateLimit: { maxPlayersPerIp: 1 } });
    const g = await newGame(app);
    expect((await join(app, g.json.code, 'Anna', '203.0.113.7', '198.51.100.1')).statusCode).toBe(201);
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/join',
      remoteAddress: '203.0.113.7',
      headers: { 'cf-connecting-ip': '198.51.100.99', 'x-forwarded-for': '198.51.100.98' },
      payload: { code: g.json.code, name: 'Boris' },
    });
    expect(r.statusCode).toBe(429);
  });

  it('rate limit joinů se počítá na skutečnou IP, ne na společný loopback cloudflared', async () => {
    const app = await make({ trustProxy: ['loopback'], rateLimit: { join: { max: 2, timeWindow: '1 minute' }, maxPlayersPerIp: 0 } });
    const g = await newGame(app);
    for (let i = 0; i < 2; i++) expect((await join(app, g.json.code, `A${i}`, '127.0.0.1', '198.51.100.1')).statusCode).toBe(201);
    expect((await join(app, g.json.code, 'A3', '127.0.0.1', '198.51.100.1')).statusCode).toBe(429);
    expect((await join(app, g.json.code, 'B1', '127.0.0.1', '198.51.100.2')).statusCode).toBe(201);
  });
});

describe('CORS', () => {
  it('výchozí (vývoj) pustí kohokoli; s prázdným seznamem jen vlastní origin; se seznamem jen vyjmenované', async () => {
    const dev = await make();
    expect((await dev.inject({ method: 'GET', url: '/api/v1/health', headers: { origin: 'https://cizi.example' } })).headers['access-control-allow-origin']).toBe('*');

    const prod = await make({ corsOrigins: [] });
    const r = await prod.inject({ method: 'GET', url: '/api/v1/health', headers: { origin: 'https://cizi.example' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    const pre = await prod.inject({ method: 'OPTIONS', url: '/api/v1/games', headers: { origin: 'https://cizi.example', 'access-control-request-method': 'POST' } });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();

    const listed = await make({ corsOrigins: ['https://moje.example'] });
    const ok = await listed.inject({ method: 'GET', url: '/api/v1/health', headers: { origin: 'https://moje.example' } });
    expect(ok.headers['access-control-allow-origin']).toBe('https://moje.example');
    const no = await listed.inject({ method: 'GET', url: '/api/v1/health', headers: { origin: 'https://cizi.example' } });
    expect(no.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('branding', () => {
  it('výchozí: index.html beze změny, GET /branding vrací výchozí název', async () => {
    const app = await make();
    const b = await app.inject({ method: 'GET', url: '/api/v1/branding' });
    expect(b.json()).toMatchObject({ name: DEFAULT_BRAND_NAME, logoUrl: null, custom: false });
    const html = await app.inject({ method: 'GET', url: '/' });
    expect(html.statusCode).toBe(200);
    expect(html.body).not.toContain('anketovac-branding');
  });

  it('vlastní název, barvy a logo ze souboru se vloží do index.html (i SPA cest) a logo se servíruje', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anketovac-brand-'));
    const logoFile = join(dir, 'logo.svg');
    writeFileSync(logoFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    const app = await make({ branding: { name: 'Firemní <kvíz>', logoUrl: null, logoFile, accentColor: '#ff0000', backgroundColor: '#101010' } });
    for (const url of ['/', '/captain', '/index.html']) {
      const html = await app.inject({ method: 'GET', url });
      expect(html.statusCode, url).toBe(200);
      expect(html.body).toContain('<title>Firemní &lt;kvíz&gt;</title>');
      expect(html.body).toContain('--aquamarine:#ff0000');
      expect(html.body).toContain('--oxford-blue:#101010');
      expect(html.body).toContain('name="anketovac-branding"');
      expect(html.body).not.toContain('<kvíz>');
    }
    const logo = await app.inject({ method: 'GET', url: '/branding/logo' });
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toContain('image/svg+xml');
    expect((await app.inject({ method: 'GET', url: '/api/v1/branding' })).json()).toMatchObject({ name: 'Firemní <kvíz>', logoUrl: '/branding/logo', custom: true });
  });
});

describe('limity nasazení', () => {
  it('MAX_ACTIVE_GAMES: další rozehraná hra se nezaloží (429 TOO_MANY_GAMES)', async () => {
    const app = await make({ maxActiveGames: 1 });
    expect((await newGame(app)).status).toBe(201);
    const second = await newGame(app);
    expect(second.status).toBe(429);
    expect(second.json.error.code).toBe('TOO_MANY_GAMES');
  });

  it('MAX_PLAYERS_PER_GAME přebije config hry; GAME_DEFAULTS jde pod konfiguraci hry', async () => {
    const app = await make({ maxPlayersPerGame: 50, gameDefaults: { maxPlayers: 30, introSec: 7 } });
    const capped = await newGame(app, { maxPlayers: 500 });
    expect(capped.json.config.maxPlayers).toBe(50);
    const defaults = await newGame(app);
    expect(defaults.json.config.maxPlayers).toBe(30);
    expect(defaults.json.config.introSec).toBe(7);
    const override = await newGame(app, { introSec: 2 });
    expect(override.json.config.introSec).toBe(2);
  });
});

describe('graceful shutdown', () => {
  it('app.close() uloží snapshot her do SQLite a hra se po restartu obnoví', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anketovac-shutdown-'));
    const dbPath = join(dir, 'db.sqlite');
    const db = new Db(dbPath);
    const app = await buildApp({ db, adminToken: ADMIN, quizzesDir: null });
    const g = await newGame(app);
    await app.inject({ method: 'POST', url: '/api/v1/join', payload: { code: g.json.code, name: 'Anna' } });
    await app.close();
    db.close();

    const db2 = new Db(dbPath);
    const app2 = await buildApp({ db: db2, adminToken: ADMIN, quizzesDir: null });
    apps.push(app2);
    const state = await app2.inject({ method: 'GET', url: `/api/v1/games/${g.json.id}`, headers: { authorization: `Bearer ${ADMIN}` } });
    expect(state.statusCode).toBe(200);
    expect(state.json().players.map((p: { name: string }) => p.name)).toContain('Anna');
    await app2.close();
    apps.pop();
    db2.close();
  });
});
