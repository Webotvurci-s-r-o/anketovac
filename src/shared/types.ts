// Veřejné typy stavu hry — to, co dostávají hráči, plátno, Kapitán a agenti (REST, Socket.IO, SSE).
import type { CasinoOutcome, TwistType } from './schemas.ts';
import type { GameAction, GameConfig, OrderType, PowerupType, PunishmentVote, QuestionType, SabotageEffect, TeamChoice, TeamMode } from './schemas.ts';
import type { Question, QuizDefaults } from './quiz.ts';
import type { RuleCard } from './rules.ts';
import type { TeamId } from './crew.ts';

export type { GameAction, GameConfig, OrderType, PowerupType, PunishmentVote, QuestionType, SabotageEffect, RuleCard, TeamChoice, TeamMode, TeamId };

/**
 * `rules` = „Pravidla plavby“ před první otázkou (karty, viz `RulesInfo`);
 * `punishment` = trest pro posledního (mezi `scoreboard` a další otázkou, viz `PunishmentInfo`).
 */
export type GameStatus = 'lobby' | 'rules' | 'question_intro' | 'answering' | 'reveal' | 'scoreboard' | 'punishment' | 'podium' | 'finished';

export const GAME_STATUSES: readonly GameStatus[] = ['lobby', 'rules', 'question_intro', 'answering', 'reveal', 'scoreboard', 'punishment', 'podium', 'finished'];

// --- Kvíz (uložený) --------------------------------------------------------

export interface Quiz {
  id: string;
  slug: string;
  title: string;
  description?: string;
  language: string;
  defaults: QuizDefaults;
  config?: Partial<GameConfig>;
  questions: Question[];
  source: 'api' | 'file';
  fileName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface QuizSummary {
  id: string;
  slug: string;
  title: string;
  description?: string;
  language: string;
  questionCount: number;
  source: 'api' | 'file';
  fileName?: string;
  updatedAt: number;
}

// --- Otázka pro klienty ----------------------------------------------------

/** Otázka, jak ji vidí hráč a plátno. NIKDY neobsahuje správnou odpověď. */
export interface PublicQuestion {
  index: number;
  id: string;
  type: QuestionType;
  text: string;
  image?: string;
  /** V `question_intro` je pole prázdné (odpovědi se ukážou až v `answering`). */
  answers: Array<{ index: number; text: string }>;
  answerCount: number;
  timeLimitSec: number;
  pointsMultiplier: number;
  /** Jen u order: popisky konců osy (např. Nejstarší → Nejmladší). `answers` jsou u order ZAMÍCHANÉ položky. */
  orderLabels?: { first: string; last: string };
}

/** Jen pro admina: otázka včetně správných odpovědí. */
export interface AdminQuestion extends PublicQuestion {
  correctIndexes: number[];
  /** Jen u order: správné pořadí v indexech zobrazených položek (`answers[].index`). */
  correctOrder?: number[];
  explanation?: string;
}

// --- Hráči, pořadí ---------------------------------------------------------

export interface PublicPlayer {
  id: string;
  name: string;
  emoji: string;
  color: string;
  isBot: boolean;
  connected: boolean;
  /** Odpověděl na aktuální otázku (jen ve stavu answering; obsah odpovědi se neposílá). */
  answered: boolean;
}

export interface AdminPlayer extends PublicPlayer {
  joinedAt: number;
  /** Epoch ms, od kdy je člověk bez spojení (null = připojený, bot nebo hráč jen přes REST). */
  offlineSince: number | null;
  points: number;
  rank: number;
  streak: number;
  /** Počet nábojů na sabotáž. */
  sabotageCharges: number;
  /** Power-up proti dělovým koulím (vidí jen admin a hráč sám). */
  powerup: PowerupType | null;
  /** Posádka (v režimu posádek), jinak null. */
  teamId: TeamId | null;
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  emoji: string;
  color: string;
  isBot: boolean;
  rank: number;
  points: number;
  /** Pořadí před poslední otázkou; null = hráč tehdy ještě nebyl ve hře. */
  previousRank: number | null;
  /** previousRank − rank: kladné = posun nahoru, záporné = dolů, 0 = beze změny / nový. */
  rankChange: number;
  streak: number;
  bestStreak: number;
  correctCount: number;
  /** Body za poslední otázku. */
  lastPoints: number;
  underdogPoints: number;
  /** Posádka (v režimu posádek), jinak null. */
  teamId: TeamId | null;
}

/** Výsledek poslední (právě vyhodnocené) otázky pro jednoho hráče, včetně rozpadu bodů. */
export interface LastResult {
  questionIndex: number;
  answered: boolean;
  correct: boolean;
  answerIndex: number | null;
  /** Jen u order: moje odeslané pořadí (indexy zobrazených položek). */
  answerOrder?: number[] | null;
  /** Jen u order: kolik položek jsem umístil správně. */
  correctPositions?: number | null;
  /** Jen u order: částečné body (ne přesné pořadí). */
  partial?: boolean;
  timeMs: number | null;
  /** Celkem body za otázku. */
  points: number;
  /** Rozpad: speedPoints + underdogPoints + streakBonus = points. */
  speedPoints: number;
  underdogPoints: number;
  underdogMultiplier: number;
  streakBonus: number;
  streak: number;
  streakName: string | null;
  /** Správná odpověď po sérii → „Žlábek!“ */
  streakBroken: boolean;
  /** Za tuhle odpověď (sérii) hráč dostal náboj na sabotáž. */
  sabotageChargeGained: boolean;
  /** Body navíc z kapitánského rozkazu (bonanza, část dvojnásobných bodů); jsou už v `points`. */
  orderBonus: number;
  /** Power-up z truhly s pokladem, který hráč za tuhle odpověď našel. */
  powerupFound: PowerupType | null;
}

// --- Sabotáže (dělové koule) ----------------------------------------------

/** Jeden výstřel. Veřejný (plátno ho animuje); efekt na mobilu cíle se doručí jen cíli v `me.sabotage.hit`. */
export interface SabotageShot {
  id: string;
  /** Otázka, na kterou efekt působí. */
  questionIndex: number;
  shooter: { playerId: string; name: string; emoji: string; color: string };
  target: { playerId: string; name: string; emoji: string; color: string };
  effect: SabotageEffect;
  /** Epoch ms výstřelu (čas serveru). */
  at: number;
  /** hit = zásah, blocked = rozbila se o štít cíle, reflected = zrcadlo cíle ji vrátilo střelci. */
  outcome: ShotOutcome;
  /** Kdo efekt opravdu schytá (reflected = střelec, blocked = nikdo). */
  victim: { playerId: string; name: string; emoji: string; color: string } | null;
}

export type ShotOutcome = 'hit' | 'blocked' | 'reflected';

/** Poslední výstřel ve veřejném stavu (`state.sabotage`); `kind` = `effect` (čtou ho zvuky plátna). */
export interface SabotageLastShot extends SabotageShot {
  kind: SabotageEffect;
}

/** Zásah, který vidí jen cíl (na odpovědní obrazovce). Nikdy neobsahuje nic o správné odpovědi. */
export interface SabotageHit {
  shotId: string;
  effect: SabotageEffect;
  from: { playerId: string; name: string; emoji: string };
  questionIndex: number;
  /** Délka efektu v ms (fog, ink); u shuffle platí celou otázku (null). */
  durationMs: number | null;
  /** Epoch ms (čas serveru), od kdy efekt působí; null = až otázka začne (úvod). */
  activeFrom: number | null;
  /** shuffle: pořadí odpovědí na obrazovce (indexy odpovědí; odpověď se posílá pořád svým indexem). */
  order: number[] | null;
  /** true = koule se mi vrátila mým vlastním výstřelem (cíl měl zrcadlo). */
  reflected: boolean;
}

export interface PlayerSabotage {
  charges: number;
  /** Jde teď vystřelit (stav, náboj, cíl)? */
  canFire: boolean;
  /** Výchozí cíl (nejbližší hráč přede mnou, který ještě smí být zasažen). */
  target: { playerId: string; name: string; emoji: string } | null;
  /** Proč teď střílet nejde (česky), když `canFire` je false a hráč má náboj. */
  reason: string | null;
  /** Zásah na aktuální otázku (úvod / odpovídání), jinak null. */
  hit: SabotageHit | null;
  /** Moje výstřely a obrana na aktuální / příští otázku, které skončily jinak než zásahem (štít, zrcadlo). */
  defended: Array<{ shotId: string; outcome: Exclude<ShotOutcome, 'hit'>; role: 'shooter' | 'target'; other: { name: string; emoji: string } }>;
  /** Na koho jde pálit (seřazeno podle pořadí; bez mě, v posádkách jen soupeři). `available` = smí být teď zasažen. Prázdné, když nemám náboj. */
  targets: SabotageTarget[];
}

export interface SabotageTarget {
  playerId: string;
  name: string;
  emoji: string;
  color: string;
  points: number;
  rank: number;
  available: boolean;
}

// --- Trest pro posledního ---------------------------------------------------

export interface PunishmentInfo {
  id: string;
  /** Po které otázce (index) trest přišel. */
  afterQuestionIndex: number;
  player: { playerId: string; name: string; emoji: string; color: string };
  task: string;
  /** reading = úkol se čte (velký odpočet punishmentReadSec), voting = hlasuje se, result = výsledek je venku. */
  phase: 'reading' | 'voting' | 'result';
  yes: number;
  no: number;
  /** Kolik hráčů smí hlasovat (všichni kromě potrestaného). */
  voterCount: number;
  /** null během hlasování; po něm true = většina Splnil (bonus připsán). */
  passed: boolean | null;
  bonus: number;
  /** Kolikrát Kapitán úkol přelosoval. */
  rerolls: number;
  /** Počet odevzdaných hlasů (yes + no; čtou ho zvuky plátna). */
  votes: number;
  /** Totéž co `passed` (null během hlasování; čtou ho zvuky plátna). */
  verdict: boolean | null;
}

export interface PlayerPunishment {
  isPunished: boolean;
  myVote: PunishmentVote | null;
  canVote: boolean;
}

export interface PlayerView {
  id: string;
  name: string;
  emoji: string;
  color: string;
  points: number;
  rank: number;
  playerCount: number;
  streak: number;
  streakName: string | null;
  bestStreak: number;
  /** Underdog odznak pro aktuální otázku (question_intro / answering), jinak null. */
  underdog: { multiplier: number } | null;
  /** Odpověděl na aktuální otázku. */
  answered: boolean;
  /** Vlastní odpověď na aktuální otázku (je to jeho vlastní, tedy bezpečné). */
  answerIndex: number | null;
  /** Vlastní odeslané pořadí u order otázky (indexy zobrazených položek), jinak null. */
  answerOrder?: number[] | null;
  /** Dostupné od reveal aktuální otázky výš (jinak null). */
  lastResult: LastResult | null;
  /** Hráč bezprostředně přede mnou (ztráta v bodech). */
  ahead: { playerId: string; name: string; gap: number } | null;
  /** Náboje a zásahy (jen moje). */
  sabotage: PlayerSabotage;
  /** Ve stavu `punishment`: jsem potrestaný / jak jsem hlasoval; jinak null. */
  punishment: PlayerPunishment | null;
  /** Ve stavech podium a finished: osobní souhrn „Tvoje plavba“, jinak null. */
  voyage: PlayerVoyage | null;
  /** Moje posádka (v režimu posádek), jinak null. */
  team: TeamRef | null;
  /** Můj hlas v lobby: posádky / každý sám (null = nehlasoval). */
  teamVote: TeamChoice | null;
  /** Power-up, který držím (štít / zrcadlo), jinak null. */
  powerup: PowerupType | null;
  /** Kapitánský rozkaz z mého pohledu (vybírám / týká se mě), jinak null. */
  captainOrder: PlayerOrder | null;
  /** Ve stavu `answering`: od kdy (epoch ms serveru) jsou mi vidět odpovědi, když je zakrývá mlha (rozkaz `fog` i zvrat `fog_all`); jinak null. */
  answersVisibleAt: number | null;
  /** Jsem Král moří (vítěz) a vybírám / vybral jsem výnos pro příští hru; jinak null. */
  king: { canChoose: boolean; decree: OrderType | null } | null;
  /** Kolo štěstí z mého pohledu (čekající roztočení, točím teď), rozhodnutí „Dynamika“. */
  casino: PlayerCasino;
}

/** Kolo štěstí z pohledu hráče. */
export interface PlayerCasino {
  /** Kolik roztočení čeká (získaná sérií, ještě nevyužitá). */
  spins: number;
  /** Teď točím já a smím ťuknout „Roztočit“. */
  canSpin: boolean;
  /** Příští otázka se mi počítá ×casinoDoubleMultiplier (výhra z kola). */
  doubleNext: boolean;
}

/** Kolo štěstí na plátně (fáze uvnitř scoreboardu). */
export interface CasinoInfo {
  id: string;
  player: { playerId: string; name: string; emoji: string; color: string };
  /** waiting = čeká se na ťuknutí (nebo samo po casinoAutoSpinSec), result = výsledek rozhodnut, kolo dojíždí. */
  phase: 'waiting' | 'result';
  /** Výsledek (jen ve fázi result). */
  outcome: CasinoOutcome | null;
  /** Výseč kola, na které kolo zastaví (index do CASINO_WHEEL), jen ve fázi result. */
  segment: number | null;
  /** Kdo roztočil: hráč ťuknutím, auto (čas / Enter), admin. */
  spunBy: 'player' | 'auto' | 'admin' | null;
  /** Epoch ms okamžiku roztočení (klienti animují dojezd od něj). */
  spunAt: number | null;
  /** Změna bodů (jackpot/mince +, žralok −), jinak 0. */
  pointsDelta: number;
  /** Text výsledku s dosazenými čísly. */
  text: string | null;
}

/** Zvrat „Bouře na obzoru!“: oznámení ve scoreboardu, platnost na otázku `forQuestionIndex`. */
export interface TwistInfo {
  id: string;
  type: TwistType;
  forQuestionIndex: number;
  /** announce = velká karta (ve scoreboardu), active = platí (úvod, odpovídání, reveal). */
  phase: 'announce' | 'active';
  title: string;
  icon: string;
  text: string;
  /** Láhev se vzkazem: kdo dostal kouli. */
  lucky: Array<{ playerId: string; name: string; emoji: string }>;
  /** Duch lodi: kdo zmizel z tabulky (jen vizuálně). */
  ghost: { playerId: string; name: string; emoji: string } | null;
}

/** Kapitánský rozkaz z pohledu hráče. */
export interface PlayerOrder {
  /** Rozkaz vybírám já. */
  isChooser: boolean;
  /** Teď můžu vybrat (fáze choosing a jsem vybírající). */
  canChoose: boolean;
  /** Rozkaz (kraken, mlha) mě zasahuje na aktuální otázce. */
  affected: boolean;
  /** kraken: do kdy (epoch ms serveru) můžu odpovědět, když mi kraken zkrátil čas; jinak null. */
  answerEndsAt: number | null;
  /** fog: od kdy (epoch ms serveru) jsou odpovědi vidět; jinak null. */
  answersVisibleAt: number | null;
}

// --- Posádky (týmy) ---------------------------------------------------------

export interface TeamRef {
  id: TeamId;
  name: string;
  genitive: string;
  emoji: string;
  color: string;
  /** Id nálepky maskota (assets/fun). */
  mascot: string;
}

export interface TeamMember {
  playerId: string;
  name: string;
  emoji: string;
  color: string;
  isBot: boolean;
  points: number;
  rank: number;
}

export interface TeamStanding extends TeamRef {
  rank: number;
  /** Skóre posádky = průměr bodů členů (zaokrouhlený), ať velikost posádky nevadí. */
  points: number;
  totalPoints: number;
  memberCount: number;
  previousRank: number | null;
  rankChange: number;
  /** Členové seřazení podle bodů. */
  members: TeamMember[];
}

export interface TeamsInfo {
  /** Nastavení (config.teamMode). */
  mode: TeamMode;
  /** Jak se hraje: null = ještě nerozhodnuto (lobby), teams / solo = rozhodnuto při rules/start. */
  resolved: TeamChoice | null;
  /** Hlasování v lobby (jen lidé). */
  vote: { teams: number; solo: number; voters: number };
  /** Kolik posádek je (nebo by bylo při aktuálním počtu hráčů). */
  teamCount: number;
  /** Proč se hraje každý sám, i když hlasování chtělo posádky (málo hráčů), jinak null. */
  note: string | null;
  /** Pořadí posádek (jen v režimu posádek). */
  standings: TeamStanding[];
}

// --- Kapitánský rozkaz a královský výnos ------------------------------------

export interface CaptainOrderInfo {
  id: string;
  /** Na kterou otázku rozkaz platí. */
  forQuestionIndex: number;
  /** leader = lídr po pořadí, king = královský výnos minulého vítěze (platí na 1. otázku). */
  source: 'leader' | 'king';
  chooser: { playerId: string | null; name: string; emoji: string; color: string; teamId: TeamId | null };
  phase: 'choosing' | 'chosen';
  options: OrderType[];
  choice: OrderType | null;
  chosenBy: 'player' | 'random' | 'admin' | null;
  /** Do kdy (epoch ms serveru) se vybírá; mimo fázi choosing null. */
  endsAt: number | null;
  /** Bonanza po vyhodnocení: kdo bonus dostal. */
  bonanzaWinner: { playerId: string; name: string } | null;
}

/** Vítěz na konci hry (Král moří) a jeho výnos pro příští hru. */
export interface KingInfo {
  playerId: string;
  name: string;
  emoji: string;
  color: string;
  isBot: boolean;
  options: OrderType[];
  decree: OrderType | null;
}

/** Výnos uložený pro příští hru (server, `GET /king-decree`). */
export interface PendingDecree {
  decree: OrderType;
  kingName: string;
  emoji: string;
  color: string;
  fromGameId: string;
  at: number;
}

// --- Reveal, ocenění, stupně vítězů ---------------------------------------

export interface RevealInfo {
  questionIndex: number;
  correctIndexes: number[];
  /** Počet hlasů pro každou odpověď. */
  distribution: number[];
  answeredCount: number;
  correctCount: number;
  explanation?: string;
  /** Hráči, kterým underdog násobek pomohl. */
  underdogWins: Array<{ playerId: string; name: string; multiplier: number; points: number }>;
  /** Série od `streakAnnounceFrom` výš (Turkey a víc). */
  streakCallouts: Array<{ playerId: string; name: string; streak: number; streakName: string }>;
  /** Nejrychlejší správná odpověď na otázku. */
  fastest: { playerId: string; name: string; timeMs: number } | null;
  /** Kdo za tuhle otázku dostal dělovou kouli (náboj na sabotáž). */
  chargeGains: Array<{ playerId: string; name: string; emoji: string; color: string }>;
  /** Jen u order: správné pořadí v indexech zobrazených položek (`question.answers[].index`). */
  correctOrder?: number[];
  /** Jen u order: statistiky seřazení. `distribution[i]` = kolik hráčů dalo zobrazenou položku i na správné místo. */
  orderStats?: OrderRevealStats;
  /** Kdo v téhle otázce získal roztočení kola štěstí (série casinoEveryStreak). */
  casinoGains?: Array<{ playerId: string; name: string; emoji: string; color: string }>;
}

export interface OrderRevealStats {
  itemCount: number;
  /** Kolik hráčů mělo přesné pořadí. */
  exactCount: number;
  /** Průměrný počet správně umístěných položek (mezi odpověděvšími), null = nikdo neodpověděl. */
  avgCorrectPositions: number | null;
}

export const AWARD_TYPES = [
  'fastest_finger',
  'longest_streak',
  'climber',
  'comeback',
  'underdog_of_night',
  'cannoneer',
  'target',
  'unlucky',
  'perfect_game',
] as const;
export type AwardType = (typeof AWARD_TYPES)[number];

/** „Ocenění posádky“ — vtipné tituly na konci hry. */
export const AWARD_TITLES: Record<AwardType, string> = {
  fastest_finger: 'Nejrychlejší prst',
  longest_streak: 'Ostrostřelec',
  climber: 'Skokan',
  comeback: 'Návrat roku',
  underdog_of_night: 'Outsider večera',
  cannoneer: 'Kanonýr',
  target: 'Terč',
  unlucky: 'Smolař',
  perfect_game: 'Dokonalá plavba',
};

export interface Award {
  type: AwardType;
  title: string;
  playerId: string;
  playerName: string;
  emoji: string;
  color: string;
  /**
   * fastest_finger: průměrný čas v ms; longest_streak: délka; climber: počet míst; comeback: o kolik míst se zvedl
   * z nejhoršího pořadí; underdog_of_night: body; cannoneer: výstřely; target: zásahy; unlucky: chyb za sebou;
   * perfect_game: počet otázek.
   */
  value: number;
}

/**
 * Fáze konce hry: `stands` = stupně vítězů (odhalení 3 → 2 → 1), `table` = celková tabulka,
 * `awards` = ocenění posádky (plátno je odhaluje jedno po druhém); ve stavu `finished` vždy `final`.
 */
export type PodiumStage = 'stands' | 'table' | 'awards' | 'final';

export interface PodiumInfo {
  stage: PodiumStage;
  top: LeaderboardEntry[];
  awards: Award[];
  /** V režimu posádek: pořadí posádek (stupně vítězů posádek), jinak []. */
  teams: TeamStanding[];
}

/** „Pravidla plavby“ ve stavu `rules`: karty a která je právě na plátně i na mobilech. */
export interface RulesInfo {
  index: number;
  cards: RuleCard[];
  /** Karta se po `phaseEndsAt` posune sama (false = poslední karta pravidel čeká na `next`). */
  autoAdvance: boolean;
}

/** Osobní karta „Tvoje plavba“ (konec hry): jen o mně, ve stavech podium a finished. */
export interface PlayerVoyage {
  rank: number;
  playerCount: number;
  points: number;
  correctCount: number;
  questionCount: number;
  bestStreak: number;
  /** Nejrychlejší správná odpověď v ms (null = žádná správná). */
  fastestCorrectMs: number | null;
  shotsFired: number;
  hitsTaken: number;
  /** Nejhorší pořadí během hry (null = žádná vyhodnocená otázka). */
  worstRank: number | null;
  awards: Array<{ type: AwardType; title: string }>;
}

// --- Hlášení z můstku ------------------------------------------------------

export type AnnounceTarget = 'screen' | 'players' | 'all';
export type AnnounceStyle = 'info' | 'hype';

export interface Announcement {
  id: string;
  text: string;
  durationSec: number;
  target: AnnounceTarget;
  style: AnnounceStyle;
}

export interface ActiveAnnouncement extends Announcement {
  startedAt: number;
  endsAt: number;
}

// --- Stav hry --------------------------------------------------------------

export interface PublicGameState {
  id: string;
  code: string;
  status: GameStatus;
  paused: boolean;
  locked: boolean;
  autopilot: boolean;
  quiz: { id: string; title: string };
  /** −1 před startem. */
  questionIndex: number;
  questionCount: number;
  /** Aktuální otázka (od question_intro; po finished už ne). */
  question: PublicQuestion | null;
  phaseStartedAt: number | null;
  /** Id běhu aktuální otázky (nové při každém spuštění i opakování otázky po restartu serveru; pauza ho nemění), jinak null. */
  questionRunId: string | null;
  /** Epoch ms konce fáze; null když fáze nemá limit nebo je hra pozastavená (pak `remainingMs`). */
  phaseEndsAt: number | null;
  remainingMs: number | null;
  /** Čas serveru při sestavení stavu — klient si dopočítá offset hodin. */
  serverNow: number;
  answeredCount: number;
  playerCount: number;
  players: PublicPlayer[];
  /** Od stavu reveal (aktuální otázky) výš. */
  reveal: RevealInfo | null;
  /** Průběžné pořadí; null dokud neproběhl první reveal. */
  leaderboard: LeaderboardEntry[] | null;
  /** Ve stavech podium a finished. */
  podium: PodiumInfo | null;
  /** Aktuálně zobrazené hlášení (filtrované podle role/cíle). */
  announcement: ActiveAnnouncement | null;
  /** Sabotáže: poslední výstřel na aktuální / příští otázku (null = žádný). */
  sabotage: SabotageLastShot | null;
  /** Všechny výstřely na aktuální / příští otázku (nejstarší první). */
  sabotageShots: SabotageShot[];
  /** Ve stavu `punishment` probíhající trest, jinak null. */
  punishment: PunishmentInfo | null;
  /** Ve `scoreboard`: další `next` spustí trest pro posledního. */
  punishmentDue: boolean;
  /** Ve stavu `rules` karty „Pravidla plavby“, jinak null. */
  rules: RulesInfo | null;
  /** Posádky: hlasování v lobby, rozdělení a pořadí posádek. */
  teams: TeamsInfo;
  /** Kapitánský rozkaz (výběr ve scoreboardu, platnost na příští otázku), jinak null. */
  captainOrder: CaptainOrderInfo | null;
  /** Ve stavech podium a finished: vítěz a jeho výnos pro příští hru, jinak null. */
  king: KingInfo | null;
  /** Kolo štěstí (fáze uvnitř scoreboardu), jinak null. */
  casino: CasinoInfo | null;
  /** Zvrat oznámený / platný na aktuální otázku, jinak null. */
  twist: TwistInfo | null;
  /** Akce povolené v aktuálním stavu. */
  allowedActions: GameAction[];
  config: GameConfig;
  /** Poslední seq události v době sestavení stavu. */
  eventSeq: number;
}

export interface PlayerGameState extends PublicGameState {
  me: PlayerView;
}

export interface AdminGameState extends PublicGameState {
  /** Aktuální otázka včetně správné odpovědi. */
  adminQuestion: AdminQuestion | null;
  /** Kdo má pro aktuální otázku underdog násobek. */
  underdogs: Array<{ playerId: string; multiplier: number }>;
  players: AdminPlayer[];
  /** Smí se odpojený hráč vrátit jen podle jména? (REJOIN_BY_NAME; vypnuto = jen s původním tokenem nebo odkazem od Kapitána.) */
  rejoinByName: boolean;
}

/** Odkaz pro návrat hráče do hry (Kapitán → hráč), `POST /games/:id/players/:pid/rejoin-link`. */
export interface RejoinLink {
  playerId: string;
  name: string;
  code: string;
  /** Jednorázový ticket (je i v `url` jako `r`). */
  ticket: string;
  url: string;
  /** Epoch ms konce platnosti. */
  expiresAt: number;
  qrSvg: string;
  qrPng: string;
}

export type GameRole = 'player' | 'screen' | 'captain';

// --- Události --------------------------------------------------------------

export const EVENT_TYPES = [
  'player_joined',
  'player_left',
  'player_rejoined',
  'state_changed',
  'answer_received',
  'question_closed',
  'leaderboard_updated',
  'game_finished',
  'announcement',
  'reaction',
  'sabotage_fired',
  'punishment_started',
  'punishment_vote',
  'punishment_ended',
  'punishment_vote_started',
  'team_vote',
  'teams_assigned',
  'order_offered',
  'order_chosen',
  'powerup_found',
  'king_decree',
  'casino_started',
  'casino_spun',
  'twist_announced',
] as const;
export type GameEventType = (typeof EVENT_TYPES)[number];

export interface GameEvent<T = Record<string, unknown>> {
  /** Pořadové číslo v rámci hry (roste o 1). */
  seq: number;
  type: GameEventType;
  data: T;
  /** Epoch ms vzniku. */
  at: number;
}

/** Souhrn hry pro seznam. */
export interface GameSummary {
  id: string;
  code: string;
  status: GameStatus;
  paused: boolean;
  locked: boolean;
  quizId: string;
  quizTitle: string;
  playerCount: number;
  questionIndex: number;
  questionCount: number;
  createdAt: number;
}

export interface JoinInfo {
  gameId: string;
  code: string;
  /** Odkaz v QR kódu: `http://<LAN-IP>:<port>/?k=<kód>`. */
  url: string;
  publicUrl: string;
  screenUrl: string;
  qrSvg: string;
  qrPng: string;
}

export interface ApiError {
  error: { code: string; message: string; [key: string]: unknown };
}
