// Vlastní vzhled nasazení (BRAND_*): název, logo, barvy. Server je vloží do index.html (meta + :root styl),
// takže frontend je zná hned při prvním vykreslení bez dalšího požadavku a bez inline skriptu (CSP).
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { Branding } from './serverConfig.ts';
import { DEFAULT_BRAND_NAME } from './serverConfig.ts';

export const BRAND_LOGO_PATH = '/branding/logo';

/** Co vidí klient (GET /api/v1/branding a meta tag v index.html). */
export interface PublicBranding {
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  custom: boolean;
}

export const DEFAULT_BRANDING: Branding = { name: DEFAULT_BRAND_NAME, logoUrl: null, logoFile: null, accentColor: null, backgroundColor: null };

export function publicBranding(b: Branding): PublicBranding {
  const logoUrl = b.logoFile ? BRAND_LOGO_PATH : b.logoUrl;
  return {
    name: b.name,
    logoUrl,
    accentColor: b.accentColor,
    backgroundColor: b.backgroundColor,
    custom: b.name !== DEFAULT_BRAND_NAME || logoUrl !== null || b.accentColor !== null || b.backgroundColor !== null,
  };
}

const LOGO_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** Načte soubor loga (BRAND_LOGO_FILE). Max 2 MB, jen obrázkové typy. */
export function loadLogoFile(path: string): { body: Buffer; type: string } {
  const type = LOGO_TYPES[extname(path).toLowerCase()];
  if (!type) throw new Error(`BRAND_LOGO_FILE: nepodporovaný typ souboru ${extname(path) || '(bez přípony)'} — použij svg, png, jpg, webp nebo gif.`);
  if (!existsSync(path)) throw new Error(`BRAND_LOGO_FILE: soubor ${path} neexistuje.`);
  const body = readFileSync(path);
  if (body.length > 2 * 1024 * 1024) throw new Error('BRAND_LOGO_FILE: logo je větší než 2 MB.');
  return { body, type };
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Vloží branding do index.html: <title>, meta `anketovac-branding` (JSON) a přepis CSS proměnných. */
export function brandIndexHtml(html: string, branding: PublicBranding): string {
  if (!branding.custom) return html;
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(branding.name)}</title>`);
  const vars: string[] = [];
  // Barvy jsou ověřené jako #rrggbb (serverConfig), do stylu jdou bez rizika injekce.
  if (branding.accentColor) vars.push(`--aquamarine:${branding.accentColor}`, `--answer-1:${branding.accentColor}`);
  if (branding.backgroundColor) vars.push(`--oxford-blue:${branding.backgroundColor}`);
  const head = [
    `<meta name="anketovac-branding" content="${escapeHtml(JSON.stringify(branding))}" />`,
    vars.length ? `<style id="anketovac-branding">:root{${vars.join(';')}}</style>` : '',
    branding.backgroundColor ? `<meta name="theme-color" content="${branding.backgroundColor}" />` : '',
  ]
    .filter(Boolean)
    .join('\n    ');
  out = out.replace('</head>', `    ${head}\n  </head>`);
  return out;
}
