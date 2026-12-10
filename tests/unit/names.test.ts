// Jména hráčů: neviditelné a výplňové znaky, kombinující znaky, čitelnost, klíč unikátnosti (NFKC + homoglyfy).
import { describe, expect, it } from 'vitest';
import { hasEnoughVisibleChars, isValidNameLength, nameKey, sanitizeName, visibleCharCount } from '../../src/shared/profile.ts';

describe('sanitizeName: neviditelné a výplňové znaky', () => {
  it.each([
    ['U+3164 Hangul filler', 'Maㅤㅤx'],
    ['U+2800 Braille blank', 'Ma⠀x'],
    ['U+115F / U+1160', 'Maᅟᅠx'],
    ['U+FFA0', 'Maﾠx'],
    ['U+00AD soft hyphen', 'Ma­x'],
    ['zero-width space / joiner', 'Ma​‌x'],
    ['U+034F combining grapheme joiner', 'Ma͏x'],
    ['tag znaky (U+E0041)', 'Ma\u{E0041}x'],
    ['bidi override', 'Ma‮x'],
  ])('%s se odstraní', (_n, raw) => {
    expect(sanitizeName(raw)).toBe('Max');
  });

  it('jméno jen z výplňových znaků je po čištění prázdné', () => {
    expect(sanitizeName('ㅤㅤㅤ⠀')).toBe('');
  });

  it('složená emoji (ZWJ, VS16) zůstávají nedotčená', () => {
    expect(sanitizeName('🏴‍☠️ Pirát')).toBe('🏴‍☠️ Pirát');
    expect(sanitizeName('❤️❤️')).toBe('❤️❤️');
    // ZWJ mezi písmeny nebo na kraji se zahodí
    expect(sanitizeName('a‍b')).toBe('ab');
    expect(sanitizeName('‍🐙')).toBe('🐙');
  });

  it('ZWJ a VS16 uvnitř emoji sekvencí zůstávají (rodina, profese, vlajka), jinde mizí', () => {
    for (const emoji of ['👨‍👩‍👧', '🧑🏽‍💻', '🏳️‍🌈', '🐻‍❄️', '👁️‍🗨️']) {
      expect(sanitizeName(emoji), emoji).toBe(emoji);
      expect(sanitizeName(`Ahoj ${emoji}`), emoji).toBe(`Ahoj ${emoji}`);
    }
    expect(sanitizeName('a‍🐙')).toBe('a🐙');
    expect(sanitizeName('🐙‍a')).toBe('🐙a');
    expect(sanitizeName('🐙‍‍🐙')).toBe('🐙‍🐙');
    expect(visibleCharCount('🏴‍☠️')).toBeGreaterThanOrEqual(1);
  });

  it('kombinující znaky: nejvýš 2 na základní znak, osiřelé se zahodí', () => {
    const zalgo = 'á̂̃̄̅b';
    expect(sanitizeName(zalgo).normalize('NFD')).toBe('á̂b');
    expect(sanitizeName('́̂ab')).toBe('ab');
    // běžná čeština (po NFC předsložená) projde beze změny
    expect(sanitizeName('Žluťoučký kůň')).toBe('Žluťoučký kůň');
  });
});

describe('čitelnost jména', () => {
  it('vyžaduje aspoň 2 viditelná písmena, číslice nebo emoji', () => {
    expect(hasEnoughVisibleChars('Al')).toBe(true);
    expect(hasEnoughVisibleChars('A1')).toBe(true);
    expect(hasEnoughVisibleChars('🐙🐙')).toBe(true);
    expect(hasEnoughVisibleChars('🐙 x')).toBe(true);
    expect(hasEnoughVisibleChars('A')).toBe(false);
    expect(hasEnoughVisibleChars('. .')).toBe(false);
    expect(hasEnoughVisibleChars('-_-')).toBe(false);
    expect(hasEnoughVisibleChars('A .')).toBe(false);
    expect(visibleCharCount('áb')).toBe(2);
  });

  it('délka se počítá po čištění', () => {
    expect(isValidNameLength(sanitizeName('Aㅤ'))).toBe(false);
    expect(isValidNameLength(sanitizeName('Ab'))).toBe(true);
  });
});

describe('nameKey: unikátnost po normalizaci', () => {
  it('velikost písmen, mezery, diakritika a interpunkce', () => {
    expect(nameKey('Tomáš')).toBe(nameKey('tomas'));
    expect(nameKey('Jana K.')).toBe(nameKey('janak'));
  });

  it('NFKC: celá šířka a matematická písmena', () => {
    expect(nameKey('ＴＯＭ')).toBe(nameKey('tom'));
    expect(nameKey('𝐓𝐨𝐦')).toBe(nameKey('Tom'));
    expect(nameKey('ﬁsh')).toBe(nameKey('fish'));
  });

  it('cyrilice a řečtina vs. latinka', () => {
    expect(nameKey('Тоm')).toBe(nameKey('Tom')); // cyrilické Т a о
    expect(nameKey('Αdmin')).toBe(nameKey('Admin')); // řecká Alfa
    expect(nameKey('Κοβε')).toBe(nameKey('Kobe'));
    expect(nameKey('раураl')).toBe(nameKey('paypal'));
  });

  it('různá jména a emoji se nesloučí', () => {
    expect(nameKey('Anna')).not.toBe(nameKey('Boris'));
    expect(nameKey('🐙🐙')).not.toBe(nameKey('🦈🦈'));
    expect(nameKey('🐙')).not.toBe('');
  });
});
