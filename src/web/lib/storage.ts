// localStorage obalený try/catch (anonymní okna, zakázané úložiště → tiše nic).

export function load<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export function save(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* úložiště není k dispozici */
  }
}

export const KEYS = {
  session: 'anketovac.session',
  profile: 'anketovac.profile',
  adminToken: 'anketovac.adminToken',
  muted: 'anketovac.muted',
  playerSound: 'anketovac.playerSound',
  captainGame: 'anketovac.captainGame',
} as const;

/** Admin token z `#token=…` v URL (a odstraní ho z adresního řádku, ať nezůstane v historii sdílení). */
export function tokenFromHash(strip = false): string | null {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const token = params.get('token');
  if (token && strip) {
    params.delete('token');
    const rest = params.toString();
    window.history.replaceState(null, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));
  }
  return token && token.trim() ? token.trim() : null;
}
