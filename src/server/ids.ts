import { randomBytes, randomInt } from 'node:crypto';

/** Krátké náhodné ID (hex), např. `a3f19c0b2e44`. */
export function randomId(bytes = 6): string {
  return randomBytes(bytes).toString('hex');
}

/** Dlouhý token (hráč, admin) — URL-safe. */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url');
}

/** Šestimístný kód hry bez úvodní nuly. */
export function randomGameCode(): string {
  return String(randomInt(100000, 1000000));
}
