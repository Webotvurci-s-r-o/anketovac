import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG, mergeConfig } from '../../src/shared/config.ts';
import {
  basePointsFor,
  computeAwards,
  computeUnderdogs,
  rankPlayers,
  scoreAnswer,
  streakInfo,
} from '../../src/server/scoring.ts';
import type { RankEntry, ScoreInput } from '../../src/server/scoring.ts';

const cfg = DEFAULT_GAME_CONFIG;
const T = 20_000;

function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    answered: true,
    correct: true,
    timeMs: 0,
    limitMs: T,
    questionMultiplier: 1,
    underdogMultiplier: 1,
    streakBefore: 0,
    ...over,
  };
}

function entry(id: string, points: number, correctCount = 0, totalCorrectTimeMs = 0): RankEntry {
  return { id, points, correctCount, totalCorrectTimeMs };
}

describe('základ: správnost + rychlost (5.1)', () => {
  it('okamžitá správná odpověď = 1000, v poslední vteřině = 500', () => {
    expect(basePointsFor(0, T, cfg)).toBe(1000);
    expect(basePointsFor(T, T, cfg)).toBe(500);
  });

  it('uprostřed limitu = 750 a zaokrouhluje', () => {
    expect(basePointsFor(T / 2, T, cfg)).toBe(750);
    expect(basePointsFor(1000, 3000, cfg)).toBe(833); // 833,33
  });

  it('po limitu se odpověď nepočítá (0)', () => {
    expect(basePointsFor(T + 1, T, cfg)).toBe(0);
    expect(scoreAnswer(input({ timeMs: T + 1 }), cfg).points).toBe(0);
  });

  it('konstanty jdou z konfigurace', () => {
    const c = mergeConfig({ basePoints: 2000, speedPenalty: 0.25 });
    expect(basePointsFor(0, T, c)).toBe(2000);
    expect(basePointsFor(T, T, c)).toBe(1500);
  });
});

describe('streak (5.2)', () => {
  it('tabulka: 1 Strike 0, 2 Double 100, 3 Turkey 200, 4 Hambone 300, 5 Five-bagger 400, 6+ Six-pack 500', () => {
    expect(streakInfo(0, cfg)).toEqual({ name: null, bonus: 0 });
    expect(streakInfo(1, cfg)).toEqual({ name: 'Strike', bonus: 0 });
    expect(streakInfo(2, cfg)).toEqual({ name: 'Double', bonus: 100 });
    expect(streakInfo(3, cfg)).toEqual({ name: 'Turkey', bonus: 200 });
    expect(streakInfo(4, cfg)).toEqual({ name: 'Hambone', bonus: 300 });
    expect(streakInfo(5, cfg)).toEqual({ name: 'Five-bagger', bonus: 400 });
    expect(streakInfo(6, cfg)).toEqual({ name: 'Six-pack', bonus: 500 });
    expect(streakInfo(14, cfg)).toEqual({ name: 'Six-pack', bonus: 500 });
  });

  it('správná odpověď po sérii přidá bonus', () => {
    const r = scoreAnswer(input({ streakBefore: 2 }), cfg); // třetí v řadě = Turkey
    expect(r.streakAfter).toBe(3);
    expect(r.streakName).toBe('Turkey');
    expect(r.streakBonus).toBe(200);
    expect(r.points).toBe(1000 + 200);
  });

  it('špatná odpověď sérii vynuluje (Žlábek)', () => {
    const r = scoreAnswer(input({ correct: false, streakBefore: 4 }), cfg);
    expect(r.points).toBe(0);
    expect(r.streakAfter).toBe(0);
    expect(r.streakBroken).toBe(true);
  });

  it('žádná odpověď sérii také vynuluje', () => {
    const r = scoreAnswer(input({ answered: false, correct: false, timeMs: null, streakBefore: 2 }), cfg);
    expect(r.streakAfter).toBe(0);
    expect(r.streakBroken).toBe(true);
  });

  it('streak se nenásobí ani násobičem otázky, ani underdogem', () => {
    const r = scoreAnswer(input({ streakBefore: 1, questionMultiplier: 2, underdogMultiplier: 2 }), cfg);
    expect(r.streakBonus).toBe(100);
    expect(r.points).toBe(1000 * 2 * 2 + 100);
  });

  it('streakEnabled=false: bez bonusu i názvu, ale body za rychlost zůstanou', () => {
    const c = mergeConfig({ streakEnabled: false });
    const r = scoreAnswer(input({ streakBefore: 4 }), c);
    expect(r.streakBonus).toBe(0);
    expect(r.streakName).toBeNull();
    expect(r.points).toBe(1000);
  });
});

describe('výsledný vzorec (5.4)', () => {
  it('násobič otázky 2 zdvojnásobí základ, 0 nuluje (zbyde jen streak bonus)', () => {
    expect(scoreAnswer(input({ questionMultiplier: 2 }), cfg).points).toBe(2000);
    const zero = scoreAnswer(input({ questionMultiplier: 0, streakBefore: 1 }), cfg);
    expect(zero.speedPoints).toBe(0);
    expect(zero.points).toBe(100);
  });

  it('rozpad: rychlost + underdog + streak = celkem', () => {
    const r = scoreAnswer(input({ timeMs: 5000, underdogMultiplier: 1.5, streakBefore: 1 }), cfg);
    expect(r.base).toBe(875);
    expect(r.speedPoints).toBe(875);
    expect(r.underdogPoints).toBe(Math.round(875 * 1.5) - 875);
    expect(r.speedPoints + r.underdogPoints + r.streakBonus).toBe(r.points);
    expect(r.points).toBe(Math.round(875 * 1.5) + 100);
  });
});

describe('pořadí', () => {
  it('body → počet správných → nižší součet časů', () => {
    const ranked = rankPlayers([entry('a', 1000, 2, 9000), entry('b', 1000, 3, 20000), entry('c', 1000, 3, 10000), entry('d', 1500, 1, 1)]);
    expect(ranked.map((e) => e.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(ranked.map((e) => e.rank)).toEqual([1, 2, 3, 4]);
  });

  it('úplná shoda sdílí místo a drží pořadí vstupu', () => {
    const ranked = rankPlayers([entry('a', 500, 1, 100), entry('b', 500, 1, 100), entry('c', 100, 1, 100)]);
    expect(ranked.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(ranked.map((e) => e.rank)).toEqual([1, 1, 3]);
  });
});

describe('underdog (5.3)', () => {
  const board = (points: number[]): RankEntry[] => points.map((p, i) => entry(`p${i}`, p, 0, 0));

  it('poslední ×2, zbytek spodní čtvrtiny ×1,5 (8 hráčů → 2 místa)', () => {
    const u = computeUnderdogs(board([800, 700, 600, 500, 400, 300, 200, 100]), 3, cfg);
    expect(u.get('p7')).toBe(2);
    expect(u.get('p6')).toBe(1.5);
    expect(u.has('p5')).toBe(false);
    expect(u.size).toBe(2);
  });

  it('při shodě na posledním místě jsou underdogy všichni se shodným skóre', () => {
    const u = computeUnderdogs(board([800, 700, 100, 100, 100]), 3, cfg);
    expect(u.get('p2')).toBe(2);
    expect(u.get('p3')).toBe(2);
    expect(u.get('p4')).toBe(2);
    expect(u.has('p1')).toBe(false);
  });

  it('platí až od 3. otázky', () => {
    const b = board([400, 300, 200, 100]);
    expect(computeUnderdogs(b, 1, cfg).size).toBe(0);
    expect(computeUnderdogs(b, 2, cfg).size).toBe(0);
    expect(computeUnderdogs(b, 3, cfg).get('p3')).toBe(2);
  });

  it('platí jen při aspoň 4 hráčích', () => {
    expect(computeUnderdogs(board([300, 200, 100]), 5, cfg).size).toBe(0);
    expect(computeUnderdogs(board([400, 300, 200, 100]), 5, cfg).size).toBeGreaterThan(0);
  });

  it('pozdní příchod (0 bodů) je poslední a dostane ×2', () => {
    const u = computeUnderdogs([...board([900, 800, 700]), entry('late', 0)], 5, cfg);
    expect(u.get('late')).toBe(2);
  });

  it('když mají všichni stejně, nikdo underdog není', () => {
    expect(computeUnderdogs(board([0, 0, 0, 0, 0]), 3, cfg).size).toBe(0);
  });

  it('underdogEnabled=false a vlastní hranice z konfigurace', () => {
    const b = board([400, 300, 200, 100]);
    expect(computeUnderdogs(b, 3, mergeConfig({ underdogEnabled: false })).size).toBe(0);
    expect(computeUnderdogs(b, 1, mergeConfig({ underdogFromQuestion: 1 })).get('p3')).toBe(2);
    expect(computeUnderdogs(b, 3, mergeConfig({ underdogLastMultiplier: 3 })).get('p3')).toBe(3);
    expect(computeUnderdogs(board([300, 200, 100]), 3, mergeConfig({ underdogMinPlayers: 3 })).get('p2')).toBe(2);
  });

  it('underdog násobí základ a streak bonus ne', () => {
    const r = scoreAnswer(input({ underdogMultiplier: 2, streakBefore: 2 }), cfg);
    expect(r.points).toBe(2000 + 200);
    expect(r.underdogPoints).toBe(1000);
  });
});

describe('ocenění (5.6)', () => {
  it('vybere nejrychlejší prst, nejdelší sérii, skokana, underdoga a perfect game', () => {
    const awards = computeAwards([
      { id: 'a', avgCorrectTimeMs: 3000, bestStreak: 5, underdogPoints: 0, perfect: true, rankHistory: [1, 1, 1] },
      { id: 'b', avgCorrectTimeMs: 1200, bestStreak: 2, underdogPoints: 900, perfect: false, rankHistory: [4, 3, 2] },
      { id: 'c', avgCorrectTimeMs: null, bestStreak: 0, underdogPoints: 0, perfect: false, rankHistory: [2, 5, 3] },
    ]);
    const by = Object.fromEntries(awards.map((a) => [a.type, a]));
    expect(by.fastest_finger).toMatchObject({ playerId: 'b', value: 1200 });
    expect(by.longest_streak).toMatchObject({ playerId: 'a', value: 5 });
    expect(by.underdog_of_night).toMatchObject({ playerId: 'b', value: 900 });
    expect(by.climber).toMatchObject({ playerId: 'c', value: 2 }); // 5 → 3
    expect(by.perfect_game).toMatchObject({ playerId: 'a' });
  });

  it('ocenění posádky: Kanonýr, Terč (při shodě ten níž), Smolař (od 2 chyb), Comeback roku (od 2 míst)', () => {
    const base = { avgCorrectTimeMs: null, bestStreak: 0, underdogPoints: 0, perfect: false } as const;
    const awards = computeAwards([
      { ...base, id: 'a', rankHistory: [4, 2, 1], finalRank: 1, shotsFired: 2, hitsTaken: 1, worstWrongStreak: 1 },
      { ...base, id: 'b', rankHistory: [1, 1, 2], finalRank: 2, shotsFired: 3, hitsTaken: 2, worstWrongStreak: 2 },
      { ...base, id: 'c', rankHistory: [2, 3, 3], finalRank: 3, shotsFired: 0, hitsTaken: 2, worstWrongStreak: 2 },
      { ...base, id: 'd', rankHistory: [3, 4, 4], finalRank: 4, shotsFired: 0, hitsTaken: 0, worstWrongStreak: 0 },
    ]);
    const by = (t: string) => awards.find((x) => x.type === t);
    expect(by('cannoneer')).toEqual({ type: 'cannoneer', playerId: 'b', value: 3 });
    expect(by('target')).toEqual({ type: 'target', playerId: 'c', value: 2 });
    expect(by('unlucky')).toEqual({ type: 'unlucky', playerId: 'c', value: 2 });
    expect(by('comeback')).toEqual({ type: 'comeback', playerId: 'a', value: 3 });
  });

  it('ocenění posádky pod prahem se neudělují', () => {
    const awards = computeAwards([
      { id: 'a', avgCorrectTimeMs: null, bestStreak: 0, underdogPoints: 0, perfect: false, rankHistory: [2, 1], finalRank: 1, shotsFired: 0, hitsTaken: 0, worstWrongStreak: 1 },
      { id: 'b', avgCorrectTimeMs: null, bestStreak: 0, underdogPoints: 0, perfect: false, rankHistory: [1, 2], finalRank: 2, shotsFired: 0, hitsTaken: 0, worstWrongStreak: 1 },
    ]);
    expect(awards.map((a) => a.type)).not.toEqual(expect.arrayContaining(['cannoneer', 'target', 'unlucky', 'comeback']));
  });

  it('bez dat žádná ocenění; krátká série (<2) není nejdelší série', () => {
    const awards = computeAwards([{ id: 'a', avgCorrectTimeMs: null, bestStreak: 1, underdogPoints: 0, perfect: false, rankHistory: [1] }]);
    expect(awards).toEqual([]);
  });

  it('při shodě vyhrává ten, kdo je výš v pořadí (první ve vstupu)', () => {
    const awards = computeAwards([
      { id: 'x', avgCorrectTimeMs: 1000, bestStreak: 3, underdogPoints: 0, perfect: false, rankHistory: [] },
      { id: 'y', avgCorrectTimeMs: 1000, bestStreak: 3, underdogPoints: 0, perfect: false, rankHistory: [] },
    ]);
    expect(awards.find((a) => a.type === 'fastest_finger')?.playerId).toBe('x');
    expect(awards.find((a) => a.type === 'longest_streak')?.playerId).toBe('x');
  });
});
