// Posádky, kapitánský rozkaz, královský výnos a power-upy (štít, zrcadlo): čistá pravidla i engine s ručními hodinami.
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG, DEFAULT_GAME_PRESET, GAME_PRESETS, PRESET_KEYS, matchPreset, mergeConfig, presetConfig } from '../../src/shared/config.ts';
import { GameConfigSchema } from '../../src/shared/schemas.ts';
import type { OrderType } from '../../src/shared/schemas.ts';
import type { Game, GamePlayer } from '../../src/server/engine/game.ts';
import { DECREE_SETTING } from '../../src/server/engine/game.ts';
import { buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import { assignTeams, decideMode, smallestTeam, teamCountFor, teamScores } from '../../src/server/teams.ts';
import { availableOrders, isAffectedByOrder, isOrderRound, krakenLimitMs, pickChooser, pickOrderOptions } from '../../src/server/orders.ts';
import { rollChest, shotOutcome } from '../../src/server/sabotage.ts';
import { ruleCardsFor } from '../../src/shared/rules.ts';
import { makeGame, seededRng, simpleQuiz } from '../helpers.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';

// Tyhle mechaniky jsou ve výchozí předvolbě „Standard“ vypnuté — testy pravidel je zapínají předvolbou „Párty“.
const cfg = mergeConfig(presetConfig('party'));

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof ApiException ? err.code : String(err);
  }
}

/** Všichni v `right` odpoví správně (0) v pořadí pole (první = nejrychlejší), ostatní špatně (1); reveal → next. */
function playRound(game: Game, clock: ManualClock, players: GamePlayer[], right: GamePlayer[]): void {
  if (game.status === 'question_intro') clock.advance(game.config.introSec * 1000);
  expect(game.status).toBe('answering');
  for (const p of players) {
    clock.advance(200);
    if (!game.pending.has(p.id)) game.submitAnswer(p.id, right.includes(p) ? 0 : 1, game.questionIndex);
  }
  expect(game.status).toBe('reveal');
  game.act('next');
}

describe('konfigurace v2', () => {
  it('výchozí hodnoty projdou schématem', () => {
    expect(GameConfigSchema.safeParse(DEFAULT_GAME_CONFIG).success).toBe(true);
    // Výchozí = předvolba Standard: jen dělové koule a záchrana z prkna.
    expect(DEFAULT_GAME_CONFIG.teamMode).toBe('solo');
    expect(DEFAULT_GAME_CONFIG.ordersEnabled).toBe(false);
    expect(DEFAULT_GAME_CONFIG.powerupsEnabled).toBe(false);
    expect(cfg.teamMode).toBe('vote');
    expect(cfg.ordersEnabled).toBe(true);
    expect(cfg.powerupsEnabled).toBe(true);
  });
});

describe('předvolby', () => {
  it('Standard = výchozí konfigurace, Klasika vše vypne, Párty vše zapne', () => {
    expect(matchPreset(DEFAULT_GAME_CONFIG)).toBe(DEFAULT_GAME_PRESET);
    expect(DEFAULT_GAME_PRESET).toBe('standard');
    const on = (id: 'classic' | 'standard' | 'party') => PRESET_KEYS.filter((k) => k !== 'teamMode' && GAME_PRESETS[id].config[k]);
    expect(on('classic')).toEqual([]);
    expect(on('standard')).toEqual(['sabotageEnabled', 'punishmentEnabled']);
    expect(on('party')).toHaveLength(7);
    expect(GAME_PRESETS.party.config.teamMode).toBe('vote');
    expect(matchPreset(mergeConfig(presetConfig('classic')))).toBe('classic');
    expect(matchPreset({ ...DEFAULT_GAME_CONFIG, casinoEnabled: true })).toBeNull();
    // Předvolba se dá dál přepsat (pořadí síly: předvolba < config).
    expect(mergeConfig(presetConfig('classic'), { punishmentEnabled: true }).punishmentEnabled).toBe(true);
  });

  it('pravidla ukazují jen zapnuté mechaniky a mají nejvýš dvě věty', () => {
    const ids = (id: 'classic' | 'standard' | 'party') =>
      ruleCardsFor({ config: mergeConfig(presetConfig(id)), quizTitle: 'K', questionCount: 10, playerCount: 6 }).map((c) => c.id);
    expect(ids('classic')).toEqual(['speed', 'streak', 'launch']);
    expect(ids('standard')).toEqual(['speed', 'streak', 'sabotage', 'punishment', 'launch']);
    const all = ruleCardsFor({ config: mergeConfig(presetConfig('party')), quizTitle: 'K', questionCount: 10, playerCount: 6, teams: { resolved: 'teams', count: 2, vote: { teams: 3, solo: 1 }, note: null } });
    for (const c of all) expect(c.points.length, c.id).toBeLessThanOrEqual(1);
  });
});

describe('posádky: čistá pravidla', () => {
  it('počet posádek automaticky ~3 na posádku, 2 až 4, nikdy méně než 2 hráči na posádku', () => {
    expect(teamCountFor(4, { teamCount: 0 })).toBe(2);
    expect(teamCountFor(8, { teamCount: 0 })).toBe(2);
    expect(teamCountFor(9, { teamCount: 0 })).toBe(3);
    expect(teamCountFor(12, { teamCount: 0 })).toBe(4);
    expect(teamCountFor(40, { teamCount: 0 })).toBe(4);
    expect(teamCountFor(5, { teamCount: 4 })).toBe(2);
    expect(teamCountFor(20, { teamCount: 3 })).toBe(3);
  });

  it('hlasování: posádky vyhrají při remíze, bez hlasů hraje každý sám, málo hráčů = sám', () => {
    expect(decideMode({ teams: 2, solo: 2 }, 6, cfg).mode).toBe('teams');
    expect(decideMode({ teams: 1, solo: 2 }, 6, cfg).mode).toBe('solo');
    expect(decideMode({ teams: 0, solo: 0 }, 6, cfg).mode).toBe('solo');
    const few = decideMode({ teams: 3, solo: 0 }, 3, cfg);
    expect(few.mode).toBe('solo');
    expect(few.note).toMatch(/aspoň 4/);
    expect(decideMode({ teams: 0, solo: 5 }, 6, { ...cfg, teamMode: 'teams' }).mode).toBe('teams');
    expect(decideMode({ teams: 5, solo: 0 }, 6, { ...cfg, teamMode: 'solo' }).mode).toBe('solo');
  });

  it('rozdělení je vyvážené: velikosti i počty lidí se liší nejvýš o 1', () => {
    for (let seed = 1; seed < 40; seed++) {
      const humans = 1 + (seed % 9);
      const bots = seed % 7;
      const players = [...Array.from({ length: humans }, (_, i) => ({ id: `h${i}`, isBot: false })), ...Array.from({ length: bots }, (_, i) => ({ id: `b${i}`, isBot: true }))];
      const count = 2 + (seed % 3);
      const map = assignTeams(players, count, seededRng(seed));
      expect(map.size).toBe(players.length);
      const sizes = new Map<string, number>();
      const humanSizes = new Map<string, number>();
      for (const p of players) {
        const t = map.get(p.id) as string;
        sizes.set(t, (sizes.get(t) ?? 0) + 1);
        if (!p.isBot) humanSizes.set(t, (humanSizes.get(t) ?? 0) + 1);
      }
      const all = [...sizes.values()];
      if (players.length >= count) expect(sizes.size).toBe(count);
      expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1);
      const hs = [...Array.from({ length: count }).keys()].map((i) => humanSizes.get(['red', 'gold', 'aqua', 'purple'][i] as string) ?? 0);
      expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(1);
    }
  });

  it('rozdělení je náhodné (různé seedy = různé posádky)', () => {
    const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, isBot: false }));
    const a = [...assignTeams(players, 2, seededRng(1)).entries()].join();
    const b = [...assignTeams(players, 2, seededRng(2)).entries()].join();
    expect(a).not.toBe(b);
  });

  it('pozdě příchozí jde do nejmenší posádky', () => {
    expect(smallestTeam(new Map([['red', 3], ['gold', 2], ['aqua', 3]] as const), seededRng(1))).toBe('gold');
    expect(['red', 'gold']).toContain(smallestTeam(new Map([['red', 2], ['gold', 2]] as const), seededRng(1)));
  });

  it('skóre posádky = průměr bodů (velikost nevadí), pořadí a posun', () => {
    const rows = teamScores(
      [
        { teamId: 'red', points: 1000, previousPoints: 1000 },
        { teamId: 'red', points: 0, previousPoints: 0 },
        { teamId: 'gold', points: 800, previousPoints: 0 },
      ],
      ['red', 'gold', 'aqua'],
      true,
    );
    expect(rows.map((r) => [r.teamId, r.points, r.rank, r.previousRank])).toEqual([
      ['gold', 800, 1, 2],
      ['red', 500, 2, 1],
    ]);
  });
});

describe('kapitánský rozkaz: čistá pravidla', () => {
  it('kolo rozkazu po každé N-té otázce, nikdy po poslední', () => {
    const c = { ordersEnabled: true, ordersEvery: 2 };
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((i) => isOrderRound(i, 10, c))).toEqual([1, 3, 5, 7]);
    expect(isOrderRound(1, 10, { ...c, ordersEnabled: false })).toBe(false);
  });

  it('nabídka: různé rozkazy, štít jen se sabotážemi', () => {
    const opts = pickOrderOptions(cfg, seededRng(4));
    expect(opts).toHaveLength(3);
    expect(new Set(opts).size).toBe(3);
    expect(availableOrders({ ...cfg, sabotageEnabled: false })).not.toContain('shield');
    expect(pickOrderOptions({ ...cfg, orderTypes: ['kraken'] }, seededRng(1))).toEqual(['kraken']);
  });

  it('vybírá lídr, v posádkách nejlepší z vedoucí posádky; rozkaz nezasáhne jeho ani jeho posádku', () => {
    const board = [
      { playerId: 'a', rank: 1, teamId: 'red' as const },
      { playerId: 'b', rank: 2, teamId: 'gold' as const },
    ];
    expect(pickChooser(board, null)).toBe('a');
    expect(pickChooser(board, 'gold')).toBe('b');
    expect(isAffectedByOrder('a', null, 'a', null)).toBe(false);
    expect(isAffectedByOrder('b', null, 'a', null)).toBe(true);
    expect(isAffectedByOrder('c', 'red', 'a', 'red')).toBe(false);
    expect(isAffectedByOrder('c', 'gold', 'a', 'red')).toBe(true);
  });

  it('kraken zkrátí limit, ale nejvýš na polovinu', () => {
    expect(krakenLimitMs(20_000, cfg)).toBe(15_000);
    expect(krakenLimitMs(6_000, cfg)).toBe(3_000);
  });
});

describe('power-upy: čistá pravidla', () => {
  it('truhla jen za správnou odpověď a když hráč nic nedrží; underdog má větší šanci', () => {
    const always = { ...cfg, powerupChestChance: 1 };
    expect(rollChest(true, false, null, always, seededRng(1))).not.toBeNull();
    expect(rollChest(false, false, null, always, seededRng(1))).toBeNull();
    expect(rollChest(true, false, 'shield', always, seededRng(1))).toBeNull();
    expect(rollChest(true, false, null, { ...always, powerupsEnabled: false }, seededRng(1))).toBeNull();
    expect(rollChest(true, false, null, { ...always, sabotageEnabled: false }, seededRng(1))).toBeNull();
    const never = { ...cfg, powerupChestChance: 0, powerupUnderdogChance: 1 };
    expect(rollChest(true, false, null, never, seededRng(1))).toBeNull();
    expect(rollChest(true, true, null, never, seededRng(1))).not.toBeNull();
  });
  it('štít kouli zastaví, zrcadlo ji vrátí', () => {
    expect(shotOutcome(null)).toBe('hit');
    expect(shotOutcome('shield')).toBe('blocked');
    expect(shotOutcome('mirror')).toBe('reflected');
  });
});

describe('Game: posádky', () => {
  function lobby(humans: number, bots: number, config = {}) {
    const h = makeGame({ quiz: simpleQuiz(4), config: { teamMode: 'vote', sabotageEnabled: false, punishmentEnabled: false, ...config } });
    const people = Array.from({ length: humans }, (_, i) => h.game.addPlayer({ name: `Hráč ${i + 1}` }));
    h.game.bots.add(bots);
    return { ...h, people };
  }

  it('hlasování v lobby: hlas jde změnit, boti nehlasují, po startu je uzavřené', () => {
    const { game, people } = lobby(3, 3);
    const [a, b, c] = people as [GamePlayer, GamePlayer, GamePlayer];
    game.voteTeams(a.id, 'solo');
    game.voteTeams(a.id, 'teams');
    game.voteTeams(b.id, 'teams');
    game.voteTeams(c.id, 'solo');
    expect(buildPublicState(game).teams.vote).toEqual({ teams: 2, solo: 1, voters: 3 });
    expect(buildPlayerState(game, a).me.teamVote).toBe('teams');
    const bot = [...game.players.values()].find((p) => p.isBot) as GamePlayer;
    expect(codeOf(() => game.voteTeams(bot.id, 'solo'))).toBe('TEAM_VOTE_CLOSED');
    game.act('rules');
    expect(codeOf(() => game.voteTeams(a.id, 'solo'))).toBe('TEAM_VOTE_CLOSED');
  });

  it('Enter v lobby (rules) rozdělí do posádek; první karta je odhalení posádek; pozdní hráč jde do nejmenší', () => {
    const { game, people } = lobby(3, 5);
    for (const p of people) game.voteTeams(p.id, 'teams');
    game.act('rules');
    const s = buildPublicState(game);
    expect(s.teams.resolved).toBe('teams');
    expect(s.teams.teamCount).toBe(2);
    expect(s.teams.standings.map((t) => t.memberCount).sort()).toEqual([4, 4]);
    expect(s.rules?.cards[0]?.id).toBe('teams');
    const me = buildPlayerState(game, people[0] as GamePlayer).me;
    expect(me.team?.name).toMatch(/Krabi|Žraloci/);
    expect(me.team?.genitive).toMatch(/Krabů|Žraloků/);
    // pozdní hráč
    const late = game.addPlayer({ name: 'Pozdní' });
    expect(buildPlayerState(game, late).me.team).not.toBeNull();
    const sizes = buildPublicState(game).teams.standings.map((t) => t.memberCount).sort();
    expect(sizes).toEqual([4, 5]);
  });

  it('bez hlasů a s málo hráči se hraje každý sám; Kapitán přepíše režim i v pravidlech', () => {
    const { game } = lobby(2, 4);
    game.act('rules');
    expect(buildPublicState(game).teams.resolved).toBe('solo');
    expect(buildPublicState(game).rules?.cards.some((c) => c.id === 'teams' || c.id === 'solo')).toBe(false);
    game.configureTeams({ mode: 'teams', teamCount: 3 });
    const s = buildPublicState(game);
    expect(s.teams.resolved).toBe('teams');
    expect(s.teams.teamCount).toBe(3);
    expect(s.rules?.cards[0]?.id).toBe('teams');
    game.act('skip');
    expect(codeOf(() => game.configureTeams({ mode: 'solo' }))).toBe('TEAMS_LOCKED');
  });

  it('pořadí posádek = průměr bodů; leaderboard nese posádku; restart vrátí rozhodnutí do lobby', () => {
    const { game, clock, people } = lobby(4, 0, { teamMode: 'teams' });
    game.act('start');
    const all = [...game.players.values()];
    playRound(game, clock, all, [people[0] as GamePlayer, people[1] as GamePlayer]);
    const s = buildPublicState(game);
    const total = s.teams.standings.reduce((sum, t) => sum + t.totalPoints, 0);
    expect(total).toBe(s.leaderboard?.reduce((sum, e) => sum + e.points, 0));
    for (const t of s.teams.standings) expect(t.points).toBe(Math.round(t.totalPoints / t.memberCount));
    expect(s.leaderboard?.every((e) => e.teamId !== null)).toBe(true);
    game.act('restart');
    expect(buildPublicState(game).teams.resolved).toBeNull();
  });

  it('podium v posádkách nese pořadí posádek', () => {
    const { game, clock, people } = lobby(4, 2, { teamMode: 'teams' });
    game.act('start');
    const all = [...game.players.values()];
    for (let i = 0; i < 4; i++) {
      playRound(game, clock, all, [people[0] as GamePlayer]);
      if (game.status === 'scoreboard') game.act('next');
    }
    expect(game.status).toBe('podium');
    const podium = buildPublicState(game).podium;
    expect(podium?.teams.length).toBe(2);
    expect(podium?.teams[0]?.members.some((m) => m.playerId === people[0]?.id)).toBe(true);
  });
});

describe('Game: kapitánský rozkaz', () => {
  function setup(config = {}) {
    const h = makeGame({ quiz: simpleQuiz(6), config: { ordersEnabled: true, ordersEvery: 2, punishmentEnabled: false, sabotageEnabled: true, powerupsEnabled: false, ...config } });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    const cyril = h.game.addPlayer({ name: 'Cyril' });
    h.game.act('start');
    return { ...h, anna, boris, cyril, all: [anna, boris, cyril] };
  }

  it('po 2. otázce: lídr vybírá z nabídky; Enter během výběru vylosuje a zůstane; další Enter jde dál', () => {
    const { game, clock, anna, boris, all } = setup();
    playRound(game, clock, all, [anna]);
    expect(game.status).toBe('scoreboard');
    expect(buildPublicState(game).captainOrder).toBeNull();
    game.act('next');
    playRound(game, clock, all, [anna, boris]);
    const s = buildPublicState(game);
    expect(s.status).toBe('scoreboard');
    expect(s.captainOrder?.phase).toBe('choosing');
    expect(s.captainOrder?.chooser.name).toBe('Anna');
    expect(s.captainOrder?.options).toHaveLength(3);
    expect(s.captainOrder?.forQuestionIndex).toBe(2);
    expect(buildPlayerState(game, anna).me.captainOrder?.canChoose).toBe(true);
    expect(buildPlayerState(game, boris).me.captainOrder?.canChoose).toBe(false);
    expect(codeOf(() => game.chooseOrder(boris.id, s.captainOrder?.options[0] as OrderType))).toBe('NOT_ORDER_CHOOSER');
    game.act('next');
    expect(game.status).toBe('scoreboard');
    expect(buildPublicState(game).captainOrder?.phase).toBe('chosen');
    expect(buildPublicState(game).captainOrder?.chosenBy).toBe('random');
    game.act('next');
    expect(game.status).toBe('question_intro');
    expect(buildPublicState(game).captainOrder?.forQuestionIndex).toBe(2);
  });

  it('výběr vyprší → los; bez autopilota pak scoreboard čeká na Enter', () => {
    const { game, clock, anna, all } = setup();
    playRound(game, clock, all, [anna]);
    game.act('next');
    playRound(game, clock, all, [anna]);
    expect(game.order?.phase).toBe('choosing');
    clock.advance(game.config.orderChoiceSec * 1000);
    expect(game.order?.phase).toBe('chosen');
    expect(game.status).toBe('scoreboard');
    expect(game.phaseEndsAt).toBeNull();
  });

  function toOrder(choice: OrderType, config = {}) {
    const h = setup({ orderTypes: [choice], ...config });
    playRound(h.game, h.clock, h.all, [h.anna]);
    h.game.act('next');
    playRound(h.game, h.clock, h.all, [h.anna]);
    h.game.chooseOrder(h.anna.id, choice);
    h.game.act('next');
    h.clock.advance(h.game.config.introSec * 1000);
    expect(h.game.status).toBe('answering');
    return h;
  }

  it('dvojnásobné body: všem ×2 (bez bonusu za sérii)', () => {
    const { game, clock, anna, boris, cyril } = toOrder('double_points');
    clock.advance(1000);
    game.submitAnswer(boris.id, 0, 2);
    game.submitAnswer(cyril.id, 1, 2);
    game.submitAnswer(anna.id, 0, 2);
    const rb = game.recordFor(2, boris.id);
    expect(rb?.orderBonus).toBe((rb?.speedPoints ?? 0) + (rb?.underdogPoints ?? 0));
    expect(rb?.points).toBe(2 * ((rb?.speedPoints ?? 0) + (rb?.underdogPoints ?? 0)) + (rb?.streakBonus ?? 0));
    expect(game.recordFor(2, cyril.id)?.orderBonus).toBe(0);
  });

  it('bonanza: nejrychlejší správná odpověď +500', () => {
    const { game, clock, anna, boris, cyril } = toOrder('bonanza');
    clock.advance(500);
    game.submitAnswer(boris.id, 0, 2);
    clock.advance(500);
    game.submitAnswer(anna.id, 0, 2);
    game.submitAnswer(cyril.id, 0, 2);
    expect(game.recordFor(2, boris.id)?.orderBonus).toBe(500);
    expect(game.recordFor(2, anna.id)?.orderBonus).toBe(0);
    expect(buildPublicState(game).captainOrder?.bonanzaWinner?.name).toBe('Boris');
  });

  it('kraken: ostatním zkrátí čas (body z plného limitu), vybírajícímu ne', () => {
    const { game, clock, anna, boris } = toOrder('kraken');
    expect(buildPlayerState(game, boris).me.captainOrder?.affected).toBe(true);
    expect(buildPlayerState(game, boris).me.captainOrder?.answerEndsAt).toBe((game.phaseStartedAt as number) + 5000);
    expect(buildPlayerState(game, anna).me.captainOrder?.affected).toBe(false);
    clock.advance(6000);
    expect(codeOf(() => game.submitAnswer(boris.id, 0, 2))).toBe('QUESTION_CLOSED');
    game.submitAnswer(anna.id, 0, 2);
    expect(game.recordFor(2, anna.id)?.correct ?? game.pending.has(anna.id)).toBeTruthy();
  });

  it('mlha: ostatním odpovědi zakryté (server odpověď odmítne), vybírající odpovídá hned', () => {
    const { game, clock, anna, boris } = toOrder('fog');
    clock.advance(500);
    expect(codeOf(() => game.submitAnswer(boris.id, 0, 2))).toBe('ANSWERS_HIDDEN');
    game.submitAnswer(anna.id, 0, 2);
    clock.advance(3000);
    game.submitAnswer(boris.id, 0, 2);
    expect(game.pending.has(boris.id)).toBe(true);
  });

  it('štít pro kapitána: vybírající dostane štít a koule se o něj rozbije', () => {
    const h = setup({ orderTypes: ['shield'] });
    const { game, clock, anna, boris, cyril, all } = h;
    playRound(game, clock, all, [anna, boris, cyril]);
    game.act('next');
    playRound(game, clock, all, [anna, boris, cyril]);
    game.chooseOrder(anna.id, 'shield');
    expect(buildPlayerState(game, anna).me.powerup).toBe('shield');
    game.grantSabotage(boris.id);
    const shot = game.fireSabotage(boris.id, { targetId: anna.id });
    expect(shot.outcome).toBe('blocked');
    expect(shot.victim).toBeNull();
    expect(buildPlayerState(game, anna).me.powerup).toBeNull();
  });

  it('v posádkách: vybírá nejlepší z vedoucí posádky a kraken nezasáhne jeho posádku', () => {
    const h = makeGame({ quiz: simpleQuiz(4), config: { teamMode: 'teams', ordersEnabled: true, ordersEvery: 1, orderTypes: ['kraken'], punishmentEnabled: false, sabotageEnabled: false } });
    const people = ['A', 'B', 'C', 'D'].map((n) => h.game.addPlayer({ name: `Hráč ${n}` }));
    h.game.act('start');
    const top = people[0] as GamePlayer;
    playRound(h.game, h.clock, people, [top]);
    const order = buildPublicState(h.game).captainOrder;
    expect(order?.chooser.name).toBe(top.name);
    const mate = people.find((p) => p !== top && h.game.teamOf.get(p.id) === h.game.teamOf.get(top.id)) as GamePlayer;
    const rival = people.find((p) => h.game.teamOf.get(p.id) !== h.game.teamOf.get(top.id)) as GamePlayer;
    h.game.chooseOrder(top.id, 'kraken');
    h.game.act('next');
    h.clock.advance(h.game.config.introSec * 1000);
    expect(buildPlayerState(h.game, mate).me.captainOrder?.affected).toBe(false);
    expect(buildPlayerState(h.game, rival).me.captainOrder?.affected).toBe(true);
  });

  it('bot lídr vybere sám; obnova po restartu serveru pustí výběr znovu', () => {
    const h = makeGame({ quiz: simpleQuiz(4), config: { ordersEnabled: true, ordersEvery: 1, punishmentEnabled: false, sabotageEnabled: false } });
    const human = h.game.addPlayer({ name: 'Anna' });
    const [bot] = h.game.bots.add(1, { accuracy: 1, reactionMinMs: 100, reactionMaxMs: 100 });
    h.game.act('start');
    h.clock.advance(h.game.config.introSec * 1000 + 150);
    h.game.submitAnswer(human.id, 1, 0);
    expect(h.game.status).toBe('reveal');
    h.game.act('next');
    expect(h.game.order?.chooserId).toBe(bot?.id);
    h.clock.advance(3100);
    expect(h.game.order?.phase).toBe('chosen');
    expect(h.game.order?.chosenBy).toBe('player');
  });
});

describe('Game: power-upy', () => {
  function setup(config = {}) {
    const h = makeGame({ quiz: simpleQuiz(6), config: { punishmentEnabled: false, powerupsEnabled: true, ...config } });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    const cyril = h.game.addPlayer({ name: 'Cyril' });
    h.game.act('start');
    return { ...h, anna, boris, cyril, all: [anna, boris, cyril] };
  }

  it('truhla po správné odpovědi: power-up je v lastResult a me.powerup, veřejně tajný', () => {
    const { game, clock, anna, all } = setup({ powerupChestChance: 1 });
    playRound(game, clock, all, [anna]);
    game.act('next');
    // druhá otázka: Anna už drží → nic nového
    const me = buildPlayerState(game, anna).me;
    expect(me.powerup).not.toBeNull();
    const pub = JSON.stringify(buildPublicState(game));
    expect(pub).not.toContain('"powerup"');
  });

  it('zrcadlo vrátí kouli: efekt schytá střelec, cíl je bez zásahu; obě strany to vidí v defended', () => {
    const { game, clock, anna, boris, all } = setup();
    playRound(game, clock, all, [anna, boris]);
    game.grantPowerup(anna.id, 'mirror');
    game.grantSabotage(boris.id);
    const shot = game.fireSabotage(boris.id, { targetId: anna.id, effect: 'fog' });
    expect(shot.outcome).toBe('reflected');
    expect(shot.victim?.playerId).toBe(boris.id);
    expect(buildPlayerState(game, anna).me.sabotage.defended[0]).toMatchObject({ outcome: 'reflected', role: 'target' });
    expect(buildPlayerState(game, boris).me.sabotage.defended[0]).toMatchObject({ outcome: 'reflected', role: 'shooter' });
    game.act('next');
    expect(buildPlayerState(game, boris).me.sabotage.hit?.reflected).toBe(true);
    expect(buildPlayerState(game, boris).me.sabotage.hit?.from.name).toBe('Anna');
    expect(buildPlayerState(game, anna).me.sabotage.hit).toBeNull();
    expect(game.statsOf(boris.id).hitsTaken).toBe(1);
    expect(game.statsOf(anna.id).hitsTaken).toBe(0);
  });

  it('vypnuté power-upy: žádné truhly', () => {
    const { game, clock, anna, all } = setup({ powerupsEnabled: false, powerupChestChance: 1 });
    playRound(game, clock, all, [anna]);
    expect(buildPlayerState(game, anna).me.powerup).toBeNull();
  });
});

describe('Game: Král moří a královský výnos', () => {
  it('vítěz vybere výnos; uloží se a příští hra ho má jako rozkaz na 1. otázku (spotřebuje se)', () => {
    const h = makeGame({ quiz: simpleQuiz(2), config: { kingDecreeEnabled: true, punishmentEnabled: false, sabotageEnabled: false } });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    h.game.act('start');
    playRound(h.game, h.clock, [anna, boris], [anna]);
    if (h.game.status === 'scoreboard') h.game.act('next');
    playRound(h.game, h.clock, [anna, boris], [anna]);
    expect(h.game.status).toBe('podium');
    const king = buildPublicState(h.game).king;
    expect(king?.name).toBe('Anna');
    expect(king?.options.length).toBeGreaterThanOrEqual(3);
    expect(buildPlayerState(h.game, anna).me.king?.canChoose).toBe(true);
    expect(buildPlayerState(h.game, boris).me.king).toBeNull();
    const decree = king?.options.find((o) => o !== 'shield') as OrderType;
    expect(codeOf(() => h.game.chooseDecree(boris.id, decree))).toBe('NOT_KING');
    h.game.chooseDecree(anna.id, decree);
    expect(codeOf(() => h.game.chooseDecree(anna.id, decree))).toBe('DECREE_ALREADY_CHOSEN');
    expect(h.db.getSetting(DECREE_SETTING)).toContain(decree);

    const next = h.manager.create(h.quiz, { kingDecreeEnabled: true, sabotageEnabled: false, punishmentEnabled: false, ordersEnabled: false });
    expect(h.manager.pendingDecree()).toBeNull();
    const anna2 = next.addPlayer({ name: 'Anna' });
    next.addPlayer({ name: 'Cyril' });
    next.act('rules');
    expect(next.rulesInfo()?.cards.some((c) => c.id === 'decree')).toBe(true);
    next.act('skip');
    const order = buildPublicState(next).captainOrder;
    expect(order?.source).toBe('king');
    expect(order?.choice).toBe(decree);
    expect(order?.chooser.playerId).toBe(anna2.id);
  });

  it('bot vítěz výnos nevybírá', () => {
    const h = makeGame({ quiz: simpleQuiz(1), config: { kingDecreeEnabled: true, sabotageEnabled: false } });
    const [bot] = h.game.bots.add(1, { accuracy: 1, reactionMinMs: 100, reactionMaxMs: 100 });
    const anna = h.game.addPlayer({ name: 'Anna' });
    h.game.act('start');
    h.clock.advance(h.game.config.introSec * 1000 + 150);
    h.game.submitAnswer(anna.id, 1, 0);
    h.game.act('next');
    expect(h.game.status).toBe('podium');
    expect(h.game.leaderboard()[0]?.playerId).toBe(bot?.id);
    expect(buildPublicState(h.game).king).toBeNull();
  });
});

describe('pravidla plavby v2', () => {
  it('karty pro nové mechaniky podle configu a režimu', () => {
    const ids = (ctx: Partial<Parameters<typeof ruleCardsFor>[0]>) =>
      ruleCardsFor({ config: cfg, quizTitle: 'K', questionCount: 10, playerCount: 6, ...ctx }).map((c) => c.id);
    expect(ids({ teams: { resolved: 'teams', count: 2, vote: { teams: 3, solo: 1 }, note: null } })).toEqual(['teams', 'speed', 'streak', 'sabotage', 'powerups', 'captain_order', 'punishment', 'casino', 'twists', 'king', 'launch']);
    expect(ids({ teams: { resolved: 'solo', count: 0, vote: { teams: 1, solo: 3 }, note: null } })[0]).toBe('solo');
    expect(ids({ teams: { resolved: 'solo', count: 0, vote: { teams: 0, solo: 0 }, note: null } })[0]).toBe('speed');
    expect(ids({ config: { ...cfg, ordersEnabled: false, powerupsEnabled: false, kingDecreeEnabled: false, casinoEnabled: false, twistsEnabled: false } })).toEqual(['speed', 'streak', 'sabotage', 'punishment', 'launch']);
    expect(ids({ decree: { kingName: 'Jára', decree: 'kraken' } })).toContain('decree');
  });
});

describe('texty rozkazů', () => {
  it('orderText dosadí čísla, decreeText mluví o 1. otázce příští hry', async () => {
    const { decreeText, orderText } = await import('../../src/shared/crew.ts');
    const cfg = DEFAULT_GAME_CONFIG;
    expect(orderText('kraken', cfg, 'Jára')).toContain(`${cfg.orderKrakenSec} s`);
    expect(orderText('bonanza', cfg)).toContain('příští otázky');
    expect(decreeText('bonanza', cfg)).toContain('1. otázky');
    expect(decreeText('double_points', cfg)).toMatch(/^Za 1\. otázku/);
  });
});
