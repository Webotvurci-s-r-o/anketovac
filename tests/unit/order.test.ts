// Otázka „order“ (seřaď odpovědi): zamíchání, bodování, validace a průběh v enginu.
import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_CONFIG, mergeConfig } from '../../src/shared/config.ts';
import { correctDisplayOrder, countCorrectPositions, isPermutation, orderShuffle } from '../../src/shared/order.ts';
import { resolveTimeLimitSec } from '../../src/shared/quiz.ts';
import { validateQuiz } from '../../src/shared/validate.ts';
import { scoreOrderAnswer } from '../../src/server/scoring.ts';
import type { OrderScoreInput } from '../../src/server/scoring.ts';
import { buildAdminState, buildPlayerState, buildPublicState } from '../../src/server/engine/views.ts';
import { ApiException } from '../../src/server/errors.ts';
import { buildCsv, buildResults } from '../../src/server/results.ts';
import type { QuizInput } from '../../src/shared/schemas.ts';
import { choice, makeGame } from '../helpers.ts';
import { GameManager } from '../../src/server/engine/manager.ts';

const cfg = DEFAULT_GAME_CONFIG;

function orderQ(text: string, items: string[], extra: Record<string, unknown> = {}): QuizInput['questions'][number] {
  return { type: 'order', text, items: items.map((t) => ({ text: t })), ...extra } as QuizInput['questions'][number];
}

describe('orderShuffle', () => {
  it('nikdy nevrátí správné pořadí, je to permutace a je deterministické', () => {
    for (let n = 2; n <= 6; n++) {
      for (let s = 0; s < 3000; s++) {
        const seed = `g_${s}:salt:q${n}`;
        const d = orderShuffle(n, seed);
        expect(isPermutation(d, n)).toBe(true);
        expect(d.every((v, i) => v === i)).toBe(false);
        if (s < 20) expect(orderShuffle(n, seed)).toEqual(d);
      }
    }
  });

  it('různé seedy dávají různá pořadí (rozumné rozložení)', () => {
    const seen = new Set<string>();
    for (let s = 0; s < 500; s++) seen.add(orderShuffle(4, `seed${s}`).join(','));
    expect(seen.size).toBe(23); // 4! − identita
  });

  it('correctDisplayOrder je inverze a countCorrectPositions počítá správná místa', () => {
    const display = [2, 0, 3, 1]; // na 1. místě je položka 2…
    const right = correctDisplayOrder(display);
    expect(right).toEqual([1, 3, 0, 2]);
    expect(countCorrectPositions(right, display)).toBe(4);
    expect(countCorrectPositions([0, 1, 2, 3], display)).toBe(0);
    expect(countCorrectPositions([1, 3, 2, 0], display)).toBe(2);
  });

  it('isPermutation odmítne duplicitu, chybějící, mimo rozsah a ne-čísla', () => {
    expect(isPermutation([0, 1, 2], 3)).toBe(true);
    expect(isPermutation([0, 0, 2], 3)).toBe(false);
    expect(isPermutation([0, 1], 3)).toBe(false);
    expect(isPermutation([0, 1, 3], 3)).toBe(false);
    expect(isPermutation([0, 1.5, 2], 3)).toBe(false);
    expect(isPermutation('012', 3)).toBe(false);
  });
});

describe('scoreOrderAnswer', () => {
  const base: OrderScoreInput = { answered: true, timeMs: 0, limitMs: 30_000, questionMultiplier: 1, underdogMultiplier: 1, streakBefore: 0, correctPositions: 4, itemCount: 4 };

  it('přesné pořadí = plné body s rychlostí a série', () => {
    const r = scoreOrderAnswer(base, cfg);
    expect(r.counted).toBe(true);
    expect(r.partial).toBe(false);
    expect(r.points).toBe(1000);
    expect(r.streakAfter).toBe(1);
    const late = scoreOrderAnswer({ ...base, timeMs: 30_000, streakBefore: 2 }, cfg);
    expect(late.points).toBe(500 + 200); // Turkey
  });

  it('částečné body: basePoints × share × podíl, bez rychlosti, série se nuluje', () => {
    const r = scoreOrderAnswer({ ...base, correctPositions: 2, timeMs: 1000, streakBefore: 3 }, cfg);
    expect(r.counted).toBe(false);
    expect(r.partial).toBe(true);
    expect(r.points).toBe(250); // 1000 × 0,5 × 2/4
    expect(r.streakAfter).toBe(0);
    expect(r.streakBroken).toBe(true);
    // Rychlost nehraje roli.
    expect(scoreOrderAnswer({ ...base, correctPositions: 2, timeMs: 29_000 }, cfg).points).toBe(250);
  });

  it('částečné body násobí násobič otázky a underdog', () => {
    const r = scoreOrderAnswer({ ...base, correctPositions: 1, questionMultiplier: 2, underdogMultiplier: 1.5 }, cfg);
    expect(r.speedPoints).toBe(250);
    expect(r.points).toBe(375);
    expect(r.underdogPoints).toBe(125);
  });

  it('bez orderPartial, s nulou správných, po limitu nebo bez odpovědi → 0', () => {
    expect(scoreOrderAnswer({ ...base, correctPositions: 2 }, mergeConfig({ orderPartial: false })).points).toBe(0);
    expect(scoreOrderAnswer({ ...base, correctPositions: 0 }, cfg).points).toBe(0);
    expect(scoreOrderAnswer({ ...base, correctPositions: 2, timeMs: 31_000 }, cfg).points).toBe(0);
    const none = scoreOrderAnswer({ ...base, answered: false, timeMs: null }, cfg);
    expect(none.points).toBe(0);
    expect(none.counted).toBe(false);
    expect(none.correctPositions).toBe(0);
  });
});

describe('validace order otázky', () => {
  const quiz = (q: unknown) => ({ title: 'T', questions: [q] });

  it('platná order otázka (i s popisky osy) projde', () => {
    const { result } = validateQuiz(quiz(orderQ('Seřaď', ['A', 'B', 'C', 'D'], { orderLabels: { first: 'Nejstarší', last: 'Nejmladší' }, explanation: 'Protože.' })));
    expect(result.valid).toBe(true);
  });

  it('méně než 3 / víc než 6 položek, dlouhý text a dlouhý popisek se odmítnou', () => {
    expect(validateQuiz(quiz(orderQ('S', ['A', 'B']))).result.errors[0]?.path).toBe('questions[0].items');
    expect(validateQuiz(quiz(orderQ('S', ['A', 'B', 'C', 'D', 'E', 'F', 'G']))).result.valid).toBe(false);
    expect(validateQuiz(quiz(orderQ('S', ['A', 'B', 'x'.repeat(76)]))).result.errors[0]?.path).toBe('questions[0].items[2].text');
    expect(validateQuiz(quiz(orderQ('S', ['A', 'B', 'C'], { orderLabels: { first: 'x'.repeat(31), last: 'B' } }))).result.valid).toBe(false);
    expect(validateQuiz(quiz({ type: 'order', text: 'S', answers: [{ text: 'A' }] })).result.valid).toBe(false);
  });

  it('duplicitní položky dají varování', () => {
    const { result } = validateQuiz(quiz(orderQ('S', ['A', 'a', 'C'])));
    expect(result.valid).toBe(true);
    expect(result.warnings[0]?.path).toBe('questions[0].items');
  });

  it('výchozí čas order otázky je config.orderDefaultTimeSec (30 s), vlastní limit má přednost', () => {
    expect(resolveTimeLimitSec(orderQ('S', ['A', 'B', 'C']) as never, { timeLimitSec: 15 }, 30)).toBe(30);
    expect(resolveTimeLimitSec(orderQ('S', ['A', 'B', 'C'], { timeLimitSec: 45 }) as never, undefined, 30)).toBe(45);
    expect(cfg.orderDefaultTimeSec).toBe(30);
  });
});

describe('Game: order otázka', () => {
  const items = ['První', 'Druhá', 'Třetí', 'Čtvrtá'];
  function setup() {
    const h = makeGame({
      quiz: { title: 'Order', questions: [orderQ('Seřaď', items, { orderLabels: { first: 'Začátek', last: 'Konec' } }), choice('Výběr')] },
      config: { punishmentEnabled: false, sabotageEnabled: false },
    });
    const anna = h.game.addPlayer({ name: 'Anna' });
    const boris = h.game.addPlayer({ name: 'Boris' });
    const cyril = h.game.addPlayer({ name: 'Cyril' });
    h.game.act('start');
    h.clock.advance(3000);
    return { ...h, anna, boris, cyril };
  }

  it('hráči vidí položky zamíchané (ne správně), admin vidí správné pořadí, výchozí čas 30 s', () => {
    const { game, anna } = setup();
    expect(game.status).toBe('answering');
    const pub = buildPublicState(game);
    const shown = pub.question?.answers.map((a) => a.text) ?? [];
    expect(shown).toHaveLength(4);
    expect(shown).not.toEqual(items);
    expect([...shown].sort()).toEqual([...items].sort());
    expect(pub.question?.timeLimitSec).toBe(30);
    expect(pub.question?.orderLabels).toEqual({ first: 'Začátek', last: 'Konec' });
    // Žádná stopa po správném pořadí ve veřejném ani hráčském stavu.
    const json = JSON.stringify(buildPlayerState(game, anna));
    expect(json).not.toContain('correctOrder');
    expect(JSON.stringify(pub)).not.toContain('correctOrder');
    const admin = buildAdminState(game).adminQuestion;
    expect(admin?.correctOrder?.map((i) => shown[i])).toEqual(items);
  });

  it('validace permutace, jedna odpověď, přesné / částečné / žádné body a statistiky reveal', () => {
    const { game, anna, boris, cyril } = setup();
    const right = buildAdminState(game).adminQuestion?.correctOrder as number[];
    expect(() => game.submitAnswer(anna.id, 0, 0)).toThrow(/pořadí/);
    expect(() => game.submitAnswer(anna.id, [0, 0, 1, 2], 0)).toThrow(ApiException);
    expect(() => game.submitAnswer(anna.id, [0, 1, 2], 0)).toThrow(/každou/);
    game.submitAnswer(anna.id, right, 0);
    expect(() => game.submitAnswer(anna.id, right, 0)).toThrow(/už odpověděl/);
    expect(buildPlayerState(game, anna).me.answerOrder).toEqual(right);
    // Boris: prohozené první dvě → 2 ze 4 správně.
    const partial = [right[1], right[0], right[2], right[3]] as number[];
    game.submitAnswer(boris.id, partial, 0);
    // Cyril neodpoví → po limitu se otázka zavře.
    expect(game.status).toBe('answering');
    game.act('skip');
    expect(game.status).toBe('reveal');
    const reveal = buildPublicState(game).reveal;
    expect(reveal?.correctOrder).toEqual(right);
    expect(reveal?.orderStats).toEqual({ itemCount: 4, exactCount: 1, avgCorrectPositions: 3 });
    expect(reveal?.correctCount).toBe(1);
    const a = buildPlayerState(game, anna).me.lastResult;
    expect(a?.correct).toBe(true);
    expect(a?.correctPositions).toBe(4);
    expect(a?.points).toBeGreaterThan(500);
    expect(game.statsOf(anna.id).streak).toBe(1);
    const b = buildPlayerState(game, boris).me.lastResult;
    expect(b?.correct).toBe(false);
    expect(b?.partial).toBe(true);
    expect(b?.points).toBe(250);
    expect(b?.answerOrder).toEqual(partial);
    expect(game.statsOf(boris.id).streak).toBe(0);
    const c = buildPlayerState(game, cyril).me.lastResult;
    expect(c?.points).toBe(0);
    expect(c?.correctPositions).toBeNull();

    // Export výsledků: statistiky a seřazené texty v CSV.
    const results = buildResults(game);
    expect(results.questions[0]?.orderStats?.exactCount).toBe(1);
    expect(results.questions[0]?.answers.map((x) => x.text)).toEqual(items);
    expect(buildCsv(game)).toContain('První › Druhá › Třetí › Čtvrtá');
  });

  it('zamíchání přežije restart serveru (sůl v snapshotu) a liší se mezi hrami', () => {
    const { game, manager, db, clock } = setup();
    const shown = buildPublicState(game).question?.answers.map((a) => a.text);
    const other = makeGame({ quiz: { title: 'O', questions: [orderQ('Seřaď', items)] }, db, clock }).game;
    expect(other.orderSalt).not.toBe(game.orderSalt);
    manager.shutdown();
    const manager2 = new GameManager({ db, clock });
    manager2.restoreAll();
    const g2 = manager2.get(game.id);
    expect(g2.orderSalt).toBe(game.orderSalt);
    g2.act('skip'); // rozjetá otázka se po restartu pustí znovu od úvodu
    expect(buildPublicState(g2).question?.answers.map((a) => a.text)).toEqual(shown);
    manager2.shutdown();
  });

  it('boti odpovídají permutací; s accuracy 1 vždy přesně', () => {
    const h = makeGame({ quiz: { title: 'B', questions: [orderQ('Seřaď', items)] }, config: { punishmentEnabled: false, sabotageEnabled: false } });
    h.game.bots.add(5, { accuracy: 1, reactionMinMs: 100, reactionMaxMs: 500 });
    h.game.bots.add(5, { accuracy: 0, reactionMinMs: 100, reactionMaxMs: 500 });
    h.game.act('start');
    h.clock.advance(3000);
    h.clock.advance(1000);
    expect(h.game.status).toBe('reveal');
    const stats = h.game.reveal?.orderStats;
    expect(stats?.exactCount).toBeGreaterThanOrEqual(5);
    expect(stats?.avgCorrectPositions).toBeGreaterThan(0);
  });
});
