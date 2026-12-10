// Zvraty „Bouře na obzoru!“: čistá pravidla (kdy, který, jak upraví body). Používá je GameEngine.
import type { GameConfig, TwistType } from '../shared/schemas.ts';

type TwistRoundConfig = Pick<GameConfig, 'twistsEnabled' | 'twistEvery'>;

/**
 * Smí po otázce `questionIndex` (ve scoreboardu) přijít zvrat na otázku `questionIndex + 1`?
 * Nikdy před první otázkou (to je v pravidlech) ani před poslední, s odstupem `twistEvery` od minulého zvratu.
 */
export function canTwistAfter(questionIndex: number, questionCount: number, lastTwistAfter: number, cfg: TwistRoundConfig): boolean {
  if (!cfg.twistsEnabled || questionIndex < 0) return false;
  const target = questionIndex + 1;
  if (target >= questionCount - 1) return false;
  return lastTwistAfter < 0 || questionIndex - lastTwistAfter >= Math.max(1, cfg.twistEvery);
}

/** Padne zvrat? (`twistChance`) */
export function rollTwist(chance: number, rng: () => number): boolean {
  return chance > 0 && rng() < chance;
}

/** Který zvrat: los z povolených, jiný než minule (je-li z čeho vybírat). */
export function pickTwist(types: readonly TwistType[], last: TwistType | null, rng: () => number): TwistType {
  const pool = types.length > 1 && last ? types.filter((t) => t !== last) : [...types];
  return pool[Math.floor(rng() * pool.length)] ?? (types[0] as TwistType);
}

/** Náhodný výběr `count` různých položek (Láhev se vzkazem). */
export function pickSome<T>(items: readonly T[], count: number, rng: () => number): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < count && pool.length > 0) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0] as T);
  return out;
}

export interface TwistScoreInput {
  counted: boolean;
  /** Body za otázku po běžném vyhodnocení (bez zvratu). */
  points: number;
  speedPoints: number;
  underdogPoints: number;
  underdogMultiplier: number;
  streakBonus: number;
  questionMultiplier: number;
  /** Je hráč ve spodní polovině tabulky před otázkou? */
  bottomHalf: boolean;
}

/**
 * Body navíc (může být i záporné — Vzpoura bere bonus za sérii) za zvrat platný na otázku. Výsledek se přičte
 * k bodům otázky; celkové body otázky nikdy neklesnou pod 0.
 */
export function twistBonus(type: TwistType | null, s: TwistScoreInput, cfg: Pick<GameConfig, 'basePoints' | 'twistGoldMultiplier' | 'twistTreasurePoints' | 'twistLightningMultiplier'>): number {
  if (!type || !s.counted) return 0;
  switch (type) {
    case 'gold_rain':
      return s.bottomHalf ? Math.round(s.points * (cfg.twistGoldMultiplier - 1)) : 0;
    case 'reverse_helm': {
      const full = reverseHelmFullPoints(s.questionMultiplier, s.underdogMultiplier, cfg);
      return Math.max(0, full - s.speedPoints - s.underdogPoints);
    }
    case 'treasure_map':
      return cfg.twistTreasurePoints;
    case 'lightning':
      return Math.round(s.points * (cfg.twistLightningMultiplier - 1));
    case 'mutiny':
      return -Math.min(s.streakBonus, s.points);
    default:
      return 0;
  }
}

/**
 * „Otočené kormidlo“: body za správnou odpověď bez ohledu na rychlost (plné body × násobek otázky × underdog).
 * Tímhle základem se nahradí body za rychlost + underdog ještě před násobiči (dvojnásobný rozkaz, kasino).
 */
export function reverseHelmFullPoints(questionMultiplier: number, underdogMultiplier: number, cfg: Pick<GameConfig, 'basePoints'>): number {
  return Math.round(cfg.basePoints * questionMultiplier * underdogMultiplier);
}

/** Je hráč (podle pořadí před otázkou) ve spodní polovině? Při lichém počtu patří prostřední hráč dolů. */
export function isBottomHalf(rank: number, playerCount: number): boolean {
  if (playerCount < 2) return false;
  return rank > Math.floor(playerCount / 2);
}
