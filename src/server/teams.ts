// Posádky (týmy): čistá pravidla bez stavu a I/O — vyhodnocení hlasování, počet posádek, náhodné vyvážené rozdělení,
// doplnění pozdě příchozích a pořadí posádek. Používá je GameEngine, testují unit testy.
import { TEAM_DEFS } from '../shared/crew.ts';
import type { TeamId } from '../shared/crew.ts';
import type { GameConfig, TeamChoice } from '../shared/schemas.ts';

type TeamConfig = Pick<GameConfig, 'teamMode' | 'teamCount' | 'teamMinPlayers'>;

/** Počet posádek: z configu (2–4), nebo automaticky ~3 hráči na posádku (2 až 4). Méně než 2 hráči na posádku nejde. */
export function teamCountFor(playerCount: number, cfg: Pick<GameConfig, 'teamCount'>): number {
  const wanted = cfg.teamCount >= 2 ? cfg.teamCount : Math.floor(playerCount / 3);
  const maxBySize = Math.floor(playerCount / 2);
  return Math.max(2, Math.min(4, wanted, Math.max(2, maxBySize)));
}

export interface ModeDecision {
  mode: TeamChoice;
  /** Proč se hraje sám, i když hlasy chtěly posádky. */
  note: string | null;
}

/**
 * Jak se bude hrát. `teams`/`solo` v configu rozhoduje napevno, `vote` podle hlasů lidí: posádky vyhrávají,
 * když pro ně hlasoval aspoň jeden a nemají méně hlasů než „každý sám“ (remíza = posádky). Bez hlasů = každý sám.
 * Pod `teamMinPlayers` hráči se hraje vždy sám.
 */
export function decideMode(votes: { teams: number; solo: number }, playerCount: number, cfg: TeamConfig): ModeDecision {
  const wants = cfg.teamMode === 'teams' || (cfg.teamMode === 'vote' && votes.teams > 0 && votes.teams >= votes.solo);
  if (!wants) return { mode: 'solo', note: null };
  if (playerCount < cfg.teamMinPlayers) return { mode: 'solo', note: `Na posádky je potřeba aspoň ${cfg.teamMinPlayers} hráčů.` };
  return { mode: 'teams', note: null };
}

export interface AssignPlayer {
  id: string;
  isBot: boolean;
}

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/**
 * Náhodné vyvážené rozdělení: nejdřív se rozdají lidé (zamíchaní) dokola, pak boti, kteří pokračují tam, kde lidé
 * skončili. Velikosti posádek se liší nejvýš o 1 a stejně tak počty lidí (boti nevytvoří „posádku robotů“).
 */
export function assignTeams(players: readonly AssignPlayer[], count: number, rng: () => number): Map<string, TeamId> {
  const ids = TEAM_DEFS.slice(0, Math.max(1, Math.min(TEAM_DEFS.length, count))).map((t) => t.id);
  const order = [...shuffled(players.filter((p) => !p.isBot), rng), ...shuffled(players.filter((p) => p.isBot), rng)];
  const offset = Math.floor(rng() * ids.length);
  const out = new Map<string, TeamId>();
  order.forEach((p, i) => out.set(p.id, ids[(i + offset) % ids.length] as TeamId));
  return out;
}

/** Posádka pro pozdě příchozího: nejmenší (u rovnosti náhodně z nejmenších). */
export function smallestTeam(sizes: ReadonlyMap<TeamId, number>, rng: () => number): TeamId | null {
  if (sizes.size === 0) return null;
  const min = Math.min(...sizes.values());
  const pool = [...sizes.entries()].filter(([, n]) => n === min).map(([id]) => id);
  return pool[Math.floor(rng() * pool.length)] ?? null;
}

export interface TeamScoreInput {
  teamId: TeamId;
  points: number;
  /** Body před poslední vyhodnocenou otázkou (pro posun v pořadí). */
  previousPoints: number;
}

export interface TeamScore {
  teamId: TeamId;
  rank: number;
  points: number;
  totalPoints: number;
  memberCount: number;
  previousRank: number | null;
}

/** Skóre posádky = průměr bodů členů (zaokrouhlený); pořadí sestupně, stejné skóre = stejné místo. Prázdné posádky vypadnou. */
export function teamScores(entries: readonly TeamScoreInput[], teamIds: readonly TeamId[], hasPrevious: boolean): TeamScore[] {
  const rows = teamIds
    .map((teamId) => {
      const members = entries.filter((e) => e.teamId === teamId);
      const total = members.reduce((s, e) => s + e.points, 0);
      const prevTotal = members.reduce((s, e) => s + e.previousPoints, 0);
      const n = members.length;
      return { teamId, memberCount: n, totalPoints: total, avg: n > 0 ? total / n : 0, prevAvg: n > 0 ? prevTotal / n : 0 };
    })
    .filter((r) => r.memberCount > 0);
  const rankBy = (key: 'avg' | 'prevAvg'): Map<TeamId, number> => {
    const sorted = [...rows].sort((a, b) => b[key] - a[key]);
    const ranks = new Map<TeamId, number>();
    sorted.forEach((r, i) => {
      const prev = sorted[i - 1];
      ranks.set(r.teamId, prev && Math.round(prev[key]) === Math.round(r[key]) ? (ranks.get(prev.teamId) as number) : i + 1);
    });
    return ranks;
  };
  const now = rankBy('avg');
  const before = rankBy('prevAvg');
  return rows
    .map((r) => ({
      teamId: r.teamId,
      rank: now.get(r.teamId) as number,
      points: Math.round(r.avg),
      totalPoints: r.totalPoints,
      memberCount: r.memberCount,
      previousRank: hasPrevious ? (before.get(r.teamId) as number) : null,
    }))
    .sort((a, b) => a.rank - b.rank || teamIds.indexOf(a.teamId) - teamIds.indexOf(b.teamId));
}
