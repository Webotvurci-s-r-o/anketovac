// GameEngine: jedna hra = stavový automat řízený výhradně serverem (kap. 3).
// Živý stav je v paměti, snapshot se ukládá do SQLite při každém přechodu. Čas a časovače dodává `Clock`.
import { mergeConfig, PRESENCE } from '../../shared/config.ts';
import { isValidEmoji, normalizeColor, pick, PLAYER_COLORS, AVATAR_EMOJIS, randomName } from '../../shared/avatars.ts';
import { hasEnoughVisibleChars, isValidNameLength, nameKey, sanitizeName, suggestName } from '../../shared/profile.ts';
import { answerTexts, correctIndexes, resolveMultiplier, resolveTimeLimitSec } from '../../shared/quiz.ts';
import type { Question } from '../../shared/quiz.ts';
import type { AnnounceInput, GameAction, GameConfig, GameConfigOverride, OrderType, PowerupType, PunishmentVote, SabotageEffect, TeamChoice, TeamMode } from '../../shared/schemas.ts';
import { TEAM_DEFS, teamDef } from '../../shared/crew.ts';
import type { TeamId } from '../../shared/crew.ts';
import { AWARD_TITLES } from '../../shared/types.ts';
import { LAUNCH_CARD_ID, ruleCardsFor } from '../../shared/rules.ts';
import type { RuleCard } from '../../shared/rules.ts';
import type {
  ActiveAnnouncement,
  Announcement,
  Award,
  CaptainOrderInfo,
  KingInfo,
  PendingDecree,
  PlayerOrder,
  ShotOutcome,
  TeamRef,
  TeamStanding,
  TeamsInfo,
  GameEvent,
  GameEventType,
  GameStatus,
  LeaderboardEntry,
  PlayerPunishment,
  PlayerSabotage,
  PlayerVoyage,
  PodiumInfo,
  PodiumStage,
  PunishmentInfo,
  Quiz,
  RevealInfo,
  RulesInfo,
  SabotageHit,
  SabotageLastShot,
  SabotageShot,
} from '../../shared/types.ts';
import type { AnswerRow, Db, GameRow, PlayerRow } from '../db.ts';
import { ApiException, badRequest, conflict, notFound } from '../errors.ts';
import { randomId, randomToken } from '../ids.ts';
import { computeAwards, computeUnderdogs, rankPlayers, scoreAnswer, scoreOrderAnswer, streakInfo } from '../scoring.ts';
import { correctDisplayOrder, countCorrectPositions, isPermutation, orderShuffle } from '../../shared/order.ts';
import type { AwardPlayerStats, RankEntry } from '../scoring.ts';
import { BotController } from '../bots.ts';
import type { BotSettings } from '../bots.ts';
import type { Clock } from './clock.ts';
import { allowedActions, isActionAllowed, nextStep, whyNotAllowed } from './stateMachine.ts';
import { chargesAfterAnswer, defaultTarget, pickEffect, rollChest, sabotageQuestionIndex, shotOutcome, shuffleOrder } from '../sabotage.ts';
import { assignTeams, decideMode, smallestTeam, teamCountFor, teamScores } from '../teams.ts';
import { isAffectedByOrder, isOrderRound, krakenLimitMs, pickChooser, pickOrderOptions } from '../orders.ts';
import { isPunishmentRound, pickPunished, pickTask, tallyVotes } from '../punishment.ts';
import { casinoSpinEarned, pickCasinoOutcome, wheelSegmentFor } from '../casino.ts';
import { canTwistAfter, isBottomHalf, pickSome, pickTwist, reverseHelmFullPoints, rollTwist, twistBonus } from '../twists.ts';
import { CASINO_SPIN_ANIM_MS, casinoText, TWIST_DEFS, twistText } from '../../shared/dynamics.ts';
import type { CasinoOutcome, TwistType } from '../../shared/schemas.ts';
import type { CasinoInfo, PlayerCasino, SabotageTarget, TwistInfo } from '../../shared/types.ts';

export interface GameDeps {
  db: Db;
  clock: Clock;
  rng: () => number;
}

export interface GamePlayer {
  id: string;
  token: string;
  name: string;
  emoji: string;
  color: string;
  isBot: boolean;
  joinedAt: number;
  joinedSeq: number;
  /** Počet otevřených socketů hráče (presence). */
  sockets: number;
  bot: BotSettings | null;
  /** IP adresa, ze které se hráč připojil (jen v paměti, pro strop hráčů na IP). */
  ip?: string | null;
  /** Kdy o hráči server naposledy věděl (socket, REST s jeho tokenem, join). Jen v paměti; po obnově = čas startu. */
  lastSeenAt?: number;
  /** Měl hráč někdy socket? Hráči jen přes REST (agenti) se pak při „všichni odpověděli“ nepovažují za odpojené. */
  everConnected?: boolean;
}

export interface PlayerStats {
  points: number;
  correctCount: number;
  totalCorrectTimeMs: number;
  streak: number;
  bestStreak: number;
  underdogPoints: number;
  lastPoints: number;
  /** Pořadí po každé uzavřené otázce (klíč = index otázky). */
  rankHistory: Record<string, number>;
  /** Náboje na sabotáž. */
  sabotageCharges: number;
  /** Body mimo otázky (bonus za splněný trest). */
  bonusPoints: number;
  /** Vystřelené dělové koule (Kanonýr). */
  shotsFired: number;
  /** Schytané zásahy (Terč). */
  hitsTaken: number;
  /** Nejrychlejší správná odpověď v ms (null = zatím žádná). */
  fastestCorrectMs: number | null;
  /** Aktuální a nejdelší série špatných odpovědí (Smolař); neodpovězená otázku sérii nemění. */
  wrongStreak: number;
  worstWrongStreak: number;
  /** Power-up proti dělovým koulím (štít / zrcadlo), nejvýš jeden. */
  powerup: PowerupType | null;
  /** Čekající roztočení kola štěstí (za sérii casinoEveryStreak). */
  casinoSpins: number;
  /** Výhra z kola „×2 příští otázka“: index otázky, na kterou platí (null = nic). */
  casinoDoubleFor: number | null;
}

/** Vyhodnocení jednoho hráče za jednu otázku (ukládá se do tabulky answers). */
export interface AnswerRecord {
  questionIndex: number;
  playerId: string;
  answered: boolean;
  answerIndex: number | null;
  timeMs: number | null;
  correct: boolean;
  points: number;
  speedPoints: number;
  underdogPoints: number;
  underdogMultiplier: number;
  streakBonus: number;
  streakAfter: number;
  streakName: string | null;
  streakBroken: boolean;
  /** Body z kapitánského rozkazu (dvojnásobné body, bonanza); jsou už v `points`. */
  orderBonus?: number;
  /** Power-up z truhly s pokladem za tuhle odpověď. */
  powerupFound?: PowerupType | null;
  /** Za tuhle odpověď přibyl náboj na sabotáž. */
  sabotageChargeGained?: boolean;
  /** Jen u order: odeslané pořadí (indexy zobrazených položek, viz `Game.orderDisplay`). */
  answerOrder?: number[] | null;
  /** Jen u order: kolik položek bylo na správném místě. */
  correctPositions?: number | null;
  /** Jen u order: částečné body (ne přesné pořadí). */
  partial?: boolean;
  /** Body navíc / méně ze zvratu (Zlatý déšť, Mapa pokladu, Vzpoura…). */
  twistBonus?: number;
  /** Body navíc z výhry kola štěstí „×2 příští otázka“. */
  casinoBonus?: number;
  /** Za tuhle odpověď přibylo roztočení kola štěstí. */
  casinoSpinEarned?: boolean;
}

/** Výstřel včetně neveřejné části (pořadí tlačítek pro shuffle vidí jen cíl). */
export interface ShotRecord extends SabotageShot {
  order: number[] | null;
}

/** Probíhající trest pro posledního. */
export interface PunishmentRun {
  id: string;
  afterQuestionIndex: number;
  playerId: string;
  /** Jméno a avatar v době losu (kdyby hráč mezitím odešel). */
  player: { name: string; emoji: string; color: string };
  taskIndex: number;
  task: string;
  phase: 'reading' | 'voting' | 'result';
  votes: Record<string, PunishmentVote>;
  passed: boolean | null;
  bonus: number;
  rerolls: number;
}

/** Kapitánský rozkaz (rozhodnutí 104): výběr ve scoreboardu, platnost na otázku `forQuestionIndex`. */
export interface OrderRun {
  id: string;
  forQuestionIndex: number;
  source: 'leader' | 'king';
  chooserId: string | null;
  chooser: { name: string; emoji: string; color: string };
  chooserTeam: TeamId | null;
  phase: 'choosing' | 'chosen';
  options: OrderType[];
  choice: OrderType | null;
  chosenBy: 'player' | 'random' | 'admin' | null;
  endsAt: number | null;
  bonanzaWinner: { playerId: string; name: string } | null;
}

/** Kolo štěstí (rozhodnutí „Dynamika“): fáze uvnitř scoreboardu. */
export interface CasinoRun {
  id: string;
  playerId: string;
  player: { name: string; emoji: string; color: string };
  phase: 'waiting' | 'result';
  outcome: CasinoOutcome | null;
  segment: number | null;
  spunBy: 'player' | 'auto' | 'admin' | null;
  spunAt: number | null;
  pointsDelta: number;
}

/** Zvrat „Bouře na obzoru!“: oznámení ve scoreboardu, platnost na otázku `forQuestionIndex`. */
export interface TwistRun {
  id: string;
  type: TwistType;
  forQuestionIndex: number;
  phase: 'announce' | 'active';
  lucky: Array<{ playerId: string; name: string; emoji: string }>;
  ghost: { playerId: string; name: string; emoji: string } | null;
}

/** Vítěz na konci hry a jeho výnos pro příští hru (rozhodnutí 104). */
export interface KingRun {
  playerId: string;
  options: OrderType[];
  decree: OrderType | null;
}

export interface PendingAnswer {
  /** Index odpovědi (choice / truefalse); u order null. */
  answerIndex: number | null;
  timeMs: number;
  /** Jen u order: odeslané pořadí (indexy zobrazených položek). */
  order?: number[];
}

interface Snapshot {
  v: 1;
  quiz: Quiz;
  config: GameConfig;
  status: GameStatus;
  paused: boolean;
  locked: boolean;
  questionIndex: number;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
  pausedRemainingMs: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  nextJoinSeq: number;
  /** Tokeny vyhozených hráčů (aby `GET /me` mohl vrátit PLAYER_KICKED). */
  kickedTokens?: string[];
  /** Tokeny nahrazené při návratu hráče jinde (aby `GET /me` mohl vrátit PLAYER_REPLACED). */
  replacedTokens?: string[];
  /** Poslední použité seq událostí (po obnově se pokračuje s rezervou). */
  seq?: number;
  stats: Record<string, PlayerStats>;
  prevRanks: Record<string, number>;
  underdogs: Record<string, number>;
  teamVotes?: Record<string, TeamChoice>;
  teamPlay?: TeamChoice | null;
  teamNote?: string | null;
  teamOf?: Record<string, TeamId>;
  activeTeams?: TeamId[];
  order?: OrderRun | null;
  orderDoneAfter?: number;
  king?: KingRun | null;
  inheritedDecree?: PendingDecree | null;
  /** Tajná sůl pro zamíchání order otázek (klienti ji nikdy nevidí). */
  orderSalt?: string;
  reveal: RevealInfo | null;
  sabotageShots?: ShotRecord[];
  punishment?: PunishmentRun | null;
  punishmentDoneAfter?: number;
  usedPunishmentTasks?: number[];
  rulesIndex?: number;
  podiumStage?: PodiumStage;
  casino?: CasinoRun | null;
  twist?: TwistRun | null;
  twistCheckedAfter?: number;
  lastTwistAfter?: number;
}

const EVENT_BUFFER_SIZE = 2000;
const SEQ_RESTORE_GAP = 10_000;
/** Klíč v tabulce settings: výnos Krále moří čekající na příští hru. */
export const DECREE_SETTING = 'kingDecree';
const MAX_ANNOUNCE_QUEUE = 20;
const DEFAULT_ANNOUNCE_SEC = 6;
/** Hlášení, kterému zbývá méně, se po přerušení otázkou už nevrací. */
const MIN_RESUME_ANNOUNCE_SEC = 1.5;

type EventListener = (event: GameEvent) => void;

/** Kdy smí hráči posílat emoji reakce na plátno (ne při otázce — rozptylovalo by to). */
const REACTION_STATUSES: ReadonlySet<GameStatus> = new Set(['lobby', 'rules', 'podium', 'finished']);

export class Game {
  readonly id: string;
  readonly code: string;
  readonly quiz: Quiz;
  config: GameConfig;
  readonly createdAt: number;
  startedAt: number | null = null;
  finishedAt: number | null = null;

  status: GameStatus = 'lobby';
  paused = false;
  locked = false;
  questionIndex = -1;
  phaseStartedAt: number | null = null;
  /** Id běhu aktuální otázky: nové při každém spuštění otázky (i při opakování po restartu serveru), pauza ho nemění. */
  questionRunId: string | null = null;
  phaseEndsAt: number | null = null;
  pausedRemainingMs: number | null = null;
  private pausedAt: number | null = null;

  readonly players = new Map<string, GamePlayer>();
  readonly stats = new Map<string, PlayerStats>();
  /** Odpovědi na právě běžící otázku (před vyhodnocením). */
  readonly pending = new Map<string, PendingAnswer>();
  /** Tajná sůl pro deterministické zamíchání order otázek (hra + sůl + otázka); neposílá se klientům. */
  orderSalt: string = randomId(12);
  /** Vyhodnocené otázky: index otázky → hráč → záznam. */
  readonly records = new Map<number, Map<string, AnswerRecord>>();
  prevRanks = new Map<string, number>();
  underdogs = new Map<string, number>();
  reveal: RevealInfo | null = null;

  // sabotáže a trest
  sabotageShots: ShotRecord[] = [];
  punishment: PunishmentRun | null = null;
  /** Index otázky, po které už trest proběhl (nebo byl přeskočen). */
  private punishmentDoneAfter = -1;
  private usedPunishmentTasks: number[] = [];

  // pravidla plavby a konec hry
  /** Ve stavu `rules` index aktuální karty. */
  rulesIndex = 0;
  /** Ve stavu `podium` fáze vyhlašování (stupně → tabulka → ocenění). */
  podiumStage: PodiumStage = 'stands';

  // posádky (rozhodnutí 103)
  /** Hlasy lidí v lobby: posádky / každý sám. */
  readonly teamVotes = new Map<string, TeamChoice>();
  /** Jak se hraje: null = ještě nerozhodnuto (lobby). */
  teamPlay: TeamChoice | null = null;
  teamNote: string | null = null;
  readonly teamOf = new Map<string, TeamId>();
  activeTeams: TeamId[] = [];

  // kapitánský rozkaz a královský výnos (rozhodnutí 104)
  order: OrderRun | null = null;
  private orderDoneAfter = -1;
  king: KingRun | null = null;
  /** Výnos minulého Krále moří, který platí na 1. otázku téhle hry. */
  inheritedDecree: PendingDecree | null = null;

  // kolo štěstí a zvraty (rozhodnutí „Dynamika“)
  casino: CasinoRun | null = null;
  twist: TwistRun | null = null;
  /** Po které otázce se už o zvratu losovalo (los jen jednou za scoreboard). */
  private twistCheckedAfter = -1;
  /** Po které otázce byl poslední zvrat (odstup `twistEvery`). */
  private lastTwistAfter = -1;

  readonly bots: BotController;
  private readonly deps: GameDeps;
  private nextJoinSeq = 1;
  /** Tokeny hráčů vyhozených Kapitánem (nikdy se znovu nepoužijí). */
  private readonly kickedTokens = new Set<string>();
  /** Tokeny nahrazené návratem hráče na jiném zařízení (rozhodnutí „Znovupřipojení“). */
  private readonly replacedTokens = new Set<string>();
  /** Jednorázové odkazy pro návrat od Kapitána: ticket → hráč a platnost (jen v paměti). */
  private readonly rejoinTickets = new Map<string, { playerId: string; expiresAt: number }>();
  private phaseTimer: unknown = null;
  private dirtyRecords: AnswerRecord[] = [];

  // hlášení
  private announceQueue: Announcement[] = [];
  activeAnnouncement: ActiveAnnouncement | null = null;
  private announceTimer: unknown = null;

  // události
  private seq = 0;
  private readonly events: GameEvent[] = [];
  private readonly eventListeners = new Set<EventListener>();
  private readonly changeListeners = new Set<() => void>();

  private disposed = false;

  /** Návrat odpojeného hráče jen podle jména (nastavuje GameManager podle REJOIN_BY_NAME). */
  rejoinByName = false;

  constructor(deps: GameDeps, init: { id: string; code: string; quiz: Quiz; config: GameConfig; createdAt: number }) {
    this.deps = deps;
    this.id = init.id;
    this.code = init.code;
    this.quiz = init.quiz;
    this.config = init.config;
    this.createdAt = init.createdAt;
    this.bots = new BotController(this, deps.clock, deps.rng);
  }

  // ===========================================================================
  // Vytvoření a obnova
  // ===========================================================================

  static create(deps: GameDeps, args: { id: string; code: string; quiz: Quiz; configOverride?: GameConfigOverride; decree?: PendingDecree | null }): Game {
    const quizSnapshot = structuredClone(args.quiz);
    const config = mergeConfig(quizSnapshot.config, args.configOverride);
    const game = new Game(deps, { id: args.id, code: args.code, quiz: quizSnapshot, config, createdAt: deps.clock.now() });
    game.inheritedDecree = args.decree ?? null;
    game.persist();
    return game;
  }

  static restore(deps: GameDeps, row: GameRow, playerRows: PlayerRow[], answerRows: AnswerRow[]): Game {
    const snap = JSON.parse(row.snapshot) as Snapshot;
    // Starší snapshoty nemají nové klíče konfigurace → doplní se výchozí hodnoty.
    const game = new Game(deps, { id: row.id, code: row.code, quiz: snap.quiz, config: mergeConfig(snap.config), createdAt: row.created_at });
    const now = deps.clock.now();
    game.status = snap.status;
    game.paused = snap.paused;
    game.locked = snap.locked;
    game.questionIndex = snap.questionIndex;
    game.phaseStartedAt = snap.phaseStartedAt;
    game.phaseEndsAt = snap.phaseEndsAt;
    game.pausedRemainingMs = snap.pausedRemainingMs;
    game.startedAt = snap.startedAt;
    game.finishedAt = snap.finishedAt;
    game.nextJoinSeq = snap.nextJoinSeq;
    for (const t of snap.kickedTokens ?? []) game.kickedTokens.add(t);
    for (const t of snap.replacedTokens ?? []) game.replacedTokens.add(t);
    // Události po posledním snapshotu se neukládají → rezerva, ať seq nikdy neklesne pod hodnotu viděnou klienty.
    game.seq = (snap.seq ?? 0) + SEQ_RESTORE_GAP;
    game.reveal = snap.reveal;
    game.prevRanks = new Map(Object.entries(snap.prevRanks));
    game.underdogs = new Map(Object.entries(snap.underdogs));
    game.sabotageShots = snap.sabotageShots ?? [];
    game.punishment = snap.punishment ?? null;
    game.punishmentDoneAfter = snap.punishmentDoneAfter ?? -1;
    game.usedPunishmentTasks = snap.usedPunishmentTasks ?? [];
    game.rulesIndex = snap.rulesIndex ?? 0;
    game.podiumStage = snap.podiumStage ?? 'stands';
    for (const [id, v] of Object.entries(snap.teamVotes ?? {})) game.teamVotes.set(id, v);
    game.teamPlay = snap.teamPlay ?? null;
    game.teamNote = snap.teamNote ?? null;
    for (const [id, t] of Object.entries(snap.teamOf ?? {})) game.teamOf.set(id, t);
    game.activeTeams = snap.activeTeams ?? [];
    game.order = snap.order ?? null;
    game.orderDoneAfter = snap.orderDoneAfter ?? -1;
    game.king = snap.king ?? null;
    game.inheritedDecree = snap.inheritedDecree ?? null;
    if (snap.orderSalt) game.orderSalt = snap.orderSalt;
    game.casino = snap.casino ?? null;
    game.twist = snap.twist ?? null;
    game.twistCheckedAfter = snap.twistCheckedAfter ?? -1;
    game.lastTwistAfter = snap.lastTwistAfter ?? -1;

    for (const r of playerRows) {
      game.players.set(r.id, {
        id: r.id,
        token: r.token,
        name: r.name,
        emoji: r.emoji,
        color: r.color,
        isBot: r.is_bot === 1,
        joinedAt: r.joined_at,
        joinedSeq: r.joined_seq,
        sockets: 0,
        bot: r.extra ? (JSON.parse(r.extra) as BotSettings) : null,
        lastSeenAt: deps.clock.now(),
        everConnected: false,
      });
      // Starší snapshoty nemají nová pole statistik → doplní se výchozí hodnoty.
      game.stats.set(r.id, { ...emptyStats(), ...(snap.stats[r.id] ?? {}) });
    }
    for (const a of answerRows) {
      if (!game.players.has(a.player_id) || !a.data) continue;
      const rec = JSON.parse(a.data) as AnswerRecord;
      let byPlayer = game.records.get(rec.questionIndex);
      if (!byPlayer) game.records.set(rec.questionIndex, (byPlayer = new Map()));
      byPlayer.set(rec.playerId, rec);
    }

    if (game.status === 'question_intro' || game.status === 'answering') {
      // Rozjetá otázka se pustí znovu od začátku (kap. 3): odpovědi k ní se zahodí.
      deps.db.deleteAnswersForQuestion(game.id, game.questionIndex);
      game.records.delete(game.questionIndex);
      game.status = 'question_intro';
      game.questionRunId = `r_${randomId(4)}`;
      const introMs = game.config.introSec * 1000;
      game.phaseStartedAt = now;
      game.phaseEndsAt = now + introMs;
      game.pausedRemainingMs = introMs;
    }
    let restartVote = false;
    if (game.status === 'punishment') {
      if (!game.punishment) {
        game.status = 'scoreboard';
        game.phaseStartedAt = now;
        game.phaseEndsAt = null;
      } else if (game.punishment.phase === 'reading') {
        // Čtení úkolu se po restartu pustí znovu celé.
        const readMs = game.config.punishmentReadSec * 1000;
        game.phaseStartedAt = now;
        game.phaseEndsAt = now + readMs;
        game.pausedRemainingMs = readMs;
      } else if (game.punishment.phase === 'voting') {
        // Rozjeté hlasování se pustí znovu od začátku (stejně jako otázka): hlasy se po restartu neukládají.
        game.punishment.votes = {};
        const voteMs = game.config.punishmentVoteSec * 1000;
        game.phaseStartedAt = now;
        game.phaseEndsAt = now + voteMs;
        game.pausedRemainingMs = voteMs;
        restartVote = true;
      }
    }
    if (game.teamPlay === 'teams') {
      // Hráč připojený těsně před pádem serveru (snapshot bez jeho posádky) se doplní do nejmenší.
      for (const p of game.players.values()) if (!game.teamOf.has(p.id)) game.joinSmallestTeam(p.id);
    }
    if (game.status === 'scoreboard' && game.order?.phase === 'choosing') {
      // Rozjetý výběr rozkazu se pustí znovu s plným odpočtem.
      const ms = game.config.orderChoiceSec * 1000;
      game.order.endsAt = now + ms;
      game.phaseStartedAt = now;
      game.phaseEndsAt = now + ms;
      game.pausedRemainingMs = ms;
    }
    if (game.status === 'scoreboard' && game.casino?.phase === 'waiting') {
      // Rozjeté čekání na roztočení se pustí znovu s plným odpočtem.
      const ms = game.config.casinoAutoSpinSec * 1000;
      game.phaseStartedAt = now;
      game.phaseEndsAt = now + ms;
      game.pausedRemainingMs = ms;
    }
    if (game.paused) {
      game.pausedAt = now;
      game.clearTimer();
    } else {
      game.armTimer();
      if (restartVote) game.bots.onPunishmentVoting();
      if (game.status === 'scoreboard' && game.order?.phase === 'choosing') game.bots.onOrderChoosing();
    }
    game.persist();
    return game;
  }

  /** Ukončí časovače (smazání hry, vypnutí serveru). */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.bots.stop();
    if (this.announceTimer !== null) this.deps.clock.clearTimeout(this.announceTimer);
    this.announceTimer = null;
    this.eventListeners.clear();
    this.changeListeners.clear();
  }

  // ===========================================================================
  // Odběr změn
  // ===========================================================================

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  get eventSeq(): number {
    return this.seq;
  }

  /** Události novější než `afterSeq` (z ring bufferu). */
  eventsAfter(afterSeq: number): GameEvent[] {
    return this.events.filter((e) => e.seq > afterSeq);
  }

  private emit(type: GameEventType, data: Record<string, unknown>): void {
    const event: GameEvent = { seq: ++this.seq, type, data, at: this.deps.clock.now() };
    this.events.push(event);
    if (this.events.length > EVENT_BUFFER_SIZE) this.events.splice(0, this.events.length - EVENT_BUFFER_SIZE);
    for (const l of this.eventListeners) l(event);
  }

  /**
   * Otisk „strukturálního“ stavu: změna fáze, otázky, pauzy, zámku nebo hlášení se klientům posílá hned,
   * zatímco průběžné změny (počítadlo odpovědí, příchody hráčů) smí realtime slučovat.
   */
  get transitionKey(): string {
    const p = this.punishment;
    const o = this.order;
    return `${this.status}|${this.questionIndex}|${this.paused ? 1 : 0}|${this.locked ? 1 : 0}|${this.activeAnnouncement?.id ?? ''}|${p ? `${p.phase}:${p.rerolls}` : ''}|${this.sabotageShots.length}|${o ? `${o.id}:${o.phase}` : ''}|${this.teamPlay ?? ''}:${this.activeTeams.length}|${this.king?.decree ?? ''}`;
  }

  /** Oznámí, že se změnil pozorovatelný stav (realtime pošle nový snapshot). */
  touch(): void {
    if (this.disposed) return;
    for (const l of this.changeListeners) l();
  }

  // ===========================================================================
  // Dotazy
  // ===========================================================================

  get now(): number {
    return this.deps.clock.now();
  }

  get playerCount(): number {
    return this.players.size;
  }

  get answeredCount(): number {
    return this.pending.size;
  }

  get allowedActions(): GameAction[] {
    return allowedActions({ status: this.status, paused: this.paused, locked: this.locked, playerCount: this.players.size, rulesEnabled: this.config.rulesEnabled });
  }

  /** Aktuální otázka (v lobby a po skončení null). */
  currentQuestion(): Question | null {
    if (this.status === 'lobby' || this.status === 'rules' || this.status === 'podium' || this.status === 'finished') return null;
    return this.quiz.questions[this.questionIndex] ?? null;
  }

  /** Otázka podle indexu (bez ohledu na stav). */
  questionAt(index: number): Question | null {
    return this.quiz.questions[index] ?? null;
  }

  timeLimitMs(q: Question): number {
    const base = resolveTimeLimitSec(q, this.quiz.defaults, this.config.orderDefaultTimeSec) * 1000;
    // Zvrat „Bleskové kolo“: kratší čas na otázku, pro kterou platí.
    const t = this.twist;
    if (t?.type === 'lightning' && this.quiz.questions[t.forQuestionIndex] === q) return Math.min(base, this.config.twistLightningSec * 1000);
    return base;
  }

  /**
   * Order otázka: pořadí položek, jak ho vidí hráči (`display[i]` = index položky ve správném pořadí).
   * Stejné pro všechny hráče, deterministické (hra + tajná sůl + otázka), nikdy shodné se správným pořadím.
   */
  orderDisplay(q: Question): number[] {
    if (q.type !== 'order') return [];
    return orderShuffle(q.items.length, `${this.id}:${this.orderSalt}:${q.id}`);
  }

  /** Zbývající čas fáze v ms (při pauze zmrazený), null = fáze bez limitu. */
  remainingMs(): number | null {
    if (this.paused) return this.pausedRemainingMs;
    if (this.phaseEndsAt === null) return null;
    return Math.max(0, this.phaseEndsAt - this.deps.clock.now());
  }

  playerByToken(token: string): GamePlayer | undefined {
    for (const p of this.players.values()) if (p.token === token) return p;
    return undefined;
  }

  getPlayer(id: string): GamePlayer {
    const p = this.players.get(id);
    if (!p) throw notFound('PLAYER_NOT_FOUND', 'Hráč ve hře není.');
    return p;
  }

  statsOf(id: string): PlayerStats {
    return this.stats.get(id) ?? emptyStats();
  }

  recordFor(questionIndex: number, playerId: string): AnswerRecord | undefined {
    return this.records.get(questionIndex)?.get(playerId);
  }

  private rankEntries(): RankEntry[] {
    return [...this.players.values()]
      .sort((a, b) => a.joinedSeq - b.joinedSeq)
      .map((p) => {
        const s = this.statsOf(p.id);
        return { id: p.id, points: s.points, correctCount: s.correctCount, totalCorrectTimeMs: s.totalCorrectTimeMs };
      });
  }

  /** Průběžné pořadí všech hráčů. */
  leaderboard(): LeaderboardEntry[] {
    return rankPlayers(this.rankEntries()).map((e) => {
      const p = this.players.get(e.id) as GamePlayer;
      const s = this.statsOf(e.id);
      const previousRank = this.prevRanks.get(e.id) ?? null;
      return {
        playerId: e.id,
        name: p.name,
        emoji: p.emoji,
        color: p.color,
        isBot: p.isBot,
        rank: e.rank,
        points: s.points,
        previousRank,
        rankChange: previousRank === null ? 0 : previousRank - e.rank,
        streak: s.streak,
        bestStreak: s.bestStreak,
        correctCount: s.correctCount,
        lastPoints: s.lastPoints,
        underdogPoints: s.underdogPoints,
        teamId: this.teamOf.get(e.id) ?? null,
      };
    });
  }

  // ===========================================================================
  // Hráči
  // ===========================================================================

  private takenNames(exceptId?: string): Set<string> {
    const taken = new Set<string>();
    for (const p of this.players.values()) if (p.id !== exceptId) taken.add(nameKey(p.name));
    return taken;
  }

  private resolveProfile(
    input: { name?: string | undefined; emoji?: string | undefined; color?: string | undefined },
    opts: { exceptId?: string; current?: { name: string; emoji: string; color: string } },
  ): { name: string; emoji: string; color: string } {
    const rng = this.deps.rng;
    const taken = this.takenNames(opts.exceptId);

    let name: string;
    if (input.name !== undefined && input.name.trim() !== '') {
      name = sanitizeName(input.name);
      if (!isValidNameLength(name)) throw badRequest('INVALID_NAME', 'Jméno musí mít 2 až 16 znaků.');
      if (!hasEnoughVisibleChars(name)) throw badRequest('INVALID_NAME', 'Jméno musí obsahovat aspoň 2 viditelná písmena, číslice nebo emoji.');
      if (taken.has(nameKey(name))) {
        throw conflict('NAME_TAKEN', `Jméno „${name}“ už ve hře někdo má.`, { suggestion: suggestName(name, taken) });
      }
    } else if (opts.current) {
      name = opts.current.name;
    } else {
      name = randomName(rng);
      if (taken.has(nameKey(name))) name = suggestName(name, taken);
    }

    let emoji: string;
    if (input.emoji !== undefined) {
      if (!isValidEmoji(input.emoji)) throw badRequest('INVALID_EMOJI', 'Ikonka není ze sady avatarů.');
      emoji = input.emoji;
    } else {
      emoji = opts.current?.emoji ?? pick(AVATAR_EMOJIS, rng);
    }

    let color: string;
    if (input.color !== undefined) {
      const normalized = normalizeColor(input.color);
      if (!normalized) throw badRequest('INVALID_COLOR', 'Barva není z palety hráčů.');
      color = normalized;
    } else {
      color = opts.current?.color ?? pick(PLAYER_COLORS, rng);
    }
    return { name, emoji, color };
  }

  /**
   * Přidá hráče. Lidé neprojdou do zamčené hry; boti (a správce) ano (`force`).
   */
  addPlayer(
    input: { name?: string | undefined; emoji?: string | undefined; color?: string | undefined },
    opts: { isBot?: boolean; bot?: BotSettings; force?: boolean; ip?: string } = {},
  ): GamePlayer {
    if (this.status === 'finished') throw conflict('GAME_FINISHED', 'Hra už skončila.');
    if (this.locked && !opts.force) throw new ApiException(403, 'GAME_LOCKED', 'Hra je zamčená, nové hráče už nepouští.');
    if (this.players.size >= this.config.maxPlayers) throw new ApiException(403, 'GAME_FULL', 'Hra je plná.');
    const profile = this.resolveProfile(input, {});
    const player: GamePlayer = {
      id: `p_${randomId(4)}`,
      token: randomToken(),
      ...profile,
      isBot: opts.isBot ?? false,
      joinedAt: this.now,
      joinedSeq: this.nextJoinSeq++,
      sockets: 0,
      bot: opts.bot ?? null,
      ip: opts.ip ?? null,
      lastSeenAt: this.now,
      everConnected: false,
    };
    this.players.set(player.id, player);
    this.stats.set(player.id, emptyStats());
    if (this.teamPlay === 'teams') this.joinSmallestTeam(player.id);
    this.deps.db.insertPlayer({
      id: player.id,
      game_id: this.id,
      token: player.token,
      name: player.name,
      emoji: player.emoji,
      color: player.color,
      is_bot: player.isBot ? 1 : 0,
      joined_at: player.joinedAt,
      joined_seq: player.joinedSeq,
      extra: player.bot ? JSON.stringify(player.bot) : null,
    });
    this.emit('player_joined', { playerId: player.id, name: player.name, emoji: player.emoji, color: player.color, isBot: player.isBot, playerCount: this.players.size });
    this.touch();
    if (player.isBot) this.bots.onBotAdded(player);
    return player;
  }

  updatePlayer(id: string, patch: { name?: string | undefined; emoji?: string | undefined; color?: string | undefined }): GamePlayer {
    const player = this.getPlayer(id);
    const profile = this.resolveProfile(patch, { exceptId: id, current: player });
    player.name = profile.name;
    player.emoji = profile.emoji;
    player.color = profile.color;
    this.deps.db.updatePlayerProfile(id, profile.name, profile.emoji, profile.color);
    this.touch();
    return player;
  }

  /** Kolik lidských hráčů se připojilo z dané IP (strop hráčů na IP). */
  countPlayersFromIp(ip: string): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot && p.ip === ip) n++;
    return n;
  }

  /** Byl token vyhozen Kapitánem? (Pro `PLAYER_KICKED` místo obecného 401.) */
  isKickedToken(token: string): boolean {
    return this.kickedTokens.has(token);
  }

  /** `kicked: true` = vyhození Kapitánem: hráč o tom dostane zprávu (socket `kicked`, `GET /me` → PLAYER_KICKED). */
  removePlayer(id: string, opts: { kicked?: boolean } = {}): void {
    const player = this.getPlayer(id);
    this.players.delete(id);
    this.stats.delete(id);
    this.pending.delete(id);
    this.prevRanks.delete(id);
    this.underdogs.delete(id);
    this.teamOf.delete(id);
    this.teamVotes.delete(id);
    for (const byPlayer of this.records.values()) byPlayer.delete(id);
    this.dirtyRecords = this.dirtyRecords.filter((r) => r.playerId !== id);
    this.deps.db.deletePlayer(this.id, id);
    if (opts.kicked) this.kickedTokens.add(player.token);
    this.emit('player_left', { playerId: id, name: player.name, isBot: player.isBot, playerCount: this.players.size, ...(opts.kicked ? { kicked: true } : {}) });
    this.touch();
    if (this.status === 'answering' && !this.paused) this.checkAllAnswered();
    if (this.status === 'punishment' && this.punishment) this.onPunishmentPlayerLeft(id);
  }

  /** Hromadné vyhození (neznámá id se přeskočí). Vrací počet skutečně vyhozených. */
  kickPlayers(ids: readonly string[]): number {
    let removed = 0;
    for (const id of new Set(ids)) {
      if (!this.players.has(id)) continue;
      this.removePlayer(id, { kicked: true });
      removed++;
    }
    if (removed > 0) this.persist();
    return removed;
  }

  removeBots(count?: number): number {
    const bots = [...this.players.values()].filter((p) => p.isBot).sort((a, b) => b.joinedSeq - a.joinedSeq);
    const toRemove = count === undefined ? bots : bots.slice(0, count);
    for (const b of toRemove) this.removePlayer(b.id);
    return toRemove.length;
  }

  setConnected(id: string, delta: 1 | -1): void {
    const p = this.players.get(id);
    if (!p) return;
    const was = p.sockets > 0;
    p.sockets = Math.max(0, p.sockets + delta);
    p.lastSeenAt = this.now;
    if (delta > 0) p.everConnected = true;
    if (was !== p.sockets > 0) this.touch();
  }

  // ---------------------------------------------------------------------------
  // Přítomnost a návrat hráče (rozhodnutí „Znovupřipojení“, konstanty PRESENCE v shared/config.ts)
  // ---------------------------------------------------------------------------

  /** Hráč se ozval přes REST (agent, mobil bez socketu) → je „viděný“. */
  markSeen(id: string): void {
    const p = this.players.get(id);
    if (p) p.lastSeenAt = this.now;
  }

  /** Jak dlouho je hráč bez spojení (0 = připojený nebo bot). */
  offlineForMs(p: GamePlayer): number {
    if (p.isBot || p.sockets > 0) return 0;
    return Math.max(0, this.now - (p.lastSeenAt ?? p.joinedAt));
  }

  /** Odpojený hráč (mobil zhasnul, spadla Wi-Fi): na něj se při „všichni odpověděli“ nečeká. Agenti jen přes REST se nepočítají. */
  isAway(p: GamePlayer): boolean {
    return !!p.everConnected && this.offlineForMs(p) >= PRESENCE.awayAfterMs;
  }

  /** Volné jméno podobné `name` (návrh při kolizi). */
  suggestFreeName(name: string): string {
    return suggestName(sanitizeName(name), this.takenNames());
  }

  playerByName(name: string): GamePlayer | undefined {
    const key = nameKey(sanitizeName(name));
    for (const p of this.players.values()) if (nameKey(p.name) === key) return p;
    return undefined;
  }

  /**
   * Jde hráče převzít jen podle jména? Jen když to server povoluje (`rejoinByName`, výchozí jen v LAN), jen člověk,
   * bez živého socketu a aspoň `reclaimAfterMs` bez známek života.
   */
  canReclaim(p: GamePlayer): boolean {
    return this.rejoinByName && !p.isBot && p.sockets === 0 && this.offlineForMs(p) >= PRESENCE.reclaimAfterMs;
  }

  isReplacedToken(token: string): boolean {
    return this.replacedTokens.has(token);
  }

  /**
   * Návrat hráče bez jeho tokenu: vydá nový token, starý zneplatní (`PLAYER_REPLACED`), body a série zůstanou.
   * Případné staré sockety odpojí realtime podle události `player_rejoined`.
   */
  reissueToken(id: string, opts: { ip?: string; via: 'name' | 'link' }): GamePlayer {
    const p = this.getPlayer(id);
    if (p.isBot) throw badRequest('PLAYER_IS_BOT', 'Bot se vracet nemusí.');
    this.replacedTokens.add(p.token);
    p.token = randomToken();
    if (opts.ip !== undefined) p.ip = opts.ip;
    p.lastSeenAt = this.now;
    this.deps.db.updatePlayerToken(p.id, p.token);
    this.emit('player_rejoined', { playerId: p.id, name: p.name, via: opts.via });
    this.persist();
    this.touch();
    return p;
  }

  /** Jednorázový odkaz pro návrat (Kapitán). Platí `rejoinLinkTtlMs`, nový odkaz ruší předchozí téhož hráče. */
  createRejoinTicket(id: string): { ticket: string; expiresAt: number } {
    const p = this.getPlayer(id);
    if (p.isBot) throw badRequest('PLAYER_IS_BOT', 'Bot se vracet nemusí.');
    for (const [t, v] of this.rejoinTickets) if (v.playerId === id || v.expiresAt <= this.now) this.rejoinTickets.delete(t);
    const ticket = randomToken(9);
    const expiresAt = this.now + PRESENCE.rejoinLinkTtlMs;
    this.rejoinTickets.set(ticket, { playerId: id, expiresAt });
    return { ticket, expiresAt };
  }

  /** Uplatní odkaz od Kapitána (jednorázově) → hráč s novým tokenem. */
  redeemRejoinTicket(ticket: string, ip?: string): GamePlayer {
    const entry = this.rejoinTickets.get(ticket);
    this.rejoinTickets.delete(ticket);
    if (!entry || entry.expiresAt <= this.now || !this.players.has(entry.playerId)) {
      throw new ApiException(410, 'REJOIN_LINK_INVALID', 'Odkaz pro návrat už neplatí. Požádej Kapitána o nový.');
    }
    return this.reissueToken(entry.playerId, { ...(ip !== undefined ? { ip } : {}), via: 'link' });
  }

  // ===========================================================================
  // Akce (řízení hry)
  // ===========================================================================

  act(action: GameAction): void {
    const machine = { status: this.status, paused: this.paused, locked: this.locked, playerCount: this.players.size, rulesEnabled: this.config.rulesEnabled };
    if (!isActionAllowed(machine, action)) {
      throw conflict('ACTION_NOT_ALLOWED', whyNotAllowed(machine, action), { allowedActions: allowedActions(machine), status: this.status });
    }
    switch (action) {
      case 'start':
        this.startGame();
        break;
      case 'rules':
        this.resolveTeams();
        this.enterRules(0);
        break;
      case 'next':
        this.next();
        break;
      case 'skip':
        if (this.status === 'rules') this.startGame();
        else if (this.status === 'question_intro') this.startAnswering();
        else this.closeQuestion();
        break;
      case 'pause':
        this.pause();
        break;
      case 'resume':
        this.resume();
        break;
      case 'lock':
      case 'unlock':
        this.locked = action === 'lock';
        this.persist();
        this.emitStateChanged();
        this.touch();
        break;
      case 'finish':
        if (this.status === 'podium') this.enter('finished', null);
        else this.enterPodium();
        break;
      case 'restart':
        this.restart();
        break;
    }
  }

  private next(): void {
    if (this.status === 'scoreboard' && this.order?.phase === 'choosing') {
      // Enter během výběru rozkazu = vylosovat hned (plátno ho oznámí), další Enter pokračuje.
      this.resolveOrder(null, 'random');
      return;
    }
    if (this.status === 'punishment' && this.punishment?.phase === 'reading') {
      this.startPunishmentVoting();
      return;
    }
    if (this.status === 'punishment' && this.punishment?.phase === 'voting') {
      this.endPunishmentVote();
      return;
    }
    if (this.status === 'scoreboard' && this.scoreboardInterlude()) return;
    if (this.status === 'rules' && this.rulesIndex + 1 < this.rulesCards().length) {
      this.enterRules(this.rulesIndex + 1);
      return;
    }
    if (this.status === 'podium') {
      const stage = this.nextPodiumStage();
      if (stage) {
        this.enterPodiumStage(stage);
        return;
      }
    }
    const step = nextStep(this.status, this.questionIndex, this.quiz.questions.length, this.punishmentDue, { finalSkipScoreboard: this.config.finalSkipScoreboard });
    if (!step) return;
    if (this.status === 'rules') {
      this.startGame();
      return;
    }
    if (this.status === 'punishment') this.leavePunishment();
    if (step.status === 'punishment') this.startPunishment();
    else if (step.status === 'question_intro') this.beginQuestion(step.questionIndex as number);
    else if (step.status === 'scoreboard') this.enterScoreboard();
    else if (step.status === 'podium') this.enterPodium();
    else this.enter('finished', null);
  }

  private startGame(): void {
    if (this.teamPlay === null) this.resolveTeams();
    this.startedAt = this.now;
    this.rulesIndex = 0;
    this.applyInheritedDecree();
    this.beginQuestion(0);
  }

  // --- pravidla plavby (rozhodnutí 96) ---

  /** Karty pro tuhle hru (podle konfigurace; závěrečná je vždy „Vyplouváme!“). */
  rulesCards(): RuleCard[] {
    const vote = this.humanVoteTally();
    return ruleCardsFor({
      config: this.config,
      quizTitle: this.quiz.title,
      questionCount: this.quiz.questions.length,
      playerCount: this.players.size,
      teams: { resolved: this.teamPlay, count: this.activeTeams.length, vote: { teams: vote.teams, solo: vote.solo }, note: this.teamNote },
      decree: this.inheritedDecree && this.config.kingDecreeEnabled ? { kingName: this.inheritedDecree.kingName, decree: this.inheritedDecree.decree } : null,
    });
  }

  /** Posune se karta sama? Karty pravidel ano (`rulesCardSec`), poslední pravidlo čeká na Enter (s autopilotem ne), „Vyplouváme!“ vždy. */
  private rulesCardDurationMs(index: number): number | null {
    const cards = this.rulesCards();
    const card = cards[index];
    if (!card) return null;
    if (card.id === LAUNCH_CARD_ID) return this.config.rulesLaunchSec * 1000;
    const lastRule = index === cards.length - 2;
    if (lastRule && !this.config.autopilot) return null;
    return this.config.rulesCardSec * 1000;
  }

  private enterRules(index: number): void {
    this.rulesIndex = index;
    this.enter('rules', this.rulesCardDurationMs(index));
  }

  rulesInfo(): RulesInfo | null {
    if (this.status !== 'rules') return null;
    const cards = this.rulesCards();
    return { index: Math.min(this.rulesIndex, cards.length - 1), cards, autoAdvance: this.rulesCardDurationMs(this.rulesIndex) !== null };
  }

  // --- konec hry: stupně → tabulka → ocenění (rozhodnutí 97) ---

  private nextPodiumStage(): PodiumStage | null {
    if (this.podiumStage === 'stands') return 'table';
    if (this.podiumStage === 'table') return this.computeAwardList(this.leaderboard()).length > 0 ? 'awards' : null;
    return null;
  }

  private podiumStageDurationMs(stage: PodiumStage): number | null {
    if (!this.config.autopilot) return null;
    if (stage === 'stands') return this.config.podiumStandsSec * 1000;
    if (stage === 'table' && this.nextPodiumStage() !== null) return this.config.podiumTableSec * 1000;
    return null;
  }

  private enterPodiumStage(stage: PodiumStage): void {
    this.podiumStage = stage;
    this.enter('podium', this.podiumStageDurationMs(stage));
  }

  private beginQuestion(index: number): void {
    if (this.order?.phase === 'choosing') this.resolveOrder(null, 'random', { stay: false });
    if (this.order && this.order.forQuestionIndex < index) this.order = null;
    this.dropCasino();
    if (this.twist && this.twist.forQuestionIndex < index) this.twist = null;
    if (this.twist && this.twist.forQuestionIndex === index) this.twist.phase = 'active';
    this.questionIndex = index;
    this.questionRunId = `r_${randomId(4)}`;
    this.pending.clear();
    this.reveal = null;
    this.underdogs = computeUnderdogs(this.rankEntries(), index + 1, this.config);
    this.sabotageShots = this.sabotageShots.filter((s) => s.questionIndex >= index);
    this.enter('question_intro', this.config.introSec * 1000);
    if (!this.paused) this.bots.onQuestionIntro();
  }

  private startAnswering(): void {
    const q = this.currentQuestion() as Question;
    this.enter('answering', this.timeLimitMs(q));
    if (!this.paused) this.bots.onAnsweringStarted();
  }

  private enterPodium(): void {
    this.pending.clear();
    this.bots.stop();
    this.reveal = null;
    this.punishment = null;
    this.sabotageShots = [];
    this.order = null;
    this.casino = null;
    this.twist = null;
    this.crownKing();
    this.finishedAt = this.now;
    this.podiumStage = 'stands';
    this.enter('podium', this.podiumStageDurationMs('stands'));
    const podium = this.computePodium();
    this.emit('game_finished', {
      winners: podium.top.map((e) => ({ playerId: e.playerId, name: e.name, points: e.points, rank: e.rank })),
      awards: podium.awards.map((a) => ({ type: a.type, playerId: a.playerId, value: a.value })),
    });
  }

  private restart(): void {
    this.clearTimer();
    this.bots.stop();
    this.status = 'lobby';
    this.paused = false;
    this.pausedAt = null;
    this.pausedRemainingMs = null;
    this.questionIndex = -1;
    this.startedAt = null;
    this.finishedAt = null;
    this.pending.clear();
    this.records.clear();
    this.dirtyRecords = [];
    this.prevRanks = new Map();
    this.underdogs = new Map();
    this.reveal = null;
    this.sabotageShots = [];
    this.punishment = null;
    this.punishmentDoneAfter = -1;
    this.usedPunishmentTasks = [];
    this.rulesIndex = 0;
    this.podiumStage = 'stands';
    this.teamPlay = null;
    this.teamNote = null;
    this.teamOf.clear();
    this.activeTeams = [];
    this.order = null;
    this.orderDoneAfter = -1;
    this.king = null;
    this.casino = null;
    this.twist = null;
    this.twistCheckedAfter = -1;
    this.lastTwistAfter = -1;
    this.announceQueue = [];
    this.stopAnnouncement();
    // Historie událostí z minulého kola by při dohrání prozradila správné odpovědi (question_closed).
    this.events.length = 0;
    for (const id of this.players.keys()) this.stats.set(id, emptyStats());
    this.deps.db.deleteAnswers(this.id);
    this.enter('lobby', null);
  }

  // --- pauza ---

  private pause(): void {
    this.paused = true;
    this.pausedAt = this.now;
    this.pausedRemainingMs = this.phaseEndsAt === null ? null : Math.max(0, this.phaseEndsAt - this.now);
    this.clearTimer();
    this.bots.onPause();
    this.persist();
    this.emitStateChanged();
    this.touch();
  }

  private resume(): void {
    const now = this.now;
    const pausedFor = this.pausedAt === null ? 0 : now - this.pausedAt;
    if (this.phaseStartedAt !== null) this.phaseStartedAt += pausedFor;
    this.phaseEndsAt = this.pausedRemainingMs === null ? null : now + this.pausedRemainingMs;
    this.paused = false;
    this.pausedAt = null;
    this.pausedRemainingMs = null;
    this.armTimer();
    this.bots.onResume();
    this.persist();
    this.emitStateChanged();
    this.touch();
    this.pumpAnnouncements();
    // Během pauzy mohl někdo odejít (kick, odebrání botů) → možná už odpověděli všichni.
    this.checkAllAnswered();
  }

  // --- přechod do fáze ---

  private enter(status: GameStatus, durationMs: number | null): void {
    this.clearTimer();
    const wasBlocked = this.announcementsBlocked();
    this.status = status;
    // Konec hry a restart pauzu ruší.
    if (status === 'finished' || status === 'lobby' || status === 'podium') {
      this.paused = false;
      this.pausedAt = null;
    }
    const now = this.now;
    this.phaseStartedAt = now;
    this.phaseEndsAt = durationMs === null ? null : now + durationMs;
    if (this.paused) {
      this.pausedAt = now;
      this.pausedRemainingMs = durationMs;
    } else {
      this.pausedRemainingMs = null;
      this.armTimer();
    }
    if (!wasBlocked && this.announcementsBlocked()) this.suspendAnnouncement();
    this.persist();
    this.emitStateChanged();
    this.touch();
    this.pumpAnnouncements();
  }

  private emitStateChanged(): void {
    this.emit('state_changed', {
      status: this.status,
      paused: this.paused,
      locked: this.locked,
      questionIndex: this.questionIndex,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.paused ? null : this.phaseEndsAt,
    });
  }

  private clearTimer(): void {
    if (this.phaseTimer !== null) this.deps.clock.clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
  }

  private armTimer(): void {
    this.clearTimer();
    if (this.phaseEndsAt === null || this.paused || this.disposed) return;
    const delay = Math.max(0, this.phaseEndsAt - this.now);
    this.phaseTimer = this.deps.clock.setTimeout(() => {
      this.phaseTimer = null;
      this.onPhaseTimeout();
    }, delay);
  }

  private onPhaseTimeout(): void {
    if (this.disposed || this.paused) return;
    switch (this.status) {
      case 'question_intro':
        this.startAnswering();
        break;
      case 'answering':
        this.closeQuestion();
        break;
      case 'scoreboard':
        // Výběr rozkazu vypršel → los (bez autopilota pak scoreboard čeká na Enter).
        if (this.order?.phase === 'choosing') this.resolveOrder(null, 'random');
        else if (this.casino?.phase === 'waiting') this.spinCasinoNow('auto');
        else if (this.config.autopilot) this.next();
        break;
      case 'reveal':
        if (this.config.autopilot) this.next();
        break;
      case 'punishment':
        // Hlasování končí časem vždy, výsledek visí do Enteru (s autopilotem `punishmentResultSec`).
        if (this.punishment?.phase === 'reading') this.startPunishmentVoting();
        else if (this.punishment?.phase === 'voting') this.endPunishmentVote();
        else if (this.config.autopilot) this.next();
        break;
      case 'rules':
        // Karty se posouvají samy (časovač běží jen u karet, které se posouvat mají, viz rulesCardDurationMs).
        this.next();
        break;
      case 'podium':
        if (this.config.autopilot) this.next();
        break;
      default:
        break;
    }
  }

  // ===========================================================================
  // Odpovědi a vyhodnocení
  // ===========================================================================

  /** Společná cesta pro REST i boty: jedna odpověď na hráče a otázku, čas měří server. */
  submitAnswer(playerId: string, answer: number | readonly number[], questionIndex: number): { timeMs: number; questionIndex: number } {
    const player = this.getPlayer(playerId);
    if (questionIndex !== this.questionIndex) {
      throw conflict('QUESTION_MISMATCH', 'Odpověď patří k jiné otázce, než která právě běží.', { questionIndex: this.questionIndex });
    }
    if (this.status !== 'answering') throw conflict('QUESTION_CLOSED', 'Teď se neodpovídá.');
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená, odpovědi jsou zamčené.');
    if (this.pending.has(playerId)) throw conflict('ALREADY_ANSWERED', 'Na tuhle otázku jsi už odpověděl.');
    const q = this.currentQuestion() as Question;
    let answerIndex: number | null = null;
    let order: number[] | undefined;
    if (q.type === 'order') {
      // Seřaď odpovědi: permutace všech zobrazených položek.
      if (typeof answer === 'number') throw badRequest('ORDER_REQUIRED', 'U téhle otázky pošli pořadí položek (order), ne answerIndex.');
      if (!isPermutation(answer, q.items.length)) throw badRequest('INVALID_ORDER', `Pořadí musí obsahovat každou z ${q.items.length} položek právě jednou.`);
      order = [...answer];
    } else {
      if (typeof answer !== 'number') throw badRequest('INVALID_ANSWER', 'U téhle otázky pošli answerIndex, pořadí (order) je jen u otázek na seřazení.');
      if (answer < 0 || answer >= answerTexts(q).length) throw badRequest('INVALID_ANSWER', 'Taková odpověď není na výběr.');
      answerIndex = answer;
    }
    const timeMs = this.now - (this.phaseStartedAt as number);
    if (timeMs > this.timeLimitMs(q)) throw conflict('QUESTION_CLOSED', 'Čas vypršel.');
    const window = this.answerWindowFor(playerId);
    if (timeMs < window.fromMs) throw conflict('ANSWERS_HIDDEN', 'Mlha nad mořem — odpovědi se ukážou za chvilku.');
    if (timeMs > window.limitMs) throw conflict('QUESTION_CLOSED', 'Kraken ti sebral čas — tuhle otázku už nestihneš.');

    this.pending.set(playerId, order ? { answerIndex, timeMs, order } : { answerIndex, timeMs });
    this.emit('answer_received', {
      playerId,
      name: player.name,
      questionIndex: this.questionIndex,
      answeredCount: this.pending.size,
      playerCount: this.players.size,
      answerIndex,
      ...(order ? { order } : {}),
      timeMs,
    });
    this.touch();
    this.checkAllAnswered();
    return { timeMs, questionIndex: this.questionIndex };
  }

  private checkAllAnswered(): void {
    // Na odpojené hráče (zhasnutý mobil, výpadek Wi-Fi) se nečeká; odpovědět jde dál, dokud běží čas.
    if (this.status !== 'answering' || this.pending.size === 0) return;
    for (const p of this.players.values()) if (!this.pending.has(p.id) && !this.isAway(p)) return;
    this.closeQuestion();
  }

  private closeQuestion(): void {
    if (this.status !== 'answering') return;
    this.clearTimer();
    this.bots.stop();
    const index = this.questionIndex;
    const q = this.quiz.questions[index] as Question;
    const cfg = this.config;
    const limitMs = this.timeLimitMs(q);
    const multiplier = resolveMultiplier(q, this.quiz.defaults);
    const order = this.activeOrderFor(index);
    const doubleMult = order?.choice === 'double_points' ? cfg.orderDoubleMultiplier : 1;
    const correctSet = correctIndexes(q);
    const texts = answerTexts(q);
    // Order otázka: zobrazené pořadí a statistiky seřazení (distribution = správně umístěné zobrazené položky).
    const display = this.orderDisplay(q);
    const isOrder = q.type === 'order';
    let exactCount = 0;
    let positionsSum = 0;

    const before = rankPlayers(this.rankEntries());
    const prevRanks = new Map(before.map((e) => [e.id, e.rank] as const));
    const twistNow = this.activeTwistFor(index)?.type ?? null;

    const players = [...this.players.values()].sort((a, b) => a.joinedSeq - b.joinedSeq);
    const byPlayer = new Map<string, AnswerRecord>();
    const distribution = new Array<number>(texts.length).fill(0);
    let correctCount = 0;
    let fastest: { playerId: string; timeMs: number } | null = null;

    for (const player of players) {
      const stats = this.stats.get(player.id) as PlayerStats;
      const pend = this.pending.get(player.id);
      const scoreInput = {
        answered: pend !== undefined,
        timeMs: pend?.timeMs ?? null,
        limitMs,
        questionMultiplier: multiplier,
        underdogMultiplier: this.underdogs.get(player.id) ?? 1,
        streakBefore: stats.streak,
      };
      let orderScore: ReturnType<typeof scoreOrderAnswer> | null = null;
      if (isOrder) {
        const positions = pend?.order ? countCorrectPositions(pend.order, display) : 0;
        orderScore = scoreOrderAnswer({ ...scoreInput, correctPositions: positions, itemCount: display.length }, cfg);
        if (pend?.order) {
          positionsSum += positions;
          if (positions === display.length) exactCount++;
          pend.order.forEach((shown, pos) => {
            if (display[shown] === pos) distribution[shown] = (distribution[shown] ?? 0) + 1;
          });
        }
      }
      const correct = pend !== undefined && pend.answerIndex !== null && correctSet.includes(pend.answerIndex);
      const score = orderScore ?? scoreAnswer({ ...scoreInput, correct }, cfg);
      if (pend && pend.answerIndex !== null) distribution[pend.answerIndex] = (distribution[pend.answerIndex] ?? 0) + 1;
      stats.streak = score.streakAfter;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
      stats.points += score.points;
      stats.underdogPoints += score.underdogPoints;
      stats.lastPoints = score.points;
      const charge = chargesAfterAnswer(stats.sabotageCharges, score.counted, score.streakAfter, cfg);
      stats.sabotageCharges = charge.charges;
      const scored = score.counted || orderScore?.partial === true;
      // Zvrat „Otočené kormidlo“: rychlost se nepočítá — ještě před násobiči nahradí body za rychlost plné body
      // (jinak by dvojnásobný rozkaz / kasino rychlost dál odměňovaly).
      const speedFreeBase = twistNow === 'reverse_helm' && score.counted ? reverseHelmFullPoints(multiplier, score.underdogMultiplier, cfg) : null;
      // Kapitánský rozkaz „Dvojnásobné body“: násobí body za rychlost a underdog (bonus za sérii ne).
      const orderBonus = doubleMult > 1 && scored ? Math.round((speedFreeBase ?? score.speedPoints + score.underdogPoints) * (doubleMult - 1)) : 0;
      stats.points += orderBonus;
      // Zvrat a výhra z kola štěstí (rozhodnutí „Dynamika“).
      const twistExtra = twistBonus(
        twistNow,
        {
          counted: score.counted,
          points: score.points + orderBonus,
          speedPoints: score.speedPoints,
          underdogPoints: score.underdogPoints,
          underdogMultiplier: score.underdogMultiplier,
          streakBonus: score.streakBonus,
          questionMultiplier: multiplier,
          bottomHalf: isBottomHalf(prevRanks.get(player.id) ?? before.length, before.length),
        },
        cfg,
      );
      // Kolo štěstí „×2 příští otázka“: násobí i částečné body order otázky (jako double_points rozkazu).
      const casinoExtra = stats.casinoDoubleFor === index && scored ? Math.round((score.points + orderBonus + twistExtra) * (cfg.casinoDoubleMultiplier - 1)) : 0;
      if (stats.casinoDoubleFor !== null && stats.casinoDoubleFor <= index) stats.casinoDoubleFor = null;
      stats.points += twistExtra + casinoExtra;
      const spinEarned = casinoSpinEarned(score.counted, score.streakAfter, cfg);
      if (spinEarned) stats.casinoSpins = Math.min(3, stats.casinoSpins + 1);
      const powerupFound = rollChest(score.counted, (this.underdogs.get(player.id) ?? 1) > 1, stats.powerup, cfg, this.deps.rng);
      if (powerupFound) stats.powerup = powerupFound;
      if (pend) {
        if (score.counted) stats.wrongStreak = 0;
        else {
          stats.wrongStreak += 1;
          stats.worstWrongStreak = Math.max(stats.worstWrongStreak, stats.wrongStreak);
        }
      }
      if (score.counted && pend) {
        stats.correctCount++;
        stats.totalCorrectTimeMs += pend.timeMs;
        stats.fastestCorrectMs = stats.fastestCorrectMs === null ? pend.timeMs : Math.min(stats.fastestCorrectMs, pend.timeMs);
        correctCount++;
        if (!fastest || pend.timeMs < fastest.timeMs) fastest = { playerId: player.id, timeMs: pend.timeMs };
      }
      const record: AnswerRecord = {
        questionIndex: index,
        playerId: player.id,
        answered: pend !== undefined,
        answerIndex: pend?.answerIndex ?? null,
        timeMs: pend?.timeMs ?? null,
        correct: score.counted,
        points: score.points + orderBonus + twistExtra + casinoExtra,
        speedPoints: score.speedPoints,
        underdogPoints: score.underdogPoints,
        underdogMultiplier: score.underdogMultiplier,
        streakBonus: score.streakBonus,
        streakAfter: score.streakAfter,
        streakName: score.streakName,
        streakBroken: score.streakBroken,
        sabotageChargeGained: charge.gained,
        orderBonus,
        powerupFound,
        ...(isOrder ? { answerOrder: pend?.order ?? null, correctPositions: pend ? (orderScore?.correctPositions ?? 0) : null, partial: orderScore?.partial ?? false } : {}),
        twistBonus: twistExtra,
        casinoBonus: casinoExtra,
        casinoSpinEarned: spinEarned,
      };
      stats.lastPoints = record.points;
      byPlayer.set(player.id, record);
      this.dirtyRecords.push(record);
    }
    this.records.set(index, byPlayer);

    // Kapitánský rozkaz „Bonanza“: nejrychlejší správná odpověď dostane bonus.
    if (order?.choice === 'bonanza' && fastest && cfg.orderBonanzaPoints > 0) {
      const rec = byPlayer.get(fastest.playerId) as AnswerRecord;
      const st = this.stats.get(fastest.playerId) as PlayerStats;
      rec.points += cfg.orderBonanzaPoints;
      rec.orderBonus = (rec.orderBonus ?? 0) + cfg.orderBonanzaPoints;
      st.points += cfg.orderBonanzaPoints;
      st.lastPoints = rec.points;
      if (this.order) this.order.bonanzaWinner = { playerId: fastest.playerId, name: this.players.get(fastest.playerId)?.name ?? '' };
    }
    for (const rec of byPlayer.values()) {
      if (rec.powerupFound) this.emit('powerup_found', { playerId: rec.playerId, name: this.players.get(rec.playerId)?.name ?? '', type: rec.powerupFound });
    }

    const after = rankPlayers(this.rankEntries());
    for (const e of after) (this.stats.get(e.id) as PlayerStats).rankHistory[String(index)] = e.rank;
    this.prevRanks = prevRanks;

    const nameOf = (id: string): string => this.players.get(id)?.name ?? '';
    const underdogWins: RevealInfo['underdogWins'] = [];
    const streakCallouts: RevealInfo['streakCallouts'] = [];
    const chargeGains: RevealInfo['chargeGains'] = [];
    const casinoGains: NonNullable<RevealInfo['casinoGains']> = [];
    for (const rec of byPlayer.values()) {
      const p = this.players.get(rec.playerId);
      if (rec.sabotageChargeGained && p) chargeGains.push({ playerId: p.id, name: p.name, emoji: p.emoji, color: p.color });
      if (rec.casinoSpinEarned && p) casinoGains.push({ playerId: p.id, name: p.name, emoji: p.emoji, color: p.color });
      if (rec.correct && rec.underdogMultiplier > 1) {
        underdogWins.push({ playerId: rec.playerId, name: nameOf(rec.playerId), multiplier: rec.underdogMultiplier, points: rec.underdogPoints });
      }
      if (cfg.streakEnabled && rec.correct && rec.streakAfter >= cfg.streakAnnounceFrom && rec.streakName) {
        streakCallouts.push({ playerId: rec.playerId, name: nameOf(rec.playerId), streak: rec.streakAfter, streakName: rec.streakName });
      }
    }
    streakCallouts.sort((a, b) => b.streak - a.streak);

    this.reveal = {
      questionIndex: index,
      correctIndexes: correctSet,
      distribution,
      answeredCount: this.pending.size,
      correctCount,
      ...(q.explanation ? { explanation: q.explanation } : {}),
      underdogWins,
      streakCallouts,
      fastest: fastest ? { playerId: fastest.playerId, name: nameOf(fastest.playerId), timeMs: fastest.timeMs } : null,
      chargeGains,
      casinoGains,
      ...(isOrder
        ? {
            correctOrder: correctDisplayOrder(display),
            orderStats: {
              itemCount: display.length,
              exactCount,
              avgCorrectPositions: this.pending.size > 0 ? Math.round((positionsSum / this.pending.size) * 10) / 10 : null,
            },
          }
        : {}),
    };

    this.enter('reveal', cfg.autopilot ? cfg.revealSec * 1000 : null);
    this.emit('question_closed', {
      questionIndex: index,
      correctIndexes: correctSet,
      ...(this.reveal.correctOrder ? { correctOrder: this.reveal.correctOrder, orderStats: this.reveal.orderStats } : {}),
      distribution,
      answeredCount: this.pending.size,
      correctCount,
    });
    this.emit('leaderboard_updated', {
      questionIndex: index,
      leaderboard: this.leaderboard().map((e) => ({ playerId: e.playerId, name: e.name, rank: e.rank, points: e.points, rankChange: e.rankChange, streak: e.streak })),
    });
  }

  // ===========================================================================
  // Ocenění a stupně vítězů
  // ===========================================================================

  /** Stupně vítězů a ocenění — vždy z aktuálních hráčů (kick vítěze v podiu ho odstraní). Jinak null. */
  get podium(): PodiumInfo | null {
    return this.status === 'podium' || this.status === 'finished' ? this.computePodium() : null;
  }

  computePodium(): PodiumInfo {
    const board = this.leaderboard();
    return { stage: this.status === 'finished' ? 'final' : this.podiumStage, top: board.slice(0, 3), awards: this.computeAwardList(board), teams: this.teamStandings(board) };
  }

  /** Osobní souhrn „Tvoje plavba“ (konec hry; počítá server, mobil jen zobrazí). */
  voyageFor(playerId: string, board: LeaderboardEntry[] = this.leaderboard(), awards: Award[] = this.computeAwardList(board)): PlayerVoyage {
    const s = this.statsOf(playerId);
    const entry = board.find((e) => e.playerId === playerId);
    const ranks = Object.values(s.rankHistory);
    return {
      rank: entry?.rank ?? board.length,
      playerCount: board.length,
      points: s.points,
      correctCount: s.correctCount,
      questionCount: this.quiz.questions.length,
      bestStreak: s.bestStreak,
      fastestCorrectMs: s.fastestCorrectMs,
      shotsFired: s.shotsFired,
      hitsTaken: s.hitsTaken,
      worstRank: ranks.length > 0 ? Math.max(...ranks) : null,
      awards: awards.filter((a) => a.playerId === playerId).map((a) => ({ type: a.type, title: a.title })),
    };
  }

  private awardsMemo: { key: string; awards: Award[] } | null = null;

  /** Ocenění se počítají jednou na změnu stavu (stav hráče se staví pro každého zvlášť). */
  private computeAwardList(board: LeaderboardEntry[]): Award[] {
    const key = `${this.seq}:${this.players.size}:${board.length}:${board[0]?.points ?? 0}`;
    if (this.awardsMemo?.key === key) return this.awardsMemo.awards;
    const awards = this.computeAwardListFresh(board);
    this.awardsMemo = { key, awards };
    return awards;
  }

  private computeAwardListFresh(board: LeaderboardEntry[]): Award[] {
    const scoredQuestions = [...this.records.values()].filter((byPlayer) => byPlayer.size > 0).length;
    const lastIndex = Math.max(-1, ...this.records.keys());
    const stats: AwardPlayerStats[] = board.map((entry) => {
      const s = this.statsOf(entry.playerId);
      const history: Array<number | null> = [];
      for (let i = 0; i <= lastIndex; i++) history.push(s.rankHistory[String(i)] ?? null);
      return {
        id: entry.playerId,
        avgCorrectTimeMs: s.correctCount > 0 ? s.totalCorrectTimeMs / s.correctCount : null,
        bestStreak: s.bestStreak,
        underdogPoints: s.underdogPoints,
        perfect: scoredQuestions > 0 && s.correctCount === scoredQuestions,
        rankHistory: history,
        finalRank: entry.rank,
        shotsFired: s.shotsFired,
        hitsTaken: s.hitsTaken,
        worstWrongStreak: s.worstWrongStreak,
      };
    });
    return computeAwards(stats).map((raw) => {
      const p = this.players.get(raw.playerId) as GamePlayer;
      return {
        type: raw.type,
        title: AWARD_TITLES[raw.type],
        playerId: raw.playerId,
        playerName: p.name,
        emoji: p.emoji,
        color: p.color,
        value: raw.type === 'perfect_game' ? scoredQuestions : raw.value,
      };
    });
  }

  // ===========================================================================
  // Hlášení z můstku (kap. 7.4)
  // ===========================================================================

  private announcementsBlocked(): boolean {
    return this.status === 'question_intro' || this.status === 'answering';
  }

  announce(input: AnnounceInput): { id: string; position: number } {
    if (this.announceQueue.length >= MAX_ANNOUNCE_QUEUE) {
      throw conflict('ANNOUNCE_QUEUE_FULL', 'Fronta hlášení je plná, zkus to za chvíli.');
    }
    const announcement: Announcement = {
      id: `a_${randomId(4)}`,
      text: input.text,
      durationSec: input.durationSec ?? DEFAULT_ANNOUNCE_SEC,
      target: input.target ?? 'screen',
      style: input.style ?? 'info',
    };
    this.announceQueue.push(announcement);
    const position = this.announceQueue.length + (this.activeAnnouncement ? 1 : 0);
    this.pumpAnnouncements();
    return { id: announcement.id, position };
  }

  /** Vyprázdní frontu hlášení i právě zobrazené hlášení. Vrací počet zrušených. */
  clearAnnouncements(): number {
    const cleared = this.announceQueue.length + (this.activeAnnouncement ? 1 : 0);
    this.announceQueue = [];
    this.stopAnnouncement();
    if (cleared > 0) this.touch();
    return cleared;
  }

  /** Zobrazuje se hlášení s tímhle id právě teď? */
  isAnnouncementActive(id: string): boolean {
    return this.activeAnnouncement?.id === id;
  }

  /** Hlášení se teď nezobrazují (úvod / odpovídání) — čekají na reveal. */
  get announcementsAreBlocked(): boolean {
    return this.announcementsBlocked();
  }

  /** Velikost fronty včetně zobrazovaného hlášení. */
  get announcementQueueLength(): number {
    return this.announceQueue.length + (this.activeAnnouncement ? 1 : 0);
  }

  private pumpAnnouncements(): void {
    if (this.disposed || this.activeAnnouncement || this.announcementsBlocked()) return;
    const next = this.announceQueue.shift();
    if (!next) return;
    const now = this.now;
    this.activeAnnouncement = { ...next, startedAt: now, endsAt: now + next.durationSec * 1000 };
    this.startAnnounceTimer(next.durationSec * 1000);
    this.emit('announcement', { ...this.activeAnnouncement });
    this.touch();
  }

  private startAnnounceTimer(ms: number): void {
    if (this.announceTimer !== null) this.deps.clock.clearTimeout(this.announceTimer);
    this.announceTimer = this.deps.clock.setTimeout(() => {
      this.announceTimer = null;
      this.activeAnnouncement = null;
      this.touch();
      this.pumpAnnouncements();
    }, ms);
  }

  private stopAnnouncement(): void {
    if (this.announceTimer !== null) this.deps.clock.clearTimeout(this.announceTimer);
    this.announceTimer = null;
    this.activeAnnouncement = null;
  }

  /** Při vstupu do otázky se zobrazované hlášení vrátí na začátek fronty (nepřekrývá odpovědi). */
  private suspendAnnouncement(): void {
    const active = this.activeAnnouncement;
    if (!active) return;
    const remainingSec = (active.endsAt - this.now) / 1000;
    // Hlášení, které se skoro celé odehrálo, se nevrací (rozhodnutí 83).
    if (remainingSec < MIN_RESUME_ANNOUNCE_SEC) {
      this.stopAnnouncement();
      return;
    }
    this.announceQueue.unshift({ id: active.id, text: active.text, durationSec: remainingSec, target: active.target, style: active.style });
    this.stopAnnouncement();
  }

  // ===========================================================================
  // Reakce v lobby
  // ===========================================================================

  react(playerId: string, emoji: string): void {
    const player = this.getPlayer(playerId);
    if (!REACTION_STATUSES.has(this.status)) throw conflict('REACTIONS_CLOSED', 'Reakce se posílají jen v lobby, při pravidlech a na konci hry.');
    this.emit('reaction', { playerId, name: player.name, emoji, color: player.color });
  }

  // ===========================================================================
  // Sabotáže — dělové koule (rozhodnutí 91)
  // ===========================================================================

  /** Ke které otázce se teď střílí (null = teď ne, nebo jsou sabotáže vypnuté). */
  get sabotageQuestion(): number | null {
    if (!this.config.sabotageEnabled) return null;
    return sabotageQuestionIndex(this.status, this.questionIndex, this.quiz.questions.length);
  }

  /** Kolikrát už byl hráč na otázku terčem (i odražený / zablokovaný výstřel) nebo schytal vlastní odraženou kouli. */
  private hitsOn(targetId: string, questionIndex: number): number {
    return this.sabotageShots.filter((s) => s.questionIndex === questionIndex && (s.target.playerId === targetId || s.victim?.playerId === targetId)).length;
  }

  /** Smí být hráč na otázku `questionIndex` ještě zasažen? (limit zásahů, a při odpovídání ještě neodpověděl) */
  private canBeHit(targetId: string, questionIndex: number): boolean {
    if (!this.players.has(targetId)) return false;
    if (this.hitsOn(targetId, questionIndex) >= this.config.sabotageMaxHitsPerTarget) return false;
    if (this.status === 'answering' && questionIndex === this.questionIndex && this.pending.has(targetId)) return false;
    return true;
  }

  /** Proč hráč teď nemůže vystřelit, nebo ke které otázce by střílel. */
  private sabotageBlock(shooterId: string): { code: string; message: string } | { questionIndex: number } {
    if (!this.config.sabotageEnabled) return { code: 'SABOTAGE_DISABLED', message: 'Sabotáže jsou v téhle hře vypnuté.' };
    if (this.paused) return { code: 'GAME_PAUSED', message: 'Hra je pozastavená, děla mlčí.' };
    const q = this.sabotageQuestion;
    if (q === null) return { code: 'SABOTAGE_NOT_NOW', message: 'Teď se střílet nedá — počkej na další otázku.' };
    const stats = this.statsOf(shooterId);
    if (stats.sabotageCharges <= 0) {
      return { code: 'NO_CHARGE', message: `Nemáš náboj. Získáš ho za ${this.config.sabotageEveryStreak} správné odpovědi v řadě.` };
    }
    if (this.sabotageShots.some((s) => s.questionIndex === q && s.shooter.playerId === shooterId)) {
      return { code: 'ALREADY_FIRED', message: 'Na tuhle otázku už jsi vystřelil, další koule až příště.' };
    }
    if (this.status === 'answering' && this.pending.has(shooterId)) {
      return { code: 'SHOOTER_ANSWERED', message: 'Už jsi odpověděl — dělo je zamčené do další otázky.' };
    }
    return { questionIndex: q };
  }

  private defaultSabotageTarget(shooterId: string, questionIndex: number): string | null {
    return defaultTarget(this.leaderboard(), shooterId, (id) => !this.isTeammate(shooterId, id) && this.canBeHit(id, questionIndex));
  }

  /** Jsou dva hráči v téže posádce? (v posádkách se pálí jen na soupeře) */
  private isTeammate(a: string, b: string): boolean {
    if (this.teamPlay !== 'teams') return false;
    const ta = this.teamOf.get(a);
    return ta !== undefined && ta === this.teamOf.get(b);
  }

  /** Cíle pro výběr na mobilu: všichni kromě mě (v posádkách jen soupeři) podle pořadí, s příznakem, jestli teď smí být zasaženi. */
  private sabotageTargets(shooterId: string, questionIndex: number | null): SabotageTarget[] {
    return this.leaderboard()
      .filter((e) => e.playerId !== shooterId && !this.isTeammate(shooterId, e.playerId))
      .map((e) => ({
        playerId: e.playerId,
        name: e.name,
        emoji: e.emoji,
        color: e.color,
        points: e.points,
        rank: e.rank,
        available: questionIndex !== null && this.canBeHit(e.playerId, questionIndex),
      }));
  }

  /**
   * Výstřel: spotřebuje náboj a na otázku `sabotageQuestion` pošle cíli efekt. Bez `targetId` pálí na nejbližšího
   * hráče před střelcem (lídr na nejbližšího za sebou). Efekt se losuje z `config.sabotageEffects`.
   */
  fireSabotage(shooterId: string, opts: { targetId?: string | undefined; effect?: SabotageEffect | undefined } = {}): SabotageShot {
    const shooter = this.getPlayer(shooterId);
    const block = this.sabotageBlock(shooterId);
    if ('code' in block) throw conflict(block.code, block.message);
    const q = block.questionIndex;
    let targetId: string;
    if (opts.targetId !== undefined) {
      if (opts.targetId === shooterId) throw badRequest('INVALID_TARGET', 'Sám na sebe pálit nemůžeš.');
      const target = this.getPlayer(opts.targetId);
      if (this.isTeammate(shooterId, target.id)) throw badRequest('TARGET_TEAMMATE', `${target.name} je z tvé posádky — pal na soupeře.`);
      if (!this.canBeHit(target.id, q)) {
        const answered = this.status === 'answering' && this.pending.has(target.id);
        throw conflict(
          answered ? 'TARGET_ANSWERED' : 'TARGET_ALREADY_HIT',
          answered ? `${target.name} už odpověděl, koule by šla vedle.` : `${target.name} už dostal zásah, vyber jiný cíl.`,
        );
      }
      targetId = target.id;
    } else {
      const auto = this.defaultSabotageTarget(shooterId, q);
      if (!auto) throw conflict('NO_TARGET', 'Není na koho pálit — všichni už dostali zásah.');
      targetId = auto;
    }
    const target = this.getPlayer(targetId);
    const effect = opts.effect ?? pickEffect(this.config.sabotageEffects, this.deps.rng);
    const question = this.quiz.questions[q] as Question;
    // Power-up cíle (rozhodnutí 105): štít kouli zastaví, zrcadlo ji vrátí střelci. Spotřebuje se.
    const targetStats = this.stats.get(target.id) as PlayerStats;
    const outcome: ShotOutcome = shotOutcome(targetStats.powerup);
    if (outcome !== 'hit') targetStats.powerup = null;
    const victimPlayer = outcome === 'hit' ? target : outcome === 'reflected' ? shooter : null;
    const shot: ShotRecord = {
      id: `s_${randomId(4)}`,
      questionIndex: q,
      shooter: { playerId: shooter.id, name: shooter.name, emoji: shooter.emoji, color: shooter.color },
      target: { playerId: target.id, name: target.name, emoji: target.emoji, color: target.color },
      effect,
      at: this.now,
      outcome,
      victim: victimPlayer ? { playerId: victimPlayer.id, name: victimPlayer.name, emoji: victimPlayer.emoji, color: victimPlayer.color } : null,
      order: effect === 'shuffle' ? shuffleOrder(answerTexts(question).length, this.deps.rng) : null,
    };
    this.sabotageShots.push(shot);
    const stats = this.stats.get(shooterId) as PlayerStats;
    stats.sabotageCharges = Math.max(0, stats.sabotageCharges - 1);
    stats.shotsFired += 1;
    if (victimPlayer) (this.stats.get(victimPlayer.id) as PlayerStats).hitsTaken += 1;
    this.persist();
    this.emit('sabotage_fired', { ...publicShot(shot), chargesLeft: stats.sabotageCharges });
    this.touch();
    return publicShot(shot);
  }

  /** Kapitán přidá hráči náboje (strop `sabotageMaxCharges`). Vrací nový počet. */
  grantSabotage(playerId: string, count = 1): number {
    this.getPlayer(playerId);
    const stats = this.stats.get(playerId) as PlayerStats;
    stats.sabotageCharges = Math.min(this.config.sabotageMaxCharges, stats.sabotageCharges + count);
    this.persist();
    this.touch();
    return stats.sabotageCharges;
  }

  /** Zapnutí / vypnutí mechanik za běhu (Kapitán). */
  setFeatures(patch: {
    sabotageEnabled?: boolean | undefined;
    punishmentEnabled?: boolean | undefined;
    ordersEnabled?: boolean | undefined;
    powerupsEnabled?: boolean | undefined;
    kingDecreeEnabled?: boolean | undefined;
    casinoEnabled?: boolean | undefined;
    twistsEnabled?: boolean | undefined;
  }): void {
    const next = { ...this.config };
    if (patch.sabotageEnabled !== undefined) next.sabotageEnabled = patch.sabotageEnabled;
    if (patch.punishmentEnabled !== undefined) next.punishmentEnabled = patch.punishmentEnabled;
    if (patch.ordersEnabled !== undefined) next.ordersEnabled = patch.ordersEnabled;
    if (patch.powerupsEnabled !== undefined) next.powerupsEnabled = patch.powerupsEnabled;
    if (patch.kingDecreeEnabled !== undefined) next.kingDecreeEnabled = patch.kingDecreeEnabled;
    if (patch.casinoEnabled !== undefined) next.casinoEnabled = patch.casinoEnabled;
    if (patch.twistsEnabled !== undefined) next.twistsEnabled = patch.twistsEnabled;
    this.config = next;
    this.persist();
    this.emitStateChanged();
    this.touch();
  }

  /** Výstřely na otázku, ke které se teď střílí (aktuální v úvodu / odpovídání, jinak příští). */
  sabotageShotsPublic(): SabotageShot[] {
    const q = sabotageQuestionIndex(this.status, this.questionIndex, this.quiz.questions.length);
    return q === null ? [] : this.sabotageShots.filter((s) => s.questionIndex === q).map(publicShot);
  }

  /** Poslední výstřel (veřejné `state.sabotage`). */
  sabotageLast(): SabotageLastShot | null {
    const shots = this.sabotageShotsPublic();
    const last = shots[shots.length - 1];
    return last ? { ...last, kind: last.effect } : null;
  }

  /** Náboje, výchozí cíl a případný zásah — jen pro hráče samotného. */
  sabotageFor(playerId: string): PlayerSabotage {
    const charges = this.statsOf(playerId).sabotageCharges;
    let canFire = false;
    let reason: string | null = null;
    let target: PlayerSabotage['target'] = null;
    let targets: SabotageTarget[] = [];
    if (charges > 0) {
      const block = this.sabotageBlock(playerId);
      targets = this.sabotageTargets(playerId, 'code' in block ? null : block.questionIndex);
      if ('code' in block) reason = block.message;
      else {
        const tid = this.defaultSabotageTarget(playerId, block.questionIndex);
        const t = tid ? this.players.get(tid) : undefined;
        if (t) {
          target = { playerId: t.id, name: t.name, emoji: t.emoji };
          canFire = true;
        } else reason = 'Není na koho pálit — všichni už dostali zásah.';
      }
    }
    return { charges, canFire, target, reason, hit: this.hitFor(playerId), defended: this.defendedFor(playerId), targets };
  }

  /** Moje výstřely / obrana na aktuální / příští otázku, které skončily štítem nebo zrcadlem. */
  private defendedFor(playerId: string): PlayerSabotage['defended'] {
    const q = sabotageQuestionIndex(this.status, this.questionIndex, this.quiz.questions.length);
    if (q === null) return [];
    return this.sabotageShots
      .filter((s) => s.questionIndex === q && s.outcome !== 'hit' && (s.shooter.playerId === playerId || s.target.playerId === playerId))
      .map((s) => {
        const role = s.shooter.playerId === playerId ? ('shooter' as const) : ('target' as const);
        const other = role === 'shooter' ? s.target : s.shooter;
        return { shotId: s.id, outcome: s.outcome as 'blocked' | 'reflected', role, other: { name: other.name, emoji: other.emoji } };
      });
  }

  private hitFor(playerId: string): SabotageHit | null {
    if (this.status !== 'question_intro' && this.status !== 'answering') return null;
    const shot = this.sabotageShots.find((s) => s.questionIndex === this.questionIndex && s.victim?.playerId === playerId);
    if (!shot) return null;
    const reflected = shot.outcome === 'reflected';
    const answering = this.status === 'answering';
    const started = this.phaseStartedAt ?? this.now;
    return {
      shotId: shot.id,
      effect: shot.effect,
      from: reflected
        ? { playerId: shot.target.playerId, name: shot.target.name, emoji: shot.target.emoji }
        : { playerId: shot.shooter.playerId, name: shot.shooter.name, emoji: shot.shooter.emoji },
      questionIndex: shot.questionIndex,
      durationMs: shot.effect === 'fog' ? this.config.sabotageFogMs : shot.effect === 'ink' ? this.config.sabotageInkMs : null,
      activeFrom: answering ? Math.max(started, shot.at) : null,
      order: shot.order,
      reflected,
    };
  }

  /** Počet nábojů hráče (pro boty). */
  chargesOf(playerId: string): number {
    return this.statsOf(playerId).sabotageCharges;
  }

  // ===========================================================================
  // Trest pro posledního (rozhodnutí 92)
  // ===========================================================================

  /** Je ve hře koho potrestat (člověk) a kdo by hlasoval? */
  private canPunish(): boolean {
    if (this.players.size < 2) return false;
    for (const p of this.players.values()) if (!p.isBot) return true;
    return false;
  }

  /** Ve scoreboardu: spustí další `next` trest? */
  get punishmentDue(): boolean {
    return (
      this.status === 'scoreboard' &&
      this.punishmentDoneAfter !== this.questionIndex &&
      isPunishmentRound(this.questionIndex, this.quiz.questions.length, this.config) &&
      this.canPunish()
    );
  }

  private startPunishment(): void {
    if (this.order?.phase === 'choosing') this.resolveOrder(null, 'random', { stay: false });
    const board = this.leaderboard();
    const pid = pickPunished(
      board.map((e) => ({ playerId: e.playerId, rank: e.rank, isBot: e.isBot, connected: (this.players.get(e.playerId)?.sockets ?? 0) > 0 })),
      this.deps.rng,
    );
    const player = pid ? this.players.get(pid) : undefined;
    if (!player) throw conflict('NO_PUNISHMENT_CANDIDATE', 'Ve hře není žádný člověk, koho potrestat (boti tresty nedostávají).');
    const tasks = this.config.punishmentTasks;
    const taskIndex = pickTask(tasks.length, this.usedPunishmentTasks, null, this.deps.rng);
    this.usedPunishmentTasks.push(taskIndex);
    this.bots.stop();
    this.punishment = {
      id: `t_${randomId(4)}`,
      afterQuestionIndex: this.questionIndex,
      playerId: player.id,
      player: { name: player.name, emoji: player.emoji, color: player.color },
      taskIndex,
      task: tasks[taskIndex] ?? '',
      phase: this.config.punishmentReadSec > 0 ? 'reading' : 'voting',
      votes: {},
      passed: null,
      bonus: this.config.punishmentBonus,
      rerolls: 0,
    };
    if (this.punishment.phase === 'reading') {
      // Nejdřív se úkol čte (velký odpočet), hlasování přijde až potom (čas nebo Enter).
      this.enter('punishment', this.config.punishmentReadSec * 1000);
    } else {
      this.enter('punishment', this.config.punishmentVoteSec * 1000);
      if (!this.paused) this.bots.onPunishmentVoting();
    }
    this.emit('punishment_started', this.punishmentEventData());
  }

  /** Konec čtení úkolu (čas, Enter, Kapitán): začne hlasování Splnil / Nesplnil. */
  startPunishmentVoting(): void {
    const p = this.punishment;
    if (this.status !== 'punishment' || !p || p.phase !== 'reading') throw conflict('PUNISHMENT_NOT_READING', 'Úkol se teď nečte.');
    p.phase = 'voting';
    this.enter('punishment', this.config.punishmentVoteSec * 1000);
    if (!this.paused) this.bots.onPunishmentVoting();
    this.emit('punishment_vote_started', this.punishmentEventData());
  }

  private punishmentEventData(): Record<string, unknown> {
    const info = this.punishmentInfo();
    return info ? { ...info } : {};
  }

  private voterCount(): number {
    const p = this.punishment;
    if (!p) return 0;
    return this.players.size - (this.players.has(p.playerId) ? 1 : 0);
  }

  /** Kapitán spustí trest ručně (ve scoreboardu, i mimo pravidelné kolo). */
  startPunishmentManually(): void {
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (this.status !== 'scoreboard') throw conflict('PUNISHMENT_NOT_ALLOWED', 'Trest jde spustit jen ve stavu scoreboard (po pořadí).');
    this.assertNoInterlude();
    if (!this.canPunish()) throw conflict('NO_PUNISHMENT_CANDIDATE', 'Ve hře není člověk, koho potrestat (boti tresty nedostávají), nebo nemá kdo hlasovat.');
    this.startPunishment();
  }

  /** Hlas hráče Splnil / Nesplnil. */
  votePunishment(playerId: string, vote: PunishmentVote): { yes: number; no: number } {
    this.getPlayer(playerId);
    const p = this.punishment;
    if (this.status === 'punishment' && p?.phase === 'reading') throw conflict('PUNISHMENT_VOTE_CLOSED', 'Úkol se ještě čte — hlasuje se po odpočtu.');
    if (this.status !== 'punishment' || !p || p.phase !== 'voting') throw conflict('PUNISHMENT_VOTE_CLOSED', 'Teď se o trestu nehlasuje.');
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená, hlasování je zamčené.');
    if (playerId === p.playerId) throw conflict('PUNISHED_CANNOT_VOTE', 'Sám o sobě nehlasuješ — teď předváděj!');
    if (p.votes[playerId]) throw conflict('ALREADY_VOTED', 'Už jsi hlasoval.');
    p.votes[playerId] = vote;
    const t = tallyVotes(Object.values(p.votes));
    this.emit('punishment_vote', { punishmentId: p.id, yes: t.yes, no: t.no, voterCount: this.voterCount() });
    this.touch();
    if (Object.keys(p.votes).length >= this.voterCount()) this.endPunishmentVote();
    return { yes: t.yes, no: t.no };
  }

  /** Ukončí hlasování (čas, všichni hlasovali, Enter, Kapitán): většina Splnil → bonus. */
  endPunishmentVote(): void {
    const p = this.punishment;
    if (this.status !== 'punishment' || !p || p.phase !== 'voting') throw conflict('PUNISHMENT_VOTE_CLOSED', 'Teď žádné hlasování neběží.');
    this.bots.stopVotes();
    const t = tallyVotes(Object.values(p.votes));
    p.phase = 'result';
    p.passed = t.passed;
    const stats = this.stats.get(p.playerId);
    if (t.passed && stats) {
      stats.points += p.bonus;
      stats.bonusPoints += p.bonus;
    }
    this.enter('punishment', this.config.autopilot ? this.config.punishmentResultSec * 1000 : null);
    this.emit('punishment_ended', this.punishmentEventData());
  }

  /** Kapitán přelosuje úkol (jen během hlasování): hlasy se nulují, odpočet běží znovu. */
  rerollPunishment(): void {
    const p = this.punishment;
    if (this.status !== 'punishment' || !p || p.phase === 'result') throw conflict('PUNISHMENT_NOT_ALLOWED', 'Přelosovat jde jen během čtení úkolu nebo hlasování o trestu.');
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    const tasks = this.config.punishmentTasks;
    const taskIndex = pickTask(tasks.length, this.usedPunishmentTasks, p.taskIndex, this.deps.rng);
    this.usedPunishmentTasks.push(taskIndex);
    p.taskIndex = taskIndex;
    p.task = tasks[taskIndex] ?? '';
    p.votes = {};
    p.rerolls++;
    this.bots.stopVotes();
    p.phase = this.config.punishmentReadSec > 0 ? 'reading' : 'voting';
    if (p.phase === 'reading') this.enter('punishment', this.config.punishmentReadSec * 1000);
    else {
      this.enter('punishment', this.config.punishmentVoteSec * 1000);
      this.bots.onPunishmentVoting();
    }
    this.emit('punishment_started', { ...this.punishmentEventData(), reroll: true });
  }

  /** Přeskočí trest: v `punishment` bez bonusu rovnou dál, ve scoreboardu zruší trest, který je na řadě. */
  skipPunishment(): void {
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (this.status === 'scoreboard' && this.punishmentDue) {
      this.punishmentDoneAfter = this.questionIndex;
      this.persist();
      this.emitStateChanged();
      this.touch();
      return;
    }
    if (this.status !== 'punishment' || !this.punishment) throw conflict('NO_PUNISHMENT', 'Žádný trest teď neběží ani není na řadě.');
    if (this.punishment.phase !== 'result') this.emit('punishment_ended', { ...this.punishmentEventData(), skipped: true });
    const step = nextStep('punishment', this.questionIndex, this.quiz.questions.length);
    this.leavePunishment();
    if (step?.status === 'question_intro') this.beginQuestion(step.questionIndex as number);
    else this.enterPodium();
  }

  private leavePunishment(): void {
    this.bots.stopVotes();
    this.punishmentDoneAfter = this.questionIndex;
    this.punishment = null;
  }

  private onPunishmentPlayerLeft(id: string): void {
    const p = this.punishment;
    if (p?.phase === 'reading' && id === p.playerId) {
      // Potrestaný odešel ještě při čtení: rovnou výsledek bez bonusu.
      p.phase = 'voting';
      p.votes = {};
      this.endPunishmentVote();
      return;
    }
    if (!p || p.phase !== 'voting') return;
    delete p.votes[id];
    if (id === p.playerId) {
      // Potrestaný odešel: hlasování končí bez bonusu.
      p.votes = {};
      this.endPunishmentVote();
      return;
    }
    if (!this.paused && Object.keys(p.votes).length >= this.voterCount()) this.endPunishmentVote();
  }

  punishmentInfo(): PunishmentInfo | null {
    const p = this.punishment;
    if (this.status !== 'punishment' || !p) return null;
    const live = this.players.get(p.playerId);
    const t = tallyVotes(Object.values(p.votes));
    return {
      id: p.id,
      afterQuestionIndex: p.afterQuestionIndex,
      player: { playerId: p.playerId, name: live?.name ?? p.player.name, emoji: live?.emoji ?? p.player.emoji, color: live?.color ?? p.player.color },
      task: p.task,
      phase: p.phase,
      yes: t.yes,
      no: t.no,
      voterCount: this.voterCount(),
      passed: p.passed,
      bonus: p.bonus,
      rerolls: p.rerolls,
      votes: t.yes + t.no,
      verdict: p.passed,
    };
  }

  punishmentFor(playerId: string): PlayerPunishment | null {
    const p = this.punishment;
    if (this.status !== 'punishment' || !p) return null;
    const isPunished = p.playerId === playerId;
    const myVote = p.votes[playerId] ?? null;
    return { isPunished, myVote, canVote: !isPunished && myVote === null && p.phase === 'voting' && !this.paused };
  }

  // ===========================================================================
  // Posádky (rozhodnutí 103)
  // ===========================================================================

  private humanVoteTally(): { teams: number; solo: number; voters: number } {
    let teams = 0;
    let solo = 0;
    let voters = 0;
    for (const p of this.players.values()) {
      if (p.isBot) continue;
      voters++;
      const v = this.teamVotes.get(p.id);
      if (v === 'teams') teams++;
      else if (v === 'solo') solo++;
    }
    return { teams, solo, voters };
  }

  /** Hlas hráče v lobby: posádky / každý sám (jde změnit, dokud hra nezačne). */
  voteTeams(playerId: string, choice: TeamChoice): { teams: number; solo: number; voters: number } {
    const player = this.getPlayer(playerId);
    if (this.status !== 'lobby') throw conflict('TEAM_VOTE_CLOSED', 'O posádkách se hlasuje jen v lobby, před startem hry.');
    if (this.config.teamMode !== 'vote') {
      throw conflict('TEAM_VOTE_CLOSED', this.config.teamMode === 'teams' ? 'Kapitán už rozhodl: hraje se v posádkách.' : 'Kapitán už rozhodl: hraje každý sám.');
    }
    if (player.isBot) throw conflict('TEAM_VOTE_CLOSED', 'Boti o posádkách nehlasují.');
    this.teamVotes.set(playerId, choice);
    this.persist();
    const tally = this.humanVoteTally();
    this.emit('team_vote', { playerId, name: player.name, choice, ...tally });
    this.touch();
    return tally;
  }

  /** Rozhodne režim (hlasy / config) a v režimu posádek náhodně rozdělí hráče. Volá se při `rules` a `start`. */
  private resolveTeams(): void {
    const decision = decideMode(this.humanVoteTally(), this.players.size, this.config);
    this.teamPlay = decision.mode;
    this.teamNote = decision.note;
    this.teamOf.clear();
    this.activeTeams = [];
    if (decision.mode === 'teams') this.dealTeams();
    this.emit('teams_assigned', {
      mode: this.teamPlay,
      note: this.teamNote,
      teams: this.teamStandings().map((t) => ({ id: t.id, name: t.name, members: t.members.map((m) => m.name) })),
    });
  }

  private dealTeams(): void {
    const count = teamCountFor(this.players.size, this.config);
    const players = [...this.players.values()].sort((a, b) => a.joinedSeq - b.joinedSeq).map((p) => ({ id: p.id, isBot: p.isBot }));
    const assigned = assignTeams(players, count, this.deps.rng);
    this.teamOf.clear();
    for (const [id, team] of assigned) this.teamOf.set(id, team);
    this.activeTeams = TEAM_DEFS.slice(0, count).map((t) => t.id);
  }

  joinSmallestTeam(playerId: string): void {
    const sizes = new Map<TeamId, number>(this.activeTeams.map((t) => [t, 0] as const));
    for (const [id, t] of this.teamOf) if (id !== playerId && sizes.has(t)) sizes.set(t, (sizes.get(t) ?? 0) + 1);
    const team = smallestTeam(sizes, this.deps.rng);
    if (team) this.teamOf.set(playerId, team);
    this.persist();
  }

  /** Kapitán přepíše režim / počet posádek / znovu rozdělí (jen před první otázkou). */
  configureTeams(patch: { mode?: TeamMode | undefined; teamCount?: number | undefined; reshuffle?: boolean | undefined }): void {
    if (this.status !== 'lobby' && this.status !== 'rules') throw conflict('TEAMS_LOCKED', 'Posádky jdou měnit jen v lobby a při pravidlech, před první otázkou.');
    const next = { ...this.config };
    if (patch.mode !== undefined) next.teamMode = patch.mode;
    if (patch.teamCount !== undefined) next.teamCount = patch.teamCount;
    this.config = next;
    // Při pravidlech se rozdělení hned přepočítá (karta posádek se obnoví), v lobby až při startu.
    if (this.status === 'rules') {
      if (patch.mode !== undefined || patch.teamCount !== undefined) this.resolveTeams();
      else if (patch.reshuffle && this.teamPlay === 'teams') {
        this.dealTeams();
        this.emit('teams_assigned', { mode: this.teamPlay, note: this.teamNote, reshuffled: true });
      }
    }
    this.persist();
    this.emitStateChanged();
    this.touch();
  }

  teamRef(id: TeamId): TeamRef {
    const d = teamDef(id);
    return { id: d.id, name: d.name, genitive: d.genitive, emoji: d.emoji, color: d.color, mascot: d.mascot };
  }

  teamOfPlayer(playerId: string): TeamRef | null {
    if (this.teamPlay !== 'teams') return null;
    const t = this.teamOf.get(playerId);
    return t ? this.teamRef(t) : null;
  }

  /** Pořadí posádek (průměr bodů členů). Mimo režim posádek prázdné. */
  teamStandings(board: LeaderboardEntry[] = this.leaderboard()): TeamStanding[] {
    if (this.teamPlay !== 'teams' || this.activeTeams.length === 0) return [];
    const inputs = board
      .filter((e) => this.teamOf.has(e.playerId))
      .map((e) => ({ teamId: this.teamOf.get(e.playerId) as TeamId, points: e.points, previousPoints: e.points - e.lastPoints }));
    const scores = teamScores(inputs, this.activeTeams, this.records.size > 1);
    return scores.map((sc) => ({
      ...this.teamRef(sc.teamId),
      rank: sc.rank,
      points: sc.points,
      totalPoints: sc.totalPoints,
      memberCount: sc.memberCount,
      previousRank: sc.previousRank,
      rankChange: sc.previousRank === null ? 0 : sc.previousRank - sc.rank,
      members: board
        .filter((e) => this.teamOf.get(e.playerId) === sc.teamId)
        .map((e) => ({ playerId: e.playerId, name: e.name, emoji: e.emoji, color: e.color, isBot: e.isBot, points: e.points, rank: e.rank })),
    }));
  }

  teamsInfo(board?: LeaderboardEntry[]): TeamsInfo {
    const resolved = this.teamPlay;
    return {
      mode: this.config.teamMode,
      resolved,
      vote: this.humanVoteTally(),
      teamCount: resolved === 'teams' ? this.activeTeams.length : resolved === 'solo' ? 0 : teamCountFor(this.players.size, this.config),
      note: this.teamNote,
      standings: resolved === 'teams' ? this.teamStandings(board) : [],
    };
  }

  // ===========================================================================
  // Kapitánský rozkaz a královský výnos (rozhodnutí 104)
  // ===========================================================================

  /** Rozkaz platný pro otázku `index` (vybraný), jinak null. */
  private activeOrderFor(index: number): OrderRun | null {
    const o = this.order;
    // Zvrat „Vzpoura na palubě“: na jeho otázku rozkazy neplatí.
    if (this.activeTwistFor(index)?.type === 'mutiny') return null;
    return o && o.phase === 'chosen' && o.forQuestionIndex === index ? o : null;
  }

  /** Zasahuje platný rozkaz (kraken / mlha) hráče na aktuální otázce? */
  private orderAffects(playerId: string, o: OrderRun): boolean {
    return isAffectedByOrder(playerId, this.teamOf.get(playerId) ?? null, o.chooserId, o.chooserTeam);
  }

  /**
   * Okno pro odpověď hráče v ms od začátku odpovídání: kraken zkrátí konec, mlha (rozkaz i zvrat) posune začátek.
   * Nejdřív se spočítá konec (po krakenovi), mlha se pak omezí tak, aby zbylo aspoň `fogMinAnswerMs` na odpověď
   * (fromMs < limitMs vždy, i když se mlha a kraken sejdou).
   */
  answerWindowFor(playerId: string): { fromMs: number; limitMs: number } {
    const q = this.currentQuestion();
    const fullMs = q ? this.timeLimitMs(q) : 0;
    const o = this.activeOrderFor(this.questionIndex);
    const affected = !!o && this.orderAffects(playerId, o);
    const limitMs = affected && o!.choice === 'kraken' ? krakenLimitMs(fullMs, this.config) : fullMs;
    let fogMs = this.activeTwistFor(this.questionIndex)?.type === 'fog_all' ? this.config.twistFogMs : 0;
    if (affected && o!.choice === 'fog') fogMs = Math.max(fogMs, this.config.orderFogMs);
    // Na odpověď zbude aspoň fogMinAnswerMs (je-li limit kratší, mlha nebude vůbec).
    const fromMs = Math.max(0, Math.min(fogMs, limitMs - this.config.fogMinAnswerMs));
    return { fromMs, limitMs };
  }

  /** Čas (epoch ms), kdy se hráči odkryjí odpovědi (mlha z rozkazu nebo zvratu); null bez mlhy / mimo odpovídání. */
  answersVisibleAtFor(playerId: string): number | null {
    if (this.status !== 'answering' || this.phaseStartedAt === null) return null;
    const w = this.answerWindowFor(playerId);
    return w.fromMs > 0 ? this.phaseStartedAt + w.fromMs : null;
  }

  /** Při vstupu do scoreboardu: přijde výběr rozkazu? */
  private orderDueNow(): boolean {
    return this.orderDoneAfter !== this.questionIndex && this.players.size > 0 && isOrderRound(this.questionIndex, this.quiz.questions.length, this.config);
  }

  private enterScoreboard(): void {
    if (this.orderDueNow()) {
      this.offerOrder();
      return;
    }
    this.enter('scoreboard', this.config.autopilot ? this.config.scoreboardSec * 1000 : null);
  }

  /** Lídr (v posádkách nejlepší z vedoucí posádky) dostane nabídku rozkazů na příští otázku. */
  private offerOrder(): void {
    const board = this.leaderboard();
    const leadingTeam = this.teamPlay === 'teams' ? (this.teamStandings(board)[0]?.id ?? null) : null;
    const chooserId = pickChooser(
      board.map((e) => ({ playerId: e.playerId, rank: e.rank, teamId: this.teamOf.get(e.playerId) ?? null })),
      leadingTeam,
    );
    const chooser = chooserId ? this.players.get(chooserId) : undefined;
    if (!chooser) {
      this.enter('scoreboard', this.config.autopilot ? this.config.scoreboardSec * 1000 : null);
      return;
    }
    const ms = this.config.orderChoiceSec * 1000;
    this.orderDoneAfter = this.questionIndex;
    this.order = {
      id: `o_${randomId(4)}`,
      forQuestionIndex: this.questionIndex + 1,
      source: 'leader',
      chooserId: chooser.id,
      chooser: { name: chooser.name, emoji: chooser.emoji, color: chooser.color },
      chooserTeam: this.teamPlay === 'teams' ? (this.teamOf.get(chooser.id) ?? null) : null,
      phase: 'choosing',
      options: pickOrderOptions(this.config, this.deps.rng),
      choice: null,
      chosenBy: null,
      endsAt: this.now + ms,
      bonanzaWinner: null,
    };
    this.enter('scoreboard', ms);
    this.emit('order_offered', { orderId: this.order.id, chooser: { playerId: chooser.id, name: chooser.name }, options: this.order.options, forQuestionIndex: this.order.forQuestionIndex });
    if (!this.paused) this.bots.onOrderChoosing();
  }

  /** Kapitán / agent nabídne rozkaz ručně (ve scoreboardu, i mimo pravidelné kolo; ne po poslední otázce). */
  offerOrderManually(): void {
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (this.status !== 'scoreboard') throw conflict('ORDER_NOT_ALLOWED', 'Rozkaz jde nabídnout jen ve stavu scoreboard (po pořadí).');
    if (this.questionIndex + 1 >= this.quiz.questions.length) throw conflict('ORDER_NOT_ALLOWED', 'Po poslední otázce už rozkaz nemá na co platit.');
    if (this.order?.phase === 'choosing') throw conflict('ORDER_NOT_ALLOWED', 'Rozkaz se už vybírá.');
    this.assertNoInterlude();
    this.offerOrder();
  }

  /** Lídr vybere rozkaz (jen z nabídky, jen ve fázi výběru). */
  chooseOrder(playerId: string, choice: OrderType): CaptainOrderInfo {
    const o = this.order;
    if (this.status !== 'scoreboard' || !o || o.phase !== 'choosing') throw conflict('ORDER_NOT_CHOOSING', 'Teď se žádný rozkaz nevybírá.');
    if (o.chooserId !== playerId) throw conflict('NOT_ORDER_CHOOSER', `Rozkaz vybírá ${o.chooser.name}, ne ty.`);
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (!o.options.includes(choice)) throw badRequest('INVALID_ORDER', `Tenhle rozkaz není v nabídce (${o.options.join(', ')}).`);
    this.resolveOrder(choice, 'player');
    return this.orderInfo() as CaptainOrderInfo;
  }

  /** Admin vybere za lídra (bez `choice` náhodně z nabídky). */
  chooseOrderAsAdmin(choice?: OrderType): void {
    const o = this.order;
    if (this.status !== 'scoreboard' || !o || o.phase !== 'choosing') throw conflict('ORDER_NOT_CHOOSING', 'Teď se žádný rozkaz nevybírá.');
    if (choice !== undefined && !o.options.includes(choice)) throw badRequest('INVALID_ORDER', `Tenhle rozkaz není v nabídce (${o.options.join(', ')}).`);
    this.resolveOrder(choice ?? null, choice ? 'admin' : 'random');
  }

  /** Zruší nabídnutý i vybraný rozkaz (na příští otázku nic neplatí). */
  cancelOrder(): void {
    if (!this.order) throw conflict('NO_ORDER', 'Žádný rozkaz teď neplatí ani se nevybírá.');
    const wasChoosing = this.order.phase === 'choosing';
    this.order = null;
    this.bots.stopOrder();
    if (wasChoosing && this.status === 'scoreboard') this.enter('scoreboard', this.config.autopilot ? this.config.scoreboardSec * 1000 : null);
    else {
      this.persist();
      this.touch();
    }
  }

  /** Rozhodne rozkaz (volba / los). `stay` = zůstat ve scoreboardu a oznámit (výchozí); jinak jen nastavit. */
  private resolveOrder(choice: OrderType | null, by: 'player' | 'random' | 'admin', opts: { stay?: boolean } = {}): void {
    const o = this.order;
    if (!o || o.phase !== 'choosing') return;
    this.bots.stopOrder();
    o.choice = choice ?? (o.options[Math.floor(this.deps.rng() * o.options.length)] as OrderType);
    o.chosenBy = by;
    o.phase = 'chosen';
    o.endsAt = null;
    this.applyOrderInstantEffects(o);
    this.emit('order_chosen', { orderId: o.id, choice: o.choice, chosenBy: by, chooser: { playerId: o.chooserId, name: o.chooser.name }, forQuestionIndex: o.forQuestionIndex, source: o.source });
    if (opts.stay === false || this.status !== 'scoreboard') {
      this.persist();
      this.touch();
      return;
    }
    this.enter('scoreboard', this.config.autopilot ? this.config.scoreboardSec * 1000 : null);
  }

  /** Štít pro kapitána se rozdá hned (nahradí, co držel). */
  private applyOrderInstantEffects(o: OrderRun): void {
    if (o.choice === 'shield' && o.chooserId && this.config.sabotageEnabled) {
      const st = this.stats.get(o.chooserId);
      if (st) st.powerup = 'shield';
    }
  }

  orderInfo(): CaptainOrderInfo | null {
    const o = this.order;
    if (!o) return null;
    const current = this.status === 'question_intro' || this.status === 'answering' || this.status === 'reveal';
    const visible = this.status === 'scoreboard' || this.status === 'punishment' || (current && o.forQuestionIndex === this.questionIndex);
    if (!visible) return null;
    return {
      id: o.id,
      forQuestionIndex: o.forQuestionIndex,
      source: o.source,
      chooser: { playerId: o.chooserId, name: o.chooser.name, emoji: o.chooser.emoji, color: o.chooser.color, teamId: o.chooserTeam },
      phase: o.phase,
      options: o.options,
      choice: o.choice,
      chosenBy: o.chosenBy,
      endsAt: o.phase === 'choosing' && !this.paused ? o.endsAt : null,
      bonanzaWinner: this.status === 'reveal' ? o.bonanzaWinner : null,
    };
  }

  orderFor(playerId: string): PlayerOrder | null {
    const info = this.orderInfo();
    const o = this.order;
    if (!info || !o) return null;
    const isChooser = info.chooser.playerId === playerId;
    let affected = false;
    let answerEndsAt: number | null = null;
    let answersVisibleAt: number | null = null;
    if (o.phase === 'chosen' && (o.choice === 'kraken' || o.choice === 'fog') && this.orderAffects(playerId, o)) {
      affected = true;
      if (this.status === 'answering' && this.phaseStartedAt !== null) {
        const w = this.answerWindowFor(playerId);
        if (o.choice === 'kraken') answerEndsAt = this.phaseStartedAt + w.limitMs;
        else answersVisibleAt = this.phaseStartedAt + w.fromMs;
      }
    }
    return { isChooser, canChoose: isChooser && info.phase === 'choosing' && !this.paused, affected, answerEndsAt, answersVisibleAt };
  }

  /** Výnos minulého Krále moří platí jako rozkaz na 1. otázku (vybírající = hráč se stejným jménem, když hraje). */
  private applyInheritedDecree(): void {
    const d = this.inheritedDecree;
    if (!d || !this.config.kingDecreeEnabled) return;
    if (d.decree === 'shield' && !this.config.sabotageEnabled) return;
    const key = nameKey(d.kingName);
    const king = [...this.players.values()].find((p) => nameKey(p.name) === key) ?? null;
    this.order = {
      id: `o_${randomId(4)}`,
      forQuestionIndex: 0,
      source: 'king',
      chooserId: king?.id ?? null,
      chooser: { name: d.kingName, emoji: d.emoji, color: d.color },
      chooserTeam: king && this.teamPlay === 'teams' ? (this.teamOf.get(king.id) ?? null) : null,
      phase: 'chosen',
      options: [d.decree],
      choice: d.decree,
      chosenBy: 'player',
      endsAt: null,
      bonanzaWinner: null,
    };
    this.applyOrderInstantEffects(this.order);
    this.emit('order_chosen', { orderId: this.order.id, choice: d.decree, chosenBy: 'player', chooser: { playerId: king?.id ?? null, name: d.kingName }, forQuestionIndex: 0, source: 'king' });
  }

  /** Na stupních: vítěz (Král moří) dostane nabídku výnosů pro příští hru (boti ne). */
  private crownKing(): void {
    this.king = null;
    if (!this.config.kingDecreeEnabled) return;
    const winner = this.leaderboard()[0];
    if (!winner || winner.isBot) return;
    const options = pickOrderOptions({ ...this.config, orderOptionCount: Math.max(3, this.config.orderOptionCount) }, this.deps.rng);
    this.king = { playerId: winner.playerId, options, decree: null };
  }

  /** Král moří vybere výnos pro příští hru; uloží se na serveru a platí v příští založené hře. */
  chooseDecree(playerId: string, decree: OrderType): KingInfo {
    const k = this.king;
    if ((this.status !== 'podium' && this.status !== 'finished') || !k) throw conflict('DECREE_NOT_NOW', 'Výnos vybírá Král moří na konci hry.');
    if (k.playerId !== playerId) throw conflict('NOT_KING', 'Výnos vybírá jen Král moří (vítěz hry).');
    if (k.decree !== null) throw conflict('DECREE_ALREADY_CHOSEN', 'Výnos už je vydaný.');
    if (!k.options.includes(decree)) throw badRequest('INVALID_ORDER', `Tenhle výnos není v nabídce (${k.options.join(', ')}).`);
    const p = this.getPlayer(playerId);
    k.decree = decree;
    const pending: PendingDecree = { decree, kingName: p.name, emoji: p.emoji, color: p.color, fromGameId: this.id, at: this.now };
    this.deps.db.setSetting(DECREE_SETTING, JSON.stringify(pending));
    this.persist();
    this.emit('king_decree', { playerId, name: p.name, decree });
    this.touch();
    return this.kingInfo() as KingInfo;
  }

  kingInfo(): KingInfo | null {
    const k = this.king;
    if (!k || (this.status !== 'podium' && this.status !== 'finished')) return null;
    const p = this.players.get(k.playerId);
    if (!p) return null;
    return { playerId: p.id, name: p.name, emoji: p.emoji, color: p.color, isBot: p.isBot, options: k.options, decree: k.decree };
  }

  // ===========================================================================
  // Power-upy (rozhodnutí 105)
  // ===========================================================================

  /** Kapitán dá hráči power-up (nahradí, co držel). */
  grantPowerup(playerId: string, type: PowerupType): PowerupType {
    this.getPlayer(playerId);
    (this.stats.get(playerId) as PlayerStats).powerup = type;
    this.persist();
    this.touch();
    return type;
  }

  powerupOf(playerId: string): PowerupType | null {
    return this.statsOf(playerId).powerup ?? null;
  }

  // ===========================================================================
  // Ukládání
  // ===========================================================================

  // ===========================================================================
  // Kolo štěstí a zvraty (rozhodnutí „Dynamika“) — mezihry uvnitř scoreboardu
  // ===========================================================================

  /**
   * Enter ve scoreboardu (po výběru rozkazu): kolo štěstí čeká → roztočit; výsledek kola → další kolo / zvrat;
   * zvrat → oznámit. Vrací true, když Enter „spotřeboval“ (zůstává se ve scoreboardu).
   */
  private scoreboardInterlude(): boolean {
    if (this.casino?.phase === 'waiting') {
      this.spinCasinoNow('auto');
      return true;
    }
    if (this.casino?.phase === 'result') this.casino = null;
    if (this.startNextCasino()) return true;
    return this.maybeStartTwist();
  }

  private scoreboardDurationMs(): number | null {
    return this.config.autopilot ? this.config.scoreboardSec * 1000 : null;
  }

  /**
   * Mezihry ve scoreboardu (výběr rozkazu, čekající kolo štěstí) se navzájem vylučují: každá má vlastní časovač,
   * ruční spuštění jiné mezihry by ho přepsalo (a kolo by se ztratilo). Kód 409 `INTERLUDE_BUSY`.
   */
  private assertNoInterlude(): void {
    if (this.order?.phase === 'choosing') throw conflict('INTERLUDE_BUSY', 'Právě se vybírá kapitánský rozkaz — počkej, až ho lídr vybere (nebo Enter vylosuje).');
    if (this.casino?.phase === 'waiting') throw conflict('INTERLUDE_BUSY', `Kolo štěstí čeká na roztočení (${this.casino.player.name}) — nejdřív ho roztoč nebo zruš.`);
  }

  /** Zahodí kolo štěstí; čekající (neroztočené) roztočení se vrátí hráči, aby se neztratilo. */
  private dropCasino(): void {
    const c = this.casino;
    if (!c) return;
    if (c.phase === 'waiting') {
      const st = this.stats.get(c.playerId);
      if (st) st.casinoSpins = Math.min(3, st.casinoSpins + 1);
    }
    this.casino = null;
  }

  /** Další hráč s čekajícím roztočením (nejlépe umístěný první); jen když po scoreboardu ještě přijde otázka. */
  private startNextCasino(): boolean {
    if (!this.config.casinoEnabled || this.questionIndex + 1 >= this.quiz.questions.length) return false;
    const next = this.leaderboard().find((e) => this.statsOf(e.playerId).casinoSpins > 0);
    if (!next) return false;
    this.startCasinoFor(next.playerId);
    return true;
  }

  private startCasinoFor(playerId: string): void {
    const player = this.getPlayer(playerId);
    const st = this.stats.get(playerId) as PlayerStats;
    st.casinoSpins = Math.max(0, st.casinoSpins - 1);
    this.casino = {
      id: `c_${randomId(4)}`,
      playerId,
      player: { name: player.name, emoji: player.emoji, color: player.color },
      phase: 'waiting',
      outcome: null,
      segment: null,
      spunBy: null,
      spunAt: null,
      pointsDelta: 0,
    };
    this.enter('scoreboard', this.config.casinoAutoSpinSec * 1000);
    this.emit('casino_started', { casinoId: this.casino.id, player: { playerId, name: player.name } });
  }

  /** Výsledky, které v téhle hře dávají smysl (koule a štít jen se zapnutými sabotážemi). */
  private casinoWeights(): Record<CasinoOutcome, number> {
    const w = { ...this.config.casinoWeights };
    if (!this.config.sabotageEnabled) {
      w.cannonball = 0;
      w.shield = 0;
    }
    return w;
  }

  /** Roztočí kolo: server rozhodne výsledek hned, klienti jen animují dojezd na výseč `segment`. */
  private spinCasinoNow(by: 'player' | 'auto' | 'admin', forced?: CasinoOutcome): void {
    const c = this.casino;
    if (!c || c.phase !== 'waiting') return;
    const outcome = forced ?? pickCasinoOutcome(this.casinoWeights(), this.deps.rng);
    const st = this.stats.get(c.playerId);
    const cfg = this.config;
    let delta = 0;
    if (st) {
      if (outcome === 'jackpot') delta = cfg.casinoJackpotPoints;
      else if (outcome === 'coins') delta = cfg.casinoCoinsPoints;
      else if (outcome === 'shark') delta = -Math.min(st.points, cfg.casinoSharkPoints);
      else if (outcome === 'double_next') st.casinoDoubleFor = this.questionIndex + 1;
      else if (outcome === 'cannonball') st.sabotageCharges = Math.min(Math.max(1, cfg.sabotageMaxCharges), st.sabotageCharges + 1);
      else if (outcome === 'shield') st.powerup = 'shield';
      st.points += delta;
      st.bonusPoints += delta;
    }
    c.phase = 'result';
    c.outcome = outcome;
    c.segment = wheelSegmentFor(outcome, this.deps.rng);
    c.spunBy = by;
    c.spunAt = this.now;
    c.pointsDelta = delta;
    this.enter('scoreboard', cfg.autopilot ? CASINO_SPIN_ANIM_MS + cfg.casinoResultSec * 1000 : null);
    this.emit('casino_spun', { casinoId: c.id, player: { playerId: c.playerId, name: c.player.name }, outcome, segment: c.segment, pointsDelta: delta, spunBy: by });
  }

  /** Hráč ťukne „Roztočit“. */
  spinCasino(playerId: string): CasinoInfo {
    const c = this.casino;
    if (this.status !== 'scoreboard' || !c || c.phase !== 'waiting') throw conflict('CASINO_NOT_WAITING', 'Kolo štěstí teď na nikoho nečeká.');
    if (c.playerId !== playerId) throw conflict('NOT_CASINO_PLAYER', `Kolo točí ${c.player.name}, ne ty.`);
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    this.spinCasinoNow('player');
    return this.casinoInfo() as CasinoInfo;
  }

  /** Kapitán / agent spustí kolo štěstí ve scoreboardu (hráč bez čekajícího roztočení ho dostane zdarma). */
  startCasinoManually(playerId?: string): void {
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (this.status !== 'scoreboard') throw conflict('CASINO_NOT_ALLOWED', 'Kolo štěstí jde spustit jen ve stavu scoreboard (po pořadí).');
    if (this.order?.phase === 'choosing') throw conflict('CASINO_NOT_ALLOWED', 'Právě se vybírá rozkaz — počkej na něj.');
    if (this.casino?.phase === 'waiting') throw conflict('CASINO_NOT_ALLOWED', 'Kolo už čeká na roztočení.');
    const board = this.leaderboard();
    const pid = playerId ?? board.find((e) => this.statsOf(e.playerId).casinoSpins > 0)?.playerId ?? board[0]?.playerId;
    if (!pid) throw conflict('NO_PLAYERS', 'Ve hře nikdo není.');
    const st = this.stats.get(this.getPlayer(pid).id) as PlayerStats;
    if (st.casinoSpins <= 0) st.casinoSpins = 1;
    this.startCasinoFor(pid);
  }

  /** Kapitán roztočí za hráče (volitelně s vynuceným výsledkem — test, show). */
  spinCasinoAsAdmin(outcome?: CasinoOutcome): void {
    if (this.status !== 'scoreboard' || this.casino?.phase !== 'waiting') throw conflict('CASINO_NOT_WAITING', 'Kolo štěstí teď na nikoho nečeká.');
    this.spinCasinoNow('admin', outcome);
  }

  /** Zruší čekající kolo (roztočení se vrátí hráči) nebo schová výsledek. */
  cancelCasino(): void {
    const c = this.casino;
    if (!c) throw conflict('NO_CASINO', 'Kolo štěstí teď neběží.');
    if (c.phase === 'waiting') {
      const st = this.stats.get(c.playerId);
      if (st) st.casinoSpins += 1;
    }
    this.casino = null;
    if (this.status === 'scoreboard') this.enter('scoreboard', this.scoreboardDurationMs());
  }

  casinoInfo(): CasinoInfo | null {
    const c = this.casino;
    if (this.status !== 'scoreboard' || !c) return null;
    const live = this.players.get(c.playerId);
    return {
      id: c.id,
      player: { playerId: c.playerId, name: live?.name ?? c.player.name, emoji: live?.emoji ?? c.player.emoji, color: live?.color ?? c.player.color },
      phase: c.phase,
      outcome: c.outcome,
      segment: c.segment,
      spunBy: c.spunBy,
      spunAt: c.spunAt,
      pointsDelta: c.pointsDelta,
      text: c.outcome ? casinoText(c.outcome, this.config) : null,
    };
  }

  casinoFor(playerId: string): PlayerCasino {
    const st = this.statsOf(playerId);
    const c = this.casino;
    return {
      spins: st.casinoSpins,
      canSpin: this.status === 'scoreboard' && c?.phase === 'waiting' && c.playerId === playerId && !this.paused,
      doubleNext: st.casinoDoubleFor !== null && st.casinoDoubleFor >= this.questionIndex,
    };
  }

  /** Zvrat platný na otázku `index` (oznámený i běžící). */
  private activeTwistFor(index: number): TwistRun | null {
    const t = this.twist;
    return t && t.forQuestionIndex === index ? t : null;
  }

  private twistPool(): TwistType[] {
    const types = this.config.twistTypes.filter((t) => t !== 'bottle' || this.config.sabotageEnabled);
    return types.length > 0 ? types : ['treasure_map'];
  }

  /** Jednou za scoreboard: padne zvrat na příští otázku? */
  private maybeStartTwist(): boolean {
    if (this.twistCheckedAfter === this.questionIndex) return false;
    this.twistCheckedAfter = this.questionIndex;
    if (this.players.size === 0) return false;
    if (!canTwistAfter(this.questionIndex, this.quiz.questions.length, this.lastTwistAfter, this.config)) return false;
    if (!rollTwist(this.config.twistChance, this.deps.rng)) return false;
    this.startTwist(pickTwist(this.twistPool(), this.twist?.type ?? null, this.deps.rng));
    return true;
  }

  private startTwist(type: TwistType): void {
    const cfg = this.config;
    const brief = (id: string): { playerId: string; name: string; emoji: string } => {
      const p = this.getPlayer(id);
      return { playerId: p.id, name: p.name, emoji: p.emoji };
    };
    const ids = [...this.players.keys()];
    let lucky: TwistRun['lucky'] = [];
    let ghost: TwistRun['ghost'] = null;
    if (type === 'bottle') {
      lucky = pickSome(ids, cfg.twistBottleCount, this.deps.rng).map(brief);
      for (const l of lucky) {
        const st = this.stats.get(l.playerId) as PlayerStats;
        st.sabotageCharges = Math.min(Math.max(1, cfg.sabotageMaxCharges), st.sabotageCharges + 1);
      }
    } else if (type === 'ghost') {
      const humans = ids.filter((id) => !this.players.get(id)?.isBot);
      const pool = humans.length > 0 ? humans : ids;
      const g = pool[Math.floor(this.deps.rng() * pool.length)];
      if (g) ghost = brief(g);
    }
    this.twistCheckedAfter = this.questionIndex;
    this.lastTwistAfter = this.questionIndex;
    this.twist = { id: `w_${randomId(4)}`, type, forQuestionIndex: this.questionIndex + 1, phase: 'announce', lucky, ghost };
    this.enter('scoreboard', cfg.autopilot ? cfg.twistAnnounceSec * 1000 : null);
    this.emit('twist_announced', { twistId: this.twist.id, type, forQuestionIndex: this.twist.forQuestionIndex, lucky, ghost });
  }

  /** Kapitán / agent vyvolá zvrat ručně (ve scoreboardu, ne před poslední otázkou). */
  triggerTwist(type?: TwistType): TwistInfo {
    if (this.paused) throw conflict('GAME_PAUSED', 'Hra je pozastavená.');
    if (this.status !== 'scoreboard') throw conflict('TWIST_NOT_ALLOWED', 'Zvrat jde vyvolat jen ve stavu scoreboard (po pořadí).');
    if (this.questionIndex + 2 >= this.quiz.questions.length) throw conflict('TWIST_NOT_ALLOWED', 'Před poslední otázkou zvrat nebude — poslední otázka je bez překvapení.');
    if (this.order?.phase === 'choosing' || this.casino?.phase === 'waiting') throw conflict('TWIST_NOT_ALLOWED', 'Právě běží výběr rozkazu nebo kolo štěstí — počkej na ně.');
    if (type === 'bottle' && !this.config.sabotageEnabled) throw badRequest('TWIST_NOT_AVAILABLE', 'Láhev se vzkazem rozdává dělové koule — sabotáže jsou ale vypnuté.');
    this.casino = null;
    this.startTwist(type ?? pickTwist(this.twistPool(), this.twist?.type ?? null, this.deps.rng));
    return this.twistInfo() as TwistInfo;
  }

  /** Zruší oznámený / běžící zvrat (rozdané koule z láhve zůstávají). */
  cancelTwist(): void {
    if (!this.twist) throw conflict('NO_TWIST', 'Žádný zvrat teď není oznámený.');
    // Během odpovídání by zrušení změnilo pravidla rozjeté otázky (Bleskové kolo: limit vs. časovač a bodování,
    // mlha: okno odpovědi) — server ho odmítne, zvrat doběhne s otázkou.
    if (this.status === 'answering' && this.twist.forQuestionIndex === this.questionIndex) {
      throw conflict('TWIST_RUNNING', 'Zvrat právě běží na otázce — zrušit ho jde před otázkou nebo po ní.');
    }
    this.twist = null;
    if (this.status === 'scoreboard') this.enter('scoreboard', this.scoreboardDurationMs());
    else {
      this.persist();
      this.emitStateChanged();
      this.touch();
    }
  }

  twistInfo(): TwistInfo | null {
    const t = this.twist;
    if (!t) return null;
    const announcing = t.phase === 'announce' && (this.status === 'scoreboard' || this.status === 'punishment');
    const running = t.forQuestionIndex === this.questionIndex && ['question_intro', 'answering', 'reveal', 'scoreboard'].includes(this.status);
    if (!announcing && !running) return null;
    const def = TWIST_DEFS[t.type];
    return {
      id: t.id,
      type: t.type,
      forQuestionIndex: t.forQuestionIndex,
      phase: announcing ? 'announce' : 'active',
      title: def.title,
      icon: def.icon,
      text: twistText(t.type, this.config, t.ghost?.name),
      lucky: t.lucky,
      ghost: t.ghost,
    };
  }

  snapshot(): Snapshot {

    return {
      v: 1,
      quiz: this.quiz,
      config: this.config,
      status: this.status,
      paused: this.paused,
      locked: this.locked,
      questionIndex: this.questionIndex,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      pausedRemainingMs: this.pausedRemainingMs,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      nextJoinSeq: this.nextJoinSeq,
      kickedTokens: [...this.kickedTokens],
      replacedTokens: [...this.replacedTokens],
      seq: this.seq,
      stats: Object.fromEntries(this.stats),
      prevRanks: Object.fromEntries(this.prevRanks),
      underdogs: Object.fromEntries(this.underdogs),
      reveal: this.reveal,
      sabotageShots: this.sabotageShots,
      punishment: this.punishment,
      punishmentDoneAfter: this.punishmentDoneAfter,
      usedPunishmentTasks: this.usedPunishmentTasks,
      rulesIndex: this.rulesIndex,
      podiumStage: this.podiumStage,
      teamVotes: Object.fromEntries(this.teamVotes),
      teamPlay: this.teamPlay,
      teamNote: this.teamNote,
      teamOf: Object.fromEntries(this.teamOf),
      activeTeams: this.activeTeams,
      order: this.order,
      orderDoneAfter: this.orderDoneAfter,
      king: this.king,
      inheritedDecree: this.inheritedDecree,
      orderSalt: this.orderSalt,
      casino: this.casino,
      twist: this.twist,
      twistCheckedAfter: this.twistCheckedAfter,
      lastTwistAfter: this.lastTwistAfter,
    };
  }

  /** Uloží snapshot hry a nově vyhodnocené odpovědi (volá se při každém přechodu). */
  persist(): void {
    if (this.disposed) return;
    const db = this.deps.db;
    const ts = this.now;
    db.transaction(() => {
      db.upsertGame({
        id: this.id,
        code: this.code,
        quiz_id: this.quiz.id,
        status: this.status,
        snapshot: JSON.stringify(this.snapshot()),
        created_at: this.createdAt,
        updated_at: ts,
      });
      for (const rec of this.dirtyRecords) {
        db.upsertAnswer({
          game_id: this.id,
          question_index: rec.questionIndex,
          player_id: rec.playerId,
          answer_index: rec.answerIndex,
          time_ms: rec.timeMs,
          correct: rec.correct ? 1 : 0,
          points: rec.points,
          data: JSON.stringify(rec),
        });
      }
    });
    this.dirtyRecords = [];
  }

  // Pomocné pro views: bezpečný přístup k odvozeným hodnotám
  streakNameFor(streak: number): string | null {
    return this.config.streakEnabled ? streakInfo(streak, this.config).name : null;
  }
}

function publicShot(shot: ShotRecord): SabotageShot {
  const { order: _order, ...rest } = shot;
  return rest;
}

export function emptyStats(): PlayerStats {
  return {
    points: 0,
    correctCount: 0,
    totalCorrectTimeMs: 0,
    streak: 0,
    bestStreak: 0,
    underdogPoints: 0,
    lastPoints: 0,
    rankHistory: {},
    sabotageCharges: 0,
    bonusPoints: 0,
    shotsFired: 0,
    hitsTaken: 0,
    fastestCorrectMs: null,
    wrongStreak: 0,
    worstWrongStreak: 0,
    powerup: null,
    casinoSpins: 0,
    casinoDoubleFor: null,
  };
}
