// Všechny konstanty bodování, autopilota a časování (kap. 5.5). Nikde jinde v kódu natvrdo.
import type { GameConfig, GameConfigOverride, GamePresetId, TeamMode } from './schemas.ts';

export const DEFAULT_GAME_CONFIG: GameConfig = {
  basePoints: 1000,
  speedPenalty: 0.5,
  streakEnabled: true,
  streakTiers: [
    { streak: 1, name: 'Strike', bonus: 0 },
    { streak: 2, name: 'Double', bonus: 100 },
    { streak: 3, name: 'Turkey', bonus: 200 },
    { streak: 4, name: 'Hambone', bonus: 300 },
    { streak: 5, name: 'Five-bagger', bonus: 400 },
    { streak: 6, name: 'Six-pack', bonus: 500 },
  ],
  streakAnnounceFrom: 3,
  underdogEnabled: true,
  underdogLastMultiplier: 2,
  underdogBottomMultiplier: 1.5,
  underdogBottomFraction: 0.25,
  underdogFromQuestion: 3,
  underdogMinPlayers: 4,
  autopilot: false,
  revealSec: 6,
  scoreboardSec: 8,
  introSec: 5,
  maxPlayers: 200,
  sabotageEnabled: true,
  sabotageEveryStreak: 3,
  sabotageMaxCharges: 1,
  sabotageEffects: ['fog', 'shuffle', 'ink'],
  sabotageFogMs: 2500,
  sabotageInkMs: 3000,
  sabotageMaxHitsPerTarget: 1,
  sabotageBotFireChance: 0.5,
  punishmentEnabled: true,
  punishmentEvery: 3,
  punishmentVoteSec: 15,
  punishmentResultSec: 6,
  punishmentBonus: 1000,
  punishmentReadSec: 10,
  punishmentTasks: [
    'Zazpívej refrén námořnické písně.',
    'Udělej 5 dřepů a u každého řekni „Ahoj!“.',
    'Předveď racka, který právě ukradl rohlík.',
    'Zasalutuj Kapitánovi a hlasitě ohlas: „Paluba připravena!“',
    'Předveď, jak kormidluješ loď v bouři.',
    'Zatanči 10 vteřin námořnický tanec.',
    'Pochval tři kolegy, každého jednou větou.',
    'Řekni „Tři sta třicet tři stříbrných stříkaček“ třikrát rychle za sebou.',
    'Předveď mořskou vlnu celým tělem.',
    'Zavolej „Země na obzoru!“ jako hlídka ve stěžni.',
    'Předveď chobotnici, která píše e-mail.',
    'Ukaž pantomimou, jak vytahuješ kotvu.',
    'Zahraj delfína, který se směje vtipu.',
    'Popiš svůj pracovní den jako kapitán pirátské lodi (3 věty).',
    'Předveď, jak by vypadala porada na ponorce.',
    'Vymysli a řekni krátký námořnický pokřik pro celý tým.',
    'Zahraj na neviditelnou harmoniku námořnickou písničku.',
    'Předveď, jak loď zakotví v přístavu (i se zvuky).',
    'Udělej námořnický pozdrav do všech čtyř světových stran.',
    'Předveď tuleně, který tleská za správnou odpověď.',
    'Přečti nahlas poslední e-mail od klienta pirátským hlasem.',
    'Předveď, jak zní Shoptet, když spadne.',
    'Vysvětli babičce, co je cookie lišta (30 vteřin).',
    'Zahraj loading kolečko, které se nechce dotočit.',
    'Předveď 404 stránku jako živou sochu.',
    'Prodej Kapitánovi propisku jako prémiový SaaS.',
    'Zazpívej „Země na obzoru“ na melodii Windows startu.',
    'Předveď klienta, který chce „logo větší“, a sám mu odpověz.',
    'Zahraj papouška, který opakuje poslední otázku kvízu.',
    'Udělej nejdramatičtější „Ahoj, posílám fakturu“ v historii.',
    'Předveď, jak zní notifikace ze Slacku v 6 ráno.',
    'Vymysli pirátské jméno pro tři kolegy kolem sebe.',
    'Předveď deploy v pátek odpoledne – celým tělem.',
    'Mluv 20 vteřin jako navigace, která vede loď přes kancelář.',
    'Předveď kotvu, která se nechce zvednout ze dna.',
    'Řekni pirátský toast na zdraví celé posádky.',
    'Zahraj „Captcha: označ všechny lodě“ a nahlas přemýšlej, kterou vybrat.',
    'Předveď mořskou pannu na videohovoru se zamrzlým obrazem.',
    'Zahraj kapitána, který hlásí: „Máme bug na palubě!“',
    'Napodob zvuk modemu ve stylu velryby.',
  ],
  punishmentBotYesChance: 0.75,
  rulesEnabled: true,
  rulesCardSec: 7,
  rulesLaunchSec: 3.5,
  finalSkipScoreboard: true,
  podiumStandsSec: 16,
  podiumTableSec: 10,
  teamMode: 'solo',
  teamCount: 0,
  teamMinPlayers: 4,
  ordersEnabled: false,
  ordersEvery: 2,
  orderChoiceSec: 8,
  orderOptionCount: 3,
  orderTypes: ['double_points', 'kraken', 'fog', 'bonanza', 'shield'],
  orderDoubleMultiplier: 2,
  orderKrakenSec: 5,
  orderFogMs: 3000,
  orderBonanzaPoints: 500,
  kingDecreeEnabled: false,
  powerupsEnabled: false,
  powerupTypes: ['shield', 'mirror'],
  powerupChestChance: 0.12,
  powerupUnderdogChance: 0.5,
  orderDefaultTimeSec: 30,
  orderPartial: true,
  orderPartialShare: 0.5,
  casinoEnabled: false,
  casinoEveryStreak: 5,
  casinoAutoSpinSec: 8,
  casinoResultSec: 6,
  casinoWeights: { jackpot: 1, coins: 3, double_next: 2, cannonball: 2, shield: 2, shark: 2 },
  casinoJackpotPoints: 1000,
  casinoCoinsPoints: 500,
  casinoSharkPoints: 300,
  casinoDoubleMultiplier: 2,
  twistsEnabled: false,
  twistChance: 0.35,
  twistEvery: 3,
  twistTypes: ['gold_rain', 'reverse_helm', 'bottle', 'mutiny', 'treasure_map', 'lightning', 'fog_all', 'ghost'],
  twistAnnounceSec: 8,
  twistGoldMultiplier: 2,
  twistTreasurePoints: 300,
  twistLightningSec: 10,
  twistLightningMultiplier: 1.5,
  twistBottleCount: 3,
  twistFogMs: 2000,
  fogMinAnswerMs: 3000,
};

/**
 * Přepínače mechanik, které nastavuje předvolba (rozhodnutí „Předvolby“). Bodování (série, underdog) mezi ně nepatří —
 * je součástí kvízu ve všech předvolbách.
 */
export type MechanicToggles = Pick<GameConfig, 'sabotageEnabled' | 'punishmentEnabled' | 'ordersEnabled' | 'powerupsEnabled' | 'kingDecreeEnabled' | 'casinoEnabled' | 'twistsEnabled'> & { teamMode: TeamMode };

export interface GamePreset {
  id: GamePresetId;
  label: string;
  /** Jedna věta pro Kapitána. */
  description: string;
  config: MechanicToggles;
}

/** Předvolby mechanik. `standard` = výchozí konfigurace hry (DEFAULT_GAME_CONFIG). */
export const GAME_PRESETS: Record<GamePresetId, GamePreset> = {
  classic: {
    id: 'classic',
    label: 'Klasika',
    description: 'Jen kvíz: otázky, body za rychlost, pořadí a stupně vítězů.',
    config: { sabotageEnabled: false, punishmentEnabled: false, ordersEnabled: false, powerupsEnabled: false, kingDecreeEnabled: false, casinoEnabled: false, twistsEnabled: false, teamMode: 'solo' },
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    description: 'Kvíz + dělové koule za sérii + záchrana z prkna pro posledního.',
    config: { sabotageEnabled: true, punishmentEnabled: true, ordersEnabled: false, powerupsEnabled: false, kingDecreeEnabled: false, casinoEnabled: false, twistsEnabled: false, teamMode: 'solo' },
  },
  party: {
    id: 'party',
    label: 'Párty',
    description: 'Všechno zapnuté: posádky, rozkazy, truhly, kolo štěstí, zvraty i Král moří.',
    config: { sabotageEnabled: true, punishmentEnabled: true, ordersEnabled: true, powerupsEnabled: true, kingDecreeEnabled: true, casinoEnabled: true, twistsEnabled: true, teamMode: 'vote' },
  },
};

export const DEFAULT_GAME_PRESET: GamePresetId = 'standard';

/** Klíče, které předvolba nastavuje. */
export const PRESET_KEYS = Object.keys(GAME_PRESETS.standard.config) as Array<keyof MechanicToggles>;

/** Přepis konfigurace pro předvolbu (kopie). */
export function presetConfig(id: GamePresetId | null | undefined): GameConfigOverride {
  return id ? { ...GAME_PRESETS[id].config } : {};
}

/** Která předvolba odpovídá konfiguraci (null = vlastní kombinace). */
export function matchPreset(cfg: Pick<GameConfig, keyof MechanicToggles>): GamePresetId | null {
  for (const p of Object.values(GAME_PRESETS)) {
    if (PRESET_KEYS.every((k) => cfg[k] === p.config[k])) return p.id;
  }
  return null;
}

/** Sloučí výchozí konfiguraci s libovolným počtem přepisů (později zleva = silnější). `undefined` hodnoty se ignorují. */
export function mergeConfig(...overrides: Array<GameConfigOverride | null | undefined>): GameConfig {
  const result: Record<string, unknown> = structuredClone(DEFAULT_GAME_CONFIG);
  for (const o of overrides) {
    if (!o) continue;
    for (const [key, value] of Object.entries(o)) {
      if (value !== undefined) result[key] = structuredClone(value);
    }
  }
  const merged = result as unknown as GameConfig;
  merged.streakTiers = [...merged.streakTiers].sort((a, b) => a.streak - b.streak);
  return merged;
}

/**
 * Přítomnost a návrat hráčů (rozhodnutí „Znovupřipojení“). Serverové konstanty, ne nastavení hry.
 * - `reclaimAfterMs`: jak dlouho musí být hráč bez spojení, než ho jde převzít jen podle jména (ochrana před krádeží online hráče).
 * - `awayAfterMs`: po jak dlouhé době bez spojení se na hráče nečeká při „všichni odpověděli“ (jen hráči, kteří někdy měli socket).
 * - `rejoinLinkTtlMs`: platnost jednorázového odkazu pro návrat, který vygeneruje Kapitán.
 */
export const PRESENCE = {
  reclaimAfterMs: 5_000,
  awayAfterMs: 15_000,
  rejoinLinkTtlMs: 15 * 60_000,
} as const;
