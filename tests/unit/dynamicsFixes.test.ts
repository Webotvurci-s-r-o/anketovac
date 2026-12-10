// Regresní testy oprav dynamiky z code review (mlha + kraken, kormidlo s násobiči, mezihry, kasino u částečných
// bodů, mlha nad celým mořem na mobilu, zrušení běžícího zvratu, klíč běhu otázky přes pauzu).
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG } from '../../src/shared/config.ts';
import type { GameConfigOverride, QuizInput } from '../../src/shared/schemas.ts';
import type { Game, GamePlayer } from '../../src/server/engine/game.ts';
import { GameManager } from '../../src/server/engine/manager.ts';
import { buildAdminState, buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import { choice, makeGame, seededRng, simpleQuiz } from '../helpers.ts';
import type { ManualClock } from '../../src/server/engine/clock.ts';

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof ApiException ? err.code : String(err);
  }
}

function playRound(game: Game, clock: ManualClock, players: GamePlayer[], right: GamePlayer[]): void {
  if (game.status === 'question_intro') clock.advance(game.config.introSec * 1000);
  expect(game.status).toBe('answering');
  for (const p of players) if (!game.pending.has(p.id)) game.submitAnswer(p.id, right.includes(p) ? 0 : 1, game.questionIndex);
  expect(game.status).toBe('reveal');
  game.act('next');
  expect(game.status).toBe('scoreboard');
}

const DYN: GameConfigOverride = {
  ordersEnabled: true,
  ordersEvery: 100,
  orderTypes: ['kraken', 'double_points'],
  orderOptionCount: 2,
  twistsEnabled: true,
  twistChance: 0,
  casinoEnabled: true,
  punishmentEnabled: false,
  underdogEnabled: false,
};

describe('mlha + kraken: okno na odpověď nikdy nezmizí', () => {
  it('fog_all 6 s + kraken (limit 5 s z 10 s) → mlha se zkrátí, na odpověď zbude fogMinAnswerMs', () => {
    const h = makeGame({ quiz: simpleQuiz(5), config: { ...DYN, twistFogMs: 6000, orderKrakenSec: 5 }, rng: seededRng(3) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.offerOrderManually();
    g.chooseOrderAsAdmin('kraken');
    g.triggerTwist('fog_all');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    expect(g.status).toBe('answering');
    const w = g.answerWindowFor(boris.id);
    expect(w.limitMs).toBe(5000);
    expect(w.fromMs).toBeLessThan(w.limitMs);
    expect(w.limitMs - w.fromMs).toBeGreaterThanOrEqual(g.config.fogMinAnswerMs);
    // Mobil zasaženého hráče: mlha i kraken se sejdou, odkrytí je před koncem okna.
    const me = buildPlayerState(g, boris).me;
    const start = g.phaseStartedAt as number;
    expect(me.answersVisibleAt).toBe(start + w.fromMs);
    expect(me.captainOrder?.answerEndsAt).toBe(start + w.limitMs);
    expect(codeOf(() => g.submitAnswer(boris.id, 0, 1))).toBe('ANSWERS_HIDDEN');
    h.clock.advance(w.fromMs);
    g.submitAnswer(boris.id, 0, 1);
    expect(g.pending.has(boris.id)).toBe(true);
  });
});

describe('mlha nad celým mořem na mobilu (fog_all)', () => {
  it('je ve výchozích zvratech a hráč bez rozkazu dostane me.answersVisibleAt', () => {
    expect(DEFAULT_GAME_CONFIG.twistTypes).toContain('fog_all');
    const h = makeGame({ quiz: simpleQuiz(5), config: { ...DYN, ordersEnabled: false }, rng: seededRng(5) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.triggerTwist('fog_all');
    g.act('next');
    expect(buildPlayerState(g, anna).me.answersVisibleAt).toBeNull(); // v úvodu ještě ne
    h.clock.advance(g.config.introSec * 1000);
    const me = buildPlayerState(g, anna).me;
    expect(me.captainOrder).toBeNull();
    expect(me.answersVisibleAt).toBe((g.phaseStartedAt as number) + g.config.twistFogMs);
    h.clock.advance(g.config.twistFogMs);
    g.submitAnswer(anna.id, 0, 1);
    g.submitAnswer(boris.id, 0, 1);
    expect(buildPlayerState(g, anna).me.answersVisibleAt).toBeNull(); // po odpovídání nic
  });
});

describe('Otočené kormidlo + dvojnásobné body', () => {
  it('rychlost se neodmění ani s rozkazem double_points: rychlý i pomalý mají stejně', () => {
    const h = makeGame({ quiz: simpleQuiz(5), config: { ...DYN, orderTypes: ['double_points', 'kraken'] }, rng: seededRng(7) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna, boris]);
    g.offerOrderManually();
    g.chooseOrderAsAdmin('double_points');
    g.triggerTwist('reverse_helm');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    g.submitAnswer(anna.id, 0, 1);
    h.clock.advance(7000);
    g.submitAnswer(boris.id, 0, 1);
    const a = g.recordFor(1, anna.id)!;
    const b = g.recordFor(1, boris.id)!;
    expect(a.correct && b.correct).toBe(true);
    expect(a.points).toBe(b.points);
    // plné body × 2 (rozkaz) + bonus za sérii
    expect(a.points).toBe(g.config.basePoints * g.config.orderDoubleMultiplier + a.streakBonus);
  });
});

describe('mezihry se vylučují (409 INTERLUDE_BUSY), roztočení se neztratí', () => {
  it('čekající kolo štěstí blokuje ruční rozkaz i trest; výběr rozkazu blokuje trest', () => {
    const h = makeGame({ quiz: simpleQuiz(6), config: { ...DYN, punishmentEnabled: true }, rng: seededRng(11) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.startCasinoManually(anna.id);
    expect(g.casinoInfo()?.phase).toBe('waiting');
    expect(codeOf(() => g.offerOrderManually())).toBe('INTERLUDE_BUSY');
    expect(codeOf(() => g.startPunishmentManually())).toBe('INTERLUDE_BUSY');
    expect(g.casinoInfo()?.phase).toBe('waiting');
    // Časovač kola pořád platí: po casinoAutoSpinSec se roztočí samo.
    h.clock.advance(g.config.casinoAutoSpinSec * 1000);
    expect(g.casinoInfo()?.phase).toBe('result');
    g.cancelCasino();
    g.offerOrderManually();
    expect(codeOf(() => g.startPunishmentManually())).toBe('INTERLUDE_BUSY');
    expect(buildAdminState(g).captainOrder?.phase).toBe('choosing');
  });
});

describe('kasino ×2 u částečných bodů order otázky', () => {
  it('částečný výsledek se zdvojnásobí (a násobič se spotřebuje)', () => {
    const quiz: QuizInput = {
      title: 'Kasino',
      questions: [
        choice('Otázka 1', 0, { timeLimitSec: 10 }),
        { type: 'order', text: 'Seřaď', items: ['A', 'B', 'C', 'D'].map((t) => ({ text: t })) } as QuizInput['questions'][number],
        choice('Otázka 3', 0, { timeLimitSec: 10 }),
      ],
    };
    const h = makeGame({ quiz, config: { ...DYN, ordersEnabled: false }, rng: seededRng(13) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.startCasinoManually(anna.id);
    g.spinCasinoAsAdmin('double_next');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    const right = buildAdminState(g).adminQuestion?.correctOrder as number[];
    g.submitAnswer(anna.id, [right[1], right[0], right[2], right[3]] as number[], 1);
    g.submitAnswer(boris.id, [right[1], right[0], right[2], right[3]] as number[], 1);
    const a = g.recordFor(1, anna.id)!;
    const b = g.recordFor(1, boris.id)!;
    expect(a.partial).toBe(true);
    expect(b.points).toBe(250);
    expect(a.casinoBonus).toBe(250);
    expect(a.points).toBe(500);
    expect(g.statsOf(anna.id).casinoDoubleFor).toBeNull();
  });
});

describe('zrušení běžícího zvratu', () => {
  it('během odpovídání 409 TWIST_RUNNING (limit Bleskového kola zůstane), v úvodu jde', () => {
    const h = makeGame({ quiz: simpleQuiz(6), config: { ...DYN, ordersEnabled: false }, rng: seededRng(17) });
    const g = h.game;
    const ps = ['Anna', 'Boris'].map((name) => g.addPlayer({ name }));
    g.act('start');
    playRound(g, h.clock, ps, ps);
    g.triggerTwist('lightning');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    expect(codeOf(() => g.cancelTwist())).toBe('TWIST_RUNNING');
    expect((g.phaseEndsAt as number) - (g.phaseStartedAt as number)).toBe(g.config.twistLightningSec * 1000);
    expect(buildPublicState(g).twist?.type).toBe('lightning');
    for (const p of ps) g.submitAnswer(p.id, 0, 1);
    g.act('next');
    g.triggerTwist('lightning');
    g.act('next');
    expect(g.status).toBe('question_intro');
    g.cancelTwist();
    h.clock.advance(g.config.introSec * 1000);
    expect((g.phaseEndsAt as number) - (g.phaseStartedAt as number)).toBe(10_000);
  });
});

describe('klíč běhu otázky (questionRunId)', () => {
  it('pauza ho nemění (phaseStartedAt ano), další otázka i opakování po restartu serveru dá nový', () => {
    const h = makeGame({ quiz: simpleQuiz(3), config: { punishmentEnabled: false } });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    g.addPlayer({ name: 'Boris' });
    g.act('start');
    h.clock.advance(g.config.introSec * 1000);
    const before = buildPlayerState(g, anna);
    expect(before.questionRunId).not.toBeNull();
    g.act('pause');
    h.clock.advance(4000);
    g.act('resume');
    const after = buildPlayerState(g, anna);
    expect(after.phaseStartedAt).not.toBe(before.phaseStartedAt);
    expect(after.questionRunId).toBe(before.questionRunId);
    // Restart serveru uprostřed otázky → otázka se pustí znovu s novým id.
    h.manager.shutdown();
    const m2 = new GameManager({ db: h.db, clock: h.clock });
    m2.restoreAll();
    const g2 = m2.get(g.id);
    expect(g2.questionIndex).toBe(0);
    expect(buildPublicState(g2).questionRunId).not.toBe(before.questionRunId);
    m2.shutdown();
  });
});
