// Registrace MCP nástrojů nad REST klientem. Názvy a popisy anglicky, výstupy (texty) česky.
// Parita: každá akce REST API má tady protějšek.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  AdminFireSabotageBodySchema,
  AnnounceBodySchema,
  BotsBodySchema,
  FeaturesBodySchema,
  GrantPowerupBodySchema,
  GrantSabotageBodySchema,
  GAME_ACTIONS,
  GAME_PRESET_IDS,
  ORDER_TYPES,
  TeamsBodySchema,
  GameConfigOverrideSchema,
  KickPlayersBodySchema,
  PatchProfileSchema,
  PublicUrlBodySchema,
  QuestionInputSchema,
  QuizInputSchema,
  CASINO_OUTCOMES,
  TWIST_TYPES,
} from '../shared/schemas.ts';
import { DECREE_RULES, ORDER_RULES, POWERUP_RULES, TEAM_RULES } from '../shared/crew.ts';
import { toQuizFile } from '../shared/quiz.ts';
import { GAME_STATUSES } from '../shared/types.ts';
import type { AdminGameState, GameStatus } from '../shared/types.ts';
import { AnketovacApiError, callSignal } from './client.ts';
import type { AnketovacClient } from './client.ts';

const STATUSES = GAME_STATUSES as unknown as readonly [GameStatus, ...GameStatus[]];

const STATE_MACHINE = `
Game state machine: lobby -> question_intro -> answering -> reveal -> scoreboard -> [punishment] -> (next question_intro | podium) -> finished.
punishment ("trest pro posledního" = rescue of the last player, +punishmentBonus when done) comes after every config.punishmentEvery-th question (default 3, never after the last one) when the state has punishmentDue: true. It has three phases in state.punishment.phase: "reading" (the task is shown with a big countdown for punishmentReadSec; next = start the vote now), "voting" (players vote yes/no on their phones for punishmentVoteSec; next = end the vote) and "result" (next = go on to the next question). Tools: start_punishment, reroll_punishment, skip_punishment, end_punishment_vote.
Sabotage ("dělové koule"): players earn a charge for a streak of config.sabotageEveryStreak correct answers and fire it from their phones; state.sabotage is the last shot ({id, kind, shooter, target, outcome, victim, ...} or null), state.sabotageShots all shots for the current/next question. Power-ups (shield blocks the next ball, mirror reflects it to the shooter) come from treasure chests after correct answers. Tools: fire_sabotage, grant_sabotage, grant_powerup, set_features (switch sabotage / punishment / orders / power-ups / king decree / lucky wheel / twists on or off).
Crews ("posádky"): with config.teamMode "vote" the humans vote in the lobby (teams / solo); the mode is decided by the rules or start action and players are randomly split into 2-4 crews (crew score = average points). state.teams has the vote, the mode and the crew standings. Tool: set_teams (override mode / count / reshuffle before the first question).
Captain's order ("kapitánský rozkaz"): after every config.ordersEvery-th question the leader (in crews: the best player of the leading crew) picks an order for the NEXT question in scoreboard (state.captainOrder.phase "choosing", orderChoiceSec, then drawn at random). next while choosing draws it now and STAYS in scoreboard (the screen announces it); the following next goes on. Tool: captain_order (offer / choose / cancel). At the end the winner (state.king) picks a decree for the next game (king_decree tool shows / clears it).
Lucky wheel ("kolo štěstí", casino): a streak of config.casinoEveryStreak correct answers (5, 10…) earns a spin; in scoreboard next starts the wheel for that player (state.casino.phase "waiting"; the player taps Spin, or it spins by itself after casinoAutoSpinSec / on next), the server decides the outcome (state.casino.outcome, segment) and the following next goes on. Tool: casino (start / spin / cancel).
Twists ("Bouře na obzoru!"): in scoreboard (never before the first or the last question) a random twist for the NEXT question may be announced (state.twist.phase "announce", twistChance, twistEvery); next goes on. Tool: twist (trigger / cancel).
Actions (control_game): start (lobby -> first question), rules (lobby -> "rules": rule cards shown on the screen and on every phone, only when config.rulesEnabled; next = next card, the cards also advance by themselves after rulesCardSec except the last rule card; after the final "Vyplouváme!" card the game starts by itself; skip = start the game now), next (reveal -> scoreboard -> [punishment voting -> punishment result ->] next question; after the LAST question reveal -> podium directly when config.finalSkipScoreboard (default true); podium stages: stands -> table -> awards (crew awards, only if any) -> finished), skip (see below), pause/resume (freezes the phase timer, locks answers), lock/unlock (forbid/allow new players joining), finish (jump to podium; from podium to finished), restart (back to lobby, scores wiped, players kept).
skip: in question_intro it ends the intro and opens answering at once; in answering it ENDS ANSWERING NOW and jumps to reveal (players who have not answered yet get 0 points - use it only to cut a question short, never "to move on"). With introSec 0 the intro lasts 0 ms and the game enters answering by itself, so a skip right after start already ends the question: check status/transition first. skip is not allowed in any other state.
Recommended moderation per question: start -> wait_for_state(status ["reveal"]) -> announce (reveal is a state where banners are shown) -> next (reveal -> scoreboard) -> next (scoreboard -> next question). Players answer on their own; the question closes by itself when everybody answered or the time is up.
The state always contains "allowedActions" - use it instead of guessing. With autopilot on, reveal and scoreboard advance on their own (revealSec/scoreboardSec) and the agent only needs to start the game.
Prefer wait_for_state over polling get_game_state: it blocks until the game reaches the wanted status (or times out).`.trim();

const RANKING_RULE =
  'Ranking order: points, then number of correct answers, then the LOWER total time of the correct answers; players that tie on all three share a rank (1, 1, 3 - the next rank is skipped).';

type Json = Record<string, unknown> | unknown[];

function ok(summary: string, data?: unknown, extra: CallToolResult['content'] = []): CallToolResult {
  const text = data === undefined ? summary : `${summary}\n\n${JSON.stringify(data, null, 2)}`;
  return { content: [{ type: 'text', text }, ...extra] };
}

export function toolError(err: unknown): CallToolResult {
  if (err instanceof AnketovacApiError) {
    const hint = err.status === 401 ? ' Zkontroluj ANKETOVAC_TOKEN (admin token).' : '';
    return { isError: true, content: [{ type: 'text', text: `Chyba ${err.code}: ${err.message}${hint}` }] };
  }
  return { isError: true, content: [{ type: 'text', text: `Chyba: ${err instanceof Error ? err.message : String(err)}` }] };
}

const STATUS_CS: Record<GameStatus, string> = {
  lobby: 'lobby (čeká se na hráče)',
  rules: 'pravidla plavby (karty před první otázkou)',
  question_intro: 'úvod otázky',
  answering: 'odpovídání',
  reveal: 'vyhodnocení otázky',
  scoreboard: 'skóre',
  punishment: 'trest pro posledního',
  podium: 'stupně vítězů',
  finished: 'hra skončila',
};

const PODIUM_STAGE_CS = { stands: 'stupně vítězů', table: 'celková tabulka', awards: 'ocenění posádky', final: 'konec' } as const;

/** Zbývající čas fáze: při pauze zmrazený údaj ze serveru, jinak `phaseEndsAt - serverNow`; bez limitu `null`. */
function remainingFor(state: AdminGameState): number | null {
  if (state.paused) return state.remainingMs;
  if (state.phaseEndsAt === null) return null;
  return Math.max(0, state.phaseEndsAt - state.serverNow);
}

/** Zkrácený stav pro agenta: bez seznamu hráčů (je v list_players) a s top 10 pořadím. */
export function slimState(state: AdminGameState, includePlayers = false): Record<string, unknown> {
  const { players, leaderboard, ...rest } = state;
  return {
    ...rest,
    remainingMs: remainingFor(state),
    leaderboard: leaderboard ? (includePlayers ? leaderboard : leaderboard.slice(0, 10)) : null,
    ...(includePlayers ? { players } : { playersOmitted: 'Seznam hráčů vrací list_players (nebo includePlayers=true).' }),
  };
}

/** Stručný stav (výchozí): stav, otázka, počet odpovědí, povolené akce, časy a top 3. Celý stav vrací `brief: false`. */
export function briefState(state: AdminGameState): Record<string, unknown> {
  const q = state.question;
  return {
    id: state.id,
    code: state.code,
    status: state.status,
    paused: state.paused,
    locked: state.locked,
    questionIndex: state.questionIndex,
    questionCount: state.questionCount,
    question: q ? { index: q.index, type: q.type, text: q.text, answers: q.answers.map((a) => a.text), ...(q.orderLabels ? { orderLabels: q.orderLabels } : {}) } : null,
    answeredCount: state.answeredCount,
    playerCount: state.playerCount,
    allowedActions: state.allowedActions,
    phaseEndsAt: state.paused ? null : state.phaseEndsAt,
    remainingMs: remainingFor(state),
    top3: (state.leaderboard ?? []).slice(0, 3).map((e) => ({ rank: e.rank, name: e.name, points: e.points })),
    punishmentDue: state.punishmentDue,
    rules: state.rules ? { index: state.rules.index, count: state.rules.cards.length, card: state.rules.cards[state.rules.index] ?? null, autoAdvance: state.rules.autoAdvance } : null,
    podium: state.podium
      ? { stage: state.podium.stage, top3: state.podium.top.map((e) => ({ rank: e.rank, name: e.name, points: e.points })), awards: state.podium.awards.map((a) => ({ type: a.type, title: a.title, player: a.playerName, value: a.value })) }
      : null,
    punishment: state.punishment
      ? { phase: state.punishment.phase, player: state.punishment.player.name, task: state.punishment.task, yes: state.punishment.yes, no: state.punishment.no, voterCount: state.punishment.voterCount, passed: state.punishment.passed }
      : null,
    sabotage: {
      enabled: state.config.sabotageEnabled,
      shots: state.sabotageShots.map((s) => `${s.shooter.name} -> ${s.target.name} (${s.effect}${s.outcome === 'hit' ? '' : `, ${s.outcome}`})`),
      chargedPlayers: state.players.filter((p) => p.sabotageCharges > 0).map((p) => ({ playerId: p.id, name: p.name, charges: p.sabotageCharges })),
      powerups: state.players.filter((p) => p.powerup).map((p) => ({ playerId: p.id, name: p.name, powerup: p.powerup })),
    },
    teams: {
      mode: state.teams.mode,
      resolved: state.teams.resolved,
      vote: state.teams.vote,
      ...(state.teams.note ? { note: state.teams.note } : {}),
      standings: state.teams.standings.map((t) => ({ rank: t.rank, team: `${t.emoji} ${t.name}`, points: t.points, members: t.members.map((m) => m.name) })),
    },
    captainOrder: state.captainOrder
      ? {
          phase: state.captainOrder.phase,
          source: state.captainOrder.source,
          chooser: state.captainOrder.chooser.name,
          options: state.captainOrder.options,
          choice: state.captainOrder.choice,
          forQuestionIndex: state.captainOrder.forQuestionIndex,
          endsAt: state.captainOrder.endsAt,
        }
      : null,
    king: state.king ? { name: state.king.name, options: state.king.options, decree: state.king.decree } : null,
    casino: state.casino
      ? { phase: state.casino.phase, player: state.casino.player.name, outcome: state.casino.outcome, pointsDelta: state.casino.pointsDelta, text: state.casino.text }
      : null,
    twist: state.twist ? { phase: state.twist.phase, type: state.twist.type, title: state.twist.title, text: state.twist.text, forQuestionIndex: state.twist.forQuestionIndex } : null,
    note: 'Stručný výstup. Celý stav (hráči, konfigurace, správná odpověď, top 10) vrací brief: false.',
  };
}

function renderState(state: AdminGameState, brief: boolean | undefined, includePlayers?: boolean): Record<string, unknown> {
  return brief === false || includePlayers ? slimState(state, includePlayers) : briefState(state);
}

export function describeState(s: AdminGameState): string {
  const q = s.questionIndex >= 0 ? `otázka ${s.questionIndex + 1}/${s.questionCount}` : `${s.questionCount} otázek`;
  const flags = [s.paused ? 'POZASTAVENO' : '', s.locked ? 'zamčeno' : '', s.autopilot ? 'autopilot' : '', s.punishmentDue ? 'další krok: trest pro posledního' : ''].filter(Boolean).join(', ');
  const pun = s.punishment
    ? ` Trest: ${s.punishment.player.name} — „${s.punishment.task}“, ${s.punishment.phase === 'reading' ? 'čte se úkol' : s.punishment.phase === 'voting' ?
 `hlasuje se (✅ ${s.punishment.yes} / ❌ ${s.punishment.no} z ${s.punishment.voterCount})` : s.punishment.passed ? `splnil, +${s.punishment.bonus} b.` : 'nesplnil'}.`
    : '';
  const answers = s.status === 'answering' ? `, odpovědělo ${s.answeredCount}/${s.playerCount}` : '';
  const card = s.rules?.cards[s.rules.index];
  const rules = s.rules && card ? ` Karta ${s.rules.index + 1}/${s.rules.cards.length}: ${card.title}.` : '';
  const stage = s.podium ? ` Fáze konce: ${PODIUM_STAGE_CS[s.podium.stage]}.` : '';
  return `Hra ${s.code} (${s.id}), kvíz „${s.quiz.title}“: ${STATUS_CS[s.status]}, ${q}, hráčů ${s.playerCount}${answers}${flags ? ` [${flags}]` : ''}.${rules}${stage}${pun} Povolené akce: ${s.allowedActions.join(', ') || 'žádné'}.`;
}

const gameId = z.string().min(1).describe('Game ID (g_...) or the 6-digit join code');
const BRIEF = z.boolean().optional().describe('Default true: short state (status, question, answeredCount, allowedActions, timers, top 3). false = the full state.');
const quizId = z.string().min(1).describe('Quiz ID or slug');

const READ = { readOnlyHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true } as const;

type ToolAnnotations = typeof READ | typeof WRITE | typeof DESTRUCTIVE;

export function registerTools(server: McpServer, client: AnketovacClient): void {
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    annotations: ToolAnnotations,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>,
  ): void {
    server.registerTool(name, { description, inputSchema: shape, annotations }, (async (args: z.infer<z.ZodObject<S>>, extra?: { signal?: AbortSignal }) => {
      try {
        // Zrušení volání (odpojení klienta, notifications/cancelled) zruší i interní REST požadavky nástroje.
        return await (extra?.signal ? callSignal.run(extra.signal, () => handler(args)) : handler(args));
      } catch (err) {
        return toolError(err);
      }
    }) as never);
  }

  // ---------------------------------------------------------------- systém
  tool('get_info', 'Server info: version, LAN addresses, public URL used in the QR code, running games and quiz count. Good first call to check the connection.', {}, READ, async () => {
    const info = await client.info();
    return ok(`Anketovač ${info.version} běží na portu ${info.port}, veřejná adresa ${info.publicUrl}, kvízů ${info.quizCount}, běžících her ${info.games.length}.`, info);
  });

  tool(
    'get_tunnel_status',
    'Cloudflare tunnel status (env TUNNEL = quick | named | off): public URL anyone can join from, state (starting, connected, restarting, unavailable, off), edge connections and restarts. The tunnel token is never returned.',
    {},
    READ,
    async () => {
      const t = await client.tunnelStatus();
      const text =
        t.mode === 'off'
          ? 'Tunel je vypnutý (TUNNEL=off), hra běží jen v místní síti.'
          : `Tunel ${t.mode}: ${t.state}${t.url ? `, veřejná adresa ${t.url}` : ''}${t.message ? ` — ${t.message}` : ''}.`;
      return ok(text, t);
    },
  );

  tool(
    'set_public_url',
    'Choose which address goes into the join QR code. Pass "address" (an IP from get_info), or a full "url"; pass neither (or nulls) to clear the override and return to the automatic choice.',
    PublicUrlBodySchema.shape,
    WRITE,
    async (a) => {
      const info = await client.setPublicUrl({ url: a.url ?? null, address: a.address ?? null });
      return ok(`Veřejná adresa pro QR kód je teď ${info.publicUrl} (zdroj: ${info.publicUrlSource}).`, info);
    },
  );

  // ---------------------------------------------------------------- kvízy
  tool('list_quizzes', 'List all quizzes (id, slug, title, question count, source: api or file). Quizzes from files in quizzes/ are read-only; use duplicate_quiz to edit them.', {}, READ, async () => {
    const { quizzes } = await client.listQuizzes();
    return ok(`Kvízů: ${quizzes.length}.`, quizzes);
  });

  tool('get_quiz', 'Get a full quiz including correct answers and question IDs.', { id: quizId }, READ, async ({ id }) => {
    const quiz = await client.getQuiz(id);
    return ok(`Kvíz „${quiz.title}“ (${quiz.slug}), otázek ${quiz.questions.length}.`, quiz);
  });

  tool(
    'create_quiz',
    'Create a whole quiz in ONE call: title plus all questions. Question types: "choice" (2-6 answers, exactly one with correct:true), "truefalse" (correct: boolean), ' +
      '"order" (put items in order: "items" 3-6 objects {text} listed in the CORRECT order, max 75 chars each - players see them shuffled; optional "orderLabels": {first, last} max 30 chars, e.g. {"first":"Nejstarší","last":"Nejmladší"}; default time config.orderDefaultTimeSec = 30 s). ' +
      'Limits: question text 200 chars, answer 80 chars, timeLimitSec 5-120 (default 20), pointsMultiplier 0|1|2. Optional "explanation" is shown at reveal. Texts should be in Czech unless asked otherwise. ' +
      'Use validate_quiz first if unsure. Returns the saved quiz with question IDs; then create_game to play it.',
    QuizInputSchema.shape,
    WRITE,
    async (a) => {
      const quiz = await client.createQuiz(a as never);
      return ok(`Kvíz „${quiz.title}“ vytvořen (id ${quiz.id}, slug ${quiz.slug}), otázek ${quiz.questions.length}. Další krok: create_game s quizId=${quiz.id}.`, { id: quiz.id, slug: quiz.slug, title: quiz.title, questionCount: quiz.questions.length, questionIds: quiz.questions.map((q) => q.id) });
    },
  );

  tool(
    'update_quiz',
    'Replace a whole quiz (same shape as create_quiz) while keeping its id; the old content (all questions) is overwritten and cannot be restored. Prefer add_question / update_question / delete_question for small edits. File-based quizzes are read-only (QUIZ_READONLY).',
    { id: quizId, ...QuizInputSchema.shape },
    DESTRUCTIVE,
    async ({ id, ...rest }) => {
      const quiz = await client.replaceQuiz(id, rest as never);
      return ok(`Kvíz „${quiz.title}“ přepsán, otázek ${quiz.questions.length}.`, { id: quiz.id, slug: quiz.slug, questionIds: quiz.questions.map((q) => q.id) });
    },
  );

  tool(
    'add_question',
    'Add one question to a quiz (appended, or inserted at 0-based "position"). The question has the same shape as in create_quiz (type choice | truefalse | order; order = "items" in the CORRECT order, players see them shuffled).',
    { quizId, question: QuestionInputSchema, position: z.number().int().min(0).optional().describe('0-based index to insert at; default end') },
    WRITE,
    async (a) => {
      const r = await client.addQuestion(a.quizId, a.question, a.position);
      return ok(`Otázka přidána (id ${r.question.id}), kvíz má teď ${r.questionCount} otázek.`, r);
    },
  );

  tool(
    'update_question',
    'Replace one question (full new content, same shape as in create_quiz). Get the question id from get_quiz.',
    { quizId, questionId: z.string().min(1), question: QuestionInputSchema },
    WRITE,
    async (a) => {
      const r = await client.updateQuestion(a.quizId, a.questionId, a.question);
      return ok('Otázka přepsána.', r);
    },
  );

  tool('delete_question', 'Delete one question from a quiz.', { quizId, questionId: z.string().min(1) }, DESTRUCTIVE, async (a) => {
    const r = await client.deleteQuestion(a.quizId, a.questionId);
    return ok(`Otázka smazána, zbývá ${r.questionCount}.`, r);
  });

  tool(
    'reorder_questions',
    'Change question order. "order" must list ALL question IDs of the quiz in the new order.',
    { quizId, order: z.array(z.string().min(1)).min(1) },
    WRITE,
    async (a) => {
      const quiz = await client.reorderQuestions(a.quizId, a.order);
      return ok('Pořadí otázek změněno.', quiz.questions.map((q, i) => ({ position: i, id: q.id, text: q.text })));
    },
  );

  tool(
    'validate_quiz',
    'Validate quiz JSON (same format as create_quiz / quiz files) WITHOUT saving. Returns valid, errors[{path,message}] and warnings. Always succeeds as a call; check "valid".',
    { quiz: z.any().describe('Quiz JSON to validate') },
    READ,
    async ({ quiz }) => {
      const r = await client.validateQuiz(quiz);
      return ok(r.valid ? `Kvíz je v pořádku (varování: ${r.warnings.length}).` : `Kvíz je neplatný, chyb: ${r.errors.length}.`, r);
    },
  );

  tool('delete_quiz', 'Delete a quiz permanently (games already created from it keep running).', { id: quizId }, DESTRUCTIVE, async ({ id }) => {
    const r = await client.deleteQuiz(id);
    return ok(`Kvíz ${r.id} smazán.`, r);
  });

  tool(
    'duplicate_quiz',
    'Duplicate a quiz; the copy is always editable (use this to modify a read-only file-based quiz).',
    { id: quizId, title: z.string().min(1).max(100).optional().describe('Title of the copy') },
    WRITE,
    async (a) => {
      const quiz = await client.duplicateQuiz(a.id, a.title);
      return ok(`Kopie vytvořena: „${quiz.title}“ (id ${quiz.id}, slug ${quiz.slug}).`, { id: quiz.id, slug: quiz.slug, title: quiz.title });
    },
  );

  tool(
    'import_quiz',
    'Import a quiz in file format (same shape as create_quiz, optional "slug"). onConflict decides what happens when the slug exists: rename (default, adds -2), replace (overwrite, unless file-based) or error.',
    { quiz: z.any().describe('Quiz JSON in file format'), onConflict: z.enum(['rename', 'replace', 'error']).optional() },
    WRITE,
    async (a) => {
      const r = await client.importQuiz(a.quiz, a.onConflict);
      return ok(`Kvíz „${r.quiz.title}“ ${r.replaced ? 'přepsán' : 'naimportován'} (id ${r.quiz.id}, slug ${r.quiz.slug}).`, { id: r.quiz.id, slug: r.quiz.slug, replaced: r.replaced });
    },
  );

  tool('export_quiz', 'Export a quiz in clean file format (no IDs), ready to save to quizzes/*.json or to import elsewhere.', { id: quizId }, READ, async ({ id }) => {
    const file = toQuizFile(await client.exportQuiz(id));
    return ok('Export kvízu (formát souboru):', file);
  });

  // ---------------------------------------------------------------- hry
  tool('list_games', 'List all games (id, code, status, player count, quiz).', {}, READ, async () => {
    const { games } = await client.listGames();
    return ok(`Her: ${games.length}.`, games);
  });

  tool(
    'create_game',
    `Create a game (lobby) from a quiz. "preset" picks which fun mechanics are on: "classic" = plain quiz only, "standard" (default) = quiz + cannonballs (sabotage) + rescue from the plank (punishment), "party" = everything (crews vote, captain's order, power-ups, lucky wheel, twists, king's decree); see list_presets. "config" overrides scoring/timing/toggles for this game only and is stronger than the preset, e.g. {"introSec":3,"revealSec":6,"scoreboardSec":8,"casinoEnabled":true}. autopilot=true makes reveal/scoreboard advance automatically. Returns the game id and 6-digit join code; show players get_join_info (QR). Scoring/timing can only be set here, BEFORE the game starts; mechanics can be switched later with set_features.\n${STATE_MACHINE}`,
    {
      quizId,
      autopilot: z.boolean().optional().describe('Auto-advance reveal and scoreboard'),
      preset: z.enum(GAME_PRESET_IDS).optional().describe('classic | standard (default) | party'),
      config: GameConfigOverrideSchema.optional(),
    },
    WRITE,
    async (a) => {
      const state = await client.createGame({
        quizId: a.quizId,
        ...(a.autopilot !== undefined ? { autopilot: a.autopilot } : {}),
        ...(a.preset ? { preset: a.preset } : {}),
        ...(a.config ? { config: a.config } : {}),
      });
      return ok(`Hra založena. Kód pro připojení: ${state.code}, id ${state.id}. ${describeState(state)}`, { id: state.id, code: state.code, allowedActions: state.allowedActions });
    },
  );

  tool('list_presets', 'List the mechanic presets for create_game (classic, standard, party) with the toggles each one sets, and the default preset.', {}, READ, async () => {
    const r = await client.listPresets();
    return ok(`Předvolby: ${r.presets.map((p) => `${p.label} (${p.id}${p.id === r.default ? ', výchozí' : ''}) — ${p.description}`).join(' | ')}`, r);
  });

  tool(
    'get_game_state',
    `Current state of a game as admin. Default (brief: true): status, paused, current question (index, text, answers), answeredCount, playerCount, allowedActions, phaseEndsAt + remainingMs and the top 3. With brief: false the FULL state: correct answer (adminQuestion), timers (phaseEndsAt, serverNow), leaderboard top 10, config; includePlayers: true adds the players list and the whole leaderboard. remainingMs is always computed (also outside pause); null only for phases without a time limit. ${RANKING_RULE} Do not poll this in a loop - use wait_for_state.\n${STATE_MACHINE}`,
    { gameId, brief: BRIEF, includePlayers: z.boolean().optional().describe('Include the full players list and the full leaderboard (implies brief: false)') },
    READ,
    async (a) => {
      const state = await client.getGame(a.gameId);
      return ok(describeState(state), renderState(state, a.brief, a.includePlayers));
    },
  );

  tool(
    'control_game',
    `Run a game action: ${GAME_ACTIONS.join(' | ')}. Not allowed in the current state -> error ACTION_NOT_ALLOWED (see allowedActions in the state). Returns the new state (brief by default, brief: false for everything) and which transition happened. Careful: skip in answering ends answering immediately, restart wipes all scores and finish ends the game - these cannot be undone.\n${STATE_MACHINE}`,
    { gameId, action: z.enum(GAME_ACTIONS), brief: BRIEF },
    DESTRUCTIVE,
    async (a) => {
      const state = await client.act(a.gameId, a.action);
      const t = state.transition;
      const moved = t ? ` (${t.from} -> ${t.to})` : '';
      return ok(`Akce „${a.action}“ provedena${moved}. ${describeState(state)}`, renderState(state, a.brief));
    },
  );

  tool(
    'wait_for_state',
    'Block until the game reaches one of the given statuses (or, with sinceSeq, until a newer event happened, or, with minPlayers, until that many players joined), up to timeoutSec (default 25, max 60); returns immediately if the condition already holds. Use this INSTEAD of polling get_game_state. ' +
      'Typical: wait for status ["answering"] after start, ["reveal"] when everyone answered or time ran out, ["podium"] at the end; in the lobby minPlayers=N waits until N players have joined. Without arguments it waits for the next event of any kind (e.g. a player joining). ' +
      'Several conditions are combined with AND. Tip: pass sinceSeq=eventSeq from the previous result so no event is missed. On timeout, timedOut=true and the current state is returned anyway. ' +
      'Output is brief by default (brief: false = full state). If the client disconnects, the wait is cancelled.',
    {
      gameId,
      status: z.array(z.enum(STATUSES)).optional().describe('Return when the game is in one of these statuses'),
      sinceSeq: z.number().int().min(0).optional().describe('Wait for an event with seq greater than this (eventSeq from a previous call)'),
      minPlayers: z.number().int().min(1).max(1000).optional().describe('Return only when the game has at least this many players (use in the lobby)'),
      timeoutSec: z.number().min(0).max(60).optional().describe('Max wait in seconds (default 25)'),
      brief: BRIEF,
      includePlayers: z.boolean().optional().describe('Include the full players list (implies brief: false)'),
    },
    READ,
    async (a) => {
      const r = await client.wait(a.gameId, {
        ...(a.status ? { status: a.status } : {}),
        ...(a.sinceSeq !== undefined ? { sinceSeq: a.sinceSeq } : {}),
        ...(a.minPlayers !== undefined ? { minPlayers: a.minPlayers } : {}),
        timeoutSec: a.timeoutSec ?? 25,
      });
      const prefix = r.timedOut ? 'Vypršel čas čekání, podmínka nenastala. ' : 'Podmínka splněna. ';
      return ok(prefix + describeState(r.state), { timedOut: r.timedOut, eventSeq: r.eventSeq, state: renderState(r.state, a.brief, a.includePlayers) });
    },
  );

  tool('delete_game', 'Delete a game with all its players and results. IRREVERSIBLE.', { gameId }, DESTRUCTIVE, async ({ gameId: id }) => {
    const r = await client.deleteGame(id);
    return ok(`Hra ${r.id} smazána.`, r);
  });

  // ---------------------------------------------------------------- hráči
  tool('list_players', 'List players of a game: id, name, emoji, color, isBot, connected, points, rank, streak.', { gameId }, READ, async ({ gameId: id }) => {
    const { players } = await client.listPlayers(id);
    return ok(`Hráčů: ${players.length} (z toho botů ${players.filter((p) => p.isBot).length}).`, players);
  });

  tool(
    'kick_player',
    'Remove a player (or bot) from the game. IRREVERSIBLE: the player disappears from the results and the ranking (their answers are deleted) and is told on their phone that they were kicked. They may join again as a new player. Get the player id from list_players.',
    { gameId, playerId: z.string().min(1) },
    DESTRUCTIVE,
    async (a) => {
      const r = await client.kickPlayer(a.gameId, a.playerId);
      return ok(`Hráč vyhozen, zbývá ${r.playerCount}.`, r);
    },
  );

  tool(
    'create_rejoin_link',
    'Create a one-time link (and QR) that brings a human player back into the game as THEMSELVES (points and streak kept) — for a player who lost their phone/browser session and cannot reclaim by name (e.g. still shown online). Valid 15 minutes, single use; the player gets a new token and the old one stops working. Show the url or QR to the player. Get the player id from list_players (connected:false = offline).',
    { gameId, playerId: z.string().min(1) },
    WRITE,
    async (a) => {
      const { qrSvg: _s, qrPng: _p, ...link } = await client.rejoinLink(a.gameId, a.playerId);
      return ok(`Odkaz pro návrat hráče ${link.name}: ${link.url} (platí do ${new Date(link.expiresAt).toLocaleTimeString('cs-CZ')}, jen jednou).`, link);
    },
  );

  tool(
    'create_events_ticket',
    'Create a short-lived ticket (default 60 s) for the SSE event stream of one game, so a browser EventSource or a log-sensitive client can open GET /api/v1/games/:id/events?ticket=… without putting the admin token in the URL. Prefer the Authorization header when the client supports it; for waiting on state changes use wait_for_state instead.',
    { gameId },
    WRITE,
    async (a) => {
      const t = await client.eventsTicket(a.gameId);
      return ok(`Ticket pro SSE: ${t.url} (platí do ${new Date(t.expiresAt).toLocaleTimeString('cs-CZ')}).`, t);
    },
  );

  tool(
    'kick_players',
    'Remove many players at once (e.g. a flood of fake joins). IRREVERSIBLE: they disappear from the results and the ranking and are told on their phones that they were kicked. Unknown ids are skipped; returns how many were really removed. Get ids from list_players.',
    { gameId, playerIds: KickPlayersBodySchema.shape.playerIds },
    DESTRUCTIVE,
    async (a) => {
      const r = await client.kickPlayers(a.gameId, a.playerIds);
      return ok(`Vyhozeno hráčů: ${r.removed}, zbývá ${r.playerCount}.`, r);
    },
  );

  tool(
    'rename_player',
    'Change a player\'s name (2-16 chars, unique in the game), emoji or color.',
    { gameId, playerId: z.string().min(1), ...PatchProfileSchema.shape },
    WRITE,
    async (a) => {
      const { gameId: g, playerId, ...profile } = a;
      const p = await client.updatePlayer(g, playerId, profile);
      return ok(`Hráč je teď ${p.emoji} ${p.name}.`, p);
    },
  );

  tool(
    'add_bots',
    'Add simulated players (bots) to the game - for testing, demos without audience, or standing in for humans. They answer on their own after a random reaction time. accuracy 0-1 (default 0.7), reactionMinMs/reactionMaxMs (defaults 1500/12000; use small values for fast games). Max 200 per call.',
    { gameId, ...BotsBodySchema.shape },
    WRITE,
    async ({ gameId: id, ...body }) => {
      const r = await client.addBots(id, body);
      return ok(`Přidáno ${r.added.length} botů, ve hře je teď ${r.playerCount} hráčů.`, r);
    },
  );

  tool(
    'remove_bots',
    'Remove all bots from the game (or only the last "count").',
    { gameId, count: z.number().int().min(1).optional() },
    DESTRUCTIVE,
    async (a) => {
      const r = await client.removeBots(a.gameId, a.count);
      return ok(`Odebráno botů: ${r.removed}, zbývá ${r.playerCount} hráčů.`, r);
    },
  );

  // ---------------------------------------------------------------- výsledky
  tool(
    'get_leaderboard',
    `Current ranking (updates when a question is evaluated at reveal). Includes points, rank change, streak, correct count. ${RANKING_RULE}`,
    { gameId, limit: z.number().int().min(1).max(500).optional().describe('Only the top N') },
    READ,
    async (a) => {
      const r = await client.leaderboard(a.gameId);
      const list = a.limit ? r.leaderboard.slice(0, a.limit) : r.leaderboard;
      const top = list.slice(0, 3).map((e) => `${e.rank}. ${e.emoji} ${e.name} (${e.points} b.)`).join(', ');
      return ok(`Pořadí po otázce ${r.questionIndex + 1}: ${top || 'zatím prázdné'}.`, { status: r.status, leaderboard: list });
    },
  );

  tool(
    'get_results',
    'Final (or current) results: ranking, crew awards (Kanonýr, Terč, Smolař, Návrat roku…), per-question stats, every player\'s answers and their personal voyage summary (rank, best streak, fastest answer, shots fired, hits taken, awards). format "csv" returns one row per player as CSV text instead of JSON. Best called once the game is at podium/finished.',
    { gameId, format: z.enum(['json', 'csv']).optional() },
    READ,
    async (a) => {
      if (a.format === 'csv') {
        const csv = await client.resultsCsv(a.gameId);
        return ok('Výsledky ve formátu CSV:', undefined, [{ type: 'text', text: csv }]);
      }
      const r = await client.results(a.gameId);
      return ok('Výsledky hry:', r as Json);
    },
  );

  tool(
    'announce',
    'Show a short banner (max 140 chars) on the big screen and/or players\' phones to commentate the game live. Messages are queued and are NOT shown during question_intro/answering, so they appear at reveal/scoreboard/lobby/podium. ' +
      'The result says when it shows: shownNow (true = on screen right now), willShow ("now" | "after_question" = waits until the current question is over | "after_previous" = waits for the banners before it) and its position in the queue (1 = being shown / next). ' +
      'Queue max 20. To drop everything queued use clear_announcements. target: screen | players | all; style: info | hype; durationSec 1-60 (default 6).',
    { gameId, ...AnnounceBodySchema.shape },
    WRITE,
    async ({ gameId: id, ...body }) => {
      const r = await client.announce(id, body);
      const when = r.shownNow
        ? 'zobrazuje se hned'
        : r.willShow === 'after_question'
          ? 'zobrazí se až po skončení otázky (v reveal)'
          : 'zobrazí se po hlášeních před ním';
      return ok(`Hlášení zařazeno (pozice ${r.position}, ve frontě ${r.queueLength}): ${when}.`, r);
    },
  );

  tool(
    'clear_announcements',
    'Empty the announcement queue and hide the banner that is on screen right now. Use it when queued banners are stale (e.g. after skipping ahead).',
    { gameId },
    WRITE,
    async ({ gameId: id }) => {
      const r = await client.clearAnnouncements(id);
      return ok(`Zrušeno hlášení: ${r.cleared}.`, r);
    },
  );

  // ---------------------------------------------------------------- sabotáže a trest
  tool(
    'fire_sabotage',
    'Fire a sabotage cannonball on behalf of a player or bot (shooterId must have a charge; players normally fire from their phones). Without targetId it hits the nearest player AHEAD of the shooter in the ranking that can still be hit (the leader fires at the nearest one behind). ' +
      'Allowed in question_intro/answering (affects the current question, only while neither shooter nor target has answered) and in reveal/scoreboard/punishment (affects the next question). One shot per shooter per question, each target at most sabotageMaxHitsPerTarget hits per question. ' +
      'Effects: fog (fog over the target phone for sabotageFogMs, can be wiped), shuffle (answer buttons in a different order, colours/shapes stay with their answer), ink (octopus ink blots for sabotageInkMs). The effect is random from config.sabotageEffects unless "effect" is given. It never reveals the correct answer.',
    { gameId, ...AdminFireSabotageBodySchema.shape },
    WRITE,
    async ({ gameId: id, ...body }) => {
      const r = await client.fireSabotageAs(id, body);
      return ok(`💣 ${r.shot.shooter.name} pálí na ${r.shot.target.name} (${r.shot.effect}) — zasáhne otázku ${r.shot.questionIndex + 1}. Střelci zbývá nábojů: ${r.chargesLeft}.`, r);
    },
  );

  tool(
    'grant_sabotage',
    'Give a player (or bot) sabotage charges (capped at config.sabotageMaxCharges). Normally charges come from a streak of config.sabotageEveryStreak correct answers.',
    { gameId, ...GrantSabotageBodySchema.shape },
    WRITE,
    async ({ gameId: id, playerId, count }) => {
      const r = await client.grantSabotage(id, playerId, count);
      return ok(`Hráč má teď nábojů: ${r.charges}.`, r);
    },
  );

  tool(
    'set_features',
    'Switch game mechanics on or off while the game runs: sabotage (cannonballs), the punishment for the last player, the captain\'s order (ordersEnabled), treasure-chest power-ups (powerupsEnabled) the winner\'s decree for the next game (kingDecreeEnabled), the lucky wheel (casinoEnabled) and twists (twistsEnabled). Other config can only be set in create_game (crews: set_teams).',
    { gameId, ...FeaturesBodySchema.shape },
    WRITE,
    async ({ gameId: id, ...body }) => {
      const r = await client.setFeatures(id, body);
      const yn = (v: boolean): string => (v ? 'zapnuto' : 'vypnuto');
      return ok(`Sabotáže: ${yn(r.sabotageEnabled)}, trest: ${yn(r.punishmentEnabled)}, kapitánský rozkaz: ${yn(r.ordersEnabled)}, power-upy: ${yn(r.powerupsEnabled)}, královský výnos: ${yn(r.kingDecreeEnabled)}, kolo štěstí: ${yn(r.casinoEnabled)}, zvraty: ${yn(r.twistsEnabled)}.`, r);
    },
  );

  tool(
    'grant_powerup',
    `Give a player (or bot) a power-up against cannonballs (replaces what they held). ${POWERUP_RULES}`,
    { gameId, ...GrantPowerupBodySchema.shape },
    WRITE,
    async ({ gameId: id, playerId, type }) => {
      const r = await client.grantPowerup(id, playerId, type);
      return ok(`Hráč ${r.playerId} má ${r.powerup === 'shield' ? 'štít 🛡️' : 'zrcadlo 🪞'}.`, r);
    },
  );

  tool(
    'set_teams',
    `Crews (teams): override the mode (vote | teams | solo), the crew count (0 = auto, 2-4) or reshuffle the players - only in lobby and rules (before the first question); in rules the split is recomputed at once and the screen shows it. ${TEAM_RULES}`,
    { gameId, ...TeamsBodySchema.shape },
    WRITE,
    async ({ gameId: id, ...body }) => {
      const r = await client.setTeams(id, body);
      const t = r.teams;
      const list = t.standings.map((team) => `${team.emoji} ${team.name}: ${team.members.map((m) => m.name).join(', ')}`).join('; ');
      return ok(`Režim posádek: ${r.config.teamMode}, rozhodnuto: ${t.resolved ?? 'při startu'}${list ? `. ${list}` : ''}.`, r);
    },
  );

  tool(
    'captain_order',
    `Captain's order: "offer" (offer the leader an order now, in scoreboard), "choose" (pick for the leader - order from state.captainOrder.options, or random without it), "cancel" (no order on the next question). ${ORDER_RULES}`,
    { gameId, command: z.enum(['offer', 'choose', 'cancel']), order: z.enum(ORDER_TYPES).optional().describe('For choose: the order to pick (must be offered)'), brief: BRIEF },
    WRITE,
    async (a) => {
      const state = await client.orderCommand(a.gameId, a.command, a.order);
      return ok(`Kapitánský rozkaz: ${a.command} hotovo. ${describeState(state)}`, renderState(state, a.brief));
    },
  );

  tool(
    'casino',
    'Lucky wheel (casino): "start" (start the wheel now in scoreboard; playerId optional - default the player with a pending spin, else the leader; a free spin is granted), "spin" (spin for the player; outcome optional to force jackpot | coins | double_next | cannonball | shield | shark), "cancel" (hide the wheel, a pending spin is returned).',
    {
      gameId,
      command: z.enum(['start', 'spin', 'cancel']),
      playerId: z.string().optional().describe('For start: who spins'),
      outcome: z.enum(CASINO_OUTCOMES).optional().describe('For spin: force the outcome'),
      brief: BRIEF,
    },
    WRITE,
    async (a) => {
      const state = await client.casinoCommand(a.gameId, a.command, { ...(a.playerId ? { playerId: a.playerId } : {}), ...(a.outcome ? { outcome: a.outcome } : {}) });
      const c = state.casino;
      return ok(`Kolo štěstí: ${a.command} hotovo.${c ? ` ${c.player.name}: ${c.phase === 'result' ? c.text : 'čeká na roztočení'}.` : ''} ${describeState(state)}`, renderState(state, a.brief));
    },
  );

  tool(
    'twist',
    'Twist "Bouře na obzoru!": "trigger" (announce a twist for the NEXT question now, in scoreboard, not before the last question; type optional, random otherwise), "cancel" (drop the announced / running twist).',
    { gameId, command: z.enum(['trigger', 'cancel']), type: z.enum(TWIST_TYPES).optional().describe('For trigger: which twist'), brief: BRIEF },
    WRITE,
    async (a) => {
      const state = await client.twistCommand(a.gameId, a.command, a.type);
      const t = state.twist;
      return ok(`Zvrat: ${a.command} hotovo.${t ? ` ${t.icon} ${t.title}: ${t.text}` : ''} ${describeState(state)}`, renderState(state, a.brief));
    },
  );

  tool(
    'king_decree',
    `The winner's decree waiting for the next game: "get" shows it, "clear" throws it away. ${DECREE_RULES}`,
    { command: z.enum(['get', 'clear']) },
    WRITE,
    async (a) => {
      if (a.command === 'clear') {
        const r = await client.clearKingDecree();
        return ok(r.cleared ? 'Výnos zahozen.' : 'Žádný výnos nečekal.', r);
      }
      const r = await client.kingDecree();
      return ok(r.pending ? `Čeká výnos ${r.pending.decree} od Krále moří ${r.pending.kingName}.` : 'Žádný výnos nečeká.', r);
    },
  );

  const punishmentTool = (name: string, command: 'start' | 'reroll' | 'skip' | 'end-vote' | 'start-vote', description: string, done: string): void => {
    tool(name, description, { gameId, brief: BRIEF }, WRITE, async (a) => {
      const state = await client.punishment(a.gameId, command);
      return ok(`${done} ${describeState(state)}`, renderState(state, a.brief));
    });
  };
  punishmentTool(
    'start_punishment',
    'start',
    'Start the punishment for the last player now (only in scoreboard; also outside the regular every-N-questions round and after the last question). Picks the HUMAN player with the worst rank among humans (bots are never punished; ties are drawn) and a random task from config.punishmentTasks. Normally control_game next in scoreboard starts it when punishmentDue is true.',
    'Trest spuštěn.',
  );
  punishmentTool('start_punishment_vote', 'start-vote', 'End the reading phase of the punishment (big task countdown) and open the vote now. Same as control_game next while reading.', 'Hlasování spuštěno.');
  punishmentTool('reroll_punishment', 'reroll', 'Draw a different punishment task (only while voting); votes are reset and the countdown restarts.', 'Úkol přelosován.');
  punishmentTool(
    'skip_punishment',
    'skip',
    'Skip the punishment: in punishment it goes straight to the next question (or podium) without a bonus; in scoreboard with punishmentDue it cancels the upcoming punishment.',
    'Trest přeskočen.',
  );
  punishmentTool(
    'end_punishment_vote',
    'end-vote',
    'End the punishment vote now and show the result (majority "yes" = the punished player gets config.punishmentBonus points). Same as control_game next while voting.',
    'Hlasování ukončeno.',
  );

  tool(
    'get_join_info',
    'How players join: join URL, 6-digit code, screen URL and a QR code (returned as PNG image content plus a data URL in the text). Show the QR/URL to the humans.',
    { gameId },
    READ,
    async ({ gameId: id }) => {
      const j = await client.joinInfo(id);
      const png = j.qrPng.replace(/^data:image\/png;base64,/, '');
      return ok(`Připojení: ${j.url} (kód ${j.code}). Plátno: ${j.screenUrl}.`, { gameId: j.gameId, code: j.code, url: j.url, publicUrl: j.publicUrl, screenUrl: j.screenUrl, qrPngDataUrl: j.qrPng }, [
        { type: 'image', data: png, mimeType: 'image/png' },
      ]);
    },
  );
}
