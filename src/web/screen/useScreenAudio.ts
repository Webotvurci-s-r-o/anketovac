// Zvuky a hudba plátna podle přechodů stavu hry (efekty, hudební smyčky a hlasatel, viz lib/sound.ts).
import { useEffect, useRef } from 'react';
import type { GameStatus, PublicGameState } from '../../shared/types.ts';
import { type CalloutId, deriveCallouts } from '../lib/callouts.ts';
import { type MusicTrack, sound } from '../lib/sound.ts';

/** Víc než tolik hlášek za jeden přechod hlasatel nevyslovuje (nejvyšší priorita první). */
const MAX_CALLOUTS_PER_TRANSITION = 2;
/** Hlas hlasatele nastupuje až po úvodním efektu přechodu (gong, vlna), ať se nepřekrývají. */
const CALLOUT_DELAY_MS: Partial<Record<GameStatus, number>> = { reveal: 1500, scoreboard: 1100, question_intro: 500 };

function trackFor(status: string): MusicTrack | null {
  switch (status) {
    case 'lobby':
    case 'rules':
      return 'lobby';
    case 'answering':
      return 'tension';
    case 'scoreboard':
      return 'regata';
    case 'punishment':
      return 'punishment';
    case 'podium':
    case 'finished':
      return 'finale';
    default:
      return null; // úvod otázky a reveal: ticho, ať je slyšet moderátor
  }
}

/**
 * Tvar budoucích polí z mechanik sabotáže a trestu (jiný agent je přidá do veřejného stavu).
 * Čte se defenzivně z neznámého tvaru, takže to jde zkompilovat i bez nich.
 */
interface FutureState {
  sabotage?: { kind?: string; type?: string; id?: string | number } | null;
  punishment?: { verdict?: string | boolean | null; result?: string | boolean | null; votes?: unknown } | null;
}

function futureOf(state: PublicGameState): FutureState {
  return state as unknown as FutureState;
}

function sabotageSound(kind: string): void {
  if (/fog|mlh/i.test(kind)) sound.fogHorn();
  else if (/ink|octo|chobot|kraken|inkoust/i.test(kind)) sound.ink();
  else sound.cannon();
}

function voteCount(votes: unknown): number {
  if (Array.isArray(votes)) return votes.length;
  if (votes && typeof votes === 'object') return Object.keys(votes).length;
  return typeof votes === 'number' ? votes : 0;
}

/** true = splněno, false = nesplněno, null = zatím neví. */
function verdictOf(p: NonNullable<FutureState['punishment']>): boolean | null {
  const v = p.verdict ?? p.result ?? null;
  if (v === null) return null;
  if (typeof v === 'boolean') return v;
  if (/fail|not|nespln|^no|false|^ne/i.test(v)) return false;
  if (/done|success|ok|pass|spln|yes|true/i.test(v)) return true;
  return null;
}

/**
 * Přehrává zvuky podle změn stavu: lodní roh a zvon při startu otázky, gong při reveal, whoosh a mince
 * u regaty, „blop“ pro každého nově připojeného hráče; hlasatel čte hlášky z `deriveCallouts`;
 * hudba (lobby / napětí / regata / trest / finále). Zvuky ze samotných obrazovek (tikání, víření,
 * fanfára na stupních) zůstávají v komponentách.
 */
export function useScreenAudio(state: PublicGameState | null): void {
  const prev = useRef<PublicGameState | null>(null);
  const prevSabotage = useRef<string | null>(null);
  const prevVotes = useRef(0);
  const prevVerdict = useRef<boolean | null>(null);
  const prevPunishing = useRef(false);
  const paused = state?.paused ?? false;

  useEffect(() => {
    if (!state) {
      sound.music(null);
      prev.current = null;
      return;
    }
    const before = prev.current;
    prev.current = state;
    const status: string = state.status;
    const fut = futureOf(state);
    const punishing = status === 'punishment' || (fut.punishment !== undefined && fut.punishment !== null);
    sound.music(paused ? null : punishing ? 'punishment' : trackFor(status));

    // Stav sabotáže a trestu držíme i u prvního stavu (bez efektů), ať se po připojení nepřehraje stará událost.
    const sabKey = fut.sabotage ? String(fut.sabotage.id ?? JSON.stringify(fut.sabotage)) : null;
    const votes = fut.punishment ? voteCount(fut.punishment.votes) : 0;
    const verdict = fut.punishment ? verdictOf(fut.punishment) : null;
    const wasSabotage = prevSabotage.current;
    const wasVotes = prevVotes.current;
    const wasVerdict = prevVerdict.current;
    const wasPunishing = prevPunishing.current;
    prevSabotage.current = sabKey;
    prevVotes.current = votes;
    prevVerdict.current = verdict;
    prevPunishing.current = punishing;

    if (!before) return; // první stav po připojení: bez efektů

    if (before.status !== state.status || before.questionIndex !== state.questionIndex) {
      if (state.status === 'question_intro') {
        if (before.status === 'lobby') sound.horn();
        else sound.shipBell();
      }
      if (before.status === 'answering' && state.status === 'reveal') {
        sound.gong();
        const r = state.reveal;
        if (r && r.answeredCount > 0 && r.correctCount === 0) window.setTimeout(() => sound.sadTrombone(), 700);
      }
      if (state.status === 'scoreboard') {
        sound.whoosh();
        window.setTimeout(() => sound.coins(), 450);
      }
    } else if (state.status === 'lobby' && state.playerCount > before.playerCount) {
      sound.pop();
    }

    // Pravidla plavby: přelistování karty = vlna, závěrečná karta = lodní roh a hlasatel „Vyplouváme!“.
    if (state.status === 'rules' && state.rules && (before.status !== 'rules' || before.rules?.index !== state.rules.index)) {
      const card = state.rules.cards[state.rules.index];
      if (card?.kind === 'launch') {
        sound.horn();
        window.setTimeout(() => sound.callout('game_start'), 700);
      } else {
        sound.whoosh();
        if (before.status !== 'rules') sound.voice('rules_intro');
        if (card?.id === 'teams') sound.voice('team_mode');
        if (card?.id === 'solo') sound.voice('solo_mode');
      }
    }
    // Posádky: jiná posádka se ujala vedení (od druhé otázky).
    if (state.status === 'scoreboard' && before.status !== 'scoreboard' && state.questionIndex > 0) {
      const lead = state.teams.standings.find((t) => t.rank === 1 && t.previousRank !== null && t.previousRank > 1);
      if (lead && state.teams.resolved === 'teams') window.setTimeout(() => sound.voice('team_lead'), 1800);
      // Těsný souboj o první místo.
      const top = [...(state.leaderboard ?? [])].sort((a, b) => a.rank - b.rank);
      if (top.length >= 2 && top[0] && top[1] && top[0].points > 0 && top[0].points - top[1].points <= state.config.basePoints * 0.05) {
        window.setTimeout(() => sound.voice('close_call'), 2600);
      }
    }

    // Hlasatel: nejvýše dvě nejvýznamnější hlášky za přechod.
    const callouts = deriveCallouts(before, state).slice(0, MAX_CALLOUTS_PER_TRANSITION);
    if (callouts.length > 0) {
      const ids: CalloutId[] = callouts.map((c) => c.id);
      window.setTimeout(() => {
        for (const id of ids) sound.callout(id);
        if (ids.includes('new_leader')) sound.leaderFanfare();
      }, CALLOUT_DELAY_MS[state.status] ?? 600);
    }

    // Sabotáž a trest (pole přidá jiný agent; do té doby se nic z toho nespustí).
    if (sabKey !== null && sabKey !== wasSabotage) sabotageSound(fut.sabotage?.kind ?? fut.sabotage?.type ?? '');
    if (punishing && !wasPunishing) {
      sound.dunDun();
      window.setTimeout(() => sound.voice('punishment_start'), 900);
    }
    if (punishing && votes > wasVotes) sound.voteBlip();
    if (verdict !== null && verdict !== wasVerdict) {
      if (verdict) sound.cheer();
      else {
        sound.boo();
        window.setTimeout(() => sound.sadTrombone(), 900);
      }
    }
  }, [state, paused]);

  // Po odchodu z plátna hudba doznívá do ticha.
  useEffect(() => () => sound.music(null), []);
}
