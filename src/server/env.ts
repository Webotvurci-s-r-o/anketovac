// Načtení .env a zajištění ADMIN_TOKEN (při prvním startu se vygeneruje a zapíše do .env).
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomToken } from './ids.ts';

/**
 * Soubor s tajemstvím (.env, admin token) smí číst jen vlastník: existující soubor s právy pro skupinu/ostatní
 * se zpřísní na 0600. `writeFileSync({ mode })` práva existujícího souboru nemění, proto explicitní chmod.
 * Na systémech bez POSIX práv (Windows) nebo cizím souboru se jen varuje.
 */
export function restrictSecretFile(path: string, warn: (m: string) => void = (m) => console.warn(`  ⚠ ${m}`)): void {
  if (process.platform === 'win32' || !existsSync(path)) return;
  try {
    const st = statSync(path);
    if ((st.mode & 0o077) === 0) return;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      warn(`${path} patří jinému uživateli a čtou ho i ostatní (${(st.mode & 0o777).toString(8)}) — zkontroluj práva.`);
      return;
    }
    chmodSync(path, 0o600);
  } catch (err) {
    warn(`Práva souboru ${path} nejde zpřísnit na 0600: ${(err as Error).message}`);
  }
}

export function loadEnv(repoRoot: string): void {
  const path = join(repoRoot, '.env');
  restrictSecretFile(path);
  if (existsSync(path)) {
    try {
      process.loadEnvFile(path);
    } catch (err) {
      console.warn(`Soubor .env se nepodařilo načíst: ${(err as Error).message}`);
    }
  }
}

/**
 * Vrátí ADMIN_TOKEN z prostředí; když chybí, zkusí `tokenFile` (ADMIN_TOKEN_FILE, např. v datovém volume Dockeru)
 * a jinak ho vygeneruje a zapíše — do `tokenFile`, je-li zadaný, jinak do `.env` v kořeni repa (práva 0600).
 */
export function ensureAdminToken(repoRoot: string, tokenFile?: string): { token: string; generated: boolean; storedIn: string | null } {
  const existing = process.env.ADMIN_TOKEN?.trim();
  if (existing) return { token: existing, generated: false, storedIn: null };

  if (tokenFile && existsSync(tokenFile)) {
    restrictSecretFile(tokenFile);
    const fromFile = readFileSync(tokenFile, 'utf8').trim();
    if (fromFile) {
      process.env.ADMIN_TOKEN = fromFile;
      return { token: fromFile, generated: false, storedIn: tokenFile };
    }
  }

  const token = randomToken(24);
  if (tokenFile) {
    mkdirSync(dirname(tokenFile), { recursive: true, mode: 0o700 });
    writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
    restrictSecretFile(tokenFile);
    process.env.ADMIN_TOKEN = token;
    return { token, generated: true, storedIn: tokenFile };
  }

  const path = join(repoRoot, '.env');
  let content: string;
  if (existsSync(path)) content = readFileSync(path, 'utf8');
  else if (existsSync(join(repoRoot, '.env.example'))) content = readFileSync(join(repoRoot, '.env.example'), 'utf8');
  else content = '';

  if (/^ADMIN_TOKEN=.*$/m.test(content)) content = content.replace(/^ADMIN_TOKEN=.*$/m, `ADMIN_TOKEN=${token}`);
  else content = `${content.replace(/\s*$/, '\n')}ADMIN_TOKEN=${token}\n`;
  writeFileSync(path, content, { mode: 0o600 });
  restrictSecretFile(path);
  process.env.ADMIN_TOKEN = token;
  return { token, generated: true, storedIn: '.env' };
}
