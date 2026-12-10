// `npm run setup`: první spuštění. Vytvoří .env z .env.example (nebo doplní existující), vygeneruje silný ADMIN_TOKEN,
// zeptá se na pár věcí (nebo je vezme z env / --yes) a vypíše, jak pokračovat. Nic nemaže; existující hodnoty zachová.
//   npm run setup                 interaktivně
//   npm run setup -- --yes        bez otázek (hodnoty z env proměnných, jinak výchozí)
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const examplePath = join(root, '.env.example');
const nonInteractive = process.argv.includes('--yes') || process.argv.includes('-y') || !process.stdin.isTTY;

let content = existsSync(envPath) ? readFileSync(envPath, 'utf8') : existsSync(examplePath) ? readFileSync(examplePath, 'utf8') : '';
const current = parseEnv(content) as Record<string, string>;

function set(key: string, value: string): void {
  const line = `${key}=${value}`;
  const re = new RegExp(`^#?\\s*${key}=.*$`, 'm');
  content = re.test(content) ? content.replace(re, line) : `${content.replace(/\s*$/, '\n')}${line}\n`;
  current[key] = value;
}

const rl = nonInteractive ? null : createInterface({ input: process.stdin, output: process.stdout });
async function ask(key: string, question: string, fallback: string, validate?: (v: string) => string | null): Promise<string> {
  const preset = process.env[key]?.trim() || current[key]?.trim() || fallback;
  if (!rl) return preset;
  for (;;) {
    const answer = (await rl.question(`${question} [${preset || 'prázdné'}]: `)).trim() || preset;
    const error = validate?.(answer) ?? null;
    if (!error) return answer;
    console.log(`  ${error}`);
  }
}

console.log('\nAnketovač — první nastavení\n');

const tunnel = await ask('TUNNEL', 'Veřejný přístup přes Cloudflare tunel? quick = zdarma bez účtu, named = vlastní doména, off = jen místní síť', 'quick', (v) =>
  ['quick', 'named', 'off'].includes(v) ? null : 'Zadej quick, named nebo off.',
);
set('TUNNEL', tunnel);
if (tunnel === 'named') {
  const token = await ask('CLOUDFLARE_TUNNEL_TOKEN', 'Token tunelu (Cloudflare Zero Trust → Networks → Tunnels)', '', (v) => (v ? null : 'Token je pro named tunel povinný.'));
  set('CLOUDFLARE_TUNNEL_TOKEN', token);
  const url = await ask('PUBLIC_URL', 'Veřejná adresa (tvoje doména, např. https://kviz.example.cz)', '', (v) => (/^https:\/\//.test(v) ? null : 'Zadej adresu začínající https://'));
  set('PUBLIC_URL', url);
}
set('PORT', await ask('PORT', 'Port serveru', '3000', (v) => (/^\d{2,5}$/.test(v) ? null : 'Port je číslo.')));
const brand = await ask('BRAND_NAME', 'Název akce / aplikace (titulek stránky)', 'Anketovač · Webotvůrci');
set('BRAND_NAME', brand);
const production = await ask('NODE_ENV', 'Produkční režim (production = přísnější limity, token se nevypisuje celý)', 'production', (v) =>
  ['production', 'development'].includes(v) ? null : 'Zadej production nebo development.',
);
set('NODE_ENV', production);

let generated = false;
if (!current.ADMIN_TOKEN?.trim() && !process.env.ADMIN_TOKEN) {
  set('ADMIN_TOKEN', randomBytes(24).toString('base64url'));
  generated = true;
}
rl?.close();

writeFileSync(envPath, content, { mode: 0o600 });
// writeFileSync({ mode }) nemění práva existujícího souboru (např. .env zkopírovaný s 0644) → explicitně.
if (process.platform !== 'win32') {
  try {
    chmodSync(envPath, 0o600);
  } catch (err) {
    console.warn(`⚠ Práva ${envPath} nejde nastavit na 0600: ${(err as Error).message}`);
  }
}
console.log(`\n✔ Uloženo do ${envPath}${generated ? ' (vygenerován nový ADMIN_TOKEN)' : ''}`);

if (tunnel !== 'off') {
  const which = spawnSync(process.env.CLOUDFLARED_BIN || 'cloudflared', ['--version'], { encoding: 'utf8' });
  if (which.error) {
    console.log('\n⚠ cloudflared není nainstalovaný. Bez něj poběží hra jen v místní síti.');
    console.log('  macOS: brew install cloudflared · Debian/Ubuntu: sudo apt install cloudflared · Windows: winget install --id Cloudflare.cloudflared');
  } else {
    console.log(`✔ ${which.stdout.trim().split('\n')[0]}`);
  }
}

const built = existsSync(join(root, 'dist', 'web', 'index.html'));
console.log('\nDalší kroky:');
if (!built) console.log('  npm run build      # sestaví frontend (stačí jednou po každé aktualizaci)');
console.log('  npm start          # spustí server; adresy a veřejný odkaz vypíše do konzole');
console.log(`\nAdmin token najdeš v .env (ADMIN_TOKEN). Kapitán: <adresa>/captain${tunnel === 'quick' ? '\nQuick tunel dostane při každém startu novou adresu *.trycloudflare.com — QR kód se přizpůsobí sám.' : ''}\n`);
