// Kapitánský rozkaz a královský výnos: čistá pravidla bez stavu a I/O. Používá je GameEngine, testují unit testy.
import type { GameConfig, OrderType } from '../shared/schemas.ts';
import type { TeamId } from '../shared/crew.ts';

type OrderConfig = Pick<GameConfig, 'ordersEnabled' | 'ordersEvery' | 'orderOptionCount' | 'orderTypes' | 'sabotageEnabled'>;

/** Je po vyhodnocení otázky `questionIndex` na řadě rozkaz? Po každé `ordersEvery`-té, nikdy po poslední (není na co). */
export function isOrderRound(questionIndex: number, questionCount: number, cfg: Pick<GameConfig, 'ordersEnabled' | 'ordersEvery'>): boolean {
  if (!cfg.ordersEnabled || questionIndex < 0) return false;
  if (questionIndex + 1 >= questionCount) return false;
  return (questionIndex + 1) % cfg.ordersEvery === 0;
}

/** Rozkazy, které dávají v téhle hře smysl (štít jen se zapnutými sabotážemi). */
export function availableOrders(cfg: Pick<OrderConfig, 'orderTypes' | 'sabotageEnabled'>): OrderType[] {
  return [...new Set(cfg.orderTypes)].filter((t) => t !== 'shield' || cfg.sabotageEnabled);
}

/** Nabídka: `orderOptionCount` různých náhodných rozkazů (nebo všechny dostupné, když jich je méně). */
export function pickOrderOptions(cfg: OrderConfig, rng: () => number): OrderType[] {
  const pool = availableOrders(cfg);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j] as OrderType, pool[i] as OrderType];
  }
  return pool.slice(0, Math.max(1, cfg.orderOptionCount));
}

export interface ChooserCandidate {
  playerId: string;
  rank: number;
  teamId: TeamId | null;
}

/**
 * Kdo vybírá: lídr pořadí (při rovnosti první v pořadí). V režimu posádek nejlepší hráč vedoucí posádky
 * (`leadingTeam`). `board` je seřazený podle pořadí.
 */
export function pickChooser(board: readonly ChooserCandidate[], leadingTeam: TeamId | null): string | null {
  const pool = leadingTeam ? board.filter((e) => e.teamId === leadingTeam) : board;
  return pool[0]?.playerId ?? board[0]?.playerId ?? null;
}

/** Zasahuje rozkaz (kraken, mlha) hráče? Ne vybírajícího a v posádkách ani jeho posádku. */
export function isAffectedByOrder(playerId: string, playerTeam: TeamId | null, chooserId: string | null, chooserTeam: TeamId | null): boolean {
  if (chooserId !== null && playerId === chooserId) return false;
  if (chooserTeam !== null && playerTeam === chooserTeam) return false;
  return true;
}

/** Limit na odpověď pro hráče zasaženého krakenem: o `orderKrakenSec` kratší, ale nejméně polovina limitu. */
export function krakenLimitMs(limitMs: number, cfg: Pick<GameConfig, 'orderKrakenSec'>): number {
  return Math.max(Math.round(limitMs / 2), limitMs - cfg.orderKrakenSec * 1000);
}
