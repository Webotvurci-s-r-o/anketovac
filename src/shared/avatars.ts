// Sada avatarů: emoji (těžiště moře a lodě) + 12 barev palety hráčů z docs/brand/BRAND.md.

export const AVATAR_EMOJIS: readonly string[] = [
  '🐙', '🦈', '🐳', '🐋', '🦜', '🦀', '🐡', '🦑', '🐬', '🐢',
  '⚓', '🧭', '🏴‍☠️', '🦞', '🪼', '🧜', '🐧', '🐟', '🐠', '🦭',
  '🦦', '🦩', '🐚', '🪸', '⛵', '🚢', '🛟', '🌊', '🏝️', '🌴',
  '🦅', '🪝', '🔱', '🦆', '🐊', '🦊', '🐸', '🚀', '🍀', '⭐',
];

/** Povolené emoji reakce v lobby (server jiné odmítne). Stejná sada jako tlačítka na mobilu. */
export const REACTION_EMOJIS = ['🎉', '👏', '😂', '🔥', '❤️', '🐙', '⚓', '🚀'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export function isReactionEmoji(value: string): value is ReactionEmoji {
  return (REACTION_EMOJIS as readonly string[]).includes(value);
}

export const PLAYER_COLORS: readonly string[] = [
  '#6AEACA', '#FF7A6B', '#FFD166', '#A99BFF', '#6CC4FF', '#FF9ED8',
  '#B8F26B', '#FFA94D', '#4FD1E8', '#F472B6', '#C4B5FD', '#FFFFFF',
];

/** Krátká jména (≤ 16 znaků) pro vygenerované profily a boty. */
export const SAILOR_NAMES: readonly string[] = [
  'Mořský vlk', 'Kormorán', 'Kapitán Hák', 'Krab Karel', 'Žralok Žaba', 'Plachta', 'Kotva', 'Stěžeň',
  'Lodní kuchař', 'Kormidelník', 'Vlnka', 'Maják', 'Rackoun', 'Tuleň Tonda', 'Delfín Denis', 'Chobotnice',
  'Bocman', 'Námořník', 'Jolly Roger', 'Mořská panna', 'Plavčík', 'Lodivod', 'Pirát Pepa', 'Škuner',
  'Fregata', 'Karavela', 'Galeona', 'Přílivová', 'Odliv', 'Bouřka', 'Vítr v zádech', 'Zlatý poklad',
  'Korálový útes', 'Mušle', 'Perla', 'Ostrov Tortuga', 'Sedm moří', 'Hluboké dno', 'Mořská sůl', 'Plavba',
  'Kajuta', 'Paluba', 'Boční vítr', 'Návětří', 'Závětří', 'Dalekohled', 'Kompas', 'Šnek na lodi',
];

export interface AvatarProfile {
  emoji: string;
  color: string;
}

export function pick<T>(items: readonly T[], rng: () => number = Math.random): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))] as T;
}

export function randomProfile(rng: () => number = Math.random): AvatarProfile {
  return { emoji: pick(AVATAR_EMOJIS, rng), color: pick(PLAYER_COLORS, rng) };
}

export function randomName(rng: () => number = Math.random): string {
  return pick(SAILOR_NAMES, rng);
}

export function isValidEmoji(value: string): boolean {
  return AVATAR_EMOJIS.includes(value);
}

export function isValidColor(value: string): boolean {
  return PLAYER_COLORS.includes(value.toUpperCase());
}

/** Kanonický tvar barvy z palety (velká písmena). */
export function normalizeColor(value: string): string | null {
  const upper = value.toUpperCase();
  return PLAYER_COLORS.includes(upper) ? upper : null;
}
