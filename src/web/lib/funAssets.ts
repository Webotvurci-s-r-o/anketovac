// Vtipné ilustrace (assets/fun/*.webp, generuje je `scripts/generate-images.ts`): sticker styl s průhledným pozadím.
// Součást buildu, za běhu se nic nestahuje. Použití: `pickFun('lose')` vrátí náhodný obrázek s URL a českým alt textem.
export type FunTag = 'win' | 'lose' | 'mechanic' | 'team' | 'winner' | 'twist' | 'casino';

export interface FunImage {
  id: string;
  url: string;
  alt: string;
  tags: readonly FunTag[];
}

/** Metadata obrázků (URL se doplní z buildu podle id). */
const META: Record<string, { alt: string; tags: readonly FunTag[] }> = {
  parrot_laugh: { alt: 'Papoušek se řehtá až k slzám', tags: ['win'] },
  parrot_shock: { alt: 'Papoušek v šoku', tags: ['lose'] },
  pirate_cry: { alt: 'Pirát pláče do kapesníku', tags: ['lose'] },
  ship_sinking: { alt: 'Potápějící se kocábka s bublinami', tags: ['lose'] },
  octopus_clap: { alt: 'Chobotnice tleská všemi chapadly', tags: ['win'] },
  seagull_fries: { alt: 'Racek utíká s ukradenou hranolkou', tags: ['lose'] },
  shark_cool: { alt: 'Žralok v brýlích, prostě cool', tags: ['win'] },
  kraken_hug: { alt: 'Kraken objímá loď', tags: ['lose', 'mechanic'] },
  cannonball: { alt: 'Dělová koule s doutnákem', tags: ['mechanic'] },
  fog_eyes: { alt: 'Mlha s očima', tags: ['mechanic'] },
  ink_blot: { alt: 'Inkoustová skvrna s očima chobotnice', tags: ['mechanic'] },
  shield: { alt: 'Štít s kormidlem', tags: ['mechanic'] },
  mirror: { alt: 'Zrcadlo odrážející paprsek', tags: ['mechanic'] },
  bomb: { alt: 'Bomba s hořícím doutnákem', tags: ['mechanic'] },
  treasure_chest: { alt: 'Truhla plná pokladu', tags: ['mechanic', 'win'] },
  captain_crown: { alt: 'Korunka kapitána', tags: ['mechanic', 'winner'] },
  captain_hat: { alt: 'Kapitánský klobouk', tags: ['mechanic'] },
  spyglass: { alt: 'Dalekohled', tags: ['mechanic'] },
  team_red: { alt: 'Rudá posádka: krab s vlajkou na lodi', tags: ['team'] },
  team_gold: { alt: 'Zlatá posádka: žralok s vlajkou na lodi', tags: ['team'] },
  team_aqua: { alt: 'Akvamarínová posádka: chobotnice s vlajkou na lodi', tags: ['team'] },
  team_purple: { alt: 'Fialová posádka: papoušek s vlajkou na lodi', tags: ['team'] },
  winner_pirate: { alt: 'Pirát na truhle s pokladem a trofejí', tags: ['winner', 'win'] },
  fireworks_ship: { alt: 'Ohňostroj nad lodí', tags: ['winner', 'win'] },
  casino_wheel: { alt: 'Kolo štěstí z kormidla', tags: ['casino', 'mechanic'] },
  slot_machine: { alt: 'Pirátský výherní automat', tags: ['casino', 'mechanic'] },
  storm_cloud: { alt: 'Bouřkový mrak s mrzutým obličejem', tags: ['twist'] },
  gold_rain: { alt: 'Zlatý déšť: mrak sype mince', tags: ['twist', 'win'] },
  treasure_map: { alt: 'Mapa pokladu s křížkem', tags: ['twist'] },
  mutiny_flag: { alt: 'Vzbouřenecká vlajka a zvednutá pěst', tags: ['twist'] },
  message_bottle: { alt: 'Láhev se vzkazem', tags: ['twist'] },
  ghost_ship: { alt: 'Průsvitná loď duchů', tags: ['twist'] },
  lightning_bolt: { alt: 'Blesk s obličejem', tags: ['twist', 'mechanic'] },
  whirlpool: { alt: 'Vír se kachničkou', tags: ['twist', 'lose'] },
  reverse_helm: { alt: 'Kormidlo točící se pozpátku', tags: ['twist'] },
  pirate_party: { alt: 'Pirát tančí v konfetách', tags: ['win', 'winner'] },
  ship_wave: { alt: 'Kocábka surfuje na vlně', tags: ['win'] },
  parrot_coconut: { alt: 'Papoušek s kokosem v brýlích', tags: ['win'] },
  crab_dance: { alt: 'Krab tančí s klepety nahoře', tags: ['win'] },
  dolphin_highfive: { alt: 'Delfín dává pětku', tags: ['win'] },
  pirate_facepalm: { alt: 'Pirát se plácá do čela', tags: ['lose'] },
};

/** Nálepka podle id, jinak první existující záložní (nové soubory mohou ještě chybět). */
export function funImageOr(...ids: string[]): FunImage | undefined {
  for (const id of ids) {
    const img = funImage(id);
    if (img) return img;
  }
  return undefined;
}

const URLS = import.meta.glob('../../../assets/fun/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export const FUN_IMAGES: readonly FunImage[] = Object.entries(URLS)
  .map(([path, url]) => {
    const id = path.slice(path.lastIndexOf('/') + 1).replace(/\.webp$/, '');
    const meta = META[id];
    return { id, url, alt: meta?.alt ?? 'Pirátská ilustrace', tags: meta?.tags ?? [] };
  })
  .sort((a, b) => a.id.localeCompare(b.id));

export function funImage(id: string): FunImage | undefined {
  return FUN_IMAGES.find((i) => i.id === id);
}

/** Všechny obrázky s daným tagem. */
export function funByTag(tag: FunTag): FunImage[] {
  return FUN_IMAGES.filter((i) => i.tags.includes(tag));
}

/** Náhodný obrázek s daným tagem; `exclude` (id) se vynechá, aby se neopakoval za sebou. */
export function pickFun(tag: FunTag, exclude?: string): FunImage | undefined {
  const all = funByTag(tag);
  const pool = all.length > 1 && exclude ? all.filter((i) => i.id !== exclude) : all;
  return pool[Math.floor(Math.random() * pool.length)];
}
