// Bodování (kap. 5) — ČISTÉ funkce bez I/O. Všechny konstanty přicházejí v `GameConfig`.
import type { GameConfig } from '../shared/schemas.ts';

// --- 5.1 Základ: správnost + rychlost -------------------------------------

/**
 * Základ za správnou odpověď: round(basePoints × (1 − speedPenalty × t / T)).
 * t = 0 → 1000, t = T → 500. Po limitu (t > T) nebo záporný čas → 0 (odpověď se nepočítá).
 */
export function basePointsFor(timeMs: number, limitMs: number, cfg: GameConfig): number {
  if (!(limitMs > 0) || timeMs > limitMs) return 0;
  const t = Math.max(0, timeMs);
  return Math.round(cfg.basePoints * (1 - (cfg.speedPenalty * t) / limitMs));
}

// --- 5.2 Streak ------------------------------------------------------------

export interface StreakInfo {
  /** Název aktuálního stupně (Strike, Double…), null pro streak 0. */
  name: string | null;
  bonus: number;
}

/** Stupeň tabulky pro danou délku série (nejvyšší `streak` ≤ délce). */
export function streakInfo(streak: number, cfg: GameConfig): StreakInfo {
  if (streak < 1) return { name: null, bonus: 0 };
  let found: StreakInfo | null = null;
  for (const tier of cfg.streakTiers) {
    if (tier.streak <= streak) found = { name: tier.name, bonus: tier.bonus };
  }
  return found ?? { name: null, bonus: 0 };
}

// --- 5.4 Výsledný vzorec ---------------------------------------------------

export interface ScoreInput {
  answered: boolean;
  /** Zvolená odpověď je správná. */
  correct: boolean;
  /** Doba odpovědi v ms (server). */
  timeMs: number | null;
  limitMs: number;
  /** Násobič otázky (0, 1, 2). */
  questionMultiplier: number;
  /** Underdog násobek (1 = žádný). */
  underdogMultiplier: number;
  /** Série před touto otázkou. */
  streakBefore: number;
}

export interface ScoreResult {
  /** Se započítanou správnou odpovědí (správně a včas). */
  counted: boolean;
  /** Základ podle rychlosti (před násobiči). */
  base: number;
  /** round(base × násobič otázky). */
  speedPoints: number;
  /** Přírůstek od underdogu: round(base × násobič × underdog) − speedPoints. */
  underdogPoints: number;
  underdogMultiplier: number;
  streakBonus: number;
  streakAfter: number;
  streakName: string | null;
  /** Byla série, a teď je přerušená („Žlábek!“). */
  streakBroken: boolean;
  /** Body za otázku celkem. */
  points: number;
}

/**
 * body za otázku = round(základ × násobič otázky × underdog) + streak bonus
 * Streak bonus se nenásobí. Špatná / žádná odpověď → 0 a série se nuluje.
 */
export function scoreAnswer(input: ScoreInput, cfg: GameConfig): ScoreResult {
  const inTime = input.answered && input.timeMs !== null && input.timeMs <= input.limitMs;
  const counted = inTime && input.correct;

  if (!counted) {
    return {
      counted: false,
      base: 0,
      speedPoints: 0,
      underdogPoints: 0,
      underdogMultiplier: 1,
      streakBonus: 0,
      streakAfter: 0,
      streakName: null,
      streakBroken: input.streakBefore > 0,
      points: 0,
    };
  }

  const base = basePointsFor(input.timeMs as number, input.limitMs, cfg);
  const speedPoints = Math.round(base * input.questionMultiplier);
  const withUnderdog = Math.round(base * input.questionMultiplier * input.underdogMultiplier);
  const underdogPoints = withUnderdog - speedPoints;
  const streakAfter = input.streakBefore + 1;
  const info = streakInfo(streakAfter, cfg);
  const streakBonus = cfg.streakEnabled ? info.bonus : 0;
  return {
    counted: true,
    base,
    speedPoints,
    underdogPoints,
    underdogMultiplier: input.underdogMultiplier,
    streakBonus,
    streakAfter,
    streakName: cfg.streakEnabled ? info.name : null,
    streakBroken: false,
    points: withUnderdog + streakBonus,
  };
}

// --- Otázka „order“ (seřaď odpovědi) ---------------------------------------

export interface OrderScoreInput extends Omit<ScoreInput, 'correct'> {
  /** Kolik položek hráč umístil na správnou pozici. */
  correctPositions: number;
  /** Počet položek otázky. */
  itemCount: number;
}

export interface OrderScoreResult extends ScoreResult {
  /** Částečné body (ne přesné pořadí): `counted` je false, série se nuluje. */
  partial: boolean;
  correctPositions: number;
}

/**
 * Body za seřazení:
 * - přesné pořadí = správná odpověď → stejný vzorec jako u choice (rychlost, underdog, série);
 * - jinak s `orderPartial` částečné body bez rychlostního bonusu:
 *   round(basePoints × orderPartialShare × správně / položek × násobič otázky × underdog).
 *   Nepočítá se jako správná odpověď (série se nuluje, žádný náboj, truhla ani statistika „správně“).
 *   Bez rychlosti proto, aby se nevyplácelo naslepo rychle odeslat cokoli (náhodné pořadí trefí v průměru 1 pozici).
 */
export function scoreOrderAnswer(input: OrderScoreInput, cfg: GameConfig): OrderScoreResult {
  const { correctPositions, itemCount, ...rest } = input;
  const exact = input.answered && itemCount > 0 && correctPositions === itemCount;
  const full = scoreAnswer({ ...rest, correct: exact }, cfg);
  const inTime = input.answered && input.timeMs !== null && input.timeMs <= input.limitMs;
  if (full.counted || !cfg.orderPartial || !inTime || correctPositions <= 0 || itemCount <= 0) {
    return { ...full, partial: false, correctPositions: input.answered ? correctPositions : 0 };
  }
  const base = Math.round((cfg.basePoints * cfg.orderPartialShare * correctPositions) / itemCount);
  const speedPoints = Math.round(base * input.questionMultiplier);
  const withUnderdog = Math.round(base * input.questionMultiplier * input.underdogMultiplier);
  return {
    ...full,
    base,
    speedPoints,
    underdogPoints: withUnderdog - speedPoints,
    underdogMultiplier: input.underdogMultiplier,
    points: withUnderdog,
    partial: withUnderdog > 0,
    correctPositions,
  };
}

// --- Pořadí ----------------------------------------------------------------

export interface RankEntry {
  id: string;
  points: number;
  correctCount: number;
  /** Součet časů správných odpovědí (ms) — nižší je lepší. */
  totalCorrectTimeMs: number;
}

export function compareRank(a: RankEntry, b: RankEntry): number {
  if (a.points !== b.points) return b.points - a.points;
  if (a.correctCount !== b.correctCount) return b.correctCount - a.correctCount;
  return a.totalCorrectTimeMs - b.totalCorrectTimeMs;
}

/**
 * Seřadí hráče: body → počet správných → nižší součet časů. Při úplné shodě zůstává pořadí vstupu
 * (stabilní řazení) a hráči sdílejí pořadové číslo (1, 1, 3…).
 */
export function rankPlayers<T extends RankEntry>(entries: readonly T[]): Array<T & { rank: number }> {
  const sorted = [...entries].sort(compareRank);
  const out: Array<T & { rank: number }> = [];
  sorted.forEach((entry, i) => {
    const prev = out[i - 1];
    const rank = prev && compareRank(prev, entry) === 0 ? prev.rank : i + 1;
    out.push({ ...entry, rank });
  });
  return out;
}

// --- 5.3 Underdog ----------------------------------------------------------

/**
 * Underdog násobky před otázkou. `questionNumber` je 1-based.
 * Poslední místo ×2 (při shodě bodů všichni se shodným skóre), zbytek spodní čtvrtiny ×1,5.
 * Neplatí před `underdogFromQuestion`, pod `underdogMinPlayers` hráčů ani když mají všichni stejně bodů.
 * Vrací jen hráče s násobkem > 1.
 */
export function computeUnderdogs(entries: readonly RankEntry[], questionNumber: number, cfg: GameConfig): Map<string, number> {
  const result = new Map<string, number>();
  if (!cfg.underdogEnabled) return result;
  if (questionNumber < cfg.underdogFromQuestion) return result;
  const n = entries.length;
  if (n < cfg.underdogMinPlayers || n === 0) return result;

  const ranked = rankPlayers(entries);
  const last = ranked[n - 1] as RankEntry;
  const first = ranked[0] as RankEntry;
  if (first.points === last.points) return result;

  for (const e of ranked) {
    if (e.points === last.points) result.set(e.id, cfg.underdogLastMultiplier);
  }
  const quarter = Math.max(1, Math.floor(n * cfg.underdogBottomFraction));
  for (const e of ranked.slice(n - quarter)) {
    if (!result.has(e.id)) result.set(e.id, cfg.underdogBottomMultiplier);
  }
  return result;
}

// --- 5.6 Ocenění -----------------------------------------------------------

export interface AwardPlayerStats {
  id: string;
  /** Průměrný čas správných odpovědí v ms; null = žádná správná. */
  avgCorrectTimeMs: number | null;
  bestStreak: number;
  underdogPoints: number;
  /** Správně na všechny bodované otázky (a bylo jich aspoň `scoredCount`). */
  perfect: boolean;
  /** Pořadí po každé otázce (index = pořadí otázky); chybějící = hráč tehdy nebyl ve hře. */
  rankHistory: ReadonlyArray<number | null>;
  /** Konečné pořadí (pro Comeback roku); chybí = bere se poslední záznam z `rankHistory`. */
  finalRank?: number;
  /** Kolikrát vystřelil dělovou kouli. */
  shotsFired?: number;
  /** Kolikrát ho trefila dělová koule. */
  hitsTaken?: number;
  /** Nejdelší série špatných odpovědí za sebou. */
  worstWrongStreak?: number;
}

export type AwardKind =
  | 'fastest_finger'
  | 'longest_streak'
  | 'climber'
  | 'comeback'
  | 'underdog_of_night'
  | 'cannoneer'
  | 'target'
  | 'unlucky'
  | 'perfect_game';

/** Prahy „Ocenění posádky“ — pod nimi se titul neuděluje (jinak by Smolařem byl každý s jednou chybou). */
export const AWARD_MIN = { comebackPlaces: 2, unluckyWrongStreak: 2, shots: 1, hits: 1 } as const;

export interface RawAward {
  type: AwardKind;
  playerId: string;
  value: number;
}

/**
 * Ocenění z konce hry. `players` musí být seřazeni podle konečného pořadí (vítěz první) —
 * při shodě vyhrává ten výš.
 */
export function computeAwards(players: readonly AwardPlayerStats[]): RawAward[] {
  const awards: RawAward[] = [];

  // Nejrychlejší prst: nejnižší průměrný čas správných odpovědí.
  let fastest: AwardPlayerStats | null = null;
  for (const p of players) {
    if (p.avgCorrectTimeMs === null) continue;
    if (!fastest || p.avgCorrectTimeMs < (fastest.avgCorrectTimeMs as number)) fastest = p;
  }
  if (fastest) awards.push({ type: 'fastest_finger', playerId: fastest.id, value: Math.round(fastest.avgCorrectTimeMs as number) });

  // Nejdelší série (od 2 výš, jinak to není série).
  let longest: AwardPlayerStats | null = null;
  for (const p of players) {
    if (p.bestStreak >= 2 && (!longest || p.bestStreak > longest.bestStreak)) longest = p;
  }
  if (longest) awards.push({ type: 'longest_streak', playerId: longest.id, value: longest.bestStreak });

  // Skokan: největší posun pořadím nahoru mezi dvěma po sobě jdoucími otázkami.
  let climber: { id: string; jump: number } | null = null;
  for (const p of players) {
    for (let i = 1; i < p.rankHistory.length; i++) {
      const before = p.rankHistory[i - 1];
      const after = p.rankHistory[i];
      if (before == null || after == null) continue;
      const jump = before - after;
      if (jump > 0 && (!climber || jump > climber.jump)) climber = { id: p.id, jump };
    }
  }
  if (climber) awards.push({ type: 'climber', playerId: climber.id, value: climber.jump });

  // Comeback roku: největší zlepšení z nejhoršího pořadí během hry na konečné pořadí.
  let comeback: { id: string; places: number } | null = null;
  for (const p of players) {
    const ranks = p.rankHistory.filter((r): r is number => r != null);
    if (ranks.length < 2) continue;
    const final = p.finalRank ?? (ranks[ranks.length - 1] as number);
    const places = Math.max(...ranks) - final;
    if (places >= AWARD_MIN.comebackPlaces && (!comeback || places > comeback.places)) comeback = { id: p.id, places };
  }
  if (comeback) awards.push({ type: 'comeback', playerId: comeback.id, value: comeback.places });

  // Underdog večera: nejvíc bodů z underdog násobků.
  let underdog: AwardPlayerStats | null = null;
  for (const p of players) {
    if (p.underdogPoints > 0 && (!underdog || p.underdogPoints > underdog.underdogPoints)) underdog = p;
  }
  if (underdog) awards.push({ type: 'underdog_of_night', playerId: underdog.id, value: underdog.underdogPoints });

  // Kanonýr: nejvíc vystřelených dělových koulí (při shodě ten výš v pořadí).
  let cannoneer: AwardPlayerStats | null = null;
  for (const p of players) {
    const n = p.shotsFired ?? 0;
    if (n >= AWARD_MIN.shots && (!cannoneer || n > (cannoneer.shotsFired ?? 0))) cannoneer = p;
  }
  if (cannoneer) awards.push({ type: 'cannoneer', playerId: cannoneer.id, value: cannoneer.shotsFired ?? 0 });

  // Terč a Smolař jsou „smolné“ tituly: při shodě je dostane ten níž v pořadí.
  const fromBottom = [...players].reverse();
  let target: AwardPlayerStats | null = null;
  for (const p of fromBottom) {
    const n = p.hitsTaken ?? 0;
    if (n >= AWARD_MIN.hits && (!target || n > (target.hitsTaken ?? 0))) target = p;
  }
  if (target) awards.push({ type: 'target', playerId: target.id, value: target.hitsTaken ?? 0 });

  let unlucky: AwardPlayerStats | null = null;
  for (const p of fromBottom) {
    const n = p.worstWrongStreak ?? 0;
    if (n >= AWARD_MIN.unluckyWrongStreak && (!unlucky || n > (unlucky.worstWrongStreak ?? 0))) unlucky = p;
  }
  if (unlucky) awards.push({ type: 'unlucky', playerId: unlucky.id, value: unlucky.worstWrongStreak ?? 0 });

  // Perfect Game: všichni, kdo trefili všechny bodované otázky.
  for (const p of players) {
    if (p.perfect) awards.push({ type: 'perfect_game', playerId: p.id, value: 0 });
  }
  return awards;
}
