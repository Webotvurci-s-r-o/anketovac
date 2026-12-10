// Kapitán: popisky přepínačů mechanik, seskupené na „Základ“ a „Zábava navíc“ (NewGame i MechanicsPanel).
// Hodnoty předvoleb jsou v src/shared/config.ts (GAME_PRESETS), tady jen texty.
import type { FeaturesBody } from '../../shared/schemas.ts';

export type FeatureKey = keyof FeaturesBody;

export interface MechanicItem {
  key: FeatureKey;
  label: string;
  hint: string;
  testId: string;
}

/** Ve výchozí předvolbě „Standard“ zapnuté. */
export const BASIC_MECHANICS: readonly MechanicItem[] = [
  { key: 'sabotageEnabled', label: 'Dělové koule 💣', hint: 'Za sérii správných odpovědí vystřelíš na soupeře.', testId: 'toggle-sabotage' },
  { key: 'punishmentEnabled', label: 'Záchrana z prkna 🎭', hint: 'Poslední hráč dostane úkol a šanci na body.', testId: 'toggle-punishment' },
];

/** Volitelné, ve „Standard“ vypnuté (zapne je „Párty“). Posádky se řídí `teamMode`, ne tímto seznamem. */
export const EXTRA_MECHANICS: readonly MechanicItem[] = [
  { key: 'ordersEnabled', label: 'Kapitánský rozkaz 👑', hint: 'Lídr vybírá pravidlo na další otázku.', testId: 'toggle-orders' },
  { key: 'powerupsEnabled', label: 'Truhly se štítem a zrcadlem 🛡️', hint: 'Ochrana před dělovými koulemi.', testId: 'toggle-powerups' },
  { key: 'casinoEnabled', label: 'Kolo štěstí 🎡', hint: 'Za dlouhou sérii se točí kolo s bonusy.', testId: 'toggle-casino' },
  { key: 'twistsEnabled', label: 'Zvraty 🌩️', hint: 'Náhodné změny pravidel na jedno kolo.', testId: 'toggle-twists' },
  { key: 'kingDecreeEnabled', label: 'Král moří 📜', hint: 'Vítěz vybere rozkaz pro příští hru.', testId: 'toggle-decree' },
];
