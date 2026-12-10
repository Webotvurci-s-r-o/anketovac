// Pomocné funkce nad datovým modelem kvízu — rozšíření o další typ otázky = jedna větev tady.
import { LIMITS } from './schemas.ts';
import type { QuestionInput, QuizInput } from './schemas.ts';

/** Otázka uložená v kvízu (s ID). */
export type Question = QuestionInput & { id: string };

export interface QuizDefaults {
  timeLimitSec: number;
  pointsMultiplier: 0 | 1 | 2;
}

export const TRUEFALSE_TEXTS: readonly [string, string] = ['Pravda', 'Nepravda'];

/**
 * Texty odpovědí (u truefalse index 0 = Pravda, 1 = Nepravda).
 * POZOR: u order jsou to položky ve SPRÁVNÉM pořadí — hráčům se posílají jen zamíchané (views.ts).
 */
export function answerTexts(q: QuestionInput): string[] {
  if (q.type === 'truefalse') return [...TRUEFALSE_TEXTS];
  if (q.type === 'order') return q.items.map((a) => a.text);
  return q.answers.map((a) => a.text);
}

/** Indexy správných odpovědí. Pole kvůli budoucímu „více správných“. U order prázdné (správné je pořadí). */
export function correctIndexes(q: QuestionInput): number[] {
  if (q.type === 'truefalse') return [q.correct ? 0 : 1];
  if (q.type === 'order') return [];
  const out: number[] = [];
  q.answers.forEach((a, i) => {
    if (a.correct === true) out.push(i);
  });
  return out;
}

/** Výchozí limit order otázky, když chybí konfigurace hry (= DEFAULT_GAME_CONFIG.orderDefaultTimeSec). */
export const ORDER_FALLBACK_TIME_SEC = 30;

/** Časový limit: vlastní limit otázky → (order: config.orderDefaultTimeSec) → výchozí kvízu → 20 s. */
export function resolveTimeLimitSec(q: QuestionInput, defaults?: { timeLimitSec?: number }, orderDefaultSec?: number): number {
  if (q.type === 'order') return q.timeLimitSec ?? orderDefaultSec ?? ORDER_FALLBACK_TIME_SEC;
  return q.timeLimitSec ?? defaults?.timeLimitSec ?? LIMITS.defaultTimeLimitSec;
}

export function resolveMultiplier(q: QuestionInput, defaults?: { pointsMultiplier?: number }): number {
  return q.pointsMultiplier ?? defaults?.pointsMultiplier ?? 1;
}

/** Slug z názvu: bez diakritiky, malá písmena, pomlčky. */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || 'kviz';
}

/** Kvíz → čistý formát souboru (bez ID otázek, bez metadat). */
export function toQuizFile(quiz: QuizInput & { slug?: string }): QuizInput {
  const out: QuizInput = {
    ...(quiz.slug ? { slug: quiz.slug } : {}),
    title: quiz.title,
    ...(quiz.description ? { description: quiz.description } : {}),
    language: quiz.language ?? 'cs',
    ...(quiz.defaults ? { defaults: quiz.defaults } : {}),
    ...(quiz.config ? { config: quiz.config } : {}),
    questions: quiz.questions.map((q) => {
      const { id: _id, ...rest } = q;
      return rest as QuestionInput;
    }),
  };
  return out;
}
