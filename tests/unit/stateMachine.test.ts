import { describe, expect, it } from 'vitest';
import { Db } from '../../src/server/db.ts';
import { allowedActions, isActionAllowed, nextStep } from '../../src/server/engine/stateMachine.ts';
import type { MachineState } from '../../src/server/engine/stateMachine.ts';
import { GameManager } from '../../src/server/engine/manager.ts';
import { buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import type { GameStatus } from '../../src/shared/types.ts';
import { choice, makeGame, simpleQuiz } from '../helpers.ts';

const base: MachineState = { status: 'lobby', paused: false, locked: false, playerCount: 3 };
const st = (status: GameStatus, over: Partial<MachineState> = {}): MachineState => ({ ...base, status, ...over });

describe('čistý stavový automat', () => {
  it('allowedActions podle stavu', () => {
    expect(allowedActions(st('lobby'))).toEqual(['start', 'pause', 'lock', 'finish']);
    expect(allowedActions(st('lobby', { playerCount: 0 }))).not.toContain('start');
    expect(allowedActions(st('lobby', { locked: true }))).toContain('unlock');
    expect(allowedActions(st('question_intro'))).toEqual(['skip', 'pause', 'lock', 'finish', 'restart']);
    expect(allowedActions(st('answering'))).toContain('skip');
    expect(allowedActions(st('reveal'))).toContain('next');
    expect(allowedActions(st('scoreboard'))).toContain('next');
    expect(allowedActions(st('podium'))).toContain('next');
    expect(allowedActions(st('finished'))).toEqual(['restart']);
  });

  it('pauza povolí jen resume, lock, finish, restart', () => {
    expect(allowedActions(st('answering', { paused: true }))).toEqual(['resume', 'lock', 'finish', 'restart']);
    expect(isActionAllowed(st('answering', { paused: true }), 'skip')).toBe(false);
    expect(isActionAllowed(st('answering'), 'resume')).toBe(false);
  });

  it('nextStep: reveal → scoreboard → další otázka / podium → finished', () => {
    expect(nextStep('reveal', 0, 3)).toEqual({ status: 'scoreboard' });
    expect(nextStep('scoreboard', 0, 3)).toEqual({ status: 'question_intro', questionIndex: 1 });
    expect(nextStep('scoreboard', 2, 3)).toEqual({ status: 'podium' });
    expect(nextStep('podium', 2, 3)).toEqual({ status: 'finished' });
    expect(nextStep('answering', 0, 3)).toBeNull();
  });
});

describe('Game: stavový automat s ručními hodinami', () => {
  it('lobby → intro → answering → (čas) reveal → scoreboard → … → podium → finished', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(2) });
    const p = game.addPlayer({ name: 'Anna' });
    expect(game.status).toBe('lobby');
    game.act('start');
    expect(game.status).toBe('question_intro');
    expect(game.questionIndex).toBe(0);
    clock.advance(3000);
    expect(game.status).toBe('answering');
    game.submitAnswer(p.id, 0, game.questionIndex);
    // jediný hráč odpověděl → hned reveal
    expect(game.status).toBe('reveal');
    game.act('next');
    expect(game.status).toBe('scoreboard');
    game.act('next');
    expect(game.status).toBe('question_intro');
    expect(game.questionIndex).toBe(1);
    clock.advance(3000);
    clock.advance(10_000); // limit otázky
    expect(game.status).toBe('reveal');
    // Po poslední otázce rovnou stupně vítězů (finalSkipScoreboard), pak tabulka, ocenění a konec.
    game.act('next');
    expect(game.status).toBe('podium');
    expect(game.podium?.stage).toBe('stands');
    game.act('next');
    expect(game.podium?.stage).toBe('table');
    game.act('next');
    expect(game.podium?.stage).toBe('awards');
    expect(game.podium?.awards.map((a) => a.type)).toContain('fastest_finger');
    game.act('next');
    expect(game.status).toBe('finished');
    expect(game.podium?.stage).toBe('final');
    expect(game.allowedActions).toEqual(['restart']);
  });

  it('start bez hráčů je zamítnut s ACTION_NOT_ALLOWED', () => {
    const { game } = makeGame();
    expect(() => game.act('start')).toThrow(ApiException);
    try {
      game.act('start');
    } catch (e) {
      expect((e as ApiException).code).toBe('ACTION_NOT_ALLOWED');
      expect((e as ApiException).status).toBe(409);
    }
  });

  it('skip: intro → answering a answering → reveal', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    game.act('start');
    game.act('skip');
    expect(game.status).toBe('answering');
    game.act('skip');
    expect(game.status).toBe('reveal');
    expect(game.reveal?.answeredCount).toBe(0);
  });

  it('všichni odpověděli → reveal dřív než vyprší čas', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    clock.advance(2000);
    game.submitAnswer(a.id, 0, game.questionIndex);
    expect(game.status).toBe('answering');
    expect(game.answeredCount).toBe(1);
    game.submitAnswer(b.id, 1, game.questionIndex);
    expect(game.status).toBe('reveal');
  });

  it('jedna odpověď na hráče a otázku, neplatný index, odpověď mimo answering', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    expect(() => game.submitAnswer(a.id, 0, game.questionIndex)).toThrowError(/neodpovídá/);
    game.act('start');
    clock.advance(3000);
    expect(() => game.submitAnswer(a.id, 9, game.questionIndex)).toThrowError(/na výběr/);
    game.submitAnswer(a.id, 0, game.questionIndex);
    expect(() => game.submitAnswer(a.id, 1, game.questionIndex)).toThrowError(/jsi už odpověděl/);
    expect(() => game.submitAnswer(a.id, 1, 5)).toThrowError();
  });

  it('pauza zmrazí zbývající čas a zamkne odpovědi; čas pauzy se nepočítá do doby odpovědi', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    clock.advance(4000);
    game.act('pause');
    expect(game.paused).toBe(true);
    expect(game.remainingMs()).toBe(6000);
    clock.advance(60_000);
    expect(game.status).toBe('answering');
    expect(game.remainingMs()).toBe(6000);
    expect(() => game.submitAnswer(a.id, 0, game.questionIndex)).toThrowError(/pozastaven/);
    expect(game.allowedActions).not.toContain('skip');
    game.act('resume');
    expect(game.remainingMs()).toBe(6000);
    clock.advance(1000);
    const res = game.submitAnswer(a.id, 0, game.questionIndex);
    expect(res.timeMs).toBe(5000); // 4 s před pauzou + 1 s po ní
    clock.advance(5000);
    expect(game.status).toBe('reveal');
  });

  it('pauza ve scoreboardu s autopilotem zastaví odpočet', () => {
    const { game, clock } = makeGame({ config: { autopilot: true, revealSec: 6, scoreboardSec: 8 } });
    game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.act('skip');
    expect(game.status).toBe('reveal');
    clock.advance(6000);
    expect(game.status).toBe('scoreboard');
    clock.advance(3000);
    game.act('pause');
    clock.advance(30_000);
    expect(game.status).toBe('scoreboard');
    game.act('resume');
    clock.advance(4999);
    expect(game.status).toBe('scoreboard');
    clock.advance(1);
    expect(game.status).toBe('question_intro');
    expect(game.questionIndex).toBe(1);
  });

  it('autopilot: reveal i scoreboard se samy přepnou, po poslední otázce přijde podium', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(1), config: { autopilot: true, finalSkipScoreboard: false } });
    game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.act('skip');
    clock.advance(6000);
    expect(game.status).toBe('scoreboard');
    clock.advance(8000);
    expect(game.status).toBe('podium');
  });

  it('autopilot s finalSkipScoreboard: poslední reveal → stupně → tabulka → ocenění, konec čeká na moderátora', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(2), config: { autopilot: true } });
    const p = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(p.id, 0, 0);
    clock.advance(6000);
    expect(game.status).toBe('scoreboard'); // mezi otázkami pořadí zůstává
    clock.advance(8000);
    clock.advance(3000);
    game.submitAnswer(p.id, 0, 1);
    expect(game.status).toBe('reveal');
    clock.advance(6000);
    expect(game.status).toBe('podium');
    expect(game.podium?.stage).toBe('stands');
    clock.advance(16_000);
    expect(game.podium?.stage).toBe('table');
    clock.advance(10_000);
    expect(game.podium?.stage).toBe('awards');
    clock.advance(120_000);
    expect(game.status).toBe('podium');
    expect(game.phaseEndsAt).toBeNull();
  });

  it('pravidla plavby: rules → karty (samy i Enterem) → Vyplouváme! → první otázka; skip hned začne', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(5) });
    game.addPlayer({ name: 'Anna' });
    expect(game.allowedActions).toEqual(expect.arrayContaining(['start', 'rules']));
    game.act('rules');
    expect(game.status).toBe('rules');
    const info = game.rulesInfo()!;
    expect(info.cards.map((c) => c.id)).toEqual(['speed', 'streak', 'sabotage', 'punishment', 'launch']);
    expect(info.index).toBe(0);
    expect(game.allowedActions).toEqual(expect.arrayContaining(['next', 'skip']));
    expect(game.allowedActions).not.toContain('start');
    // karta se po rulesCardSec posune sama
    clock.advance(7000);
    expect(game.rulesInfo()?.index).toBe(1);
    game.act('next');
    expect(game.rulesInfo()?.index).toBe(2);
    clock.advance(7000);
    // poslední pravidlo čeká na moderátora
    expect(game.rulesInfo()?.index).toBe(3);
    expect(game.rulesInfo()?.autoAdvance).toBe(false);
    clock.advance(60_000);
    expect(game.rulesInfo()?.index).toBe(3);
    game.act('next');
    expect(game.rulesInfo()?.cards[game.rulesInfo()!.index]?.kind).toBe('launch');
    expect(game.startedAt).toBeNull();
    clock.advance(3500);
    expect(game.status).toBe('question_intro');
    expect(game.questionIndex).toBe(0);
    expect(game.startedAt).not.toBeNull();

    game.act('restart');
    game.act('rules');
    game.act('skip');
    expect(game.status).toBe('question_intro');
  });

  it('pravidla plavby ukazují jen zapnuté mechaniky; s rulesEnabled: false akce rules není', () => {
    const off = makeGame({ quiz: simpleQuiz(5), config: { sabotageEnabled: false, punishmentEnabled: false, streakEnabled: false } });
    off.game.addPlayer({ name: 'Anna' });
    off.game.act('rules');
    expect(off.game.rulesInfo()?.cards.map((c) => c.id)).toEqual(['speed', 'launch']);
    const none = makeGame({ quiz: simpleQuiz(2), config: { rulesEnabled: false } });
    none.game.addPlayer({ name: 'Anna' });
    expect(none.game.allowedActions).not.toContain('rules');
    expect(() => none.game.act('rules')).toThrow();
  });

  it('bez autopilota reveal i scoreboard čekají na next', () => {
    const { game, clock } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.act('skip');
    clock.advance(600_000);
    expect(game.status).toBe('reveal');
  });

  it('lock zablokuje nové hráče (ne boty), unlock je pustí', () => {
    const { game } = makeGame();
    game.act('lock');
    expect(() => game.addPlayer({ name: 'Pozdě' })).toThrowError(/zamčená/);
    expect(game.bots.add(2)).toHaveLength(2);
    game.act('unlock');
    expect(game.addPlayer({ name: 'Už jo' }).name).toBe('Už jo');
  });

  it('pozdní příchod během hry je povolený a začíná s 0 body', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, game.questionIndex);
    const late = game.addPlayer({ name: 'Pozdní' });
    expect(game.statsOf(late.id).points).toBe(0);
    expect(game.leaderboard().find((e) => e.playerId === late.id)?.previousRank).toBeNull();
  });

  it('finish kdykoli → podium, z podia → finished; restart vrací do lobby a maže body, hráči zůstanou', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, game.questionIndex);
    expect(game.statsOf(a.id).points).toBeGreaterThan(0);
    game.act('finish');
    expect(game.status).toBe('podium');
    game.act('finish');
    expect(game.status).toBe('finished');
    game.act('restart');
    expect(game.status).toBe('lobby');
    expect(game.questionIndex).toBe(-1);
    expect(game.playerCount).toBe(1);
    expect(game.statsOf(a.id).points).toBe(0);
    expect(game.records.size).toBe(0);
  });

  it('správná odpověď není ve veřejném stavu před reveal', () => {
    const { game, clock } = makeGame({ quiz: { title: 'T', questions: [choice('Q1', 2, { timeLimitSec: 10 })] } });
    const a = game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    game.act('start');
    const intro = JSON.stringify(buildPublicState(game));
    expect(intro).not.toContain('correct');
    expect(buildPublicState(game).question?.answers).toEqual([]);
    clock.advance(3000);
    const answering = buildPlayerState(game, a);
    expect(answering.question?.answers).toHaveLength(4);
    expect(JSON.stringify(answering)).not.toContain('correct');
    expect(answering.reveal).toBeNull();
    game.act('skip');
    const revealed = buildPlayerState(game, a);
    expect(revealed.reveal?.correctIndexes).toEqual([2]);
  });

  it('pole truefalse: Pravda = 0, Nepravda = 1', () => {
    const { game, clock } = makeGame({ quiz: { title: 'T', questions: [{ type: 'truefalse', text: 'Je to tak?', correct: false }] } });
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    expect(buildPublicState(game).question?.answers.map((x) => x.text)).toEqual(['Pravda', 'Nepravda']);
    game.submitAnswer(a.id, 1, game.questionIndex);
    expect(game.reveal?.correctIndexes).toEqual([1]);
    expect(game.statsOf(a.id).correctCount).toBe(1);
  });

  it('hlášení se nezobrazují během otázky a chodí ve frontě', () => {
    const { game, clock } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.announce({ text: 'Ahoj', durationSec: 2 });
    expect(game.activeAnnouncement?.text).toBe('Ahoj');
    game.announce({ text: 'Druhé', durationSec: 2 });
    expect(game.announcementQueueLength).toBe(2);
    clock.advance(2000);
    expect(game.activeAnnouncement?.text).toBe('Druhé');
    game.act('start'); // intro blokuje hlášení; aktivní se vrací do fronty
    expect(game.activeAnnouncement).toBeNull();
    clock.advance(3000); // answering
    clock.advance(5000);
    expect(game.activeAnnouncement).toBeNull();
    game.act('skip');
    expect(game.status).toBe('reveal');
    expect(game.activeAnnouncement?.text).toBe('Druhé');
  });

  it('hlášení z lobby, kterému zbývá méně než 1,5 s, se po startu nevrací; s delším zbytkem ano', () => {
    const { game, clock } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.announce({ text: 'Skoro dohrané', durationSec: 6 });
    clock.advance(5000); // zbývá 1 s
    game.act('start');
    clock.advance(3000);
    game.act('skip');
    expect(game.status).toBe('reveal');
    expect(game.activeAnnouncement).toBeNull();
    expect(game.announcementQueueLength).toBe(0);

    const second = makeGame();
    second.game.addPlayer({ name: 'Anna' });
    second.game.announce({ text: 'Teprve začalo', durationSec: 6 });
    second.clock.advance(2000); // zbývají 4 s
    second.game.act('start');
    second.clock.advance(3000);
    second.game.act('skip');
    expect(second.game.activeAnnouncement?.text).toBe('Teprve začalo');
  });

  it('reakce jen v lobby', () => {
    const { game } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const seen: string[] = [];
    game.onEvent((e) => e.type === 'reaction' && seen.push(String(e.data.emoji)));
    game.react(a.id, '🎉');
    expect(seen).toEqual(['🎉']);
    game.act('start');
    expect(() => game.react(a.id, '🎉')).toThrowError(/lobby/);
  });

  it('události mají rostoucí seq a jdou dohrát po výpadku', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    const seqs = game.eventsAfter(0).map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    const mid = seqs[0] as number;
    expect(game.eventsAfter(mid).every((e) => e.seq > mid)).toBe(true);
  });

  it('obnova po restartu serveru: rozjetá otázka začne znovu od začátku', () => {
    const h = makeGame({ quiz: simpleQuiz(3) });
    const { game, clock, db } = h;
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, game.questionIndex); // otázka 1: jen A odpověděl
    clock.advance(1000);
    game.submitAnswer(b.id, 1, game.questionIndex);
    expect(game.status).toBe('reveal');
    const pointsA = game.statsOf(a.id).points;
    game.act('next');
    game.act('next'); // otázka 2 — intro
    clock.advance(3000);
    game.submitAnswer(a.id, 0, game.questionIndex); // jen A odpověděl, otázka 2 rozjetá
    expect(game.status).toBe('answering');

    // „restart serveru“: nový manager nad stejnou DB
    game.dispose();
    const manager2 = new GameManager({ db, clock });
    expect(manager2.restoreAll()).toBe(1);
    const restored = manager2.get(game.id);
    expect(restored.status).toBe('question_intro');
    expect(restored.questionIndex).toBe(1);
    expect(restored.playerCount).toBe(2);
    expect(restored.statsOf(a.id).points).toBe(pointsA);
    expect(restored.answeredCount).toBe(0);
    expect(restored.playerByToken(a.token)?.id).toBe(a.id);
    clock.advance(3000);
    expect(restored.status).toBe('answering');
    restored.submitAnswer(a.id, 0, restored.questionIndex);
    restored.submitAnswer(b.id, 0, restored.questionIndex);
    expect(restored.status).toBe('reveal');
    expect(restored.records.get(0)?.size).toBe(2);
  });

  it('obnova ve scoreboardu zachová pořadí a historii', () => {
    const { game, clock, db } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, game.questionIndex);
    game.submitAnswer(b.id, 1, game.questionIndex);
    game.act('next');
    game.dispose();
    const manager2 = new GameManager({ db, clock });
    manager2.restoreAll();
    const restored = manager2.get(game.id);
    expect(restored.status).toBe('scoreboard');
    expect(restored.leaderboard().map((e) => e.name)).toEqual(['Anna', 'Boris']);
    expect(restored.reveal?.correctIndexes).toEqual([0]);
  });

  it('db: nová instance s prázdnou DB nic neobnoví', () => {
    const manager = new GameManager({ db: new Db(':memory:') });
    expect(manager.restoreAll()).toBe(0);
  });
});
