// Jednoduchý limiter s pevným oknem (v paměti): globální strop požadavků na IP před autentizací a podobné počítadla.
// Záměrně bez závislostí a bez úložiště — jeden proces, čísla se po restartu vynulují.

export class FixedWindowLimiter {
  private readonly counts = new Map<string, number>();
  private windowStart: number;
  readonly max: number;
  readonly windowMs: number;
  private readonly now: () => number;

  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
    this.windowStart = now();
  }

  /** Započítá zásah; vrací `false`, když klíč v tomto okně překročil `max`. `max <= 0` = bez limitu. */
  hit(key: string): boolean {
    if (this.max <= 0) return true;
    this.roll();
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n <= this.max;
  }

  /** Za kolik ms začne nové okno (pro hlavičku Retry-After). */
  resetInMs(): number {
    this.roll();
    return Math.max(0, this.windowStart + this.windowMs - this.now());
  }

  private roll(): void {
    const t = this.now();
    if (t - this.windowStart >= this.windowMs) {
      this.counts.clear();
      this.windowStart = t;
    }
  }
}
