// Dynamika hry: odpočty (úvod, čtení úkolu), záchrana z prkna, cílení dělové koule, kolo štěstí a zvraty.
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG, mergeConfig, presetConfig } from '../../src/shared/config.ts';
import { CASINO_WHEEL } from '../../src/shared/dynamics.ts';
import { CASINO_OUTCOMES, GameConfigSchema } from '../../src/shared/schemas.ts';
import type { Game, GamePlayer } from '../../src/server/engine/game.ts';
import { buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import { casinoSpinEarned, goodShare, pickCasinoOutcome, wheelSegmentFor } from '../../src/server/casino.ts';
import { canTwistAfter, isBottomHalf, pickTwist, twistBonus } from '../../src/server/twists.ts';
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

function playRound(game: Game, clock: ManualClock, players: GamePlayer[], right: GamePlayer[]): void {
  if (game.status === 'question_intro') clock.advance(game.config.introSec * 1000);
  expect(game.status).toBe('answering');
  for (const p of players) if (!game.pending.has(p.id)) game.submitAnswer(p.id, right.includes(p) ? 0 : 1, game.questionIndex);
  expect(game.status).toBe('reveal');
  game.act('next');
  expect(game.status).toBe('scoreboard');
}

describe('výchozí konfigurace dynamiky', () => {
  it('úvod 5 s, čtení úkolu 10 s, záchrana +1000, aspoň 40 úkolů, schéma projde', () => {
    expect(cfg.introSec).toBe(5);
    expect(cfg.punishmentReadSec).toBe(10);
    expect(cfg.punishmentBonus).toBe(1000);
    expect(cfg.punishmentTasks.length).toBeGreaterThanOrEqual(40);
    expect(new Set(cfg.punishmentTasks).size).toBe(cfg.punishmentTasks.length);
    expect(GameConfigSchema.safeParse(cfg).success).toBe(true);
  });
});

describe('kolo štěstí: pravidla', () => {
  it('roztočení při sérii 5, 10…, ne při 4 nebo 6 a ne za špatnou odpověď', () => {
    expect(casinoSpinEarned(true, 5, cfg)).toBe(true);
    expect(casinoSpinEarned(true, 10, cfg)).toBe(true);
    expect(casinoSpinEarned(true, 4, cfg)).toBe(false);
    expect(casinoSpinEarned(true, 6, cfg)).toBe(false);
    expect(casinoSpinEarned(false, 5, cfg)).toBe(false);
    expect(casinoSpinEarned(true, 5, { ...cfg, casinoEnabled: false })).toBe(false);
  });
  it('váhy: převaha dobrých výsledků, nulová váha nikdy nepadne, výseč odpovídá výsledku', () => {
    expect(goodShare(cfg.casinoWeights)).toBeGreaterThanOrEqual(0.75);
    const rng = seededRng(7);
    const counts = Object.fromEntries(CASINO_OUTCOMES.map((o) => [o, 0])) as Record<string, number>;
    for (let i = 0; i < 4000; i++) counts[pickCasinoOutcome({ ...cfg.casinoWeights, jackpot: 0 }, rng)]! += 1;
    expect(counts.jackpot).toBe(0);
    expect(counts.coins! / 4000).toBeGreaterThan(0.25);
    expect(counts.shark! / 4000).toBeLessThan(0.25);
    for (const o of CASINO_OUTCOMES) expect(CASINO_WHEEL[wheelSegmentFor(o, rng)]).toBe(o);
  });
});

describe('zvraty: pravidla', () => {
  it('nikdy před první ani poslední otázkou, odstup twistEvery', () => {
    expect(canTwistAfter(-1, 10, -1, cfg)).toBe(false);
    expect(canTwistAfter(0, 10, -1, cfg)).toBe(true);
    expect(canTwistAfter(7, 10, -1, cfg)).toBe(true);
    expect(canTwistAfter(8, 10, -1, cfg)).toBe(false); // další otázka by byla poslední
    expect(canTwistAfter(3, 10, 1, { ...cfg, twistEvery: 3 })).toBe(false);
    expect(canTwistAfter(4, 10, 1, { ...cfg, twistEvery: 3 })).toBe(true);
    expect(canTwistAfter(2, 10, -1, { ...cfg, twistsEnabled: false })).toBe(false);
  });
  it('los nikdy neopakuje stejný zvrat za sebou', () => {
    const rng = seededRng(3);
    for (let i = 0; i < 50; i++) expect(pickTwist(['gold_rain', 'mutiny'], 'mutiny', rng)).toBe('gold_rain');
  });
  it('bodové úpravy: zlatý déšť jen dole, kormidlo doplní na plné body, vzpoura bere sérii, blesk ×1,5', () => {
    const base = { counted: true, points: 800, speedPoints: 700, underdogPoints: 0, underdogMultiplier: 1, streakBonus: 100, questionMultiplier: 1, bottomHalf: true };
    expect(twistBonus('gold_rain', base, cfg)).toBe(800);
    expect(twistBonus('gold_rain', { ...base, bottomHalf: false }, cfg)).toBe(0);
    expect(twistBonus('reverse_helm', base, cfg)).toBe(300);
    expect(twistBonus('mutiny', base, cfg)).toBe(-100);
    expect(twistBonus('lightning', base, cfg)).toBe(400);
    expect(twistBonus('treasure_map', base, cfg)).toBe(300);
    expect(twistBonus('treasure_map', { ...base, counted: false }, cfg)).toBe(0);
    expect(isBottomHalf(3, 4)).toBe(true);
    expect(isBottomHalf(2, 4)).toBe(false);
    expect(isBottomHalf(2, 3)).toBe(true);
  });
});

describe('Game: odpočty a záchrana z prkna', () => {
  it('úvod otázky trvá introSec 5 s', () => {
    const h = makeGame({ config: { introSec: 5 } });
    h.game.addPlayer({ name: 'Anna' });
    h.game.act('start');
    expect(h.game.status).toBe('question_intro');
    expect((h.game.phaseEndsAt as number) - (h.game.phaseStartedAt as number)).toBe(5000);
    h.clock.advance(4999);
    expect(h.game.status).toBe('question_intro');
    h.clock.advance(1);
    expect(h.game.status).toBe('answering');
  });

  it('trest: čtení úkolu 10 s (hlasovat nejde), pak hlasování; Enter čtení přeskočí; splněno = +1000', () => {
    const h = makeGame({ quiz: simpleQuiz(6), config: { punishmentReadSec: 10, punishmentEvery: 2, sabotageEnabled: false }, rng: seededRng(1) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    const cyril = g.addPlayer({ name: 'Cyril' });
    const all = [anna, boris, cyril];
    g.act('start');
    playRound(g, h.clock, all, [anna, boris]);
    g.act('next');
    playRound(g, h.clock, all, [anna, boris]);
    expect(g.punishmentDue).toBe(true);
    g.act('next');
    expect(g.status).toBe('punishment');
    expect(g.punishmentInfo()?.phase).toBe('reading');
    expect(g.punishmentInfo()?.player.name).toBe('Cyril');
    expect((g.phaseEndsAt as number) - (g.phaseStartedAt as number)).toBe(10_000);
    expect(codeOf(() => g.votePunishment(anna.id, 'yes'))).toBe('PUNISHMENT_VOTE_CLOSED');
    h.clock.advance(10_000);
    expect(g.punishmentInfo()?.phase).toBe('voting');
    const before = g.statsOf(cyril.id).points;
    g.votePunishment(anna.id, 'yes');
    g.votePunishment(boris.id, 'yes');
    expect(g.punishmentInfo()?.phase).toBe('result');
    expect(g.statsOf(cyril.id).points).toBe(before + 1000);
    g.act('next');
    expect(g.status).toBe('question_intro');
    // Enter při čtení: rovnou hlasování
    playRound(g, h.clock, all, [anna, boris]);
    g.act('next');
    playRound(g, h.clock, all, [anna, boris]);
    g.act('next');
    expect(g.punishmentInfo()?.phase).toBe('reading');
    g.act('next');
    expect(g.punishmentInfo()?.phase).toBe('voting');
  });
});

describe('Game: cílení dělové koule', () => {
  it('seznam cílů nad i pod hráčem s body; výstřel na zvoleného; v posádkách jen soupeři', () => {
    const h = makeGame({ quiz: simpleQuiz(6), config: { sabotageEveryStreak: 1, punishmentEnabled: false }, rng: seededRng(2) });
    const g = h.game;
    const ps = ['Anna', 'Boris', 'Cyril', 'Dana'].map((name) => g.addPlayer({ name }));
    const [anna, boris, cyril, dana] = ps as [GamePlayer, GamePlayer, GamePlayer, GamePlayer];
    g.act('start');
    playRound(g, h.clock, ps, [anna, boris]);
    const me = buildPlayerState(g, boris).me.sabotage;
    expect(me.canFire).toBe(true);
    expect(me.targets.map((t) => t.name)).toEqual(['Anna', 'Cyril', 'Dana']);
    expect(me.targets.every((t) => t.available && typeof t.points === 'number')).toBe(true);
    expect(me.target?.name).toBe('Anna');
    const shot = g.fireSabotage(boris.id, { targetId: dana.id });
    expect(shot.target.name).toBe('Dana');
    // Dana je zasažená → v seznamu Anny už není k dispozici
    expect(buildPlayerState(g, anna).me.sabotage.targets.find((t) => t.playerId === dana.id)?.available).toBe(false);

    // posádky: spoluhráč není v seznamu a API výstřel na něj odmítne
    g.teamPlay = 'teams';
    g.teamOf.set(anna.id, 'red');
    g.teamOf.set(cyril.id, 'red');
    g.teamOf.set(boris.id, 'gold');
    g.teamOf.set(dana.id, 'gold');
    expect(buildPlayerState(g, anna).me.sabotage.targets.map((t) => t.name).sort()).toEqual(['Boris', 'Dana']);
    expect(codeOf(() => g.fireSabotage(anna.id, { targetId: cyril.id }))).toBe('TARGET_TEAMMATE');
  });
});

describe('Game: kolo štěstí', () => {
  it('série 5 → roztočení; Enter ve scoreboardu ukáže kolo, hráč točí, výsledek rozhodne server; další Enter jde dál', () => {
    const h = makeGame({ quiz: simpleQuiz(8), config: { casinoEnabled: true, casinoEveryStreak: 2, punishmentEnabled: false, sabotageEnabled: true }, rng: seededRng(5) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.act('next');
    playRound(g, h.clock, [anna, boris], [anna]);
    expect(g.reveal?.casinoGains?.map((x) => x.name)).toEqual(['Anna']);
    expect(buildPlayerState(g, anna).me.casino.spins).toBe(1);
    g.act('next');
    expect(g.status).toBe('scoreboard');
    const pub = buildPublicState(g);
    expect(pub.casino?.phase).toBe('waiting');
    expect(pub.casino?.player.name).toBe('Anna');
    expect(buildPlayerState(g, anna).me.casino.canSpin).toBe(true);
    expect(codeOf(() => g.spinCasino(boris.id))).toBe('NOT_CASINO_PLAYER');
    const before = g.statsOf(anna.id).points;
    const info = g.spinCasino(anna.id);
    expect(info.phase).toBe('result');
    expect(CASINO_WHEEL[info.segment as number]).toBe(info.outcome);
    expect(g.statsOf(anna.id).points).toBe(before + info.pointsDelta);
    g.act('next');
    expect(g.status).toBe('question_intro');
    expect(buildPublicState(g).casino).toBeNull();
  });

  it('kolo se roztočí samo po casinoAutoSpinSec; vynucený jackpot a žralok nikdy pod 0; ×2 příští otázka', () => {
    const h = makeGame({ quiz: simpleQuiz(8), config: { casinoEnabled: true, punishmentEnabled: false }, rng: seededRng(9) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.startCasinoManually(boris.id);
    expect(g.casinoInfo()?.player.name).toBe('Boris');
    h.clock.advance(g.config.casinoAutoSpinSec * 1000);
    expect(g.casinoInfo()?.phase).toBe('result');
    expect(g.casinoInfo()?.spunBy).toBe('auto');
    g.cancelCasino();
    g.startCasinoManually(boris.id);
    g.spinCasinoAsAdmin('shark');
    expect(g.statsOf(boris.id).points).toBe(0);
    g.cancelCasino();
    g.startCasinoManually(anna.id);
    g.spinCasinoAsAdmin('double_next');
    g.act('next');
    const annaBefore = g.statsOf(anna.id).points;
    playRound(g, h.clock, [anna, boris], [anna]);
    const rec = g.recordFor(1, anna.id)!;
    expect(rec.casinoBonus).toBeGreaterThan(0);
    expect(g.statsOf(anna.id).points - annaBefore).toBe(rec.points);
  });
});

describe('Game: zvraty', () => {
  it('zvrat se oznámí ve scoreboardu, platí na příští otázku a pak zmizí; Enter pokračuje', () => {
    const h = makeGame({ quiz: simpleQuiz(6), config: { twistsEnabled: true, twistChance: 1, twistEvery: 1, twistTypes: ['treasure_map'], punishmentEnabled: false }, rng: seededRng(4) });
    const g = h.game;
    const anna = g.addPlayer({ name: 'Anna' });
    const boris = g.addPlayer({ name: 'Boris' });
    g.act('start');
    playRound(g, h.clock, [anna, boris], [anna]);
    g.act('next');
    expect(g.status).toBe('scoreboard');
    const t = buildPublicState(g).twist;
    expect(t?.phase).toBe('announce');
    expect(t?.type).toBe('treasure_map');
    expect(t?.forQuestionIndex).toBe(1);
    g.act('next');
    expect(g.status).toBe('question_intro');
    expect(buildPublicState(g).twist?.phase).toBe('active');
    playRound(g, h.clock, [anna, boris], [anna, boris]);
    expect(g.recordFor(1, boris.id)?.twistBonus).toBe(300);
  });

  it('bleskové kolo zkrátí čas, mlha zakryje odpovědi všem, láhev rozdá koule, ruční zvrat a ne před poslední otázkou', () => {
    const h = makeGame({ quiz: simpleQuiz(5), config: { twistsEnabled: true, twistChance: 0, punishmentEnabled: false }, rng: seededRng(8) });
    const g = h.game;
    const ps = ['Anna', 'Boris', 'Cyril'].map((name) => g.addPlayer({ name }));
    g.act('start');
    playRound(g, h.clock, ps, ps);
    g.triggerTwist('lightning');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    expect((g.phaseEndsAt as number) - (g.phaseStartedAt as number)).toBe(g.config.twistLightningSec * 1000);
    for (const p of ps) g.submitAnswer(p.id, 0, 1);
    g.act('next');
    g.triggerTwist('fog_all');
    g.act('next');
    h.clock.advance(g.config.introSec * 1000);
    expect(codeOf(() => g.submitAnswer(ps[0]!.id, 0, 2))).toBe('ANSWERS_HIDDEN');
    h.clock.advance(g.config.twistFogMs);
    g.submitAnswer(ps[0]!.id, 0, 2);
    for (const p of ps.slice(1)) g.submitAnswer(p.id, 0, 2);
    g.act('next');
    // po 3. otázce (index 2) by zvrat platil na poslední (index 4)? ne: na index 3 → OK; po indexu 3 už ne
    const info = g.triggerTwist('bottle');
    expect(info.lucky).toHaveLength(3);
    for (const l of info.lucky) expect(g.chargesOf(l.playerId)).toBeGreaterThan(0);
    g.act('next');
    playRound(g, h.clock, ps, ps);
    expect(codeOf(() => g.triggerTwist('gold_rain'))).toBe('TWIST_NOT_ALLOWED');
  });
});
