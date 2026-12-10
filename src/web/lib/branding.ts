// Vlastní vzhled nasazení (BRAND_* na serveru). Server ho vkládá do index.html jako <meta name="anketovac-branding">,
// takže je k dispozici synchronně při startu (bez dalšího požadavku a bez inline skriptu). Stejná data: GET /api/v1/branding.
export interface Branding {
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  custom: boolean;
}

const DEFAULT: Branding = { name: 'Anketovač · Webotvůrci', logoUrl: null, accentColor: null, backgroundColor: null, custom: false };

function read(): Branding {
  try {
    const raw = document.querySelector('meta[name="anketovac-branding"]')?.getAttribute('content');
    if (!raw) return DEFAULT;
    const parsed = JSON.parse(raw) as Partial<Branding>;
    return { ...DEFAULT, ...parsed };
  } catch {
    return DEFAULT;
  }
}

export const branding: Branding = typeof document === 'undefined' ? DEFAULT : read();

/** Krátký název do titulku záložky („Kapitán · <název>“). */
export const appTitle = branding.custom ? branding.name : 'Anketovač';
