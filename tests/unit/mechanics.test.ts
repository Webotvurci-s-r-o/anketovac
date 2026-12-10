// Sabotáže (dělové koule) a trest pro posledního: čistá pravidla i chování enginu s ručními hodinami.
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG } from '../../src/shared/config.ts';
import { GameConfigSchema } from '../../src/shared/schemas.ts';
import { allowedActions, nextStep } from '../../src/server/engine/stateMachine.ts';
import { GameManager } from '../../src/server/engine/manager.ts';
import type { Game, GamePlayer } from '../../src/server/engine/game.ts';
import { buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import { chargesAfterAnswer, defaultTarget, sabotageQuestionIndex, shuffleOrder } from '../../src/server/sabotage.ts';
import { isPunishmentRound, pickPunished, pickTask, tallyVotes } from '../../src/server/punishment.ts';
import { makeGame, seededRng, simpleQuiz } from '../helpers.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';

const cfg = DEFAULT_GAME_CONFIG;

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof ApiException ? err.code : String(err);
  }
}

/** Zahraje otázku: všichni v `right` odpoví správně (index 0), ostatní špatně (1), pak reveal → scoreboard. */
function playRound(game: Game, clock: ManualClock, players: GamePlayer[], right: GamePlayer[]): void {
  if (game.status === 'question_intro') clock.advance(game.config.introSec * 1000);
  expect(game.status).toBe('answering');
  for (const p of players) if (!game.pending.has(p.id)) game.submitAnswer(p.id, right.includes(p) ? 0 : 1, game.questionIndex);
  expect(game.status).toBe('reveal');
  game.act('next');
  expect(game.status).toBe('scoreboard');
}

describe('konfigurace', () => {
  it('výchozí hodnoty projdou schématem a úkolů je aspoň 15', () => {
    expect(GameConfigSchema.safeParse(DEFAULT_GAME_CONFIG).success).toBe(true);
    expect(cfg.punishmentTasks.length).toBeGreaterThanOrEqual(15);
    expect(cfg.sabotageFogMs).toBeLessThanOrEqual(3000);
    expect(cfg.sabotageInkMs).toBeLessThanOrEqual(3000);
  });
  it('délky efektů nad 3 s schéma odmítne', () => {
    expect(GameConfigSchema.safeParse({ ...cfg, sabotageFogMs: 3500 }).success).toBe(false);
  });
});

describe('sabotáže: pravidla nábojů', () => {
  it('náboj při sérii 3, 6, 9…, ne při 1, 2, 4', () => {
    expect(chargesAfterAnswer(0, true, 1, cfg)).toEqual({ charges: 0, gained: false });
    expect(chargesAfterAnswer(0, true, 2, cfg)).toEqual({ charges: 0, gained: false });
    expect(chargesAfterAnswer(0, true, 3, cfg)).toEqual({ charges: 1, gained: true });
    expect(chargesAfterAnswer(0, true, 4, cfg)).toEqual({ charges: 0, gained: false });
    expect(chargesAfterAnswer(0, true, 6, cfg)).toEqual({ charges: 1, gained: true });
  });
  it('strop nábojů a vypnuté sabotáže', () => {
    expect(chargesAfterAnswer(1, true, 3, cfg)).toEqual({ charges: 1, gained: false });
    expect(chargesAfterAnswer(1, true, 3, { ...cfg, sabotageMaxCharges: 2 })).toEqual({ charges: 2, gained: true });
    expect(chargesAfterAnswer(0, true, 3, { ...cfg, sabotageEnabled: false }).gained).toBe(false);
    expect(chargesAfterAnswer(0, false, 3, cfg).gained).toBe(false);
  });
  it('ke které otázce se střílí', () => {
    expect(sabotageQuestionIndex('question_intro', 2, 5)).toBe(2);
    expect(sabotageQuestionIndex('answering', 2, 5)).toBe(2);
    expect(sabotageQuestionIndex('reveal', 2, 5)).toBe(3);
    expect(sabotageQuestionIndex('scoreboard', 2, 5)).toBe(3);
    expect(sabotageQuestionIndex('punishment', 2, 5)).toBe(3);
    expect(sabotageQuestionIndex('scoreboard', 4, 5)).toBeNull();
    expect(sabotageQuestionIndex('lobby', -1, 5)).toBeNull();
    expect(sabotageQuestionIndex('podium', 4, 5)).toBeNull();
  });
});

describe('sabotáže: výběr cíle', () => {
  const board = [
    { playerId: 'a', rank: 1 },
    { playerId: 'b', rank: 2 },
    { playerId: 'c', rank: 3 },
    { playerId: 'd', rank: 3 },
    { playerId: 'e', rank: 5 },
  ];
  const all = (): boolean => true;
  it('výchozí cíl je nejbližší hráč přede mnou', () => {
    expect(defaultTarget(board, 'e', all)).toBe('d');
    expect(defaultTarget(board, 'b', all)).toBe('a');
  });
  it('při rovnosti se pálí na lepší pořadí, ne na spoluhráče se stejným místem', () => {
    expect(defaultTarget(board, 'd', all)).toBe('b');
  });
  it('lídr pálí na nejbližšího za sebou', () => {
    expect(defaultTarget(board, 'a', all)).toBe('b');
  });
  it('zasažené hráče přeskočí', () => {
    expect(defaultTarget(board, 'c', (id) => id !== 'b')).toBe('a');
    expect(defaultTarget(board, 'b', (id) => id !== 'a')).toBe('c');
    expect(defaultTarget(board, 'b', () => false)).toBeNull();
  });
  it('shuffle: permutace, nikdy výchozí pořadí', () => {
    const rng = seededRng(1);
    for (let n = 2; n <= 6; n++) {
      for (let i = 0; i < 50; i++) {
        const order = shuffleOrder(n, rng);
        expect([...order].sort()).toEqual(Array.from({ length: n }, (_, k) => k));
        expect(order.every((v, k) => v === k)).toBe(false);
      }
    }
  });
});

describe('trest: pravidla', () => {
  it('kolo trestu po každé N-té otázce, nikdy po poslední', () => {
    expect(isPunishmentRound(2, 10, cfg)).toBe(true);
    expect(isPunishmentRound(5, 10, cfg)).toBe(true);
    expect(isPunishmentRound(3, 10, cfg)).toBe(false);
    expect(isPunishmentRound(8, 9, cfg)).toBe(false); // 9. = poslední
    expect(isPunishmentRound(2, 10, { ...cfg, punishmentEnabled: false })).toBe(false);
    expect(isPunishmentRound(0, 10, { ...cfg, punishmentEvery: 1 })).toBe(true);
  });
  it('potrestaný: člověk s nejhorším pořadím, bot nikdy, při rovnosti los', () => {
    const board = [
      { playerId: 'h1', rank: 1, isBot: false, connected: true },
      { playerId: 'h2', rank: 2, isBot: false, connected: true },
      { playerId: 'h3', rank: 2, isBot: false, connected: true },
      { playerId: 'bot', rank: 4, isBot: true, connected: true },
    ];
    const picked = new Set<string>();
    const rng = seededRng(3);
    for (let i = 0; i < 40; i++) picked.add(pickPunished(board, rng) as string);
    expect([...picked].sort()).toEqual(['h2', 'h3']);
    expect(pickPunished([{ playerId: 'bot', rank: 1, isBot: true, connected: true }], rng)).toBeNull();
  });
  it('připojení lidé mají přednost před odpojenými', () => {
    const board = [
      { playerId: 'on', rank: 1, isBot: false, connected: true },
      { playerId: 'off', rank: 2, isBot: false, connected: false },
    ];
    expect(pickPunished(board, seededRng(1))).toBe('on');
    expect(pickPunished(board.map((p) => ({ ...p, connected: false })), seededRng(1))).toBe('off');
  });
  it('úkol: nepoužitý, při přelosování jiný než aktuální', () => {
    const rng = seededRng(5);
    expect(pickTask(3, [0, 1], null, rng)).toBe(2);
    for (let i = 0; i < 30; i++) expect(pickTask(3, [], 1, rng)).not.toBe(1);
    // všechno použité → los ze všech kromě aktuálního
    expect([0, 2]).toContain(pickTask(3, [0, 1, 2], 1, rng));
    expect(pickTask(1, [0], 0, rng)).toBe(0);
  });
  it('hlasování: většina ano, remíza a žádné hlasy = nesplnil', () => {
    expect(tallyVotes(['yes', 'yes', 'no'])).toEqual({ yes: 2, no: 1, passed: true });
    expect(tallyVotes(['yes', 'no'])).toEqual({ yes: 1, no: 1, passed: false });
    expect(tallyVotes([])).toEqual({ yes: 0, no: 0, passed: false });
  });
  it('stavový automat: scoreboard → punishment → další otázka / podium', () => {
    expect(nextStep('scoreboard', 2, 10, true)).toEqual({ status: 'punishment' });
    expect(nextStep('scoreboard', 2, 10, false)).toEqual({ status: 'question_intro', questionIndex: 3 });
    expect(nextStep('punishment', 2, 10)).toEqual({ status: 'question_intro', questionIndex: 3 });
    expect(nextStep('punishment', 9, 10)).toEqual({ status: 'podium' });
    expect(allowedActions({ status: 'punishment', paused: false, locked: false, playerCount: 2 })).toContain('next');
  });
});

describe('Game: sabotáže', () => {
  function setup() {
    const h = makeGame({ quiz: simpleQuiz(6), config: { punishmentEnabled: false } });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    const cyril = h.game.addPlayer({ name: 'Cyril' });
    const all = [anna, boris, cyril];
    h.game.act('start');
    return { ...h, anna, boris, cyril, all };
  }

  it('série 3 dá náboj; výstřel ve scoreboardu míří na příští otázku na hráče přede mnou', () => {
    const { game, clock, anna, boris, cyril, all } = setup();
    // Boris vede (správně vždy a rychle), Cyril trefuje taky → série 3, Anna nic.
    playRound(game, clock, [boris, cyril, anna], [boris, cyril]);
    game.act('next');
    playRound(game, clock, [boris, cyril, anna], [boris, cyril]);
    game.act('next');
    playRound(game, clock, [boris, cyril, anna], [boris, cyril]);
    expect(game.chargesOf(cyril.id)).toBe(1);
    expect(game.chargesOf(boris.id)).toBe(1);
    expect(game.chargesOf(anna.id)).toBe(0);
    expect(game.recordFor(2, cyril.id)?.sabotageChargeGained).toBe(true);
    // Plátno se o nových koulích dozví z reveal (hláška „Cyril má dělovou kouli!“).
    expect(game.reveal?.chargeGains.map((g) => g.name).sort()).toEqual(['Boris', 'Cyril']);
    expect(buildPlayerState(game, cyril).me.lastResult?.sabotageChargeGained).toBe(true);

    const view = buildPlayerState(game, cyril).me.sabotage;
    expect(view.canFire).toBe(true);
    expect(view.target?.playerId).toBe(boris.id); // Boris je přede mnou

    const shot = game.fireSabotage(cyril.id, { effect: 'shuffle' });
    // Statistiky pro Kanonýra a Terč.
    expect(game.statsOf(cyril.id).shotsFired).toBe(1);
    expect(game.statsOf(boris.id).hitsTaken).toBe(1);
    expect(shot.questionIndex).toBe(3);
    expect(shot.target.playerId).toBe(boris.id);
    expect(game.chargesOf(cyril.id)).toBe(0);
    expect(buildPublicState(game).sabotage?.shooter.name).toBe('Cyril');
    expect(buildPublicState(game).sabotage?.kind).toBe('shuffle');
    expect(codeOf(() => game.fireSabotage(cyril.id))).toBe('NO_CHARGE');
    // Boris jako lídr pálí na nejbližšího za sebou (Cyril); druhý zásah na stejný cíl nejde
    expect(codeOf(() => game.fireSabotage(boris.id, { targetId: boris.id }))).toBe('INVALID_TARGET');
    game.grantSabotage(anna.id);
    expect(codeOf(() => game.fireSabotage(anna.id, { targetId: boris.id }))).toBe('TARGET_ALREADY_HIT');

    // Zásah vidí jen cíl, a to až v otázce (úvod: bez activeFrom, odpovídání: s ním)
    game.act('next');
    expect(game.status).toBe('question_intro');
    expect(buildPlayerState(game, boris).me.sabotage.hit?.effect).toBe('shuffle');
    expect(buildPlayerState(game, boris).me.sabotage.hit?.activeFrom).toBeNull();
    expect(buildPlayerState(game, anna).me.sabotage.hit).toBeNull();
    expect(buildPlayerState(game, cyril).me.sabotage.hit).toBeNull();
    clock.advance(3000);
    const hit = buildPlayerState(game, boris).me.sabotage.hit;
    expect(hit?.activeFrom).toBe(game.phaseStartedAt);
    expect([...(hit?.order ?? [])].sort()).toEqual([0, 1, 2, 3]);
    // veřejný stav pořadí tlačítek neobsahuje (vidí ho jen cíl)
    expect(JSON.stringify(buildPublicState(game))).not.toContain('"order"');
    // Odpověď se posílá pořád indexem odpovědi — shuffle mění jen rozložení
    game.submitAnswer(boris.id, 0, game.questionIndex);
    expect(game.pending.get(boris.id)?.answerIndex).toBe(0);
    void all;
  });

  it('při odpovídání: jen dokud střelec ani cíl neodpověděli; vypnuté sabotáže nejdou', () => {
    const { game, clock, anna, boris, cyril } = setup();
    game.grantSabotage(anna.id);
    game.grantSabotage(cyril.id);
    clock.advance(3000);
    game.submitAnswer(boris.id, 0, game.questionIndex);
    expect(codeOf(() => game.fireSabotage(anna.id, { targetId: boris.id }))).toBe('TARGET_ANSWERED');
    game.submitAnswer(cyril.id, 0, game.questionIndex);
    expect(codeOf(() => game.fireSabotage(cyril.id))).toBe('SHOOTER_ANSWERED');
    // Cyril už odpověděl → cíl musí být někdo, kdo ještě neodpověděl; žádný takový není (Anna je střelec)
    expect(codeOf(() => game.fireSabotage(anna.id))).toBe('NO_TARGET');
    game.setFeatures({ sabotageEnabled: false });
    game.grantSabotage(boris.id);
    expect(codeOf(() => game.fireSabotage(boris.id))).toBe('SABOTAGE_DISABLED');
    expect(buildPublicState(game).config.sabotageEnabled).toBe(false);
  });

  it('zásah během odpovídání: fog začíná okamžikem výstřelu a trvá sabotageFogMs', () => {
    const { game, clock, anna, boris } = setup();
    game.grantSabotage(anna.id);
    clock.advance(3000);
    clock.advance(1200);
    game.fireSabotage(anna.id, { targetId: boris.id, effect: 'fog' });
    const hit = buildPlayerState(game, boris).me.sabotage.hit;
    expect(hit?.effect).toBe('fog');
    expect(hit?.durationMs).toBe(2500);
    expect(hit?.activeFrom).toBe(clock.now());
    expect(hit?.order).toBeNull();
  });

  it('boti s nábojem střílejí na začátku otázky', () => {
    const { game } = makeGame({ quiz: simpleQuiz(4), config: { punishmentEnabled: false, sabotageBotFireChance: 1 }, rng: seededRng(9) });
    const human = game.addPlayer({ name: 'Člověk' });
    const [bot] = game.bots.add(1, { accuracy: 1, reactionMinMs: 100, reactionMaxMs: 200 });
    game.grantSabotage((bot as GamePlayer).id);
    game.act('start');
    expect(game.sabotageShots).toHaveLength(1);
    expect(game.sabotageShots[0]?.target.playerId).toBe(human.id);
    expect(game.chargesOf((bot as GamePlayer).id)).toBe(0);
  });
});

describe('Game: trest pro posledního', () => {
  function setup(config: Record<string, unknown> = {}) {
    const h = makeGame({ quiz: simpleQuiz(7), config: { sabotageEnabled: false, ...config } });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    const cyril = h.game.addPlayer({ name: 'Cyril' });
    const all = [anna, boris, cyril];
    h.game.act('start');
    // Anna a Boris trefují, Cyril ne → Cyril je poslední
    for (let i = 0; i < 3; i++) {
      playRound(h.game, h.clock, all, [anna, boris]);
      if (i < 2) h.game.act('next');
    }
    return { ...h, anna, boris, cyril, all };
  }

  it('po 3. otázce: Enter spustí trest posledního, hlasování → bonus → další otázka', () => {
    const { game, anna, boris, cyril } = setup();
    expect(game.questionIndex).toBe(2);
    expect(buildPublicState(game).punishmentDue).toBe(true);
    game.act('next');
    expect(game.status).toBe('punishment');
    const info = buildPublicState(game).punishment;
    expect(info?.player.playerId).toBe(cyril.id);
    expect(info?.phase).toBe('voting');
    expect(DEFAULT_GAME_CONFIG.punishmentTasks).toContain(info?.task);
    expect(buildPlayerState(game, cyril).me.punishment).toEqual({ isPunished: true, myVote: null, canVote: false });
    expect(buildPlayerState(game, anna).me.punishment?.canVote).toBe(true);
    expect(codeOf(() => game.votePunishment(cyril.id, 'yes'))).toBe('PUNISHED_CANNOT_VOTE');

    const before = game.statsOf(cyril.id).points;
    game.votePunishment(anna.id, 'yes');
    expect(codeOf(() => game.votePunishment(anna.id, 'no'))).toBe('ALREADY_VOTED');
    expect(buildPublicState(game).punishment).toMatchObject({ yes: 1, no: 0, voterCount: 2 });
    game.votePunishment(boris.id, 'yes'); // všichni hlasovali → výsledek
    const result = buildPublicState(game).punishment;
    expect(result?.phase).toBe('result');
    expect(result?.passed).toBe(true);
    expect(result?.verdict).toBe(true);
    expect(result?.votes).toBe(2);
    expect(game.statsOf(cyril.id).points).toBe(before + 1000);
    expect(game.statsOf(cyril.id).bonusPoints).toBe(1000);
    game.act('next');
    expect(game.status).toBe('question_intro');
    expect(game.questionIndex).toBe(3);
  });

  it('Enter během hlasování ukončí hlasování; bez většiny žádný bonus', () => {
    const { game, anna, cyril } = setup();
    game.act('next');
    game.votePunishment(anna.id, 'no');
    const before = game.statsOf(cyril.id).points;
    game.act('next');
    expect(game.punishment?.phase).toBe('result');
    expect(game.punishment?.passed).toBe(false);
    expect(game.statsOf(cyril.id).points).toBe(before);
  });

  it('hlasování skončí časem; přelosování změní úkol a vynuluje hlasy; skip pokračuje bez bonusu', () => {
    const { game, clock, anna } = setup();
    game.act('next');
    const firstTask = game.punishment?.task;
    game.votePunishment(anna.id, 'yes');
    game.rerollPunishment();
    expect(game.punishment?.task).not.toBe(firstTask);
    expect(game.punishment?.rerolls).toBe(1);
    expect(Object.keys(game.punishment?.votes ?? {})).toHaveLength(0);
    clock.advance(15_000);
    expect(game.punishment?.phase).toBe('result');
    game.skipPunishment();
    expect(game.status).toBe('question_intro');
  });

  it('kapitán může trest ve scoreboardu přeskočit; bez lidí trest není', () => {
    const { game } = setup();
    game.skipPunishment();
    expect(buildPublicState(game).punishmentDue).toBe(false);
    game.act('next');
    expect(game.status).toBe('question_intro');

    const h = makeGame({ quiz: simpleQuiz(4) });
    h.game.bots.add(3, { reactionMinMs: 100, reactionMaxMs: 200 });
    h.game.act('start');
    for (let i = 0; i < 3; i++) {
      h.clock.advance(3000);
      h.clock.advance(10_000);
      h.game.act('next');
      if (i < 2) h.game.act('next');
    }
    expect(h.game.status).toBe('scoreboard');
    expect(h.game.punishmentDue).toBe(false);
    expect(codeOf(() => h.game.startPunishmentManually())).toBe('NO_PUNISHMENT_CANDIDATE');
  });

  it('nikdy po poslední otázce; ručně ho kapitán spustit může', () => {
    const h = makeGame({ quiz: simpleQuiz(3), config: { sabotageEnabled: false, finalSkipScoreboard: false } });
    const a = h.game.addPlayer({ name: 'Anna' });
    const b = h.game.addPlayer({ name: 'Boris' });
    h.game.act('start');
    for (let i = 0; i < 3; i++) {
      playRound(h.game, h.clock, [a, b], [a]);
      if (i < 2) h.game.act('next');
    }
    expect(h.game.punishmentDue).toBe(false);
    h.game.startPunishmentManually();
    expect(h.game.punishment?.playerId).toBe(b.id);
    h.game.act('next'); // ukončí hlasování
    h.game.act('next'); // po poslední otázce → podium
    expect(h.game.status).toBe('podium');
  });

  it('obnova po restartu serveru: hlasování se pustí znovu, výsledek zůstane', () => {
    const { game, db, clock, anna } = setup();
    game.act('next');
    game.votePunishment(anna.id, 'yes');
    const task = game.punishment?.task;
    game.dispose();
    const manager2 = new GameManager({ db, clock });
    manager2.restoreAll();
    const restored = manager2.get(game.id);
    expect(restored.status).toBe('punishment');
    expect(restored.punishment?.task).toBe(task);
    expect(restored.punishment?.phase).toBe('voting');
    expect(Object.keys(restored.punishment?.votes ?? {})).toHaveLength(0);
    clock.advance(15_000);
    expect(restored.punishment?.phase).toBe('result');
    restored.dispose();
    const manager3 = new GameManager({ db, clock });
    manager3.restoreAll();
    const again = manager3.get(game.id);
    expect(again.punishment?.phase).toBe('result');
    again.act('next');
    expect(again.status).toBe('question_intro');
    expect(again.questionIndex).toBe(3);
  });

  it('autopilot: scoreboard → trest → (boti hlasují) → výsledek → další otázka bez zásahu', () => {
    const h = makeGame({ quiz: simpleQuiz(4), config: { autopilot: true, sabotageEnabled: false, revealSec: 1, scoreboardSec: 1, punishmentResultSec: 2 } });
    const human = h.game.addPlayer({ name: 'Člověk' });
    h.game.bots.add(3, { accuracy: 1, reactionMinMs: 100, reactionMaxMs: 300 });
    h.game.act('start');
    const seen = new Set<string>();
    h.game.onEvent((e) => seen.add(e.type));
    for (let i = 0; i < 200 && h.game.status !== 'podium'; i++) h.clock.advance(500);
    expect(h.game.status).toBe('podium');
    expect(seen.has('punishment_started')).toBe(true);
    expect(seen.has('punishment_vote')).toBe(true);
    expect(seen.has('punishment_ended')).toBe(true);
    void human;
  });

  it('potrestaný odejde během hlasování → výsledek bez bonusu', () => {
    const { game, cyril } = setup();
    game.act('next');
    game.removePlayer(cyril.id, { kicked: true });
    expect(game.punishment?.phase).toBe('result');
    expect(game.punishment?.passed).toBe(false);
  });
});
