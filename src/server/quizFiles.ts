// Kvízy jako soubory (kap. 7.7): každý `quizzes/*.json` se při startu a při změně naimportuje.
// Soubor je zdroj pravdy pro kvíz, který z něj vznikl.
import { existsSync, readdirSync, readFileSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { basename, join } from 'node:path';
import { QuizInputSchema } from '../shared/schemas.ts';
import type { QuizStore } from './quizStore.ts';
import { ApiException } from './errors.ts';

export interface QuizFileError {
  file: string;
  message: string;
  at: number;
}

export interface QuizFilesOptions {
  dir: string;
  store: QuizStore;
  log?: (message: string) => void;
  debounceMs?: number;
}

export class QuizFiles {
  readonly dir: string;
  private readonly store: QuizStore;
  private readonly log: (message: string) => void;
  private readonly debounceMs: number;
  private watcher: FSWatcher | null = null;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Poslední chyby importu podle souboru (zmizí po úspěšném importu). */
  readonly errors = new Map<string, QuizFileError>();

  constructor(opts: QuizFilesOptions) {
    this.dir = opts.dir;
    this.store = opts.store;
    this.log = opts.log ?? (() => {});
    this.debounceMs = opts.debounceMs ?? 150;
  }

  /** Naimportuje všechny `*.json` ve složce. Vrací počet úspěšně zpracovaných souborů. */
  importAll(): number {
    if (!existsSync(this.dir)) return 0;
    let ok = 0;
    const present = new Set<string>();
    for (const name of readdirSync(this.dir).sort()) {
      if (!name.toLowerCase().endsWith('.json')) continue;
      present.add(name);
      if (this.importFile(name)) ok++;
    }
    // Soubor je zdroj pravdy: kvíz, jehož soubor mezitím zmizel, se odstraní.
    for (const name of this.store.fileQuizNames()) if (!present.has(name)) this.removeMissing(name);
    return ok;
  }

  private removeMissing(fileName: string): void {
    if (this.store.removeByFile(fileName)) this.log(`Soubor ${fileName} zmizel — kvíz z něj byl odstraněn (rozehrané hry zůstávají).`);
    this.errors.delete(fileName);
  }

  /** Importuje jeden soubor. Chyby nepadají, zapíše se je do `errors` a do logu. */
  importFile(fileName: string): boolean {
    const path = join(this.dir, fileName);
    try {
      const raw = readFileSync(path, 'utf8');
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch (err) {
        throw new Error(`Neplatný JSON: ${(err as Error).message}`);
      }
      const parsed = QuizInputSchema.safeParse(json);
      if (!parsed.success) {
        const detail = parsed.error.issues.map((i) => `${i.path.join('.') || '(kořen)'}: ${i.message}`).join('; ');
        throw new Error(`Kvíz nesplňuje schéma: ${detail}`);
      }
      const { quiz, action } = this.store.importFile(fileName, parsed.data);
      this.errors.delete(fileName);
      if (action !== 'unchanged') this.log(`Kvíz „${quiz.title}“ ze souboru ${fileName}: ${action === 'created' ? 'vytvořen' : 'aktualizován'}.`);
      return true;
    } catch (err) {
      const message = err instanceof ApiException ? err.message : (err as Error).message;
      this.errors.set(fileName, { file: fileName, message, at: Date.now() });
      this.log(`Soubor ${fileName} se nepodařilo naimportovat: ${message}`);
      return false;
    }
  }

  /** Začne sledovat složku. Změny se zpracují po krátkém debounce (editory zapisují po částech). */
  watch(): void {
    if (this.watcher || !existsSync(this.dir)) return;
    try {
      this.watcher = watch(this.dir, { persistent: false }, (_event, fileName) => {
        if (!fileName) return;
        const name = basename(fileName.toString());
        if (!name.toLowerCase().endsWith('.json')) return;
        const existing = this.timers.get(name);
        if (existing) clearTimeout(existing);
        this.timers.set(
          name,
          setTimeout(() => {
            this.timers.delete(name);
            if (existsSync(join(this.dir, name))) this.importFile(name);
            else this.removeMissing(name);
          }, this.debounceMs),
        );
      });
      this.watcher.on('error', (err) => this.log(`Sledování složky quizzes selhalo: ${err.message}`));
    } catch (err) {
      this.log(`Sledování složky quizzes nejde zapnout: ${(err as Error).message}`);
    }
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
