// Registr her: vytváření, obnova po restartu, vyhledání podle ID / kódu / hráčského tokenu.
import { mergeConfig } from '../../shared/config.ts';
import type { GameConfigOverride } from '../../shared/schemas.ts';
import type { GameEvent, GameSummary, PendingDecree, Quiz } from '../../shared/types.ts';
import type { Db } from '../db.ts';
import { ApiException, notFound } from '../errors.ts';
import { randomGameCode, randomId } from '../ids.ts';
import { realClock } from './clock.ts';
import type { Clock } from './clock.ts';
import { DECREE_SETTING, Game } from './game.ts';
import type { GamePlayer } from './game.ts';

export interface ManagerOptions {
  db: Db;
  clock?: Clock;
  rng?: () => number;
  /** Nejvíc rozehraných (neskončených) her naráz; 0/undefined = bez stropu (MAX_ACTIVE_GAMES). */
  maxActiveGames?: number;
  /** Tvrdý strop hráčů ve hře, přebije config kvízu i hry; 0/undefined = bez stropu (MAX_PLAYERS_PER_GAME). */
  maxPlayersPerGame?: number;
  /** Výchozí nastavení her nasazení (GAME_DEFAULTS) — pod konfigurací kvízu. */
  configDefaults?: GameConfigOverride;
  /** Smí se odpojený hráč vrátit jen podle jména (REJOIN_BY_NAME)? Výchozí ne. */
  rejoinByName?: boolean;
  /**
   * Dokončené hry starší než tolik ms (od konce hry) se nedrží v paměti: při startu se nenačtou a za běhu se uvolní.
   * Data zůstávají v DB a hra se při přístupu podle ID načte zpět (FINISHED_GAME_RETENTION_HOURS). 0/undefined = bez limitu.
   */
  finishedRetentionMs?: number;
}

type GameEventListener = (game: Game, event: GameEvent) => void;
type GameChangeListener = (game: Game) => void;

export class GameManager {
  readonly db: Db;
  readonly clock: Clock;
  readonly rng: () => number;
  private readonly games = new Map<string, Game>();
  private readonly eventListeners = new Set<GameEventListener>();
  private readonly changeListeners = new Set<GameChangeListener>();

  private readonly maxActiveGames: number;
  private readonly maxPlayersPerGame: number;
  private readonly configDefaults: GameConfigOverride | undefined;
  readonly rejoinByName: boolean;
  private readonly finishedRetentionMs: number;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: ManagerOptions) {
    this.db = opts.db;
    this.clock = opts.clock ?? realClock;
    this.rng = opts.rng ?? Math.random;
    this.maxActiveGames = opts.maxActiveGames ?? 0;
    this.maxPlayersPerGame = opts.maxPlayersPerGame ?? 0;
    this.configDefaults = opts.configDefaults;
    this.rejoinByName = opts.rejoinByName ?? false;
    this.finishedRetentionMs = opts.finishedRetentionMs ?? 0;
    if (this.finishedRetentionMs > 0) {
      // Úklid paměti jednou za čas (nejvýš hodinu); jen dokončené hry, data zůstávají v DB.
      this.sweepTimer = setInterval(() => this.evictFinished(), Math.min(3_600_000, Math.max(60_000, this.finishedRetentionMs / 4)));
      this.sweepTimer.unref?.();
    }
  }

  /** Je dokončená hra (podle času poslední změny / konce) už za hranicí retence? */
  private expired(status: string, finishedAt: number | null): boolean {
    if (this.finishedRetentionMs <= 0 || (status !== 'finished' && status !== 'podium') || finishedAt === null) return false;
    return this.clock.now() - finishedAt > this.finishedRetentionMs;
  }

  /** Uvolní z paměti dokončené hry za hranicí retence (data zůstávají v DB). Vrací počet uvolněných. */
  evictFinished(): number {
    let n = 0;
    for (const game of [...this.games.values()]) {
      if (!this.expired(game.status, game.finishedAt)) continue;
      // Dokončená hra je v DB uložená při konci (finish); znovu ji neukládáme, ať se neposune updated_at.
      game.dispose();
      this.games.delete(game.id);
      n++;
    }
    return n;
  }

  /** Načte z DB jednu hru, která není v paměti (archivovaná dokončená hra), a zaregistruje ji. */
  private loadArchived(id: string): Game | undefined {
    if (this.finishedRetentionMs <= 0 || !/^g_[A-Za-z0-9_-]{1,40}$/.test(id)) return undefined;
    const row = this.db.getGameRow(id);
    if (!row) return undefined;
    try {
      const game = Game.restore({ db: this.db, clock: this.clock, rng: this.rng }, row, this.db.listPlayerRows(row.id), this.db.listAnswerRows(row.id));
      this.register(game);
      return game;
    } catch (err) {
      console.error(`Hru ${row.id} se nepodařilo načíst z archivu:`, err);
      return undefined;
    }
  }

  /** Uloží snapshot všech her (graceful shutdown). */
  persistAll(): void {
    for (const game of this.games.values()) {
      try {
        game.persist();
      } catch (err) {
        console.error(`Hru ${game.id} se nepodařilo uložit:`, err);
      }
    }
  }

  /** Načte hry z databáze (po startu serveru). */
  restoreAll(): number {
    let count = 0;
    for (const row of this.db.listGameRows()) {
      // Dokončené hry za hranicí retence zůstanou jen v DB (načtou se až při přístupu podle ID).
      // Rychlé síto podle updated_at (bez parsování snapshotu); přesně podle finishedAt níž.
      if (row.status === 'finished' && this.expired(row.status, row.updated_at)) continue;
      try {
        const game = Game.restore({ db: this.db, clock: this.clock, rng: this.rng }, row, this.db.listPlayerRows(row.id), this.db.listAnswerRows(row.id));
        if (this.expired(game.status, game.finishedAt)) {
          game.dispose();
          continue;
        }
        this.register(game);
        count++;
      } catch (err) {
        console.error(`Hru ${row.id} se nepodařilo obnovit:`, err);
      }
    }
    return count;
  }

  create(quiz: Quiz, configOverride?: GameConfigOverride): Game {
    if (quiz.questions.length === 0) throw new ApiException(422, 'QUIZ_EMPTY', 'Kvíz nemá žádné otázky, nejde z něj založit hru.');
    if (this.maxActiveGames > 0 && this.list().filter((g) => g.status !== 'finished').length >= this.maxActiveGames) {
      throw new ApiException(429, 'TOO_MANY_GAMES', `Na serveru už běží ${this.maxActiveGames} rozehraných her (MAX_ACTIVE_GAMES). Nějakou dohraj nebo smaž.`);
    }
    // Výchozí nastavení nasazení jde pod kvíz: mergeConfig(defaults, kvíz, přepis); strop hráčů přebije vše.
    if (this.configDefaults) quiz = { ...quiz, config: { ...this.configDefaults, ...(quiz.config ?? {}) } };
    if (this.maxPlayersPerGame > 0) {
      if (mergeConfig(quiz.config, configOverride).maxPlayers > this.maxPlayersPerGame) configOverride = { ...(configOverride ?? {}), maxPlayers: this.maxPlayersPerGame };
    }
    // Výnos minulého Krále moří (rozhodnutí 104) platí v příští založené hře a tím se spotřebuje.
    const decree = this.pendingDecree();
    const game = Game.create(
      { db: this.db, clock: this.clock, rng: this.rng },
      { id: `g_${randomId(5)}`, code: this.uniqueCode(), quiz, ...(configOverride ? { configOverride } : {}), decree },
    );
    if (decree && game.config.kingDecreeEnabled) this.clearDecree();
    else game.inheritedDecree = null;
    this.register(game);
    return game;
  }

  /** Výnos Krále moří čekající na příští hru (`GET /king-decree`). */
  pendingDecree(): PendingDecree | null {
    const raw = this.db.getSetting(DECREE_SETTING);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PendingDecree;
    } catch {
      return null;
    }
  }

  clearDecree(): boolean {
    const had = this.db.getSetting(DECREE_SETTING) !== null;
    this.db.setSetting(DECREE_SETTING, null);
    return had;
  }

  private uniqueCode(): string {
    const used = new Set([...this.games.values()].map((g) => g.code));
    for (let i = 0; i < 1000; i++) {
      const code = randomGameCode();
      if (!used.has(code)) return code;
    }
    throw new ApiException(503, 'NO_FREE_CODE', 'Došly volné kódy her.');
  }

  private register(game: Game): void {
    game.rejoinByName = this.rejoinByName;
    this.games.set(game.id, game);
    game.onEvent((event) => {
      for (const l of this.eventListeners) l(game, event);
    });
    game.onChange(() => {
      for (const l of this.changeListeners) l(game);
    });
  }

  onEvent(listener: GameEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onChange(listener: GameChangeListener): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  find(idOrCode: string): Game | undefined {
    const byId = this.games.get(idOrCode);
    if (byId) return byId;
    if (/^\d{6}$/.test(idOrCode)) return this.findByCode(idOrCode);
    return this.loadArchived(idOrCode);
  }

  /** Hra podle kódu; přednost má ta, která ještě neskončila. */
  findByCode(code: string): Game | undefined {
    let found: Game | undefined;
    for (const g of this.games.values()) {
      if (g.code !== code) continue;
      if (g.status !== 'finished') return g;
      found = g;
    }
    return found;
  }

  get(idOrCode: string): Game {
    const game = this.find(idOrCode);
    if (!game) throw notFound('GAME_NOT_FOUND', 'Hra nebyla nalezena.');
    return game;
  }

  list(): Game[] {
    return [...this.games.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  summary(game: Game): GameSummary {
    return {
      id: game.id,
      code: game.code,
      status: game.status,
      paused: game.paused,
      locked: game.locked,
      quizId: game.quiz.id,
      quizTitle: game.quiz.title,
      playerCount: game.playerCount,
      questionIndex: game.questionIndex,
      questionCount: game.quiz.questions.length,
      createdAt: game.createdAt,
    };
  }

  delete(idOrCode: string): void {
    const game = this.get(idOrCode);
    game.dispose();
    this.games.delete(game.id);
    this.db.deleteGame(game.id);
  }

  /** Hráč podle tokenu. */
  findPlayerByToken(token: string): { game: Game; player: GamePlayer } | undefined {
    for (const game of this.games.values()) {
      const player = game.playerByToken(token);
      if (player) return { game, player };
    }
    return undefined;
  }

  /** Patří token hráči, kterého Kapitán vyhodil (v kterékoli hře)? */
  isKickedToken(token: string): boolean {
    for (const game of this.games.values()) if (game.isKickedToken(token)) return true;
    return false;
  }

  /** Byl token nahrazen návratem hráče na jiném zařízení (v kterékoli hře)? */
  isReplacedToken(token: string): boolean {
    for (const game of this.games.values()) if (game.isReplacedToken(token)) return true;
    return false;
  }

  shutdown(): void {
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const game of this.games.values()) game.dispose();
  }
}
