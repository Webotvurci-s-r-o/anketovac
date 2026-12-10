// Pomocníci pro testy: kvíz, hra s ručními hodinami.
import { Db } from '../src/server/db.ts';
import { createManualClock } from '../src/server/engine/clock.ts';
import type { ManualClock } from '../src/server/engine/clock.ts';
import { GameManager } from '../src/server/engine/manager.ts';
import type { Game } from '../src/server/engine/game.ts';
import { QuizStore } from '../src/server/quizStore.ts';
import type { GameConfigOverride, QuizInput } from '../src/shared/schemas.ts';
import type { Quiz } from '../src/shared/types.ts';

export function choice(text: string, correct = 0, extra: Record<string, unknown> = {}): QuizInput['questions'][number] {
  const answers = ['A', 'B', 'C', 'D'].map((t, i) => ({ text: `${text} ${t}`, ...(i === correct ? { correct: true } : {}) }));
  return { type: 'choice', text, answers, ...extra } as QuizInput['questions'][number];
}

export function simpleQuiz(questionCount = 4, extra: Partial<QuizInput> = {}): QuizInput {
  return {
    title: 'Testovací kvíz',
    questions: Array.from({ length: questionCount }, (_, i) => choice(`Otázka ${i + 1}`, 0, { timeLimitSec: 10 })),
    ...extra,
  };
}

export interface Harness {
  db: Db;
  clock: ManualClock;
  manager: GameManager;
  store: QuizStore;
  quiz: Quiz;
  game: Game;
}

/** Hra nad in-memory DB s ručními hodinami a seedovaným rng. */
export function makeGame(opts: { quiz?: QuizInput; config?: GameConfigOverride; rng?: () => number; db?: Db; clock?: ManualClock } = {}): Harness {
  const db = opts.db ?? new Db(':memory:');
  const clock = opts.clock ?? createManualClock();
  const manager = new GameManager({ db, clock, rng: opts.rng ?? seededRng(42) });
  const store = new QuizStore(db);
  const quiz = store.create(opts.quiz ?? simpleQuiz());
  const game = manager.create(quiz, { introSec: 3, ...LEGACY_OFF, ...(opts.config ?? {}) });
  return { db, clock, manager, store, quiz, game };
}

/**
 * Mechaniky v2 (kapitánský rozkaz, truhly s power-upy) mění body a přidávají krok ve scoreboardu. Starší testy
 * ověřují přesné body a tempo Enterů, proto je mají vypnuté; nové testy je zapínají výslovně.
 */
export const LEGACY_OFF: GameConfigOverride = {
  ordersEnabled: false,
  powerupsEnabled: false,
  kingDecreeEnabled: false,
  // Dynamika (zvraty, kolo štěstí, čtení úkolu trestu) — vlastní testy v tests/*/dynamics.test.ts.
  twistsEnabled: false,
  casinoEnabled: false,
  punishmentReadSec: 0,
};

export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
