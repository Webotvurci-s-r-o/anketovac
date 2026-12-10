// Hodiny a časovače, které jde v testech nahradit ručními (deterministické testy bez čekání).

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ManualClock extends Clock {
  /** Posune čas o `ms` a po cestě spustí všechny časovače, které vyprší (v pořadí). */
  advance(ms: number): void;
  /** Nastaví čas (jen dopředu) a spustí časovače. */
  set(ms: number): void;
  pending(): number;
}

export function createManualClock(start = 1_700_000_000_000): ManualClock {
  let current = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void; order: number }>();

  function advanceTo(target: number): void {
    for (;;) {
      let next: { id: number; at: number; fn: () => void; order: number } | null = null;
      for (const [id, t] of timers) {
        if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.order < next.order))) next = { id, ...t };
      }
      if (!next) break;
      timers.delete(next.id);
      current = Math.max(current, next.at);
      next.fn();
    }
    current = Math.max(current, target);
  }

  return {
    now: () => current,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, ms), fn, order: id });
      return id;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
    advance(ms) {
      advanceTo(current + ms);
    },
    set(ms) {
      advanceTo(ms);
    },
    pending: () => timers.size,
  };
}
