// Trest pro posledního: čistá pravidla (kdy, koho, jaký úkol, výsledek hlasování). Používá je GameEngine.
import type { GameConfig, PunishmentVote } from '../shared/schemas.ts';

type PunishmentConfig = Pick<GameConfig, 'punishmentEnabled' | 'punishmentEvery'>;

/** Patří po otázce `questionIndex` trest? Po každé N-té otázce, nikdy po poslední. */
export function isPunishmentRound(questionIndex: number, questionCount: number, cfg: PunishmentConfig): boolean {
  if (!cfg.punishmentEnabled || cfg.punishmentEvery < 1 || questionIndex < 0) return false;
  if (questionIndex + 1 >= questionCount) return false;
  return (questionIndex + 1) % cfg.punishmentEvery === 0;
}

export interface PunishmentCandidate {
  playerId: string;
  rank: number;
  isBot: boolean;
  connected: boolean;
}

/**
 * Koho potrestat: lidský hráč s nejhorším pořadím mezi lidmi (bot nikdy); při rovnosti los. Připojení hráči mají
 * přednost (odpojený by úkol nesplnil). Vrací null, když ve hře žádný člověk není.
 */
export function pickPunished(board: readonly PunishmentCandidate[], rng: () => number): string | null {
  const humans = board.filter((p) => !p.isBot);
  if (humans.length === 0) return null;
  const online = humans.filter((p) => p.connected);
  const pool = online.length > 0 ? online : humans;
  const worst = Math.max(...pool.map((p) => p.rank));
  const last = pool.filter((p) => p.rank === worst);
  return (last[Math.floor(rng() * last.length)] ?? last[0])?.playerId ?? null;
}

/**
 * Index úkolu: los z dosud nepoužitých (po vyčerpání se seznam „zamíchá“ znovu), nikdy stejný jako `current`
 * (přelosování), pokud je z čeho vybírat.
 */
export function pickTask(taskCount: number, used: readonly number[], current: number | null, rng: () => number): number {
  if (taskCount <= 1) return 0;
  const all = Array.from({ length: taskCount }, (_, i) => i).filter((i) => i !== current);
  const fresh = all.filter((i) => !used.includes(i));
  const pool = fresh.length > 0 ? fresh : all;
  return pool[Math.floor(rng() * pool.length)] ?? (pool[0] as number);
}

/** Výsledek hlasování: většina „Splnil“ (víc ano než ne). Bez hlasů / remíza = nesplnil. */
export function tallyVotes(votes: Iterable<PunishmentVote>): { yes: number; no: number; passed: boolean } {
  let yes = 0;
  let no = 0;
  for (const v of votes) {
    if (v === 'yes') yes++;
    else no++;
  }
  return { yes, no, passed: yes > no };
}
