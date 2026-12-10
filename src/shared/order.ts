// Otázka typu „order“ (seřaď odpovědi) — čisté pomocné funkce bez I/O (server, testy).
//
// Pojmy:
// - položky (`items`) jsou v kvízu uložené ve SPRÁVNÉM pořadí, index položky = její správná pozice;
// - zobrazené pořadí (`display`) je permutace, kterou vidí hráči: `display[i]` = index položky na i-tém místě;
// - hráč posílá `order` = indexy ZOBRAZENÝCH položek v pořadí, jak je seřadil.

/** FNV-1a (32 bit) — deterministický hash řetězce na seed. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: malý deterministický PRNG (0 ≤ x < 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Zamíchané pořadí položek pro hráče: deterministicky podle seedu (hra + tajná sůl + otázka),
 * pro n ≥ 2 NIKDY shodné se správným pořadím (identita se posune o jedno místo).
 */
export function orderShuffle(n: number, seed: string): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  const rnd = mulberry32(hashSeed(seed));
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j] as number, out[i] as number];
  }
  if (n >= 2 && out.every((v, i) => v === i)) out.push(out.shift() as number);
  return out;
}

/** Správné pořadí vyjádřené v indexech ZOBRAZENÝCH položek (inverze `display`). */
export function correctDisplayOrder(display: readonly number[]): number[] {
  const out = new Array<number>(display.length).fill(0);
  display.forEach((item, shown) => {
    out[item] = shown;
  });
  return out;
}

/** Je `order` permutace 0..n−1 (každý index právě jednou)? */
export function isPermutation(order: unknown, n: number): order is number[] {
  if (!Array.isArray(order) || order.length !== n) return false;
  const seen = new Set<number>();
  for (const v of order) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= n || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

/** Kolik položek hráč umístil na správnou pozici (`order` v indexech zobrazených položek). */
export function countCorrectPositions(order: readonly number[], display: readonly number[]): number {
  let n = 0;
  order.forEach((shown, position) => {
    if (display[shown] === position) n++;
  });
  return n;
}
