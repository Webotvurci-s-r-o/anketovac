// Sabotáže („dělové koule“): čistá pravidla bez stavu a I/O. Používá je GameEngine, testují unit testy.
import type { GameConfig, PowerupType, SabotageEffect } from '../shared/schemas.ts';
import type { GameStatus, ShotOutcome } from '../shared/types.ts';

type SabotageConfig = Pick<GameConfig, 'sabotageEnabled' | 'sabotageEveryStreak' | 'sabotageMaxCharges'>;

/**
 * Náboje po vyhodnocení odpovědi: za každou sérii dělitelnou `sabotageEveryStreak` (3, 6, 9…) přibude náboj,
 * nejvýš do `sabotageMaxCharges`. Plný zásobník = náboj propadne (`gained: false`).
 */
export function chargesAfterAnswer(charges: number, correct: boolean, streakAfter: number, cfg: SabotageConfig): { charges: number; gained: boolean } {
  if (!cfg.sabotageEnabled || !correct || streakAfter <= 0) return { charges, gained: false };
  if (streakAfter % cfg.sabotageEveryStreak !== 0) return { charges, gained: false };
  if (charges >= cfg.sabotageMaxCharges) return { charges, gained: false };
  return { charges: charges + 1, gained: true };
}

/**
 * Ke které otázce se ve stavu `status` střílí: v úvodu a při odpovídání na aktuální, ve vyhodnocení, pořadí
 * a trestu na příští (pokud nějaká je). Jinde (lobby, podium, konec) se nestřílí → null.
 */
export function sabotageQuestionIndex(status: GameStatus, questionIndex: number, questionCount: number): number | null {
  switch (status) {
    case 'question_intro':
    case 'answering':
      return questionIndex;
    case 'reveal':
    case 'scoreboard':
    case 'punishment':
      return questionIndex + 1 < questionCount ? questionIndex + 1 : null;
    default:
      return null;
  }
}

export interface BoardEntry {
  playerId: string;
  rank: number;
}

/**
 * Výchozí cíl: nejbližší hráč PŘEDE mnou v pořadí (lepší rank), kterého ještě jde zasáhnout. Když přede mnou nikdo
 * takový není (jsem lídr nebo jsou všichni zasažení), nejbližší hráč za mnou. `board` je seřazený podle pořadí.
 */
export function defaultTarget(board: readonly BoardEntry[], shooterId: string, canHit: (playerId: string) => boolean): string | null {
  const idx = board.findIndex((e) => e.playerId === shooterId);
  if (idx < 0) return null;
  const mine = board[idx] as BoardEntry;
  for (let i = idx - 1; i >= 0; i--) {
    const e = board[i] as BoardEntry;
    if (e.rank < mine.rank && canHit(e.playerId)) return e.playerId;
  }
  // Hráči se stejným pořadím (rovnost) a za mnou: nejbližší první.
  const rest = board
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.playerId !== shooterId && e.rank >= mine.rank)
    .sort((a, b) => Math.abs(a.i - idx) - Math.abs(b.i - idx));
  for (const { e } of rest) if (canHit(e.playerId)) return e.playerId;
  return null;
}

export function pickEffect(effects: readonly SabotageEffect[], rng: () => number): SabotageEffect {
  return effects[Math.floor(rng() * effects.length)] ?? 'fog';
}

/** Náhodné pořadí odpovědí pro `shuffle`, vždy jiné než výchozí (u 2 odpovědí tedy prohozené). */
export function shuffleOrder(count: number, rng: () => number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  if (count < 2) return order;
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  if (order.every((v, i) => v === i)) order.push(order.shift() as number);
  return order;
}

// --- Power-upy z truhly s pokladem (rozhodnutí 105) -------------------------

type PowerupConfig = Pick<GameConfig, 'sabotageEnabled' | 'powerupsEnabled' | 'powerupTypes' | 'powerupChestChance' | 'powerupUnderdogChance'>;

/**
 * Truhla s pokladem po vyhodnocení odpovědi: jen za správnou odpověď a jen když hráč nic nedrží (nejvýš 1 power-up).
 * Šance `powerupChestChance`, s underdog násobkem `powerupUnderdogChance` (outsider se má čím bránit).
 */
export function rollChest(correct: boolean, underdog: boolean, holding: PowerupType | null, cfg: PowerupConfig, rng: () => number): PowerupType | null {
  if (!cfg.sabotageEnabled || !cfg.powerupsEnabled || !correct || holding !== null || cfg.powerupTypes.length === 0) return null;
  const chance = underdog ? Math.max(cfg.powerupUnderdogChance, cfg.powerupChestChance) : cfg.powerupChestChance;
  if (rng() >= chance) return null;
  return cfg.powerupTypes[Math.floor(rng() * cfg.powerupTypes.length)] ?? null;
}

/** Co se stane s koulí podle power-upu cíle: štít ji zastaví, zrcadlo ji vrátí střelci, jinak zásah. */
export function shotOutcome(targetPowerup: PowerupType | null): ShotOutcome {
  if (targetPowerup === 'shield') return 'blocked';
  if (targetPowerup === 'mirror') return 'reflected';
  return 'hit';
}
