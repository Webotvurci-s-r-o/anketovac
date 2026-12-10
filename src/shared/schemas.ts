// Zod schémata (zod 4) — jediný zdroj pravdy pro validaci vstupů i OpenAPI.
// Nic node-specifického: používá server, web i MCP.
import { z } from 'zod';
import { REACTION_EMOJIS } from './avatars.ts';

// ---------------------------------------------------------------------------
// Konfigurace hry (kap. 5.5)
// ---------------------------------------------------------------------------

export const StreakTierSchema = z.strictObject({
  streak: z.number().int().min(1).max(100).describe('Od kolika správných odpovědí v řadě tento stupeň platí'),
  name: z.string().min(1).max(40).describe('Název série (Strike, Double, Turkey…)'),
  bonus: z.number().int().min(0).max(100000).describe('Bonus k bodům za otázku (nenásobí se)'),
});

export const SABOTAGE_EFFECTS = ['fog', 'shuffle', 'ink'] as const;
export type SabotageEffect = (typeof SABOTAGE_EFFECTS)[number];

export const TEAM_MODES = ['vote', 'teams', 'solo'] as const;
export type TeamMode = (typeof TEAM_MODES)[number];
export const TEAM_CHOICES = ['teams', 'solo'] as const;
export type TeamChoice = (typeof TEAM_CHOICES)[number];
export const ORDER_TYPES = ['double_points', 'kraken', 'fog', 'bonanza', 'shield'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];
export const POWERUP_TYPES = ['shield', 'mirror'] as const;
export type PowerupType = (typeof POWERUP_TYPES)[number];
/** Výsledky kola štěstí (kasina) — rozhodnutí „Dynamika“. */
export const CASINO_OUTCOMES = ['jackpot', 'coins', 'double_next', 'cannonball', 'shield', 'shark'] as const;
export type CasinoOutcome = (typeof CASINO_OUTCOMES)[number];
/** Zvraty „Bouře na obzoru!“ mezi otázkami. */
export const TWIST_TYPES = ['gold_rain', 'reverse_helm', 'bottle', 'mutiny', 'treasure_map', 'lightning', 'fog_all', 'ghost'] as const;
export type TwistType = (typeof TWIST_TYPES)[number];
/** Předvolby mechanik při zakládání hry (hodnoty v src/shared/config.ts → GAME_PRESETS). */
export const GAME_PRESET_IDS = ['classic', 'standard', 'party'] as const;
export type GamePresetId = (typeof GAME_PRESET_IDS)[number];

export const GameConfigSchema = z.strictObject({
  basePoints: z.number().int().min(1).max(100000).describe('Body za okamžitou správnou odpověď'),
  speedPenalty: z.number().min(0).max(1).describe('Podíl základu, o který se zkrátí odpověď v poslední vteřině (0,5 = 500 bodů)'),
  streakEnabled: z.boolean().describe('Zapnout bonus za sérii správných odpovědí'),
  streakTiers: z.array(StreakTierSchema).min(1).max(20).describe('Tabulka sérií, vzestupně podle `streak`'),
  streakAnnounceFrom: z.number().int().min(1).max(100).describe('Od jaké série se na plátně vyhlašuje'),
  underdogEnabled: z.boolean().describe('Zapnout underdog násobky'),
  underdogLastMultiplier: z.number().min(1).max(10).describe('Násobek pro poslední místo'),
  underdogBottomMultiplier: z.number().min(1).max(10).describe('Násobek pro zbytek spodní čtvrtiny'),
  underdogBottomFraction: z.number().min(0).max(1).describe('Velikost spodní části pořadí (0,25 = čtvrtina)'),
  underdogFromQuestion: z.number().int().min(1).max(1000).describe('Od které otázky (1 = první) underdog platí'),
  underdogMinPlayers: z.number().int().min(2).max(1000).describe('Minimální počet hráčů, aby underdog platil'),
  autopilot: z.boolean().describe('Reveal a scoreboard se po čase samy přepnou dál'),
  revealSec: z.number().min(0).max(300).describe('Autopilot: jak dlouho trvá reveal'),
  scoreboardSec: z.number().min(0).max(300).describe('Autopilot: jak dlouho trvá scoreboard'),
  introSec: z.number().min(0).max(60).describe('Délka úvodu otázky (question_intro)'),
  maxPlayers: z.number().int().min(1).max(1000).describe('Maximální počet hráčů ve hře'),
  // --- sabotáže (dělové koule) ---
  sabotageEnabled: z.boolean().describe('Sabotáže: hráč za sérii dostane náboj a může vystřelit na soupeře'),
  sabotageEveryStreak: z.number().int().min(1).max(100).describe('Náboj za každých N správných v řadě (3 = při sérii 3, 6, 9…)'),
  sabotageMaxCharges: z.number().int().min(1).max(10).describe('Kolik nábojů může hráč najednou mít'),
  sabotageEffects: z.array(z.enum(SABOTAGE_EFFECTS)).min(1).max(SABOTAGE_EFFECTS.length).describe('Efekty, ze kterých se losuje: fog | shuffle | ink'),
  sabotageFogMs: z.number().int().min(500).max(3000).describe('Jak dlouho mlha zakrývá mobil cíle (ms, max 3 s)'),
  sabotageInkMs: z.number().int().min(500).max(3000).describe('Jak dlouho drží inkoustové skvrny (ms, max 3 s)'),
  sabotageMaxHitsPerTarget: z.number().int().min(1).max(5).describe('Kolikrát smí být jeden hráč zasažen na jednu otázku'),
  sabotageBotFireChance: z.number().min(0).max(1).describe('Pravděpodobnost, že bot s nábojem na začátku otázky vystřelí'),
  // --- trest pro posledního ---
  punishmentEnabled: z.boolean().describe('Trest pro posledního: po každé N-té otázce úkol pro lidského hráče na posledním místě'),
  punishmentEvery: z.number().int().min(1).max(100).describe('Po kolika otázkách přijde trest (3 = po 3., 6., 9.… otázce, nikdy po poslední)'),
  punishmentVoteSec: z.number().min(3).max(120).describe('Jak dlouho hráči hlasují Splnil / Nesplnil'),
  punishmentResultSec: z.number().min(0).max(60).describe('Autopilot: jak dlouho visí výsledek trestu'),
  punishmentBonus: z.number().int().min(0).max(100000).describe('Body pro potrestaného, když většina hlasuje Splnil'),
  punishmentTasks: z.array(z.string().trim().min(1).max(140)).min(1).max(200).describe('Seznam úkolů, ze kterých se losuje'),
  punishmentBotYesChance: z.number().min(0).max(1).describe('Pravděpodobnost, že bot hlasuje Splnil'),
  // --- pravidla plavby (úvod) a konec hry ---
  rulesEnabled: z.boolean().describe('Před první otázkou jde ukázat „Pravidla plavby“ (akce rules) — karty jen pro zapnuté mechaniky'),
  rulesCardSec: z.number().min(2).max(60).describe('Jak dlouho visí jedna karta pravidel, než se sama posune (poslední čeká na next, s autopilotem ne)'),
  rulesLaunchSec: z.number().min(0).max(15).describe('Délka závěrečné karty „Vyplouváme!“, po které hra sama začne'),
  finalSkipScoreboard: z.boolean().describe('Po vyhodnocení poslední otázky rovnou stupně vítězů (bez mezipořadí)'),
  podiumStandsSec: z.number().min(0).max(120).describe('Autopilot: jak dlouho visí stupně vítězů, než přijde celková tabulka'),
  podiumTableSec: z.number().min(0).max(120).describe('Autopilot: jak dlouho visí celková tabulka, než přijdou ocenění posádky'),
  // --- posádky (týmy) ---
  teamMode: z.enum(TEAM_MODES).describe('vote = hráči v lobby hlasují posádky / každý sám (vyhodnotí se při rules/start), teams = vždy posádky, solo = vždy každý sám'),
  teamCount: z.number().int().min(0).max(4).describe('Počet posádek 2–4; 0 = automaticky podle počtu hráčů (~3 na posádku)'),
  teamMinPlayers: z.number().int().min(2).max(100).describe('Pod tímhle počtem hráčů se hraje vždy každý sám'),
  // --- kapitánský rozkaz (odměna pro lídra) ---
  ordersEnabled: z.boolean().describe('Kapitánský rozkaz: po každé N-té otázce vybere lídr (v posádkách lídr vedoucí posádky) rozkaz na příští otázku'),
  ordersEvery: z.number().int().min(1).max(100).describe('Po kolika otázkách přijde rozkaz (2 = po 2., 4., 6.… otázce, nikdy po poslední)'),
  orderChoiceSec: z.number().min(3).max(60).describe('Kolik sekund má lídr na výběr (pak se rozkaz vylosuje)'),
  orderOptionCount: z.number().int().min(2).max(5).describe('Z kolika rozkazů lídr vybírá'),
  orderTypes: z.array(z.enum(ORDER_TYPES)).min(1).max(ORDER_TYPES.length).describe('Rozkazy, ze kterých se losuje nabídka: double_points | kraken | fog | bonanza | shield'),
  orderDoubleMultiplier: z.number().min(1).max(5).describe('double_points: násobek bodů za příští otázku pro všechny'),
  orderKrakenSec: z.number().int().min(1).max(30).describe('kraken: o kolik sekund se zkrátí čas na odpověď všem kromě vybírajícího (a jeho posádky); body se počítají z plného limitu'),
  orderFogMs: z.number().int().min(500).max(6000).describe('fog: jak dlouho jsou odpovědi na mobilech zakryté (všem kromě vybírajícího a jeho posádky)'),
  orderBonanzaPoints: z.number().int().min(0).max(100000).describe('bonanza: bonus za nejrychlejší správnou odpověď příští otázky'),
  kingDecreeEnabled: z.boolean().describe('Vítěz hry (Král moří) vybere královský výnos = rozkaz na 1. otázku příští hry na tomhle serveru'),
  // --- power-upy z truhly s pokladem ---
  powerupsEnabled: z.boolean().describe('Power-upy proti dělovým koulím (štít, zrcadlo); jen se zapnutými sabotážemi'),
  powerupTypes: z.array(z.enum(POWERUP_TYPES)).min(1).max(POWERUP_TYPES.length).describe('Co může být v truhle: shield | mirror'),
  powerupChestChance: z.number().min(0).max(1).describe('Šance na truhlu s pokladem po správné odpovědi'),
  powerupUnderdogChance: z.number().min(0).max(1).describe('Šance na truhlu po správné odpovědi s underdog násobkem (outsider)'),
  // --- otázka „order“ (seřaď odpovědi) ---
  orderDefaultTimeSec: z.number().int().min(5).max(120).describe('Výchozí časový limit otázky typu order (když otázka nemá vlastní timeLimitSec)'),
  orderPartial: z.boolean().describe('Order: částečné body za správně umístěné položky (série jen za přesné pořadí)'),
  orderPartialShare: z.number().min(0).max(1).describe('Order: částečné body = round(basePoints × orderPartialShare × správně umístěné / počet položek), bez rychlostního bonusu'),
  // --- trest: čtení úkolu před hlasováním ---
  punishmentReadSec: z.number().min(0).max(60).describe('Jak dlouho se úkol trestu čte (velký odpočet) před hlasováním; 0 = rovnou hlasovat'),
  // --- kolo štěstí (kasino) ---
  casinoEnabled: z.boolean().describe('Kolo štěstí: hráč se sérií casinoEveryStreak správných odpovědí roztočí kolo před celou posádkou'),
  casinoEveryStreak: z.number().int().min(2).max(50).describe('Za kolik správných odpovědí v řadě je roztočení (5 = při sérii 5, 10, 15…)'),
  casinoAutoSpinSec: z.number().min(2).max(60).describe('Za jak dlouho se kolo roztočí samo, když hráč neťukne'),
  casinoResultSec: z.number().min(0).max(60).describe('Autopilot: jak dlouho visí výsledek kola (s dojezdem animace)'),
  casinoWeights: z
    .strictObject(Object.fromEntries(CASINO_OUTCOMES.map((o) => [o, z.number().min(0).max(100)])) as Record<CasinoOutcome, z.ZodNumber>)
    .describe('Váhy výsledků kola: jackpot | coins | double_next | cannonball | shield | shark (0 = vypnuto)'),
  casinoJackpotPoints: z.number().int().min(0).max(100000).describe('Jackpot: body navíc'),
  casinoCoinsPoints: z.number().int().min(0).max(100000).describe('Mince: body navíc'),
  casinoSharkPoints: z.number().int().min(0).max(100000).describe('Žralok ukousl: kolik bodů hráč ztratí (nikdy pod 0)'),
  casinoDoubleMultiplier: z.number().min(1).max(5).describe('double_next: násobek bodů za příští otázku'),
  // --- zvraty „Bouře na obzoru!“ ---
  twistsEnabled: z.boolean().describe('Zvraty: náhodné události mezi otázkami, které na jednu otázku změní pravidla'),
  twistChance: z.number().min(0).max(1).describe('Šance na zvrat po otázce, kde je zvrat povolený'),
  twistEvery: z.number().int().min(1).max(50).describe('Nejmenší odstup zvratů v otázkách (2 = nejvýš po každé druhé otázce)'),
  twistTypes: z.array(z.enum(TWIST_TYPES)).min(1).max(TWIST_TYPES.length).describe('Zvraty, ze kterých se losuje'),
  twistAnnounceSec: z.number().min(0).max(60).describe('Autopilot: jak dlouho visí oznámení zvratu'),
  twistGoldMultiplier: z.number().min(1).max(5).describe('gold_rain: násobek bodů pro spodní polovinu tabulky'),
  twistTreasurePoints: z.number().int().min(0).max(100000).describe('treasure_map: bonus za správnou odpověď pro všechny'),
  twistLightningSec: z.number().int().min(3).max(60).describe('lightning: čas na odpověď příští otázky'),
  twistLightningMultiplier: z.number().min(1).max(5).describe('lightning: násobek bodů'),
  twistBottleCount: z.number().int().min(1).max(20).describe('bottle: kolik náhodných hráčů dostane dělovou kouli'),
  twistFogMs: z.number().int().min(500).max(6000).describe('fog_all: jak dlouho jsou odpovědi zakryté všem'),
  fogMinAnswerMs: z.number().int().min(500).max(30000).describe('Mlha (rozkaz i zvrat) nikdy nezakryje odpovědi tak dlouho, aby na odpověď zbylo méně než tolik ms (ani s krakenem); kratší limit = bez mlhy'),
});

export const GameConfigOverrideSchema = GameConfigSchema.partial();

export type GameConfig = z.infer<typeof GameConfigSchema>;
export type GameConfigOverride = z.infer<typeof GameConfigOverrideSchema>;
export type StreakTier = z.infer<typeof StreakTierSchema>;

// ---------------------------------------------------------------------------
// Kvíz (formát souboru docs/priklad-kviz.json)
// ---------------------------------------------------------------------------

export const LIMITS = {
  questionText: 200,
  answerText: 80,
  explanation: 400,
  title: 100,
  description: 500,
  minAnswers: 2,
  maxAnswers: 6,
  minTimeLimitSec: 5,
  maxTimeLimitSec: 120,
  defaultTimeLimitSec: 20,
  orderItemText: 75,
  orderLabel: 30,
  minOrderItems: 3,
  maxOrderItems: 6,
  maxQuestions: 200,
  announceText: 140,
  nameMin: 2,
  nameMax: 16,
} as const;

export const QUESTION_TYPES = ['choice', 'truefalse', 'order'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

const MultiplierSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]).describe('Násobič bodů otázky: 0, 1 nebo 2');
const TimeLimitSchema = z.number().int().min(LIMITS.minTimeLimitSec).max(LIMITS.maxTimeLimitSec).describe('Časový limit v sekundách (5–120)');

const ImageSchema = z
  .string()
  .max(2_000_000)
  .refine((v) => /^(https?:\/\/|\/|data:image\/)/.test(v), { message: 'Obrázek musí být URL (http/https), cesta začínající „/“ nebo data:image/…' })
  .describe('Volitelný obrázek: URL, cesta na serveru nebo data URL');

const AnswerTextSchema = z.string().trim().min(1, 'Odpověď nesmí být prázdná').max(LIMITS.answerText, `Odpověď má max ${LIMITS.answerText} znaků`);

const QuestionTextSchema = z.string().trim().min(1, 'Text otázky nesmí být prázdný').max(LIMITS.questionText, `Text otázky má max ${LIMITS.questionText} znaků`);

const questionCommon = {
  id: z.string().min(1).max(40).optional().describe('ID otázky (server ho při ukládání doplní)'),
  text: QuestionTextSchema,
  image: ImageSchema.optional(),
  timeLimitSec: TimeLimitSchema.optional(),
  pointsMultiplier: MultiplierSchema.optional(),
  explanation: z.string().trim().max(LIMITS.explanation).optional().describe('Vysvětlení zobrazené v reveal'),
};

export const ChoiceAnswerSchema = z.strictObject({
  text: AnswerTextSchema,
  correct: z.boolean().optional(),
});

export const ChoiceQuestionSchema = z
  .strictObject({
    type: z.literal('choice'),
    ...questionCommon,
    answers: z.array(ChoiceAnswerSchema).min(LIMITS.minAnswers, 'Otázka potřebuje aspoň 2 odpovědi').max(LIMITS.maxAnswers, 'Otázka má nejvýš 6 odpovědí'),
  })
  .refine((q) => q.answers.filter((a) => a.correct === true).length === 1, {
    message: 'Právě jedna odpověď musí být označená jako správná (correct: true)',
    path: ['answers'],
  });

export const TrueFalseQuestionSchema = z.strictObject({
  type: z.literal('truefalse'),
  ...questionCommon,
  correct: z.boolean({ error: 'Pole correct musí být true nebo false' }),
});

export const OrderItemSchema = z.strictObject({
  text: z.string().trim().min(1, 'Položka nesmí být prázdná').max(LIMITS.orderItemText, `Položka má max ${LIMITS.orderItemText} znaků`),
});

const OrderLabelSchema = z.string().trim().min(1).max(LIMITS.orderLabel, `Popisek má max ${LIMITS.orderLabel} znaků`);

/** Seřaď odpovědi: `items` jsou v souboru ve SPRÁVNÉM pořadí, hráčům se ukážou zamíchané. */
export const OrderQuestionSchema = z.strictObject({
  type: z.literal('order'),
  ...questionCommon,
  items: z
    .array(OrderItemSchema)
    .min(LIMITS.minOrderItems, `Otázka na seřazení potřebuje aspoň ${LIMITS.minOrderItems} položky`)
    .max(LIMITS.maxOrderItems, `Otázka na seřazení má nejvýš ${LIMITS.maxOrderItems} položek`)
    .describe('Položky ve SPRÁVNÉM pořadí (3–6); hráči je uvidí zamíchané'),
  orderLabels: z
    .strictObject({ first: OrderLabelSchema.describe('Popisek začátku osy, např. „Nejstarší“'), last: OrderLabelSchema.describe('Popisek konce osy, např. „Nejmladší“') })
    .optional()
    .describe('Volitelné popisky konců osy (max 30 znaků)'),
});

/** Vstupní otázka (soubor / API). Datový model je rozšiřitelný přidáním dalšího člena unie. */
export const QuestionInputSchema = z.discriminatedUnion('type', [ChoiceQuestionSchema, TrueFalseQuestionSchema, OrderQuestionSchema], {
  error: (iss) => {
    if (iss.code !== 'invalid_union') return undefined;
    const type = (iss.input as { type?: unknown } | null | undefined)?.type;
    if (type === 'poll') return 'Typ otázky „poll“ (anketa) už není podporovaný. Použij „choice“ (výběr), „truefalse“ (pravda / nepravda) nebo „order“ (seřaď).';
    return `Neznámý typ otázky${typeof type === 'string' ? ` „${type}“` : ''}. Povolené typy: ${QUESTION_TYPES.join(', ')}.`;
  },
});
export type QuestionInput = z.infer<typeof QuestionInputSchema>;

export const QuizDefaultsSchema = z.strictObject({
  timeLimitSec: TimeLimitSchema.optional(),
  pointsMultiplier: MultiplierSchema.optional(),
});

export const SlugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug smí obsahovat jen malá písmena bez diakritiky, číslice a pomlčky');

export const QuizInputSchema = z.object({
  slug: SlugSchema.optional(),
  title: z.string().trim().min(1, 'Kvíz potřebuje název').max(LIMITS.title),
  description: z.string().trim().max(LIMITS.description).optional(),
  language: z.string().min(2).max(10).optional(),
  defaults: QuizDefaultsSchema.optional(),
  config: GameConfigOverrideSchema.optional().describe('Přepis konfigurace bodování pro hry z tohoto kvízu'),
  questions: z.array(QuestionInputSchema).max(LIMITS.maxQuestions),
});
export type QuizInput = z.infer<typeof QuizInputSchema>;

// ---------------------------------------------------------------------------
// Profil hráče, join, odpovědi
// ---------------------------------------------------------------------------

export const GameCodeSchema = z.string().regex(/^\d{6}$/, 'Kód hry má 6 číslic');

export const ProfileSchema = z.object({
  name: z.string().max(100).optional().describe('Jméno 2–16 znaků; když chybí, vygeneruje se'),
  emoji: z.string().min(1).max(16).optional().describe('Ikonka ze sady avatarů; když chybí, náhodná'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe('Barva z palety hráčů; když chybí, náhodná'),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const JoinBodySchema = ProfileSchema.extend({
  code: GameCodeSchema,
  reclaim: z
    .boolean()
    .optional()
    .describe('Návrat bez tokenu: převezmi existujícího ODPOJENÉHO hráče se jménem `name` (body zůstanou). Nabízí se v 409 `NAME_TAKEN` jako `reclaim.available`.'),
  rejoinTicket: z.string().min(1).max(64).optional().describe('Jednorázový ticket z odkazu pro návrat od Kapitána (`?r=…`).'),
});

export const PatchProfileSchema = ProfileSchema;

export const AnswerBodySchema = z
  .object({
    answerIndex: z.number().int().min(0).max(20).optional().describe('Index odpovědi (choice; u truefalse 0 = Pravda, 1 = Nepravda). U order otázky se neposílá.'),
    order: z
      .array(z.number().int().min(0).max(20))
      .min(1)
      .max(20)
      .optional()
      .describe('Jen u order otázky: indexy ZOBRAZENÝCH položek (`question.answers[].index`) v pořadí, jak je hráč seřadil — permutace všech položek'),
    questionIndex: z.number().int().min(0).describe('Index otázky, na kterou odpovídáš (povinné; při nesouladu 409 QUESTION_MISMATCH)'),
  })
  .refine((b) => (b.answerIndex === undefined) !== (b.order === undefined), {
    message: 'Pošli buď answerIndex (choice / truefalse), nebo order (seřaď odpovědi) — právě jedno z nich.',
    path: ['answerIndex'],
  });

export const GAME_ACTIONS = ['start', 'rules', 'next', 'skip', 'pause', 'resume', 'lock', 'unlock', 'finish', 'restart'] as const;
export type GameAction = (typeof GAME_ACTIONS)[number];
export const ActionBodySchema = z.object({ action: z.enum(GAME_ACTIONS) });

export const ANNOUNCE_TARGETS = ['screen', 'players', 'all'] as const;
export const ANNOUNCE_STYLES = ['info', 'hype'] as const;
export const AnnounceBodySchema = z.object({
  text: z.string().trim().min(1, 'Hlášení nesmí být prázdné').max(LIMITS.announceText, `Hlášení má max ${LIMITS.announceText} znaků`),
  durationSec: z.number().min(1).max(60).optional().describe('Jak dlouho se zobrazí (výchozí 6 s)'),
  target: z.enum(ANNOUNCE_TARGETS).optional().describe('screen | players | all (výchozí screen)'),
  style: z.enum(ANNOUNCE_STYLES).optional().describe('info | hype (výchozí info)'),
});
export type AnnounceInput = z.infer<typeof AnnounceBodySchema>;

export const BotsBodySchema = z.object({
  count: z.number().int().min(1).max(200).describe('Kolik botů přidat'),
  accuracy: z.number().min(0).max(1).optional().describe('Úspěšnost 0–1 (výchozí 0,7)'),
  reactionMinMs: z.number().int().min(0).max(120000).optional().describe('Nejkratší reakční doba v ms (výchozí 1500)'),
  reactionMaxMs: z.number().int().min(0).max(120000).optional().describe('Nejdelší reakční doba v ms (výchozí 12000)'),
});

export const ReactionBodySchema = z.object({
  emoji: z.enum(REACTION_EMOJIS, { error: `Reakce musí být jedno z: ${REACTION_EMOJIS.join(' ')}` }).describe(`Jedno z: ${REACTION_EMOJIS.join(' ')}`),
});

export const KickPlayersBodySchema = z.object({
  playerIds: z.array(z.string().min(1).max(64)).min(1, 'Pošli aspoň jedno id hráče').max(500).describe('ID hráčů k vyhození (neznámá id se přeskočí)'),
});

export const CreateGameBodySchema = z.object({
  quizId: z.string().min(1).describe('ID nebo slug kvízu'),
  autopilot: z.boolean().optional().describe('Zkratka pro config.autopilot'),
  preset: z
    .enum(GAME_PRESET_IDS)
    .optional()
    .describe('Předvolba mechanik: classic = jen kvíz, standard = kvíz + dělové koule + záchrana z prkna (výchozí), party = všechny mechaniky. Nastaví jen přepínače; `config` ji může dál upravit.'),
  config: GameConfigOverrideSchema.optional().describe('Přepis konfigurace pro tuto hru (silnější než předvolba)'),
});

export const ReorderBodySchema = z.object({
  order: z.array(z.string().min(1)).min(1).describe('ID všech otázek v novém pořadí'),
});

export const PublicUrlBodySchema = z.object({
  url: z.string().url().nullable().optional().describe('Celá veřejná adresa, např. http://192.168.1.20:3000; null = zrušit přepis'),
  address: z.string().min(3).max(100).nullable().optional().describe('IP adresa rozhraní (z GET /info); použije se http://<address>:<port>'),
});

// ---------------------------------------------------------------------------
// Sabotáže a trest pro posledního
// ---------------------------------------------------------------------------

export const FireSabotageBodySchema = z.object({
  targetId: z.string().min(1).max(64).optional().describe('ID cíle; když chybí, pálí se na nejbližšího hráče před tebou v pořadí (lídr pálí na druhého)'),
});

export const AdminFireSabotageBodySchema = FireSabotageBodySchema.extend({
  shooterId: z.string().min(1).max(64).describe('ID hráče (nebo bota), za kterého se střílí; musí mít náboj'),
  effect: z.enum(SABOTAGE_EFFECTS).optional().describe('Konkrétní efekt (jinak náhodně z config.sabotageEffects)'),
});

export const GrantSabotageBodySchema = z.object({
  playerId: z.string().min(1).max(64).describe('Komu náboj přidat'),
  count: z.number().int().min(1).max(10).optional().describe('Kolik nábojů (výchozí 1; strop je config.sabotageMaxCharges)'),
});

export const PUNISHMENT_VOTES = ['yes', 'no'] as const;
export type PunishmentVote = (typeof PUNISHMENT_VOTES)[number];
export const PunishmentVoteBodySchema = z.object({
  vote: z.enum(PUNISHMENT_VOTES).describe('yes = Splnil ✅, no = Nesplnil ❌'),
});

export const FeaturesBodySchema = z.object({
  sabotageEnabled: z.boolean().optional().describe('Zapnout / vypnout sabotáže za běhu hry'),
  punishmentEnabled: z.boolean().optional().describe('Zapnout / vypnout trest pro posledního za běhu hry'),
  ordersEnabled: z.boolean().optional().describe('Zapnout / vypnout kapitánský rozkaz za běhu hry'),
  powerupsEnabled: z.boolean().optional().describe('Zapnout / vypnout truhly s power-upy (štít, zrcadlo) za běhu hry'),
  kingDecreeEnabled: z.boolean().optional().describe('Zapnout / vypnout královský výnos vítěze pro příští hru'),
  casinoEnabled: z.boolean().optional().describe('Zapnout / vypnout kolo štěstí (kasino) za běhu hry'),
  twistsEnabled: z.boolean().optional().describe('Zapnout / vypnout zvraty „Bouře na obzoru!“ za běhu hry'),
});
export type FeaturesBody = z.infer<typeof FeaturesBodySchema>;

export const CasinoStartBodySchema = z.object({
  playerId: z.string().min(1).max(64).optional().describe('Kdo točí (bez něj hráč s čekajícím roztočením, jinak lídr)'),
});

export const CasinoSpinBodySchema = z.object({
  outcome: z.enum(CASINO_OUTCOMES).optional().describe('Jen admin: vynutit výsledek (test, show); bez něj rozhodne los podle vah'),
});

export const TwistTriggerBodySchema = z.object({
  type: z.enum(TWIST_TYPES).optional().describe('Který zvrat (bez něj los z config.twistTypes)'),
});

// ---------------------------------------------------------------------------
// Posádky, kapitánský rozkaz, power-upy, královský výnos
// ---------------------------------------------------------------------------

export const TeamVoteBodySchema = z.object({
  choice: z.enum(TEAM_CHOICES).describe('teams = chci hrát v posádkách, solo = každý sám (hlas jde v lobby změnit)'),
});

export const TeamsBodySchema = z.object({
  mode: z.enum(TEAM_MODES).optional().describe('Přepíše režim: vote | teams | solo (jen před první otázkou)'),
  teamCount: z.number().int().min(0).max(4).optional().describe('Počet posádek 2–4, 0 = automaticky'),
  reshuffle: z.boolean().optional().describe('Znovu náhodně rozdělit hráče do posádek (ve stavu rules)'),
});

export const OrderChoiceBodySchema = z.object({
  order: z.enum(ORDER_TYPES).describe('Vybraný rozkaz (musí být v nabídce state.order.options)'),
});

export const AdminOrderChooseBodySchema = z.object({
  order: z.enum(ORDER_TYPES).optional().describe('Rozkaz za lídra; když chybí, vylosuje se z nabídky'),
});

export const GrantPowerupBodySchema = z.object({
  playerId: z.string().min(1).max(64).describe('Komu power-up dát (hráč drží nejvýš jeden; nový nahradí starý)'),
  type: z.enum(POWERUP_TYPES).describe('shield = zablokuje příští zásah, mirror = vrátí kouli střelci'),
});

export const DecreeBodySchema = z.object({
  decree: z.enum(ORDER_TYPES).describe('Královský výnos pro příští hru (musí být v nabídce state.king.options)'),
});
