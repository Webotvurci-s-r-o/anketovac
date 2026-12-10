// Zjištění adresy serveru a admin tokenu pro MCP, CLI i zátěžový skript.
// Priorita: argumenty > env (ANKETOVAC_URL / ANKETOVAC_TOKEN) > `.env` v repu (PORT, ADMIN_TOKEN) > http://localhost:3000.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface Connection {
  baseUrl: string;
  token: string;
}

function readDotEnv(): Record<string, string> {
  const path = join(REPO_ROOT, '.env');
  if (!existsSync(path)) return {};
  try {
    return parseEnv(readFileSync(path, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** ADMIN_TOKEN_FILE (Docker: token vygenerovaný do datového volume). */
function readTokenFile(file: string | undefined): string {
  if (!file) return '';
  const path = resolve(REPO_ROOT, file);
  try {
    return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
  } catch {
    return '';
  }
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
}

export function resolveConnection(opts: { url?: string | undefined; token?: string | undefined } = {}, env: NodeJS.ProcessEnv = process.env): Connection {
  const dot = readDotEnv();
  const port = env.PORT || dot.PORT || '3000';
  const baseUrl = normalizeBaseUrl(opts.url || env.ANKETOVAC_URL || `http://localhost:${port}`);
  const token = opts.token || env.ANKETOVAC_TOKEN || env.ADMIN_TOKEN || dot.ADMIN_TOKEN || readTokenFile(env.ADMIN_TOKEN_FILE || dot.ADMIN_TOKEN_FILE) || '';
  return { baseUrl, token };
}
