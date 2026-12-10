// Čistá pravidla stavového automatu (kap. 3) — bez časovačů a I/O. Řídí je GameEngine.
import type { GameAction } from '../../shared/schemas.ts';
import type { GameStatus } from '../../shared/types.ts';

export interface MachineState {
  status: GameStatus;
  paused: boolean;
  locked: boolean;
  playerCount: number;
  /** Jde v lobby ukázat „Pravidla plavby“ (config.rulesEnabled)? */
  rulesEnabled?: boolean;
}

/** Akce povolené v daném stavu (vrací se jako `allowedActions`). */
export function allowedActions(s: MachineState): GameAction[] {
  if (s.status === 'finished') return ['restart'];
  const out: GameAction[] = [];
  const lockToggle: GameAction = s.locked ? 'unlock' : 'lock';

  if (s.paused) {
    out.push('resume', lockToggle, 'finish');
    if (s.status !== 'lobby') out.push('restart');
    return out;
  }

  switch (s.status) {
    case 'lobby':
      if (s.playerCount > 0) {
        out.push('start');
        if (s.rulesEnabled) out.push('rules');
      }
      break;
    case 'rules':
      // next = další karta (z poslední karty start hry), skip = pravidla přeskočit a hned začít.
      out.push('next', 'skip');
      break;
    case 'question_intro':
    case 'answering':
      out.push('skip');
      break;
    case 'reveal':
    case 'scoreboard':
    case 'punishment':
    case 'podium':
      out.push('next');
      break;
  }
  out.push('pause', lockToggle, 'finish');
  if (s.status !== 'lobby') out.push('restart');
  return out;
}

export function isActionAllowed(s: MachineState, action: GameAction): boolean {
  return allowedActions(s).includes(action);
}

export interface NextStepOptions {
  /** Po vyhodnocení poslední otázky rovnou stupně vítězů (config.finalSkipScoreboard). */
  finalSkipScoreboard?: boolean;
}

export interface NextStep {
  status: GameStatus;
  /** Nová hodnota questionIndex (jinak beze změny). */
  questionIndex?: number;
}

/**
 * Cíl akce `next` (reveal → scoreboard → [punishment] → další otázka / podium → finished).
 * `punishmentDue` = po tomhle scoreboardu je na řadě trest pro posledního. Uvnitř `punishment` řeší `next` engine
 * (hlasování → výsledek), stejně jako karty v `rules` a fáze stupňů vítězů v `podium`; tady je cíl až odchod ze stavu.
 * S `finalSkipScoreboard` jde po vyhodnocení poslední otázky rovnou na stupně vítězů.
 */
export function nextStep(status: GameStatus, questionIndex: number, questionCount: number, punishmentDue = false, opts: NextStepOptions = {}): NextStep | null {
  switch (status) {
    case 'rules':
      return { status: 'question_intro', questionIndex: 0 };
    case 'reveal':
      if (opts.finalSkipScoreboard && questionIndex + 1 >= questionCount) return { status: 'podium' };
      return { status: 'scoreboard' };
    case 'scoreboard':
      if (punishmentDue) return { status: 'punishment' };
      return questionIndex + 1 < questionCount ? { status: 'question_intro', questionIndex: questionIndex + 1 } : { status: 'podium' };
    case 'punishment':
      return questionIndex + 1 < questionCount ? { status: 'question_intro', questionIndex: questionIndex + 1 } : { status: 'podium' };
    case 'podium':
      return { status: 'finished' };
    default:
      return null;
  }
}

/** Důvod, proč akce není povolená (česky) — pro chybovou odpověď. */
export function whyNotAllowed(s: MachineState, action: GameAction): string {
  if (s.status === 'finished') return 'Hra už skončila — jedinou akcí je restart.';
  if (s.paused && action !== 'resume') return 'Hra je pozastavená — nejdřív ji obnov (resume).';
  if (action === 'resume') return 'Hra není pozastavená.';
  if (action === 'start' && s.status === 'lobby' && s.playerCount === 0) return 'Ve hře ještě nikdo není — počkej na hráče nebo přidej boty.';
  if (action === 'rules' && s.status === 'lobby' && s.playerCount === 0) return 'Ve hře ještě nikdo není — pravidla ukaž, až nastoupí posádka.';
  if (action === 'rules' && s.status === 'lobby') return 'Pravidla plavby jsou v téhle hře vypnutá (config.rulesEnabled).';
  if (action === 'rules') return 'Pravidla jdou ukázat jen v lobby, před startem hry.';
  if (action === 'start' && s.status === 'rules') return 'Pravidla plavby běží — next je posune, skip je přeskočí a spustí hru.';
  if (action === 'start') return 'Hra už běží.';
  if (action === 'lock') return 'Hra je už zamčená.';
  if (action === 'unlock') return 'Hra není zamčená.';
  if (action === 'restart' && s.status === 'lobby') return 'Hra je v lobby, není co restartovat.';
  return `Akci „${action}“ nejde ve stavu „${s.status}“ použít.`;
}
