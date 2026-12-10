// Hlášky („Double kill“ styl) odvozené z přechodů veřejného stavu hry na klientovi.
// Společná smlouva: vizuál (velký nápis na plátně) i zvuk (hlas hlasatele) reagují na stejná `CalloutId`.
import type { PublicGameState } from '../../shared/types.ts';

export type CalloutId =
  | 'first_blood' // první správná odpověď celé hry (otázka 1, nejrychlejší správně)
  | 'streak_2' // Double
  | 'streak_3' // Turkey
  | 'streak_4' // Hambone
  | 'streak_5' // Five-bagger
  | 'streak_6' // Six-pack a víc („Nezastavitelný!“)
  | 'lightning' // nejrychlejší správná odpověď pod 1,5 s
  | 'flawless' // všichni odpověděli správně
  | 'wipeout' // nikdo správně (a aspoň někdo odpověděl)
  | 'comeback' // někdo poskočil o 3+ místa v pořadí
  | 'new_leader' // změna lídra
  | 'underdog' // underdog násobek někomu pomohl
  | 'last_question' // úvod poslední otázky
  | 'game_start' // úvod první otázky (po „Pravidlech plavby“ ho hlásí už karta Vyplouváme!)
  | 'cannon_ready'; // někdo za sérii dostal dělovou kouli (náboj na sabotáž)

export interface Callout {
  id: CalloutId;
  /** Hlavní nápis (krátký, velký). */
  title: string;
  /** Podtitulek – obvykle jméno hráče. */
  subtitle?: string;
  /** Vyšší = důležitější; při souběhu se ukazuje nejvyšší první. */
  priority: number;
}

const TITLES: Record<CalloutId, string> = {
  first_blood: 'První úlovek!',
  streak_2: 'Double!',
  streak_3: 'Turkey!',
  streak_4: 'Hambone!',
  streak_5: 'Five-bagger!',
  streak_6: 'Nezastavitelný!',
  lightning: 'Blesková rána!',
  flawless: 'Celá posádka!',
  wipeout: 'Všichni pod vodou!',
  comeback: 'Comeback!',
  new_leader: 'Nový kapitán!',
  underdog: 'Underdog útočí!',
  last_question: 'Poslední otázka!',
  game_start: 'Vyplouváme!',
  cannon_ready: 'Dělová koule!',
};

export function calloutTitle(id: CalloutId): string {
  return TITLES[id];
}

/** Hlášky pro přechod `prev → next` (čistá funkce, seřazené podle priority sestupně). */
export function deriveCallouts(prev: PublicGameState | null, next: PublicGameState): Callout[] {
  const out: Callout[] = [];
  const add = (id: CalloutId, priority: number, subtitle?: string): void => {
    out.push({ id, title: TITLES[id], priority, ...(subtitle ? { subtitle } : {}) });
  };
  const changed = !prev || prev.status !== next.status || prev.questionIndex !== next.questionIndex;
  if (!changed) return out;

  if (next.status === 'question_intro') {
    // Po pravidlech zazněl start už na kartě „Vyplouváme!“ — podruhé by se jen opakoval.
    if (next.questionIndex === 0) {
      if (prev?.status !== 'rules') add('game_start', 50);
    }
    else if (next.questionIndex === next.questionCount - 1) add('last_question', 50);
  }

  if (next.status === 'reveal' && next.reveal && prev?.status === 'answering') {
    const r = next.reveal;
    const humans = next.players.length;
    if (r.answeredCount > 0 && r.correctCount === 0) add('wipeout', 70);
    else if (humans > 1 && r.correctCount === humans) add('flawless', 75);
    if (next.questionIndex === 0 && r.fastest) add('first_blood', 80, r.fastest.name);
    else if (r.fastest && r.fastest.timeMs < 1500) add('lightning', 60, r.fastest.name);
    const top = [...r.streakCallouts].sort((a, b) => b.streak - a.streak)[0];
    if (top) {
      const id: CalloutId = top.streak >= 6 ? 'streak_6' : (`streak_${Math.max(2, top.streak)}` as CalloutId);
      add(id, 90 + Math.min(top.streak, 9), top.name);
    }
    const ud = r.underdogWins[0];
    if (ud) add('underdog', 55, ud.name);
    // Kompatibilně: starší server pole `chargeGains` neposílá.
    const gains = r.chargeGains ?? [];
    if (gains.length === 1) add('cannon_ready', 88, `${gains[0]?.name} má dělovou kouli!`);
    else if (gains.length > 1) add('cannon_ready', 88, `${gains.map((g) => g.name).slice(0, 3).join(', ')}${gains.length > 3 ? ' a další' : ''} mají dělové koule!`);
  }

  if (next.status === 'scoreboard' && next.leaderboard && prev?.status !== 'scoreboard') {
    const lb = next.leaderboard;
    const leader = lb.find((e) => e.rank === 1);
    if (leader && leader.previousRank !== null && leader.previousRank !== 1 && next.questionIndex > 0) add('new_leader', 85, leader.name);
    const jumper = [...lb].sort((a, b) => b.rankChange - a.rankChange)[0];
    if (jumper && jumper.rankChange >= 3 && jumper.playerId !== leader?.playerId) add('comeback', 65, jumper.name);
  }

  return out.sort((a, b) => b.priority - a.priority);
}
