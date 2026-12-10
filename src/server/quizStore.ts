// Úložiště kvízů nad SQLite: CRUD, otázky, import ze souboru. Žádné HTTP, žádné hry.
import { LIMITS, QUESTION_TYPES } from '../shared/schemas.ts';
import type { QuestionInput, QuizInput } from '../shared/schemas.ts';
import { slugify, toQuizFile } from '../shared/quiz.ts';
import type { Question, QuizDefaults } from '../shared/quiz.ts';
import type { Quiz, QuizSummary } from '../shared/types.ts';
import { Db } from './db.ts';
import type { QuizRow } from './db.ts';
import { ApiException, conflict, notFound } from './errors.ts';
import { randomId } from './ids.ts';

interface StoredData {
  title: string;
  description?: string;
  language: string;
  defaults: QuizDefaults;
  config?: Quiz['config'];
  questions: Question[];
}

export type SlugMode = 'error' | 'rename';

export class QuizStore {
  readonly db: Db;
  private readonly now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  // --- čtení ---
  count(): number {
    return this.db.listQuizRows().length;
  }

  list(): QuizSummary[] {
    return this.db.listQuizRows().map((row) => {
      const q = this.toQuiz(row);
      return {
        id: q.id,
        slug: q.slug,
        title: q.title,
        ...(q.description ? { description: q.description } : {}),
        language: q.language,
        questionCount: q.questions.length,
        source: q.source,
        ...(q.fileName ? { fileName: q.fileName } : {}),
        updatedAt: q.updatedAt,
      };
    });
  }

  /** Najde kvíz podle ID nebo slugu. */
  find(idOrSlug: string): Quiz | undefined {
    const row = this.db.getQuizRow(idOrSlug) ?? this.db.getQuizRowBySlug(idOrSlug);
    return row ? this.toQuiz(row) : undefined;
  }

  get(idOrSlug: string): Quiz {
    const quiz = this.find(idOrSlug);
    if (!quiz) throw notFound('QUIZ_NOT_FOUND', 'Kvíz nebyl nalezen.');
    return quiz;
  }

  export(idOrSlug: string): QuizInput {
    return toQuizFile(this.get(idOrSlug));
  }

  // --- zápis ---
  create(input: QuizInput, opts: { source?: 'api' | 'file'; fileName?: string; slugMode?: SlugMode; deterministicIds?: boolean } = {}): Quiz {
    const slug = this.resolveSlug(input.slug, input.title, opts.slugMode ?? 'error');
    const ts = this.now();
    const data = this.toData(input, opts.deterministicIds ?? false);
    const row: QuizRow = {
      id: `q_${randomId(5)}`,
      slug,
      source: opts.source ?? 'api',
      file_name: opts.fileName ?? null,
      data: JSON.stringify(data),
      created_at: ts,
      updated_at: ts,
    };
    this.db.insertQuiz(row);
    return this.toQuiz(row);
  }

  replace(idOrSlug: string, input: QuizInput): Quiz {
    const row = this.editableRow(idOrSlug);
    let slug = row.slug;
    if (input.slug && input.slug !== row.slug) slug = this.resolveSlug(input.slug, input.title, 'error');
    const updated: QuizRow = { ...row, slug, data: JSON.stringify(this.toData(input)), updated_at: this.now() };
    this.db.updateQuiz(updated);
    return this.toQuiz(updated);
  }

  /** Smaže kvíz. Kvíz ze souboru nejde (smaž soubor v quizzes/, server kvíz odstraní sám). */
  delete(idOrSlug: string): void {
    const row = this.editableRow(idOrSlug);
    this.db.deleteQuiz(row.id);
  }

  /** Odstraní kvíz vzniklý ze souboru, který zmizel. Běžící hry nejsou dotčeny (mají vlastní kopii otázek). */
  removeByFile(fileName: string): boolean {
    const row = this.db.getQuizRowByFile(fileName);
    if (!row || row.source !== 'file') return false;
    this.db.deleteQuiz(row.id);
    return true;
  }

  /** Názvy souborů, ze kterých kvízy v DB vznikly. */
  fileQuizNames(): string[] {
    return this.db.listQuizRows().filter((r) => r.source === 'file' && r.file_name).map((r) => r.file_name as string);
  }

  duplicate(idOrSlug: string, title?: string): Quiz {
    const source = this.get(idOrSlug);
    const input = toQuizFile(source);
    delete input.slug;
    input.title = (title ?? `${source.title} (kopie)`).slice(0, LIMITS.title);
    return this.create(input, { slugMode: 'rename' });
  }

  addQuestion(idOrSlug: string, question: QuestionInput, position?: number): { question: Question; quiz: Quiz } {
    const row = this.editableRow(idOrSlug);
    const data = this.parse(row);
    if (data.questions.length >= LIMITS.maxQuestions) {
      throw new ApiException(422, 'TOO_MANY_QUESTIONS', `Kvíz může mít nejvýš ${LIMITS.maxQuestions} otázek.`);
    }
    const created = this.withId(question, new Set(data.questions.map((q) => q.id)));
    const at = position === undefined ? data.questions.length : Math.max(0, Math.min(position, data.questions.length));
    data.questions.splice(at, 0, created);
    const quiz = this.save(row, data);
    return { question: created, quiz };
  }

  updateQuestion(idOrSlug: string, questionId: string, question: QuestionInput): { question: Question; quiz: Quiz } {
    const row = this.editableRow(idOrSlug);
    const data = this.parse(row);
    const idx = data.questions.findIndex((q) => q.id === questionId);
    if (idx < 0) throw notFound('QUESTION_NOT_FOUND', 'Otázka nebyla nalezena.');
    const { id: _ignored, ...rest } = question;
    const updated = { ...rest, id: questionId } as Question;
    data.questions[idx] = updated;
    const quiz = this.save(row, data);
    return { question: updated, quiz };
  }

  deleteQuestion(idOrSlug: string, questionId: string): Quiz {
    const row = this.editableRow(idOrSlug);
    const data = this.parse(row);
    const idx = data.questions.findIndex((q) => q.id === questionId);
    if (idx < 0) throw notFound('QUESTION_NOT_FOUND', 'Otázka nebyla nalezena.');
    data.questions.splice(idx, 1);
    return this.save(row, data);
  }

  reorder(idOrSlug: string, order: string[]): Quiz {
    const row = this.editableRow(idOrSlug);
    const data = this.parse(row);
    const ids = data.questions.map((q) => q.id);
    const same = order.length === ids.length && new Set(order).size === order.length && order.every((id) => ids.includes(id));
    if (!same) {
      throw new ApiException(400, 'INVALID_ORDER', 'Pořadí musí obsahovat každou otázku kvízu právě jednou.');
    }
    const byId = new Map(data.questions.map((q) => [q.id, q] as const));
    data.questions = order.map((id) => byId.get(id) as Question);
    return this.save(row, data);
  }

  /**
   * Import ze souboru `quizzes/<fileName>`. Soubor je zdroj pravdy pro kvíz, který z něj vznikl:
   * kvíz se hledá podle názvu souboru, jinak se vytvoří nový (kolize slugu → přípona -2, -3…).
   */
  importFile(fileName: string, input: QuizInput): { quiz: Quiz; action: 'created' | 'updated' | 'unchanged' } {
    const fileSlugBase = input.slug ?? slugify(fileName.replace(/\.json$/i, ''));
    const existing = this.db.getQuizRowByFile(fileName);
    if (existing) {
      const data = JSON.stringify(this.toData(input, true));
      let slug = existing.slug;
      if (fileSlugBase !== existing.slug) {
        const other = this.db.getQuizRowBySlug(fileSlugBase);
        slug = other && other.id !== existing.id ? existing.slug : fileSlugBase;
      }
      if (existing.data === data && slug === existing.slug) return { quiz: this.toQuiz(existing), action: 'unchanged' };
      const updated: QuizRow = { ...existing, slug, source: 'file', data, updated_at: this.now() };
      this.db.updateQuiz(updated);
      return { quiz: this.toQuiz(updated), action: 'updated' };
    }
    const quiz = this.create({ ...input, slug: fileSlugBase }, { source: 'file', fileName, slugMode: 'rename', deterministicIds: true });
    return { quiz, action: 'created' };
  }

  // --- interní ---
  private row(idOrSlug: string): QuizRow {
    const row = this.db.getQuizRow(idOrSlug) ?? this.db.getQuizRowBySlug(idOrSlug);
    if (!row) throw notFound('QUIZ_NOT_FOUND', 'Kvíz nebyl nalezen.');
    return row;
  }

  private editableRow(idOrSlug: string): QuizRow {
    const row = this.row(idOrSlug);
    if (row.source === 'file') {
      throw conflict(
        'QUIZ_READONLY',
        `Kvíz pochází ze souboru quizzes/${row.file_name ?? ''} — uprav soubor, nebo si kvíz zduplikuj (POST /quizzes/:id/duplicate).`,
      );
    }
    return row;
  }

  private resolveSlug(requested: string | undefined, title: string, mode: SlugMode): string {
    const base = requested ?? slugify(title);
    if (!this.db.getQuizRowBySlug(base)) return base;
    const suggestion = this.freeSlug(base);
    if (mode === 'rename' || !requested) return suggestion;
    throw conflict('SLUG_TAKEN', `Slug „${base}“ už používá jiný kvíz.`, { suggestion });
  }

  private freeSlug(base: string): string {
    for (let n = 2; n < 10000; n++) {
      const suffix = `-${n}`;
      const candidate = base.slice(0, 64 - suffix.length).replace(/-+$/, '') + suffix;
      if (!this.db.getQuizRowBySlug(candidate)) return candidate;
    }
    return `${base.slice(0, 50)}-${randomId(3)}`;
  }

  private withId(question: QuestionInput, taken: Set<string>, fallback?: string): Question {
    const { id, ...rest } = question;
    let finalId = id && !taken.has(id) ? id : fallback && !taken.has(fallback) ? fallback : '';
    while (!finalId || taken.has(finalId)) finalId = `n_${randomId(3)}`;
    taken.add(finalId);
    return { ...rest, id: finalId } as Question;
  }

  private toData(input: QuizInput, deterministicIds = false): StoredData {
    const taken = new Set<string>();
    const questions = input.questions.map((q, i) => this.withId(q, taken, deterministicIds ? `q${i + 1}` : undefined));
    return {
      title: input.title,
      ...(input.description ? { description: input.description } : {}),
      language: input.language ?? 'cs',
      defaults: {
        timeLimitSec: input.defaults?.timeLimitSec ?? LIMITS.defaultTimeLimitSec,
        pointsMultiplier: input.defaults?.pointsMultiplier ?? 1,
      },
      ...(input.config ? { config: input.config } : {}),
      questions,
    };
  }

  private parse(row: QuizRow): StoredData {
    const data = JSON.parse(row.data) as StoredData;
    // Starší kvíz z DB může obsahovat odebraný typ otázky (např. „poll“) — takové otázky se při načtení přeskočí.
    const known: readonly string[] = QUESTION_TYPES;
    if (data.questions.some((q) => !known.includes(q.type))) data.questions = data.questions.filter((q) => known.includes(q.type));
    return data;
  }

  private save(row: QuizRow, data: StoredData): Quiz {
    const updated: QuizRow = { ...row, data: JSON.stringify(data), updated_at: this.now() };
    this.db.updateQuiz(updated);
    return this.toQuiz(updated);
  }

  private toQuiz(row: QuizRow): Quiz {
    const data = this.parse(row);
    return {
      id: row.id,
      slug: row.slug,
      title: data.title,
      ...(data.description ? { description: data.description } : {}),
      language: data.language,
      defaults: data.defaults,
      ...(data.config ? { config: data.config } : {}),
      questions: data.questions,
      source: row.source === 'file' ? 'file' : 'api',
      ...(row.file_name ? { fileName: row.file_name } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
