// Vstup serveru: `npm start` → `node src/server/index.ts`. Konfigurace z .env / env (viz .env.example a serverConfig.ts).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp, REPO_ROOT } from './app.ts';
import { Db } from './db.ts';
import { ensureAdminToken, loadEnv } from './env.ts';
import { lanAddresses } from './net.ts';
import { QuizInputSchema } from '../shared/schemas.ts';
import { QuizStore } from './quizStore.ts';
import { registerMcp } from './mcpHttp.ts';
import { adminTokenWeakness, maskSecret, parseServerConfig } from './serverConfig.ts';
import { CloudflareTunnel } from './tunnel.ts';

loadEnv(REPO_ROOT);
const config = parseServerConfig(process.env, REPO_ROOT);
for (const w of config.warnings) console.warn(`  ⚠ ${w}`);

const { token: adminToken, generated, storedIn } = ensureAdminToken(REPO_ROOT, config.adminTokenFile);
// Veřejný režim (produkce NEBO tunel na internet): slabý token = odmítnout start, bez ohledu na NODE_ENV.
if (config.secure) {
  const weak = adminTokenWeakness(adminToken);
  if (weak) {
    const why = config.production ? 'pro produkci' : `pro veřejný server (TUNNEL=${config.tunnel.mode})`;
    console.error(`\n  ADMIN_TOKEN je ${why} slabý (${weak}). Smaž ho z .env (vygeneruje se nový) nebo nastav silný:\n    node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"\n  Jen pro místní síť: TUNNEL=off.\n`);
    process.exit(1);
  }
}

const { port } = config;
const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };

const rateLimit = {
  ...(config.limits.joinPerMinute ? { join: { max: config.limits.joinPerMinute, timeWindow: '1 minute' } } : {}),
  ...(config.limits.publicReadPerMinute ? { publicRead: { max: config.limits.publicReadPerMinute, windowMs: 60_000 } } : {}),
  ...(config.limits.httpPerIpPerMinute !== undefined ? { httpPerIpPerMinute: config.limits.httpPerIpPerMinute } : {}),
  ...(config.limits.maxPlayersPerIp !== undefined ? { maxPlayersPerIp: config.limits.maxPlayersPerIp } : {}),
  ...(config.limits.allowLoopback ? { allowLoopback: true } : {}),
};

// Strukturované logy (JSON, pino) v produkci; čitelný výstup do konzole při vývoji. Tokeny se maskují (app.ts).
const tunnel = new CloudflareTunnel({
  mode: config.tunnel.mode,
  port,
  token: config.tunnel.token,
  publicUrl: config.publicUrl,
  binary: config.tunnel.binary,
  log: (level, message) => tunnelLog(level, message),
});
let tunnelLog: (level: 'info' | 'warn' | 'error' | 'debug', message: string) => void = (level, message) => {
  if (level !== 'debug') console[level === 'info' ? 'log' : level](`  [tunel] ${message}`);
};

const db = new Db(config.dbPath);
const app = await buildApp({
  db,
  adminToken,
  port,
  version: pkg.version,
  watchQuizzes: true,
  rateLimit,
  extend: (a, ctx) => registerMcp(a, ctx),
  ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
  logger: { level: config.logLevel, ...(config.production ? { base: { app: 'anketovac' } } : {}) },
  quizLog: (m) => console.log(`  ${m}`),
  logClientIp: !config.production,
  logRequests: !config.production || /^(1|true|yes|on)$/i.test(process.env.LOG_REQUESTS ?? ''),
  trustProxy: config.trustProxy,
  corsOrigins: config.corsOrigins,
  branding: config.branding,
  tunnel,
  maxActiveGames: config.limits.maxActiveGames,
  maxPlayersPerGame: config.limits.maxPlayersPerGame,
  ...(config.gameDefaults ? { gameDefaults: config.gameDefaults } : {}),
  rejoinByName: config.rejoinByName,
  sseQueryToken: !config.secure,
  finishedGameRetentionHours: config.finishedGameRetentionHours,
  requestTimeoutMs: config.http.requestTimeoutMs,
  connectionTimeoutMs: config.http.connectionTimeoutMs,
  realtimeLimits: {
    ...(config.limits.socketMaxPerIp !== undefined ? { socketMaxPerIp: config.limits.socketMaxPerIp } : {}),
    ...(config.limits.socketMaxTotal !== undefined ? { socketMaxTotal: config.limits.socketMaxTotal } : {}),
    ...(config.limits.socketMessagesPer10s ? { socketMessagesPer10s: config.limits.socketMessagesPer10s } : {}),
    ...(config.limits.socketMaxBufferKb ? { socketMaxBufferBytes: config.limits.socketMaxBufferKb * 1024 } : {}),
    ...(config.limits.sseMaxStreams !== undefined ? { sseMaxStreams: config.limits.sseMaxStreams } : {}),
    ...(config.limits.sseMaxBufferKb ? { sseMaxBufferBytes: config.limits.sseMaxBufferKb * 1024 } : {}),
  },
});
if (config.production) tunnelLog = (level, message) => app.log[level]({ component: 'tunnel' }, message);

// Seed: prázdná databáze a prázdná složka quizzes/ → ukázkový kvíz.
const store = new QuizStore(db);
if (store.count() === 0) {
  const seed = join(REPO_ROOT, 'docs', 'priklad-kviz.json');
  if (existsSync(seed)) {
    const parsed = QuizInputSchema.safeParse(JSON.parse(readFileSync(seed, 'utf8')));
    if (parsed.success) {
      store.create(parsed.data, { slugMode: 'rename' });
      console.log('  Databáze byla prázdná — naimportován ukázkový kvíz (docs/priklad-kviz.json).');
    }
  }
}

await app.listen({ host: config.host, port });

// Tunel až po listen (cloudflared se hned připojuje na náš port).
tunnel.start();
process.on('exit', () => tunnel.killNow());
const tunnelStatus = config.tunnel.mode === 'off' ? tunnel.status() : await tunnel.waitReady(20_000);

const addresses = lanAddresses(port);
const captainHost = tunnelStatus.url ?? config.publicUrl ?? addresses[0]?.url ?? `http://localhost:${port}`;
const line = '─'.repeat(64);
console.log(`\n${line}\n  ${config.branding.name} běží na portu ${port}${config.production ? ' (produkce)' : ''}\n${line}`);
if (config.tunnel.mode !== 'off') {
  console.log(
    `  ⚠ HRA JE VEŘEJNÁ: Cloudflare tunel (${config.tunnel.mode}) ji zpřístupnil na internetu — připojit se může kdokoli s odkazem.\n` +
      `    Platí bezpečné nastavení: token v logu jen zkráceně, CORS jen vlastní origin, strop her, návrat hráče podle jména ${config.rejoinByName ? 'ZAPNUTÝ (REJOIN_BY_NAME=1)' : 'vypnutý (jen odkaz od Kapitána)'}.\n` +
      `    Jen pro místní síť spusť s TUNNEL=off.${config.tunnel.mode === 'quick' ? '\n    Quick tunel je na vyzkoušení a menší akce (bez záruky, max. 200 souběžných požadavků); na ostrou akci použij TUNNEL=named.' : ''}`,
  );
  if (tunnelStatus.url) console.log(`  Veřejná adresa (Cloudflare tunel ${config.tunnel.mode}):\n    ${tunnelStatus.url}   ← sem se připojí kdokoli`);
  else console.log(`  Cloudflare tunel (${config.tunnel.mode}): ${tunnelStatus.message ?? 'zatím bez veřejné adresy, zkouším dál…'}`);
}
console.log('  Adresy v síti:');
for (const a of addresses) console.log(`    ${a.url}   (${a.name}${a.private ? '' : ', ne-soukromá'})`);
if (addresses.length === 0) console.log(`    http://localhost:${port}`);
const where = storedIn ? ` (uložen v ${storedIn})` : '';
if (config.secure) {
  // Ve veřejném režimu se celý token do logu nevypisuje (logy často končí v cizích systémech).
  console.log(`\n  Admin token: ${maskSecret(adminToken)}${generated ? ' — nově vygenerovaný' : ''}${where}`);
  console.log(`  Kapitán:\n    ${captainHost}/captain   (přihlas se admin tokenem)`);
  console.log(`  Plátno:\n    ${captainHost}/screen`);
} else {
  console.log(`\n  Admin token${generated ? ' (nově vygenerovaný)' : ''}${where}:\n    ${adminToken}`);
  console.log(`\n  Kapitán:\n    ${captainHost}/captain#token=${adminToken}`);
  console.log(`  Plátno (ovládání z jedné obrazovky):\n    ${captainHost}/screen#token=${adminToken}`);
}
console.log(`  API dokumentace:\n    ${captainHost}/api/docs`);
console.log(`  Složka kvízů: ${join(REPO_ROOT, 'quizzes')}\n${line}\n`);

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  console.log(`\n${signal} — vypínám (ukládám hry, zavírám spojení, končím tunel)…`);
  const force = setTimeout(() => {
    console.error('Vypnutí trvá moc dlouho, končím natvrdo.');
    process.exit(1);
  }, 15_000);
  force.unref();
  try {
    await tunnel.stop();
    // app.close(): preClose zavře SSE a sockety, onClose uloží snapshot všech her do SQLite.
    await app.close();
  } catch (err) {
    console.error('Chyba při vypínání:', err);
  } finally {
    db.close();
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
