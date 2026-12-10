// Regrese z nezávislé revize jádra (replay událostí, questionIndex, seq po obnově, resume, readonly, podium, boti).
import { describe, expect, it } from 'vitest';
import { GameManager } from '../../src/server/engine/manager.ts';
import { isReplayableToPublic } from '../../src/server/engine/views.ts';
import type { ApiException } from '../../src/server/errors.ts';
import { QuizStore } from '../../src/server/quizStore.ts';
import type { GameEvent } from '../../src/shared/types.ts';
import { makeGame, simpleQuiz } from '../helpers.ts';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as ApiException).code;
  }
  return 'NO_ERROR';
}

describe('1. replay událostí neprozradí správnou odpověď', () => {
  it('restart vyčistí historii událostí (staré question_closed s correctIndexes)', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, 0);
    expect(game.eventsAfter(0).some((e) => e.type === 'question_closed')).toBe(true);
    const seqBefore = game.eventSeq;
    game.act('restart');
    expect(game.eventsAfter(0).some((e) => e.type === 'question_closed')).toBe(false);
    expect(game.eventsAfter(0).some((e) => 'correctIndexes' in e.data)).toBe(false);
    expect(game.eventSeq).toBeGreaterThan(seqBefore); // seq se nikdy nevrací
  });

  it('veřejným rolím se nedohrává question_closed otázky, která v aktuálním kole nebyla v reveal', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, 0); // Q1 uzavřena
    const closed = game.eventsAfter(0).find((e) => e.type === 'question_closed') as GameEvent;
    expect(isReplayableToPublic(game, closed)).toBe(true);
    const foreign: GameEvent = { seq: 999, type: 'question_closed', data: { questionIndex: 3, correctIndexes: [1] }, at: 0 };
    expect(isReplayableToPublic(game, foreign)).toBe(false);
    expect(isReplayableToPublic(game, { ...foreign, type: 'answer_received' })).toBe(true);
  });
});

describe('2. questionIndex je povinný', () => {
  it('nesoulad vrací 409 QUESTION_MISMATCH a odpověď se nezapočítá', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    expect(codeOf(() => game.submitAnswer(a.id, 0, 4))).toBe('QUESTION_MISMATCH');
    expect(game.answeredCount).toBe(0);
    game.submitAnswer(a.id, 0, 0);
    expect(game.answeredCount).toBe(1);
  });
});

describe('3. seq přežije restart serveru', () => {
  it('po obnově pokračuje nad původním seq (i událostmi po posledním snapshotu)', () => {
    const { game, db, clock } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.act('start'); // snapshot
    for (let i = 0; i < 30; i++) game.addPlayer({ name: `Bot ${i}` }); // události bez snapshotu hry
    const before = game.eventSeq;
    game.dispose();
    const m2 = new GameManager({ db, clock });
    m2.restoreAll();
    const g2 = m2.get(game.id);
    expect(g2.eventSeq).toBeGreaterThanOrEqual(before);
    g2.addPlayer({ name: 'Nový' });
    expect(g2.eventsAfter(before).length).toBeGreaterThan(0);
    expect(g2.eventSeq).toBeGreaterThan(before);
  });
});

describe('5. resume znovu zkontroluje „všichni odpověděli“', () => {
  it('kick během pauzy → po resume rovnou reveal', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, 0);
    game.act('pause');
    game.removePlayer(b.id);
    expect(game.status).toBe('answering');
    game.act('resume');
    expect(game.status).toBe('reveal');
  });

  it('odebrání botů během pauzy → po resume rovnou reveal', () => {
    const { game, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.bots.add(3, { accuracy: 1, reactionMinMs: 9000, reactionMaxMs: 9000 });
    game.act('start');
    clock.advance(3000);
    game.submitAnswer(a.id, 0, 0);
    game.act('pause');
    game.removeBots();
    game.act('resume');
    expect(game.status).toBe('reveal');
  });
});

describe('6. soubor je zdroj pravdy i při mazání', () => {
  it('delete() souborového kvízu vrací 409 QUIZ_READONLY', () => {
    const { db } = makeGame();
    const store = new QuizStore(db);
    const q = store.importFile('x.json', simpleQuiz(2)).quiz;
    expect(codeOf(() => store.delete(q.id))).toBe('QUIZ_READONLY');
    expect(store.find(q.id)).toBeTruthy();
  });
});

describe('8. podium se přepočítává z aktuálních hráčů', () => {
  it('kick vítěze v podiu ho odstraní z podium.top i z ocenění', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(1) });
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    clock.advance(3000);
    clock.advance(500);
    game.submitAnswer(a.id, 0, 0);
    clock.advance(500);
    game.submitAnswer(b.id, 0, 0);
    game.act('next');
    game.act('next');
    expect(game.status).toBe('podium');
    expect(game.computePodium().top[0]?.playerId).toBe(a.id);
    game.removePlayer(a.id);
    const podium = game.podium!;
    expect(podium.top.map((e) => e.playerId)).toEqual([b.id]);
    expect(podium.awards.every((x) => x.playerId !== a.id)).toBe(true);
  });
});

describe('9. bot, jehož reakce přesahuje limit, otázku nestihne', () => {
  it('nezodpoví a otázka skončí časem', () => {
    const { game, clock } = makeGame({ quiz: simpleQuiz(1) }); // limit 10 s
    game.addPlayer({ name: 'Anna' });
    game.bots.add(2, { accuracy: 1, reactionMinMs: 30_000, reactionMaxMs: 40_000 });
    game.act('start');
    clock.advance(3000);
    clock.advance(9990);
    expect(game.answeredCount).toBe(0);
    clock.advance(10);
    expect(game.status).toBe('reveal');
    expect(game.reveal?.answeredCount).toBe(0);
  });
});
