// Posádky, kapitánské rozkazy a power-upy: společná data (jména, barvy, texty) pro server, plátno, mobil, MCP i CLI.
// Žádná logika — pravidla jsou v src/server/teams.ts, src/server/orders.ts a src/server/sabotage.ts.
import type { OrderType, PowerupType } from './schemas.ts';

export const TEAM_IDS = ['red', 'gold', 'aqua', 'purple'] as const;
export type TeamId = (typeof TEAM_IDS)[number];

export interface TeamDef {
  id: TeamId;
  /** „Krabi“ */
  name: string;
  /** 2. pád množného čísla: „Jsi v posádce Krabů“. */
  genitive: string;
  emoji: string;
  color: string;
  /** Id nálepky v assets/fun (maskot posádky). */
  mascot: string;
}

/** Pořadí = pořadí, v jakém se posádky zakládají (2 posádky = Krabi a Žraloci). */
export const TEAM_DEFS: readonly TeamDef[] = [
  { id: 'red', name: 'Krabi', genitive: 'Krabů', emoji: '🦀', color: '#FF7A6B', mascot: 'team_red' },
  { id: 'gold', name: 'Žraloci', genitive: 'Žraloků', emoji: '🦈', color: '#FFD166', mascot: 'team_gold' },
  { id: 'aqua', name: 'Chobotnice', genitive: 'Chobotnic', emoji: '🐙', color: '#6AEACA', mascot: 'team_aqua' },
  { id: 'purple', name: 'Papoušci', genitive: 'Papoušků', emoji: '🦜', color: '#A99BFF', mascot: 'team_purple' },
];

export function teamDef(id: TeamId): TeamDef {
  return TEAM_DEFS.find((t) => t.id === id) as TeamDef;
}

export interface OrderDef {
  type: OrderType;
  icon: string;
  title: string;
  /** Krátký popis na tlačítko / kartu (tykání). `{sec}`, `{points}`, `{mult}` dosadí `orderText`. */
  text: string;
  /** Id nálepky v assets/fun. */
  sticker: string;
}

export const ORDER_DEFS: Record<OrderType, OrderDef> = {
  double_points: { type: 'double_points', icon: '💰', title: 'Dvojnásobné body', text: 'Za příští otázku dostanou všichni ×{mult} bodů.', sticker: 'treasure_chest' },
  kraken: { type: 'kraken', icon: '🐙', title: 'Kraken', text: 'Kraken sebere všem ostatním {sec} s na odpověď ({exempt} ne). Body se nemění.', sticker: 'kraken_hug' },
  fog: { type: 'fog', icon: '🌫️', title: 'Mlha nad mořem', text: 'Mlha zakryje ostatním odpovědi na mobilu na {fog} s ({exempt} ne).', sticker: 'fog_eyes' },
  bonanza: { type: 'bonanza', icon: '🏆', title: 'Bonanza', text: 'Nejrychlejší správná odpověď příští otázky dostane +{points} bodů.', sticker: 'treasure_chest' },
  shield: { type: 'shield', icon: '🛡️', title: 'Štít pro kapitána', text: 'Štít pro: {exempt}. Zablokuje příští dělovou kouli.', sticker: 'shield' },
};

export interface OrderTextContext {
  orderDoubleMultiplier: number;
  orderKrakenSec: number;
  orderFogMs: number;
  orderBonanzaPoints: number;
}

/**
 * Text rozkazu s dosazenými čísly. `exempt` (1. pád) = koho se kraken a mlha netýkají a kdo dostane štít
 * („ty“, „Jára“, „posádka Krabů“).
 */
export function orderText(type: OrderType, cfg: OrderTextContext, exempt = 'kapitán'): string {
  return ORDER_DEFS[type].text
    .replace('{mult}', String(cfg.orderDoubleMultiplier).replace('.', ','))
    .replace('{sec}', String(cfg.orderKrakenSec))
    .replace('{fog}', String(cfg.orderFogMs / 1000).replace('.', ','))
    .replace('{points}', cfg.orderBonanzaPoints.toLocaleString('cs-CZ'))
    .replace('{exempt}', exempt);
}

export interface PowerupDef {
  type: PowerupType;
  icon: string;
  title: string;
  text: string;
  sticker: string;
}

export const POWERUP_DEFS: Record<PowerupType, PowerupDef> = {
  shield: { type: 'shield', icon: '🛡️', title: 'Štít', text: 'Příští dělová koule, která na tebe letí, se o štít rozbije.', sticker: 'shield' },
  mirror: { type: 'mirror', icon: '🪞', title: 'Zrcadlo', text: 'Příští dělová koule se od tebe odrazí zpátky na střelce.', sticker: 'mirror' },
};

/** Text výnosu: platí na 1. otázku příští hry (ne na „příští otázku“). */
export function decreeText(type: OrderType, cfg: OrderTextContext, exempt = 'král'): string {
  return orderText(type, cfg, exempt).replace('Za příští otázku', 'Za 1. otázku').replace('příští otázky', '1. otázky');
}

// --- Popisy pravidel pro REST (OpenAPI) a MCP -------------------------------

export const TEAM_RULES =
  'Režim určuje `config.teamMode`: `vote` = lidé v lobby hlasují (`POST /games/:id/team-vote`), `teams` = vždy posádky, `solo` = každý sám. ' +
  'Rozhodne se při akci `rules` nebo `start`: posádky vyhrají, když pro ně hlasoval aspoň jeden a mají aspoň tolik hlasů jako „každý sám“ (bez hlasů = každý sám); ' +
  'pod `config.teamMinPlayers` hráči (4) se hraje vždy sám. Počet posádek `config.teamCount` (0 = automaticky ~3 hráči na posádku, 2–4). ' +
  'Rozdělení je náhodné a vyvážené (lidé i boti zvlášť dokola, velikosti se liší nejvýš o 1); pozdě příchozí jde do nejmenší posádky. ' +
  'Skóre posádky = průměr bodů členů. Posádky: Krabi 🦀, Žraloci 🦈, Chobotnice 🐙, Papoušci 🦜. Stav: `state.teams`, hráč `me.team`.';

export const ORDER_RULES =
  'Kapitánský rozkaz: po každé `config.ordersEvery`-té otázce (nikdy po poslední) dostane ve `scoreboard` lídr (v posádkách nejlepší hráč vedoucí posádky) ' +
  'nabídku `orderOptionCount` rozkazů na PŘÍŠTÍ otázku a `orderChoiceSec` sekund na výběr (`state.captainOrder.phase = choosing`); pak se vylosuje. ' +
  'Akce `next` během výběru rozkaz hned vylosuje a zůstane ve scoreboardu (plátno ho oznámí), další `next` pokračuje. ' +
  'Rozkazy: `double_points` (všem ×`orderDoubleMultiplier` bodů), `kraken` (všem kromě vybírajícího a jeho posádky o `orderKrakenSec` s kratší čas, body se počítají z plného limitu), ' +
  '`fog` (všem kromě vybírajícího a jeho posádky jsou odpovědi `orderFogMs` zakryté), `bonanza` (nejrychlejší správná odpověď +`orderBonanzaPoints`), `shield` (vybírající dostane štít).';

export const POWERUP_RULES =
  'Power-upy proti dělovým koulím (jen se zapnutými sabotážemi): po správné odpovědi je šance `powerupChestChance` (s underdog násobkem `powerupUnderdogChance`) na truhlu s pokladem. ' +
  'V ní je `shield` (příští koule, která na hráče letí, se rozbije: `outcome: blocked`) nebo `mirror` (koule se vrátí střelci: `outcome: reflected`, efekt schytá střelec). ' +
  'Hráč drží nejvýš jeden power-up, spustí se sám. Je tajný: vidí ho jen hráč (`me.powerup`) a admin (`players[].powerup`).';

export const DECREE_RULES =
  'Královský výnos: na konci hry dostane vítěz (Král moří, člověk) nabídku rozkazů (`state.king.options`). Vybraný výnos se uloží na serveru a platí jako kapitánský rozkaz ' +
  'na 1. otázku PŘÍŠTÍ založené hry (vybírající = hráč se stejným jménem, pokud hraje). Založením hry se výnos spotřebuje.';
