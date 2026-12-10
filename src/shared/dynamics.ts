// Zvraty („Bouře na obzoru!“) a kolo štěstí (kasino): společná data (texty, ikony, nálepky, hlasy) pro server,
// plátno, mobil, MCP i CLI. Žádná logika — pravidla jsou v src/server/twists.ts a src/server/casino.ts.
import type { CasinoOutcome, GameConfig, TwistType } from './schemas.ts';

export interface TwistDef {
  type: TwistType;
  icon: string;
  title: string;
  /** Krátké vysvětlení při oznámení (tykání), `{…}` dosadí `twistText`. */
  text: string;
  /** Id nálepky v assets/fun (když soubor chybí, použije se `fallbackSticker`). */
  sticker: string;
  fallbackSticker: string;
  /** Id hlasové hlášky (`sound.voice`). */
  voice: string;
}

export const TWIST_DEFS: Record<TwistType, TwistDef> = {
  gold_rain: { type: 'gold_rain', icon: '🌧️', title: 'Zlatý déšť', text: 'Příští otázka: spodní polovina tabulky dostane ×{gold} bodů.', sticker: 'gold_rain', fallbackSticker: 'treasure_chest', voice: 'twist_gold_rain' },
  reverse_helm: { type: 'reverse_helm', icon: '🔄', title: 'Otočené kormidlo', text: 'Příští otázka: na rychlosti nezáleží — každá správná odpověď má plné body.', sticker: 'reverse_helm', fallbackSticker: 'captain_hat', voice: 'twist_reverse_helm' },
  bottle: { type: 'bottle', icon: '🍾', title: 'Láhev se vzkazem', text: '{bottle} náhodní námořníci právě dostali dělovou kouli!', sticker: 'message_bottle', fallbackSticker: 'cannonball', voice: 'twist_bottle' },
  mutiny: { type: 'mutiny', icon: '🏴‍☠️', title: 'Vzpoura na palubě', text: 'Příští otázka: žádné bonusy za sérii ani rozkazy. Všichni si jsou rovni!', sticker: 'mutiny_flag', fallbackSticker: 'captain_crown', voice: 'twist_mutiny' },
  treasure_map: { type: 'treasure_map', icon: '🗺️', title: 'Mapa pokladu', text: 'Příští otázka: každá správná odpověď +{treasure} bodů navíc.', sticker: 'treasure_map', fallbackSticker: 'treasure_chest', voice: 'twist_treasure_map' },
  lightning: { type: 'lightning', icon: '⚡', title: 'Bleskové kolo', text: 'Příští otázka: jen {lightning} s na odpověď, ale body ×{lightningMult}!', sticker: 'lightning_bolt', fallbackSticker: 'bomb', voice: 'twist_lightning' },
  fog_all: { type: 'fog_all', icon: '🌫️', title: 'Mlha nad celým mořem', text: 'Příští otázka: odpovědi se všem ukážou až po {fog} s. Čti otázku pozorně!', sticker: 'whirlpool', fallbackSticker: 'fog_eyes', voice: 'twist_fog' },
  ghost: { type: 'ghost', icon: '👻', title: 'Duch lodi', text: '{ghost} se proměnil v ducha a do konce kola zmizí z tabulky. Body mu zůstávají!', sticker: 'ghost_ship', fallbackSticker: 'spyglass', voice: 'twist_ghost' },
};

export type TwistTextContext = Pick<GameConfig, 'twistGoldMultiplier' | 'twistTreasurePoints' | 'twistLightningSec' | 'twistLightningMultiplier' | 'twistBottleCount' | 'twistFogMs'>;

const fmt = (n: number): string => String(n).replace('.', ',');

/** Text zvratu s dosazenými čísly (`ghost` = jméno ducha). */
export function twistText(type: TwistType, cfg: TwistTextContext, ghost?: string): string {
  return TWIST_DEFS[type].text
    .replace('{gold}', fmt(cfg.twistGoldMultiplier))
    .replace('{treasure}', String(cfg.twistTreasurePoints))
    .replace('{lightningMult}', fmt(cfg.twistLightningMultiplier))
    .replace('{lightning}', String(cfg.twistLightningSec))
    .replace('{bottle}', String(cfg.twistBottleCount))
    .replace('{fog}', fmt(cfg.twistFogMs / 1000))
    .replace('{ghost}', ghost ?? 'Jeden námořník');
}

export interface CasinoDef {
  outcome: CasinoOutcome;
  icon: string;
  label: string;
  /** Text výsledku; `{points}` / `{mult}` dosadí `casinoText`. */
  text: string;
  good: boolean;
  /** Barva výseče kola. */
  color: string;
}

export const CASINO_DEFS: Record<CasinoOutcome, CasinoDef> = {
  jackpot: { outcome: 'jackpot', icon: '💎', label: 'JACKPOT', text: 'Jackpot! +{points} bodů!', good: true, color: '#FFD166' },
  coins: { outcome: 'coins', icon: '🪙', label: '+{points}', text: 'Hrst dublonů: +{points} bodů.', good: true, color: '#6AEACA' },
  double_next: { outcome: 'double_next', icon: '✨', label: '×{mult}', text: 'Příští otázka za ×{mult} bodů!', good: true, color: '#A99BFF' },
  cannonball: { outcome: 'cannonball', icon: '💣', label: 'Koule', text: 'Dělová koule do zásobníku!', good: true, color: '#7FC8FF' },
  shield: { outcome: 'shield', icon: '🛡️', label: 'Štít', text: 'Štít proti příští dělové kouli.', good: true, color: '#9BE38B' },
  shark: { outcome: 'shark', icon: '🦈', label: '−{points}', text: 'Žralok ukousl {points} bodů!', good: false, color: '#FF7A6B' },
};

/** Jak dlouho klienti animují dojezd kola (ms) — autopilot k němu přičte `casinoResultSec`. */
export const CASINO_SPIN_ANIM_MS = 5200;

/** Výseče kola v pořadí po směru hodinových ručiček (od 12 h). Server vybere výseč se stejným výsledkem. */
export const CASINO_WHEEL: readonly CasinoOutcome[] = ['jackpot', 'coins', 'shark', 'double_next', 'cannonball', 'coins', 'shield', 'shark'];

export type CasinoTextContext = Pick<GameConfig, 'casinoJackpotPoints' | 'casinoCoinsPoints' | 'casinoSharkPoints' | 'casinoDoubleMultiplier'>;

function casinoPoints(o: CasinoOutcome, cfg: CasinoTextContext): number {
  return o === 'jackpot' ? cfg.casinoJackpotPoints : o === 'coins' ? cfg.casinoCoinsPoints : o === 'shark' ? cfg.casinoSharkPoints : 0;
}

export function casinoText(o: CasinoOutcome, cfg: CasinoTextContext): string {
  return CASINO_DEFS[o].text.replace('{points}', String(casinoPoints(o, cfg))).replace('{mult}', fmt(cfg.casinoDoubleMultiplier));
}

export function casinoLabel(o: CasinoOutcome, cfg: CasinoTextContext): string {
  return CASINO_DEFS[o].label.replace('{points}', String(casinoPoints(o, cfg))).replace('{mult}', fmt(cfg.casinoDoubleMultiplier));
}
