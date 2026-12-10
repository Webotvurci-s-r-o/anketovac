// Celá hra s boty a autopilotem: zvraty, kolo štěstí, čtení úkolu trestu — vše dojede samo až do konce, snapshot to přežije.
import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/engine/game.ts';
import { GameManager } from '../../src/server/engine/manager.ts';
import { buildPublicState } from '../../src/server/engine/views.ts';
import { makeGame, seededRng, simpleQuiz } from '../helpers.ts';

describe('celá hra s boty: zvraty a kolo štěstí', () => {
  it('autopilot odehraje 10 otázek se zvraty, kasinem a záchranou z prkna; obnova ze snapshotu', () => {
    const h = makeGame({
      quiz: simpleQuiz(10),
      rng: seededRng(11),
      config: {
        autopilot: true,
        introSec: 5,
        rulesEnabled: false,
        twistsEnabled: true,
        twistChance: 1,
        twistEvery: 2,
        casinoEnabled: true,
        casinoEveryStreak: 2,
        punishmentReadSec: 10,
        punishmentEvery: 3,
        ordersEnabled: true,
        powerupsEnabled: true,
      },
    });
    const g = h.game;
    const human = g.addPlayer({ name: 'Člověk' });
    g.bots.add(4, { accuracy: 1, reactionMinMs: 500, reactionMaxMs: 1500 });
    g.act('start');
    const seen = { twists: new Set<string>(), casinos: 0, casinoResults: 0, reading: 0, intros: new Set<number>() };
    let restored = false;
    let game: Game = g;
    for (let t = 0; t < 4000 && game.status !== 'podium' && game.status !== 'finished'; t++) {
      const s = buildPublicState(game);
      if (s.status === 'question_intro') {
        seen.intros.add(s.questionIndex);
        expect((s.phaseEndsAt as number) - (s.phaseStartedAt as number)).toBeLessThanOrEqual(5000);
      }
      if (s.twist?.phase === 'announce') {
        seen.twists.add(`${s.twist.forQuestionIndex}:${s.twist.type}`);
        expect(s.twist.forQuestionIndex).toBeLessThan(s.questionCount - 1);
      }
      if (s.casino?.phase === 'waiting' && !seen.intros.has(-100 - s.questionIndex)) {
        seen.intros.add(-100 - s.questionIndex);
        seen.casinos++;
      }
      if (s.casino?.phase === 'result') seen.casinoResults++;
      if (s.punishment?.phase === 'reading') seen.reading++;
      // Člověk odpovídá správně (index 0), hlasuje o trestu.
      if (s.status === 'answering' && !game.pending.has(human.id) && game.answerWindowFor(human.id).fromMs <= game.now - (game.phaseStartedAt as number)) {
        game.submitAnswer(human.id, 0, s.questionIndex);
      }
      // Uprostřed hry restart serveru nad stejnou DB.
      if (!restored && s.status === 'scoreboard' && s.questionIndex === 4) {
        restored = true;
        game.persist();
        game.dispose();
        const manager2 = new GameManager({ db: h.db, clock: h.clock, rng: seededRng(12) });
        manager2.restoreAll();
        game = manager2.get(game.id);
        expect(game.status).toBe('scoreboard');
      }
      h.clock.advance(250);
    }
    expect(['podium', 'finished']).toContain(game.status);
    expect(seen.twists.size).toBeGreaterThanOrEqual(2);
    expect(seen.casinos).toBeGreaterThanOrEqual(1);
    expect(seen.casinoResults).toBeGreaterThan(0);
    expect(seen.reading).toBeGreaterThan(0);
    expect(game.twist).toBeNull();
    expect(game.casino).toBeNull();
  });
});
