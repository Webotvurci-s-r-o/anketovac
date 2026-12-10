// Kolo štěstí (kasino): čistá pravidla (kdy hráč získá roztočení, los výsledku a výseče). Používá je GameEngine.
import { CASINO_WHEEL } from '../shared/dynamics.ts';
import { CASINO_OUTCOMES, type CasinoOutcome, type GameConfig } from '../shared/schemas.ts';

type CasinoConfig = Pick<GameConfig, 'casinoEnabled' | 'casinoEveryStreak'>;

/** Získá hráč po odpovědi roztočení? Při sérii dělitelné `casinoEveryStreak` (5, 10, 15…), jen za započtenou odpověď. */
export function casinoSpinEarned(counted: boolean, streakAfter: number, cfg: CasinoConfig): boolean {
  if (!cfg.casinoEnabled || !counted || cfg.casinoEveryStreak < 1) return false;
  return streakAfter > 0 && streakAfter % cfg.casinoEveryStreak === 0;
}

/** Los výsledku podle vah (výsledky s váhou 0 nikdy). Když jsou všechny váhy 0, vrátí `coins`. */
export function pickCasinoOutcome(weights: Record<CasinoOutcome, number>, rng: () => number): CasinoOutcome {
  const entries = CASINO_OUTCOMES.map((o) => [o, Math.max(0, weights[o] ?? 0)] as const).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return 'coins';
  let r = rng() * total;
  for (const [o, w] of entries) {
    if (r < w) return o;
    r -= w;
  }
  return (entries[entries.length - 1] as readonly [CasinoOutcome, number])[0];
}

/** Index výseče kola, na které kolo zastaví (náhodná z výsečí s daným výsledkem). */
export function wheelSegmentFor(outcome: CasinoOutcome, rng: () => number): number {
  const idx = CASINO_WHEEL.map((o, i) => (o === outcome ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0) return 0;
  return idx[Math.floor(rng() * idx.length)] ?? (idx[0] as number);
}

/** Podíl dobrých výsledků při daných vahách (pro test „převaha dobrých výsledků“). */
export function goodShare(weights: Record<CasinoOutcome, number>): number {
  const total = CASINO_OUTCOMES.reduce((s, o) => s + Math.max(0, weights[o] ?? 0), 0);
  return total > 0 ? 1 - Math.max(0, weights.shark ?? 0) / total : 0;
}
