// „Pravidla plavby“: datově řízený seznam karet, které se ukážou před první otázkou (stav `rules`).
// Novou mechaniku vysvětlíš přidáním jedné položky do RULE_CARDS (id, ikona, titulek, text, podmínka).
// Server z něj skládá `state.rules.cards`; plátno, mobil, MCP i CLI ukazují stejné texty.
import type { GameConfig, OrderType, TeamChoice } from './schemas.ts';
import { ORDER_DEFS, decreeText } from './crew.ts';

export type RuleCardKind = 'rule' | 'launch';

/** Karta, jak ji dostanou klienti (texty už dosazené z konfigurace). */
export interface RuleCard {
  id: string;
  kind: RuleCardKind;
  icon: string;
  title: string;
  /** Hlavní věta karty (velké písmo). */
  lead: string;
  /** 0–1 krátký bod pod ní. */
  points: string[];
}

/** Z čeho se karta skládá: konfigurace hry a pár údajů o kvízu / stavu. */
export interface RuleContext {
  config: GameConfig;
  quizTitle: string;
  questionCount: number;
  playerCount: number;
  /** Posádky: jak dopadlo hlasování (null = ještě se nerozhodlo). */
  teams?: { resolved: TeamChoice | null; count: number; vote: { teams: number; solo: number }; note: string | null } | undefined;
  /** Výnos minulého Krále moří, který platí na 1. otázku. */
  decree?: { kingName: string; decree: OrderType } | null | undefined;
}

export interface RuleCardDef {
  id: string;
  icon: string;
  title: string;
  lead: (ctx: RuleContext) => string;
  points: (ctx: RuleContext) => string[];
  /** Karta se ukáže, jen když podmínka platí (typicky zapnutá mechanika). */
  when: (ctx: RuleContext) => boolean;
}

const cs = (n: number): string => n.toLocaleString('cs-CZ');

/**
 * Karty v pořadí, v jakém se ukazují. Přidej další položku a objeví se všude.
 * Pravidlo textů (rozhodnutí „Zjednodušení“): na kartě nejvýš dvě krátké věty — `lead` + nejvýš jeden bod.
 */
export const RULE_CARDS: readonly RuleCardDef[] = [
  {
    id: 'teams',
    icon: '⚓',
    title: 'Hrajeme v posádkách',
    lead: ({ teams }) => `${teams?.count ?? 2} posádky, rozdělené náhodně.`,
    points: () => ['Skóre posádky = průměr bodů jejích členů.'],
    when: ({ teams }) => teams?.resolved === 'teams',
  },
  {
    id: 'solo',
    icon: '🦜',
    title: 'Každý sám za sebe',
    lead: ({ teams }) => (teams?.note ? `${teams.note} Hraje každý sám.` : `Hlasování ⚓ ${teams?.vote.teams ?? 0} : ${teams?.vote.solo ?? 0} 🦜 — hraje každý sám.`),
    points: () => [],
    when: ({ config, teams }) => config.teamMode === 'vote' && teams?.resolved === 'solo' && (teams.vote.teams + teams.vote.solo > 0 || teams.note !== null),
  },
  {
    id: 'speed',
    icon: '⚡',
    title: 'Rychlost = body',
    lead: ({ config }) => `Odpovídej na mobilu. Správně a hned = až ${cs(config.basePoints)} bodů.`,
    points: ({ config }) => (config.underdogEnabled ? ['Kdo je vzadu, dostane za správnou odpověď víc.'] : []),
    when: () => true,
  },
  {
    id: 'streak',
    icon: '🔥',
    title: 'Série = bonus',
    lead: ({ config }) => `Víc správných odpovědí za sebou = bonus až +${cs(Math.max(0, ...config.streakTiers.map((t) => t.bonus)))} bodů.`,
    points: () => [],
    when: ({ config }) => config.streakEnabled,
  },
  {
    id: 'sabotage',
    icon: '💣',
    title: 'Dělové koule',
    lead: ({ config }) => `${config.sabotageEveryStreak}× správně za sebou = dělová koule.`,
    points: () => ['Vystřel ji z mobilu na soupeře a na chvíli mu zkomplikuješ odpověď.'],
    when: ({ config }) => config.sabotageEnabled,
  },
  {
    id: 'powerups',
    icon: '🛡️',
    title: 'Truhla s pokladem',
    lead: () => 'Po správné odpovědi můžeš najít štít nebo zrcadlo.',
    points: () => ['Ochrání tě před příští dělovou koulí, spustí se samo.'],
    when: ({ config }) => config.sabotageEnabled && config.powerupsEnabled,
  },
  {
    id: 'captain_order',
    icon: '👑',
    title: 'Kapitánský rozkaz',
    lead: ({ config }) => `Po každé ${config.ordersEvery}. otázce vybere lídr rozkaz na další otázku.`,
    points: ({ config }) => [
      config.orderTypes
        .filter((t) => t !== 'shield' || config.sabotageEnabled)
        .map((t) => `${ORDER_DEFS[t].icon} ${ORDER_DEFS[t].title}`)
        .join(' · '),
    ],
    when: ({ config, questionCount }) => config.ordersEnabled && questionCount > config.ordersEvery,
  },
  {
    id: 'punishment',
    icon: '🎭',
    title: 'Záchrana z prkna',
    lead: ({ config }) => `Po každé ${config.punishmentEvery}. otázce dostane poslední hráč úkol.`,
    points: ({ config }) => [`Když ho podle většiny splní, získá +${cs(config.punishmentBonus)} bodů.`],
    when: ({ config, questionCount }) => config.punishmentEnabled && questionCount > config.punishmentEvery,
  },
  {
    id: 'casino',
    icon: '🎡',
    title: 'Kolo štěstí',
    lead: ({ config }) => `${config.casinoEveryStreak} správných v řadě = roztočíš kolo štěstí.`,
    points: ({ config }) => [`Jackpot +${cs(config.casinoJackpotPoints)}, bonusy… nebo žralok, který ukousne body.`],
    when: ({ config, questionCount }) => config.casinoEnabled && questionCount > config.casinoEveryStreak,
  },
  {
    id: 'twists',
    icon: '🌩️',
    title: 'Bouře na obzoru',
    lead: () => 'Mezi otázkami může přijít zvrat, který na jedno kolo změní pravidla.',
    points: () => ['Plátno ho vždycky ohlásí a vysvětlí.'],
    when: ({ config, questionCount }) => config.twistsEnabled && config.twistChance > 0 && questionCount >= 4,
  },
  {
    id: 'king',
    icon: '🏴‍☠️',
    title: 'Král moří',
    lead: () => 'Vítěz vybere rozkaz na první otázku příští hry.',
    points: () => [],
    when: ({ config }) => config.kingDecreeEnabled,
  },
  {
    id: 'decree',
    icon: '📜',
    title: 'Královský výnos',
    lead: ({ decree }) => (decree ? `Král moří ${decree.kingName} nařídil: ${ORDER_DEFS[decree.decree].icon} ${ORDER_DEFS[decree.decree].title}!` : ''),
    points: ({ decree, config }) => (decree ? [decreeText(decree.decree, config, decree.kingName)] : []),
    when: ({ decree, config }) => !!decree && config.kingDecreeEnabled,
  },
];

/** Závěrečná karta: krátký „Vyplouváme!“ cinematic, po kterém hra sama začne. */
export const LAUNCH_CARD_ID = 'launch';

/** Karty pro konkrétní hru (pravidla + závěrečná „Vyplouváme!“). */
export function ruleCardsFor(ctx: RuleContext, defs: readonly RuleCardDef[] = RULE_CARDS): RuleCard[] {
  const cards: RuleCard[] = defs
    .filter((d) => d.when(ctx))
    .map((d) => ({ id: d.id, kind: 'rule', icon: d.icon, title: d.title, lead: d.lead(ctx), points: d.points(ctx) }));
  cards.push({
    id: LAUNCH_CARD_ID,
    kind: 'launch',
    icon: '⛵',
    title: 'Vyplouváme!',
    lead: ctx.quizTitle,
    points: [`${ctx.questionCount} ${ctx.questionCount === 1 ? 'otázka' : ctx.questionCount < 5 ? 'otázky' : 'otázek'} · ${ctx.playerCount} ${ctx.playerCount === 1 ? 'námořník' : ctx.playerCount < 5 ? 'námořníci' : 'námořníků'} na palubě`],
  });
  return cards;
}
