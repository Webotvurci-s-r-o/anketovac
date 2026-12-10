// Validace kvízu s čitelným výpisem chyb a varováními (POST /quizzes/validate, CLI, MCP validate_quiz).
import { QuizInputSchema } from './schemas.ts';
import type { QuizInput } from './schemas.ts';
import { answerTexts } from './quiz.ts';

export interface ValidationIssue {
  /** Např. `questions[2].answers[1].text`. */
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  summary?: { questionCount: number };
}

export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out ? `.${String(part)}` : String(part);
  }
  return out || '(kořen)';
}

export function validateQuiz(raw: unknown): { result: ValidationResult; quiz?: QuizInput } {
  const parsed = QuizInputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      result: {
        valid: false,
        errors: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })),
        warnings: [],
      },
    };
  }
  const quiz = parsed.data;
  const warnings: ValidationIssue[] = [];
  if (quiz.questions.length === 0) warnings.push({ path: 'questions', message: 'Kvíz nemá žádné otázky — nepůjde z něj spustit hra.' });
  const seenTexts = new Map<string, number>();
  quiz.questions.forEach((q, i) => {
    const key = q.text.trim().toLocaleLowerCase('cs');
    const prev = seenTexts.get(key);
    if (prev !== undefined) warnings.push({ path: `questions[${i}].text`, message: `Stejný text jako otázka ${prev + 1}.` });
    else seenTexts.set(key, i);
    const texts = answerTexts(q).map((t) => t.trim().toLocaleLowerCase('cs'));
    const listPath = q.type === 'order' ? 'items' : 'answers';
    if (new Set(texts).size !== texts.length) warnings.push({ path: `questions[${i}].${listPath}`, message: q.type === 'order' ? 'Dvě položky mají stejný text — hráč je nerozliší.' : 'Dvě odpovědi mají stejný text.' });
  });
  return {
    result: {
      valid: true,
      errors: [],
      warnings,
      summary: { questionCount: quiz.questions.length },
    },
    quiz,
  };
}
