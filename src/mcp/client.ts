// Tenký typovaný REST klient nad /api/v1 — sdílí ho MCP, CLI i zátěžový skript.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { CasinoOutcome, GamePresetId, TwistType } from '../shared/schemas.ts';
import type { GamePreset } from '../shared/config.ts';
import type { AnnounceInput, GameAction, GameConfigOverride, OrderType, PowerupType, PunishmentVote, QuestionInput, QuizInput, SabotageEffect, TeamChoice, TeamMode } from '../shared/schemas.ts';
import type {
  AdminGameState,
  AdminPlayer,
  CaptainOrderInfo,
  GameStatus,
  GameSummary,
  JoinInfo,
  KingInfo,
  LeaderboardEntry,
  PendingDecree,
  Quiz,
  QuizSummary,
  RejoinLink,
  SabotageShot,
  TeamsInfo,
} from '../shared/types.ts';

/** Chyba z API (`{ error: { code, message } }`) nebo z transportu (server nedostupný). */
export class AnketovacApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AnketovacApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ClientOptions {
  baseUrl: string;
  /** Admin token (pro hráčské operace se předává zvlášť). */
  token: string;
  fetch?: typeof fetch;
  /** Zrušení všech rozběhlých požadavků (např. při vypnutí serveru). */
  signal?: AbortSignal;
}

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Jiný token než admin (hráč), nebo `null` = bez autorizace. */
  token?: string | null;
  /** Dodatečný limit v ms (např. pro long-poll). */
  timeoutMs?: number;
  raw?: boolean;
}

/**
 * Signál právě zpracovávaného volání nástroje MCP. `registerTools` v něm pouští handler, `request()` ho připojí
 * k fetch → když se MCP klient odpojí (nebo zruší volání), zruší se i interní REST požadavek (např. long-poll `wait`).
 */
export const callSignal = new AsyncLocalStorage<AbortSignal>();

export interface ActionTransition {
  action: GameAction;
  from: GameStatus;
  to: GameStatus;
}

export interface AnnounceResult {
  id: string;
  queued: boolean;
  /** Zobrazuje se hned. */
  shownNow: boolean;
  /** `now` | `after_question` (čeká na konec otázky) | `after_previous` (čeká na hlášení před ním). */
  willShow: 'now' | 'after_question' | 'after_previous';
  position: number;
  queueLength: number;
}

export type PunishmentCommand = 'start' | 'reroll' | 'skip' | 'end-vote' | 'start-vote';
export type CasinoCommand = 'start' | 'spin' | 'cancel';
export type OrderCommand = 'offer' | 'choose' | 'cancel';
export interface FeatureFlags {
  sabotageEnabled?: boolean;
  punishmentEnabled?: boolean;
  ordersEnabled?: boolean;
  powerupsEnabled?: boolean;
  kingDecreeEnabled?: boolean;
  casinoEnabled?: boolean;
  twistsEnabled?: boolean;
}

export interface WaitResult {
  timedOut: boolean;
  eventSeq: number;
  state: AdminGameState;
}

export interface ResultsPayload {
  [key: string]: unknown;
}

export class AnketovacClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly signal: AbortSignal | undefined;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? fetch;
    this.signal = opts.signal;
  }

  async request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}/api/v1${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const token = opts.token === undefined ? this.token : opts.token;
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const signals: AbortSignal[] = [];
    if (this.signal) signals.push(this.signal);
    const callScoped = callSignal.getStore();
    if (callScoped) signals.push(callScoped);
    if (opts.timeoutMs) signals.push(AbortSignal.timeout(opts.timeoutMs));

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        ...(signals.length ? { signal: AbortSignal.any(signals) } : {}),
      });
    } catch (err) {
      const cause = err instanceof Error ? err.message : String(err);
      throw new AnketovacApiError(0, 'UNREACHABLE', `Server Anketovače na ${this.baseUrl} neodpovídá (${cause}). Běží \`npm start\`?`);
    }
    const text = await res.text();
    if (!res.ok) {
      let code = `HTTP_${res.status}`;
      let message = text || res.statusText;
      let details: unknown;
      try {
        const parsed = JSON.parse(text) as { error?: { code?: string; message?: string; details?: unknown } };
        if (parsed.error) {
          code = parsed.error.code ?? code;
          message = parsed.error.message ?? message;
          details = parsed.error;
        }
      } catch {
        // tělo není JSON
      }
      throw new AnketovacApiError(res.status, code, message, details);
    }
    if (opts.raw) return text as T;
    return (text ? JSON.parse(text) : undefined) as T;
  }

  // --- systém ---
  health = () => this.request<{ ok: boolean; version: string; uptimeSec: number }>('GET', '/health', { token: null });
  info = () => this.request<Record<string, any>>('GET', '/info');
  tunnelStatus = () => this.request<{ mode: string; state: string; url: string | null; connections: number; restarts: number; message: string | null; since: number | null; pid: number | null }>('GET', '/system/tunnel');
  branding = () => this.request<{ name: string; logoUrl: string | null; accentColor: string | null; backgroundColor: string | null; custom: boolean }>('GET', '/branding', { token: null });
  setPublicUrl = (body: { url?: string | null; address?: string | null } | null) => this.request<Record<string, any>>('PUT', '/system/public-url', { body: body ?? {} });

  // --- kvízy ---
  listQuizzes = () => this.request<{ quizzes: QuizSummary[] }>('GET', '/quizzes');
  getQuiz = (id: string) => this.request<Quiz>('GET', `/quizzes/${enc(id)}`);
  createQuiz = (quiz: QuizInput) => this.request<Quiz>('POST', '/quizzes', { body: quiz });
  replaceQuiz = (id: string, quiz: QuizInput) => this.request<Quiz>('PUT', `/quizzes/${enc(id)}`, { body: quiz });
  deleteQuiz = (id: string) => this.request<{ deleted: boolean; id: string }>('DELETE', `/quizzes/${enc(id)}`);
  validateQuiz = (raw: unknown) =>
    this.request<{ valid: boolean; errors: Array<{ path: string; message: string }>; warnings: Array<{ path: string; message: string }>; summary?: Record<string, number> }>(
      'POST',
      '/quizzes/validate',
      { body: raw ?? null },
    );
  importQuiz = (quiz: unknown, onConflict?: 'rename' | 'replace' | 'error') =>
    this.request<{ quiz: Quiz; replaced: boolean }>('POST', '/quizzes/import', { body: quiz, query: { onConflict } });
  exportQuiz = (id: string) => this.request<QuizInput>('GET', `/quizzes/${enc(id)}/export`);
  duplicateQuiz = (id: string, title?: string) => this.request<Quiz>('POST', `/quizzes/${enc(id)}/duplicate`, { body: title ? { title } : {} });
  addQuestion = (quizId: string, question: QuestionInput, position?: number) =>
    this.request<{ question: { id: string }; questionCount: number }>('POST', `/quizzes/${enc(quizId)}/questions`, { body: question, query: { position } });
  updateQuestion = (quizId: string, questionId: string, question: QuestionInput) =>
    this.request<{ question: { id: string } }>('PUT', `/quizzes/${enc(quizId)}/questions/${enc(questionId)}`, { body: question });
  deleteQuestion = (quizId: string, questionId: string) =>
    this.request<{ deleted: boolean; questionCount: number }>('DELETE', `/quizzes/${enc(quizId)}/questions/${enc(questionId)}`);
  reorderQuestions = (quizId: string, order: string[]) => this.request<Quiz>('POST', `/quizzes/${enc(quizId)}/questions/reorder`, { body: { order } });

  // --- hry ---
  listGames = () => this.request<{ games: GameSummary[] }>('GET', '/games');
  createGame = (body: { quizId: string; autopilot?: boolean; preset?: GamePresetId; config?: GameConfigOverride }) => this.request<AdminGameState>('POST', '/games', { body });
  listPresets = () => this.request<{ default: GamePresetId; presets: GamePreset[] }>('GET', '/presets');
  getGame = (id: string) => this.request<AdminGameState>('GET', `/games/${enc(id)}`);
  deleteGame = (id: string) => this.request<{ deleted: boolean; id: string }>('DELETE', `/games/${enc(id)}`);
  act = (id: string, action: GameAction) =>
    this.request<AdminGameState & { transition?: ActionTransition }>('POST', `/games/${enc(id)}/actions`, { body: { action } });
  /** Long-poll: vrátí se po splnění podmínky nebo po `timeoutSec`. */
  wait = (id: string, o: { status?: GameStatus[]; sinceSeq?: number; minPlayers?: number; timeoutSec?: number } = {}) =>
    this.request<WaitResult>('GET', `/games/${enc(id)}/wait`, {
      query: { status: o.status?.length ? o.status.join(',') : undefined, sinceSeq: o.sinceSeq, minPlayers: o.minPlayers, timeoutSec: o.timeoutSec },
      timeoutMs: ((o.timeoutSec ?? 30) + 10) * 1000,
    });
  joinInfo = (id: string) => this.request<JoinInfo>('GET', `/games/${enc(id)}/join-info`, { token: null });

  // --- hráči ---
  listPlayers = (id: string) => this.request<{ players: AdminPlayer[] }>('GET', `/games/${enc(id)}/players`);
  updatePlayer = (id: string, pid: string, profile: { name?: string; emoji?: string; color?: string }) =>
    this.request<AdminPlayer>('PATCH', `/games/${enc(id)}/players/${enc(pid)}`, { body: profile });
  eventsTicket = (id: string) => this.request<{ ticket: string; expiresAt: number; url: string }>('POST', `/games/${enc(id)}/events/ticket`);
  rejoinLink = (id: string, pid: string) => this.request<RejoinLink>('POST', `/games/${enc(id)}/players/${enc(pid)}/rejoin-link`);
  kickPlayer = (id: string, pid: string) => this.request<{ removed: boolean; playerCount: number }>('DELETE', `/games/${enc(id)}/players/${enc(pid)}`);
  kickPlayers = (id: string, playerIds: string[]) =>
    this.request<{ removed: number; playerCount: number }>('DELETE', `/games/${enc(id)}/players`, { body: { playerIds } });
  addBots = (id: string, body: { count: number; accuracy?: number; reactionMinMs?: number; reactionMaxMs?: number }) =>
    this.request<{ added: Array<{ id: string; name: string; emoji: string; color: string }>; playerCount: number }>('POST', `/games/${enc(id)}/bots`, { body });
  removeBots = (id: string, count?: number) => this.request<{ removed: number; playerCount: number }>('DELETE', `/games/${enc(id)}/bots`, { query: { count } });

  // --- výsledky, hlášení ---
  leaderboard = (id: string) =>
    this.request<{ status: GameStatus; questionIndex: number; leaderboard: LeaderboardEntry[] }>('GET', `/games/${enc(id)}/leaderboard`, { token: null });
  results = (id: string) => this.request<ResultsPayload>('GET', `/games/${enc(id)}/results`);
  resultsCsv = (id: string) => this.request<string>('GET', `/games/${enc(id)}/results.csv`, { raw: true });
  announce = (id: string, body: AnnounceInput) => this.request<AnnounceResult>('POST', `/games/${enc(id)}/announce`, { body });
  clearAnnouncements = (id: string) => this.request<{ cleared: number; queueLength: number }>('DELETE', `/games/${enc(id)}/announce`);

  // --- sabotáže, trest ---
  fireSabotageAs = (id: string, body: { shooterId: string; targetId?: string; effect?: SabotageEffect }) =>
    this.request<{ shot: SabotageShot; chargesLeft: number }>('POST', `/games/${enc(id)}/sabotage/fire`, { body });
  grantSabotage = (id: string, playerId: string, count?: number) =>
    this.request<{ playerId: string; charges: number }>('POST', `/games/${enc(id)}/sabotage/grant`, { body: { playerId, ...(count !== undefined ? { count } : {}) } });
  setFeatures = (id: string, body: FeatureFlags) => this.request<Required<FeatureFlags>>('PATCH', `/games/${enc(id)}/features`, { body });
  punishment = (id: string, command: PunishmentCommand) =>
    this.request<AdminGameState & { transition?: { from: GameStatus; to: GameStatus } }>('POST', `/games/${enc(id)}/punishment/${command}`);

  // --- posádky, kapitánský rozkaz, power-upy, královský výnos ---
  setTeams = (id: string, body: { mode?: TeamMode; teamCount?: number; reshuffle?: boolean }) =>
    this.request<{ teams: TeamsInfo; config: { teamMode: TeamMode; teamCount: number } }>('POST', `/games/${enc(id)}/teams`, { body });
  orderCommand = (id: string, command: OrderCommand, order?: OrderType) =>
    this.request<AdminGameState & { transition?: { from: GameStatus; to: GameStatus } }>('POST', `/games/${enc(id)}/orders/${command}`, command === 'choose' ? { body: order ? { order } : {} } : {});
  grantPowerup = (id: string, playerId: string, type: PowerupType) =>
    this.request<{ playerId: string; powerup: PowerupType }>('POST', `/games/${enc(id)}/powerups/grant`, { body: { playerId, type } });
  // --- kolo štěstí a zvraty ---
  casinoCommand = (id: string, command: CasinoCommand, opts: { playerId?: string; outcome?: CasinoOutcome } = {}) =>
    this.request<AdminGameState & { transition?: { from: GameStatus; to: GameStatus } }>(
      'POST',
      `/games/${enc(id)}/casino/${command === 'spin' ? 'admin-spin' : command}`,
      command === 'start' ? { body: opts.playerId ? { playerId: opts.playerId } : {} } : command === 'spin' ? { body: opts.outcome ? { outcome: opts.outcome } : {} } : {},
    );
  twistCommand = (id: string, command: 'trigger' | 'cancel', type?: TwistType) =>
    this.request<AdminGameState & { transition?: { from: GameStatus; to: GameStatus } }>('POST', `/games/${enc(id)}/twist${command === 'cancel' ? '/cancel' : ''}`, command === 'trigger' ? { body: type ? { type } : {} } : {});
  spinCasinoAsPlayer = (id: string, playerToken: string) => this.request<{ casino: unknown }>('POST', `/games/${enc(id)}/casino/spin`, { token: playerToken });
  kingDecree = () => this.request<{ pending: PendingDecree | null }>('GET', '/king-decree');
  clearKingDecree = () => this.request<{ cleared: boolean }>('DELETE', '/king-decree');

  // --- hráčské operace (token hráče z join) ---
  join = (body: { code: string; name?: string; emoji?: string; color?: string }) =>
    this.request<{ token: string; player: { id: string; name: string; emoji: string; color: string }; game: unknown; rejoined: boolean }>('POST', '/join', { body, token: null });
  /** Odpověď hráče: index odpovědi (choice / truefalse), nebo pole = pořadí zobrazených položek (order). */
  answer = (gameId: string, playerToken: string, answer: number | number[], questionIndex?: number) =>
    this.request<{ accepted: boolean; questionIndex: number; answerIndex: number | null; order?: number[]; timeMs: number }>('POST', `/games/${enc(gameId)}/answers`, {
      body: { ...(Array.isArray(answer) ? { order: answer } : { answerIndex: answer }), ...(questionIndex !== undefined ? { questionIndex } : {}) },
      token: playerToken,
    });
  fireSabotage = (gameId: string, playerToken: string, targetId?: string) =>
    this.request<{ shot: SabotageShot; chargesLeft: number }>('POST', `/games/${enc(gameId)}/sabotage`, { body: targetId ? { targetId } : {}, token: playerToken });
  voteTeams = (gameId: string, playerToken: string, choice: TeamChoice) =>
    this.request<{ accepted: boolean; choice: TeamChoice; teams: number; solo: number; voters: number }>('POST', `/games/${enc(gameId)}/team-vote`, { body: { choice }, token: playerToken });
  chooseOrder = (gameId: string, playerToken: string, order: OrderType) =>
    this.request<{ order: CaptainOrderInfo }>('POST', `/games/${enc(gameId)}/order`, { body: { order }, token: playerToken });
  chooseDecree = (gameId: string, playerToken: string, decree: OrderType) =>
    this.request<{ king: KingInfo; pending: PendingDecree | null }>('POST', `/games/${enc(gameId)}/decree`, { body: { decree }, token: playerToken });
  votePunishment = (gameId: string, playerToken: string, vote: PunishmentVote) =>
    this.request<{ accepted: boolean; yes: number; no: number }>('POST', `/games/${enc(gameId)}/punishment/vote`, { body: { vote }, token: playerToken });
}

function enc(s: string): string {
  return encodeURIComponent(s);
}
