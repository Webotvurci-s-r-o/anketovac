// SQLite (vestavěný node:sqlite). Schéma se migruje při startu přes PRAGMA user_version.
import { chmodSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE quizzes (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    file_name TEXT,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX quizzes_file ON quizzes(file_name);
  CREATE TABLE games (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    quiz_id TEXT,
    status TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX games_code ON games(code);
  CREATE TABLE players (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    color TEXT NOT NULL,
    is_bot INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    joined_seq INTEGER NOT NULL,
    extra TEXT
  );
  CREATE INDEX players_game ON players(game_id);
  CREATE TABLE answers (
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    question_index INTEGER NOT NULL,
    player_id TEXT NOT NULL,
    answer_index INTEGER,
    time_ms INTEGER,
    correct INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0,
    data TEXT,
    PRIMARY KEY (game_id, question_index, player_id)
  );
  `,
];

export interface QuizRow {
  id: string;
  slug: string;
  source: string;
  file_name: string | null;
  data: string;
  created_at: number;
  updated_at: number;
}

export interface GameRow {
  id: string;
  code: string;
  quiz_id: string | null;
  status: string;
  snapshot: string;
  created_at: number;
  updated_at: number;
}

export interface PlayerRow {
  id: string;
  game_id: string;
  token: string;
  name: string;
  emoji: string;
  color: string;
  is_bot: number;
  joined_at: number;
  joined_seq: number;
  extra: string | null;
}

export interface AnswerRow {
  game_id: string;
  question_index: number;
  player_id: string;
  answer_index: number | null;
  time_ms: number | null;
  correct: number;
  points: number;
  data: string | null;
}

/** Soubory databáze (a WAL/SHM) jen pro vlastníka — 0600; kde to OS nedovolí (Windows, cizí soubor), nic. */
function restrictDbFiles(path: string): void {
  if (process.platform === 'win32') return;
  for (const f of [path, `${path}-wal`, `${path}-shm`]) {
    try {
      if (!existsSync(f)) continue;
      const st = statSync(f);
      if ((st.mode & 0o077) === 0) continue;
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) continue;
      chmodSync(f, 0o600);
    } catch {
      // nepodstatné: práva jsou jen pojistka navíc
    }
  }
}

export class Db {
  readonly raw: DatabaseSync;
  readonly path: string;

  constructor(path: string) {
    this.path = path;
    // Datový adresář jen pro vlastníka (DB obsahuje tokeny hráčů); existující adresář se nemění (může být sdílený).
    if (path !== ':memory:' && !existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.raw = new DatabaseSync(path);
    if (path !== ':memory:') restrictDbFiles(path);
    this.raw.exec('PRAGMA foreign_keys = ON');
    if (path !== ':memory:') {
      this.raw.exec('PRAGMA journal_mode = WAL');
      this.raw.exec('PRAGMA synchronous = NORMAL');
      restrictDbFiles(path);
    }
    this.migrate();
  }

  private migrate(): void {
    const row = this.raw.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = row.user_version; v < MIGRATIONS.length; v++) {
      this.raw.exec('BEGIN');
      try {
        this.raw.exec(MIGRATIONS[v] as string);
        this.raw.exec(`PRAGMA user_version = ${v + 1}`);
        this.raw.exec('COMMIT');
      } catch (err) {
        this.raw.exec('ROLLBACK');
        throw err;
      }
    }
  }

  close(): void {
    try {
      this.raw.close();
    } catch {
      // už zavřeno
    }
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  private run(sql: string, ...params: SQLInputValue[]): void {
    this.raw.prepare(sql).run(...params);
  }

  private all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  private get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  // --- nastavení ---
  getSetting(key: string): string | null {
    return this.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) this.run('DELETE FROM settings WHERE key = ?', key);
    else this.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  // --- kvízy ---
  listQuizRows(): QuizRow[] {
    return this.all<QuizRow>('SELECT * FROM quizzes ORDER BY updated_at DESC, id');
  }

  getQuizRow(id: string): QuizRow | undefined {
    return this.get<QuizRow>('SELECT * FROM quizzes WHERE id = ?', id);
  }

  getQuizRowBySlug(slug: string): QuizRow | undefined {
    return this.get<QuizRow>('SELECT * FROM quizzes WHERE slug = ?', slug);
  }

  getQuizRowByFile(fileName: string): QuizRow | undefined {
    return this.get<QuizRow>('SELECT * FROM quizzes WHERE file_name = ?', fileName);
  }

  insertQuiz(row: QuizRow): void {
    this.run(
      'INSERT INTO quizzes(id, slug, source, file_name, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
      row.id, row.slug, row.source, row.file_name, row.data, row.created_at, row.updated_at,
    );
  }

  updateQuiz(row: QuizRow): void {
    this.run(
      'UPDATE quizzes SET slug = ?, source = ?, file_name = ?, data = ?, updated_at = ? WHERE id = ?',
      row.slug, row.source, row.file_name, row.data, row.updated_at, row.id,
    );
  }

  deleteQuiz(id: string): void {
    this.run('DELETE FROM quizzes WHERE id = ?', id);
  }

  // --- hry ---
  listGameRows(): GameRow[] {
    return this.all<GameRow>('SELECT * FROM games ORDER BY created_at, id');
  }

  getGameRow(id: string): GameRow | undefined {
    return this.get<GameRow>('SELECT * FROM games WHERE id = ?', id);
  }

  upsertGame(row: GameRow): void {
    this.run(
      `INSERT INTO games(id, code, quiz_id, status, snapshot, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, snapshot = excluded.snapshot, updated_at = excluded.updated_at`,
      row.id, row.code, row.quiz_id, row.status, row.snapshot, row.created_at, row.updated_at,
    );
  }

  deleteGame(id: string): void {
    this.run('DELETE FROM games WHERE id = ?', id);
  }

  // --- hráči ---
  listPlayerRows(gameId: string): PlayerRow[] {
    return this.all<PlayerRow>('SELECT * FROM players WHERE game_id = ? ORDER BY joined_seq', gameId);
  }

  insertPlayer(row: PlayerRow): void {
    this.run(
      'INSERT INTO players(id, game_id, token, name, emoji, color, is_bot, joined_at, joined_seq, extra) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.id, row.game_id, row.token, row.name, row.emoji, row.color, row.is_bot, row.joined_at, row.joined_seq, row.extra,
    );
  }

  updatePlayerProfile(id: string, name: string, emoji: string, color: string): void {
    this.run('UPDATE players SET name = ?, emoji = ?, color = ? WHERE id = ?', name, emoji, color, id);
  }

  updatePlayerToken(id: string, token: string): void {
    this.run('UPDATE players SET token = ? WHERE id = ?', token, id);
  }

  deletePlayer(gameId: string, id: string): void {
    this.run('DELETE FROM answers WHERE game_id = ? AND player_id = ?', gameId, id);
    this.run('DELETE FROM players WHERE id = ?', id);
  }

  // --- odpovědi ---
  listAnswerRows(gameId: string): AnswerRow[] {
    return this.all<AnswerRow>('SELECT * FROM answers WHERE game_id = ? ORDER BY question_index', gameId);
  }

  upsertAnswer(row: AnswerRow): void {
    this.run(
      `INSERT INTO answers(game_id, question_index, player_id, answer_index, time_ms, correct, points, data) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(game_id, question_index, player_id) DO UPDATE SET
         answer_index = excluded.answer_index, time_ms = excluded.time_ms, correct = excluded.correct,
         points = excluded.points, data = excluded.data`,
      row.game_id, row.question_index, row.player_id, row.answer_index, row.time_ms, row.correct, row.points, row.data,
    );
  }

  deleteAnswersForQuestion(gameId: string, questionIndex: number): void {
    this.run('DELETE FROM answers WHERE game_id = ? AND question_index = ?', gameId, questionIndex);
  }

  deleteAnswers(gameId: string): void {
    this.run('DELETE FROM answers WHERE game_id = ?', gameId);
  }
}
