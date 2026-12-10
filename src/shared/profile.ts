// Jména hráčů: čištění (neviditelné a výplňové znaky, nadbytek kombinujících znaků), kontrola délky a čitelnosti,
// klíč pro porovnání unikátnosti (NFKC + homoglyfy), návrh varianty při kolizi.
import { LIMITS } from './schemas.ts';

/** Nejvíc kombinujících znaků (diakritiky) na jeden základní znak. */
export const MAX_COMBINING_PER_BASE = 2;
/** Nejméně viditelných znaků (písmena, číslice, emoji), které jméno musí mít. */
export const MIN_VISIBLE_CHARS = 2;

const DEFAULT_IGNORABLE = /^\p{Default_Ignorable_Code_Point}$/u;
const CONTROL_OR_FORMAT = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}]$/u;
const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;
/** Emoji znak včetně modifikátoru odstínu pleti (U+1F3FB–1F3FF není Extended_Pictographic, ale stojí před ZWJ: 🧑🏽‍💻). */
const EMOJI_PART = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier})$/u;
const VISIBLE = /^(?:\p{L}|\p{N}|\p{Extended_Pictographic}|\p{Emoji_Presentation})$/u;
const COMBINING = /^\p{M}$/u;
/** Znaky, které se tváří jako mezera, ale nejsou \s (Braille blank, Hangul fillery, …). */
const BLANKISH = new Set(['⠀', 'ㅤ', 'ᅟ', 'ᅠ', 'ﾠ', '­', '᠎', '͏', '឴', '឵']);
const ZWJ = '‍';
const VS16 = '️';
const VS15 = '︎';

export function codePointLength(value: string): number {
  return [...value].length;
}

export function truncateCodePoints(value: string, max: number): string {
  return [...value].slice(0, max).join('');
}

/**
 * Odstraní neviditelné, výplňové a řídicí znaky. Výjimka: ZWJ mezi dvěma emoji a VS16 za emoji (jinak by se
 * rozbily složené emoji jako 🏴‍☠️ a ❤️).
 */
function stripInvisible(value: string): string {
  const chars = [...value];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] as string;
    if (BLANKISH.has(ch)) continue;
    if (ch === VS16) {
      const prev = out[out.length - 1];
      if (prev !== undefined && EMOJI_PART.test(prev)) out.push(ch);
      continue;
    }
    if (ch === ZWJ) {
      let k = out.length - 1;
      if (out[k] === VS16) k--;
      const prev = out[k];
      const next = chars[i + 1];
      if (prev !== undefined && next !== undefined && EMOJI_PART.test(prev) && EMOJI_PART.test(next)) out.push(ch);
      continue;
    }
    if (ch === VS15 || DEFAULT_IGNORABLE.test(ch) || CONTROL_OR_FORMAT.test(ch)) continue;
    out.push(ch);
  }
  return out.join('');
}

/** Ponechá nejvýš `MAX_COMBINING_PER_BASE` kombinujících znaků za základním znakem; osiřelé kombinující znaky zahodí. */
function limitCombining(value: string): string {
  const out: string[] = [];
  let run = 0;
  let hasBase = false;
  for (const ch of value) {
    if (COMBINING.test(ch)) {
      if (!hasBase) continue;
      run++;
      if (run > MAX_COMBINING_PER_BASE) continue;
    } else {
      run = 0;
      hasBase = true;
    }
    out.push(ch);
  }
  return out.join('');
}

/**
 * Vyčistí jméno: odstraní neviditelné a výplňové znaky (U+3164, U+2800, U+115F/1160, U+FFA0, U+00AD, další
 * Default_Ignorable_Code_Point), `<` `>` (HTML se nikdy nevkládá), nadbytek kombinujících znaků,
 * sloučí mezery a ořízne. Délku ani čitelnost nekontroluje.
 */
export function sanitizeName(raw: string): string {
  // Kombinující znaky se počítají v rozložené podobě (NFD), aby „á + 4 čárky“ nešlo schovat za předsložené „á“.
  return limitCombining(stripInvisible(raw.normalize('NFD')))
    .normalize('NFC')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidNameLength(name: string): boolean {
  const len = codePointLength(name);
  return len >= LIMITS.nameMin && len <= LIMITS.nameMax;
}

/** Počet viditelných znaků: písmena, číslice a emoji (mezery, interpunkce a kombinující znaky se nepočítají). */
export function visibleCharCount(name: string): number {
  let n = 0;
  for (const ch of name) if (VISIBLE.test(ch)) n++;
  return n;
}

export function hasEnoughVisibleChars(name: string): boolean {
  return visibleCharCount(name) >= MIN_VISIBLE_CHARS;
}

// Záměna podobně vypadajících písmen (cyrilice a řečtina, malá po toLowerCase) za latinku.
const HOMOGLYPHS: Record<string, string> = {
  // cyrilice
  а: 'a', в: 'b', е: 'e', ё: 'e', з: '3', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'i', ї: 'i', ј: 'j', ԁ: 'd', ԛ: 'q', ԝ: 'w', ѵ: 'v', һ: 'h', ӏ: 'l', ь: 'b', ъ: 'b',
  // řečtina
  α: 'a', β: 'b', γ: 'y', δ: 'd', ε: 'e', ζ: 'z', η: 'n', ι: 'i', κ: 'k', μ: 'm', ν: 'v', ο: 'o', ρ: 'p', σ: 'o', τ: 't', υ: 'u', φ: 'f', χ: 'x', ω: 'w', ς: 's',
  // ostatní časté zástupy
  ı: 'i', ł: 'l', ø: 'o', đ: 'd', ɡ: 'g', ⅰ: 'i', ⅼ: 'l',
};

/**
 * Klíč pro porovnání unikátnosti: NFKC (celá šířka, ligatury, matematická písmena), malá písmena, bez diakritiky,
 * cyrilice/řečtina → latinka, bez mezer a interpunkce. „Тomáš“ (cyrilické T) a „Tomas“ tak mají stejný klíč.
 */
export function nameKey(name: string): string {
  const folded = name
    .normalize('NFKC')
    .toLocaleLowerCase('cs')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '');
  let out = '';
  for (const ch of folded) {
    const mapped = HOMOGLYPHS[ch] ?? ch;
    if (/^[\s\p{P}]$/u.test(mapped) || (/^\p{S}$/u.test(mapped) && !PICTOGRAPHIC.test(mapped))) continue;
    out += mapped;
  }
  return out.normalize('NFKC');
}

/** Nabídne volné jméno: „Jméno 2“, „Jméno 3“… (vždy v limitu délky). */
export function suggestName(base: string, taken: ReadonlySet<string>): string {
  for (let n = 2; n < 10000; n++) {
    const suffix = ` ${n}`;
    const stem = truncateCodePoints(base, LIMITS.nameMax - suffix.length).trimEnd();
    const candidate = stem + suffix;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
  return base;
}
