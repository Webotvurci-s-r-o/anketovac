// Sestavení stavu hry pro jednotlivé role. Správná odpověď se klientům neposílá dřív než ve stavu `reveal`.
import { answerTexts, correctIndexes, resolveMultiplier, resolveTimeLimitSec } from '../../shared/quiz.ts';
import type { Question } from '../../shared/quiz.ts';
import { correctDisplayOrder } from '../../shared/order.ts';
import type {
  ActiveAnnouncement,
  AdminGameState,
  AdminPlayer,
  AdminQuestion,
  GameEvent,
  LastResult,
  LeaderboardEntry,
  PlayerGameState,
  PlayerView,
  PublicGameState,
  PublicPlayer,
  PublicQuestion,
} from '../../shared/types.ts';
import type { Game, GamePlayer } from './game.ts';

export type Viewer = 'public' | 'admin';

const REVEALED_STATUSES = new Set(['reveal', 'scoreboard', 'podium', 'finished']);

export function publicQuestion(game: Game, q: Question, index: number, hideAnswers: boolean): PublicQuestion {
  const canonical = answerTexts(q);
  // Order: položky VŽDY jen v zamíchaném pořadí (správné pořadí nesmí ke klientům před reveal).
  const display = q.type === 'order' ? game.orderDisplay(q) : null;
  const texts = display ? display.map((item) => canonical[item] ?? '') : canonical;
  return {
    index,
    id: q.id,
    type: q.type,
    text: q.text,
    ...(q.image ? { image: q.image } : {}),
    answers: hideAnswers ? [] : texts.map((text, i) => ({ index: i, text })),
    answerCount: texts.length,
    timeLimitSec: resolveTimeLimitSec(q, game.quiz.defaults, game.config.orderDefaultTimeSec),
    pointsMultiplier: resolveMultiplier(q, game.quiz.defaults),
    ...(q.type === 'order' && q.orderLabels ? { orderLabels: { ...q.orderLabels } } : {}),
  };
}

function toPublicPlayer(game: Game, p: GamePlayer): PublicPlayer {
  return {
    id: p.id,
    name: p.name,
    emoji: p.emoji,
    color: p.color,
    isBot: p.isBot,
    connected: p.isBot || p.sockets > 0,
    answered: game.status === 'answering' && game.pending.has(p.id),
  };
}

function announcementFor(active: ActiveAnnouncement | null, audience: 'screen' | 'players' | 'captain'): ActiveAnnouncement | null {
  if (!active) return null;
  if (audience === 'captain' || active.target === 'all' || active.target === audience) return active;
  return null;
}

export type Audience = 'screen' | 'players' | 'captain';

/** Společný základ stavu (bez `me` a bez admin částí). */
export function buildPublicState(game: Game, audience: Audience = 'screen'): PublicGameState {
  const q = game.currentQuestion();
  const intro = game.status === 'question_intro';
  const board: LeaderboardEntry[] | null = game.records.size > 0 || game.status === 'podium' || game.status === 'finished' ? game.leaderboard() : null;
  const remainingMs = game.remainingMs();
  return {
    id: game.id,
    code: game.code,
    status: game.status,
    paused: game.paused,
    locked: game.locked,
    autopilot: game.config.autopilot,
    quiz: { id: game.quiz.id, title: game.quiz.title },
    questionIndex: game.questionIndex,
    questionCount: game.quiz.questions.length,
    question: q ? publicQuestion(game, q, game.questionIndex, intro) : null,
    phaseStartedAt: game.phaseStartedAt,
    questionRunId: game.questionRunId,
    phaseEndsAt: game.paused ? null : game.phaseEndsAt,
    remainingMs: game.paused ? remainingMs : null,
    serverNow: game.now,
    answeredCount: game.answeredCount,
    playerCount: game.playerCount,
    players: [...game.players.values()].sort((a, b) => a.joinedSeq - b.joinedSeq).map((p) => toPublicPlayer(game, p)),
    reveal: game.status === 'reveal' || game.status === 'scoreboard' ? game.reveal : null,
    leaderboard: board,
    podium: game.status === 'podium' || game.status === 'finished' ? game.podium : null,
    announcement: announcementFor(game.activeAnnouncement, audience),
    sabotage: game.sabotageLast(),
    sabotageShots: game.sabotageShotsPublic(),
    punishment: game.punishmentInfo(),
    punishmentDue: game.punishmentDue,
    rules: game.rulesInfo(),
    teams: game.teamsInfo(board ?? undefined),
    captainOrder: game.orderInfo(),
    king: game.kingInfo(),
    casino: game.casinoInfo(),
    twist: game.twistInfo(),
    allowedActions: game.allowedActions,
    config: game.config,
    eventSeq: game.eventSeq,
  };
}

function toLastResult(game: Game, playerId: string): LastResult | null {
  if (!REVEALED_STATUSES.has(game.status)) return null;
  const rec = game.recordFor(game.questionIndex, playerId);
  if (!rec) return null;
  return {
    questionIndex: rec.questionIndex,
    answered: rec.answered,
    correct: rec.correct,
    answerIndex: rec.answerIndex,
    ...(rec.answerOrder !== undefined ? { answerOrder: rec.answerOrder, correctPositions: rec.correctPositions ?? null, partial: rec.partial ?? false } : {}),
    timeMs: rec.timeMs,
    points: rec.points,
    speedPoints: rec.speedPoints,
    underdogPoints: rec.underdogPoints,
    underdogMultiplier: rec.underdogMultiplier,
    streakBonus: rec.streakBonus,
    streak: rec.streakAfter,
    streakName: rec.streakName,
    streakBroken: rec.streakBroken,
    sabotageChargeGained: rec.sabotageChargeGained ?? false,
    orderBonus: rec.orderBonus ?? 0,
    powerupFound: rec.powerupFound ?? null,
  };
}

/** Pohled hráče na sebe. */
export function buildPlayerView(game: Game, player: GamePlayer, board?: LeaderboardEntry[]): PlayerView {
  const stats = game.statsOf(player.id);
  const entries = board ?? game.leaderboard();
  const idx = entries.findIndex((e) => e.playerId === player.id);
  const mine = entries[idx];
  let ahead: PlayerView['ahead'] = null;
  if (mine) {
    // Nejbližší hráč přede mnou s lepším pořadím (při sdíleném místě nikdo).
    for (let i = idx - 1; i >= 0; i--) {
      const e = entries[i] as LeaderboardEntry;
      if (e.rank < mine.rank) {
        ahead = { playerId: e.playerId, name: e.name, gap: e.points - mine.points };
        break;
      }
    }
  }
  const underdogMultiplier = game.underdogs.get(player.id);
  const showUnderdog = (game.status === 'question_intro' || game.status === 'answering') && underdogMultiplier !== undefined;
  const pending = game.pending.get(player.id);
  return {
    id: player.id,
    name: player.name,
    emoji: player.emoji,
    color: player.color,
    points: stats.points,
    rank: mine?.rank ?? entries.length,
    playerCount: entries.length,
    streak: stats.streak,
    streakName: game.streakNameFor(stats.streak),
    bestStreak: stats.bestStreak,
    underdog: showUnderdog ? { multiplier: underdogMultiplier } : null,
    answered: pending !== undefined,
    answerIndex: pending?.answerIndex ?? null,
    answerOrder: pending?.order ?? null,
    lastResult: toLastResult(game, player.id),
    ahead,
    sabotage: game.sabotageFor(player.id),
    punishment: game.punishmentFor(player.id),
    voyage: game.status === 'podium' || game.status === 'finished' ? game.voyageFor(player.id, entries) : null,
    team: game.teamOfPlayer(player.id),
    teamVote: game.teamVotes.get(player.id) ?? null,
    powerup: game.powerupOf(player.id),
    captainOrder: game.orderFor(player.id),
    answersVisibleAt: game.answersVisibleAtFor(player.id),
    king: kingFor(game, player.id),
    casino: game.casinoFor(player.id),
  };
}

function kingFor(game: Game, playerId: string): PlayerView['king'] {
  const k = game.kingInfo();
  if (!k || k.playerId !== playerId) return null;
  return { canChoose: k.decree === null && k.options.length > 0, decree: k.decree };
}

export function buildPlayerState(game: Game, player: GamePlayer, base?: PublicGameState, board?: LeaderboardEntry[]): PlayerGameState {
  return { ...(base ?? buildPublicState(game, 'players')), me: buildPlayerView(game, player, board) };
}

export function buildAdminQuestion(game: Game): AdminQuestion | null {
  const q = game.currentQuestion();
  if (!q) return null;
  return {
    ...publicQuestion(game, q, game.questionIndex, false),
    correctIndexes: correctIndexes(q),
    ...(q.type === 'order' ? { correctOrder: correctDisplayOrder(game.orderDisplay(q)) } : {}),
    ...(q.explanation ? { explanation: q.explanation } : {}),
  };
}

export function buildAdminPlayers(game: Game, board?: LeaderboardEntry[]): AdminPlayer[] {
  const entries = board ?? game.leaderboard();
  const rankById = new Map(entries.map((e) => [e.playerId, e.rank] as const));
  return [...game.players.values()]
    .sort((a, b) => a.joinedSeq - b.joinedSeq)
    .map((p) => ({
      ...toPublicPlayer(game, p),
      joinedAt: p.joinedAt,
      offlineSince: p.isBot || p.sockets > 0 ? null : (p.lastSeenAt ?? p.joinedAt),
      points: game.statsOf(p.id).points,
      rank: rankById.get(p.id) ?? entries.length,
      streak: game.statsOf(p.id).streak,
      sabotageCharges: game.statsOf(p.id).sabotageCharges,
      powerup: game.powerupOf(p.id),
      teamId: game.teamOfPlayer(p.id)?.id ?? null,
    }));
}

export function buildAdminState(game: Game): AdminGameState {
  const base = buildPublicState(game, 'captain');
  return {
    ...base,
    players: buildAdminPlayers(game),
    adminQuestion: buildAdminQuestion(game),
    underdogs: [...game.underdogs.entries()].map(([playerId, multiplier]) => ({ playerId, multiplier })),
    rejoinByName: game.rejoinByName,
  };
}

/** Událost pro ne-adminy: bez obsahu odpovědi a času. */
export function redactEvent(event: GameEvent): GameEvent {
  // Power-up z truhly je tajný (zrcadlo má překvapit) — veřejně jen „někdo našel poklad“.
  if (event.type === 'powerup_found') {
    const { type: _t, ...rest } = event.data as Record<string, unknown>;
    return { ...event, data: rest };
  }
  if (event.type !== 'answer_received') return event;
  const { answerIndex: _a, order: _o, timeMs: _t, ...rest } = event.data as Record<string, unknown>;
  return { ...event, data: rest };
}

/**
 * Smí se událost při dohrání historie (Socket.IO `lastEventSeq`) poslat veřejné roli (plátno, hráč)?
 * Události nesoucí výsledek otázky (správná odpověď, pořadí) jen pro otázky, které jsou v aktuálním kole vyhodnocené,
 * a výsledky hry až když hra opravdu skončila. Hlášení se nedohrávají vůbec (cílení řeší živé doručení).
 */
export function isReplayableToPublic(game: Game, event: GameEvent): boolean {
  switch (event.type) {
    case 'question_closed':
    case 'leaderboard_updated':
      return game.records.has(Number((event.data as { questionIndex?: unknown }).questionIndex));
    case 'game_finished':
      return game.status === 'podium' || game.status === 'finished';
    case 'announcement':
      return false;
    default:
      return true;
  }
}
