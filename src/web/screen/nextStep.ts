// Co udělá Enter / mezerník / klik na plátně: společné pro klávesy a nápovědu v rohu.
import type { GameAction, PublicGameState } from '../../shared/types.ts';

/**
 * Akce, kterou posune hru Enter, mezerník, šipka vpravo i klik. V lobby nejdřív „Pravidla plavby“ (když je hra
 * nabízí), pak start; jinde next, nebo skip (úvod / odpovídání).
 */
export function advanceAction(s: Pick<PublicGameState, 'allowedActions'>): GameAction | null {
  for (const a of ['rules', 'start', 'next', 'skip'] as const) if (s.allowedActions.includes(a)) return a;
  return null;
}

/** Klávesa S: přeskočí pravidla plavby (jinde nic — přeskočení otázky by bylo nevratné). */
export function skipAction(s: Pick<PublicGameState, 'status' | 'allowedActions'>): GameAction | null {
  return s.status === 'rules' && s.allowedActions.includes('skip') ? 'skip' : null;
}

/** Krátký popis dalšího kroku pro chip „Enter ▸ …“. */
export function nextStepLabel(s: PublicGameState): string {
  if (s.status === 'finished') return 'Nová hra';
  if (s.paused) return 'Pauza (P = pokračovat)';
  const action = advanceAction(s);
  if (s.status === 'lobby') return action === 'rules' ? 'Pravidla plavby' : action === 'start' ? 'Spustit hru' : 'Čekám na hráče';
  if (!action) return '';
  const last = s.questionIndex + 1 >= s.questionCount;
  switch (s.status) {
    case 'rules': {
      const r = s.rules;
      if (!r) return 'Další';
      const card = r.cards[r.index];
      if (card?.kind === 'launch') return 'Vyplouváme…';
      return r.cards[r.index + 1]?.kind === 'launch' ? 'Vyplout!' : 'Další pravidlo';
    }
    case 'question_intro':
      return 'Přeskočit úvod';
    case 'answering':
      return 'Ukončit odpovídání';
    case 'reveal':
      return last && s.config.finalSkipScoreboard ? 'Stupně vítězů' : 'Výsledky';
    case 'scoreboard':
      if (s.captainOrder?.phase === 'choosing' && s.captainOrder.forQuestionIndex === s.questionIndex + 1) return 'Rozkaz hned (los)';
      if (s.casino?.phase === 'waiting') return 'Roztočit kolo';
      if (s.twist?.phase === 'announce') return s.punishmentDue ? 'Trest pro posledního' : 'Další otázka';
      if (s.punishmentDue) return 'Trest pro posledního';
      return last ? 'Stupně vítězů' : 'Další otázka';
    case 'punishment':
      if (s.punishment?.phase === 'reading') return 'Hlasovat hned';
      if (s.punishment?.phase === 'voting') return 'Ukončit hlasování';
      return last ? 'Stupně vítězů' : 'Další otázka';
    case 'podium':
      if (s.podium?.stage === 'stands') return 'Celková tabulka';
      if (s.podium?.stage === 'table' && (s.podium.awards.length ?? 0) > 0) return 'Ocenění posádky';
      return 'Dokončit hru';
    default:
      return '';
  }
}

/** Druhý chip „S ▸ …“ (jen když klávesa S něco dělá). */
export function skipStepLabel(s: PublicGameState): string {
  if (s.paused || !skipAction(s)) return '';
  return s.rules?.cards[s.rules.index]?.kind === 'launch' ? 'Hned začít' : 'Přeskočit pravidla';
}
