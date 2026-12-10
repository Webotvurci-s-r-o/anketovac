import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Db } from '../../src/server/db.ts';
import { QuizStore } from '../../src/server/quizStore.ts';
import { DEFAULT_GAME_CONFIG, mergeConfig } from '../../src/shared/config.ts';
import { answerTexts, correctIndexes, slugify, toQuizFile } from '../../src/shared/quiz.ts';
import { QuizInputSchema } from '../../src/shared/schemas.ts';
import { validateQuiz } from '../../src/shared/validate.ts';
import { nameKey, sanitizeName, suggestName } from '../../src/shared/profile.ts';
import { AVATAR_EMOJIS, PLAYER_COLORS, randomProfile } from '../../src/shared/avatars.ts';

const example = JSON.parse(readFileSync(new URL('../../docs/priklad-kviz.json', import.meta.url), 'utf8')) as unknown;

function q(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'choice',
    text: 'Otázka?',
    answers: [{ text: 'Ano', correct: true }, { text: 'Ne' }],
    ...extra,
  };
}

const quiz = (...questions: Array<Record<string, unknown>>) => ({ title: 'T', questions });

describe('validace kvízu', () => {
  it('ukázkový kvíz docs/priklad-kviz.json je platný (10 bodovaných otázek)', () => {
    const { result, quiz: parsed } = validateQuiz(example);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.summary).toEqual({ questionCount: 10 });
    expect(parsed?.questions.filter((x) => x.type === 'truefalse')).toHaveLength(1);
  });

  it('truefalse nese correct: boolean a mapuje se na odpovědi Pravda/Nepravda', () => {
    const parsed = QuizInputSchema.parse(quiz({ type: 'truefalse', text: 'Je Mrtvé moře jezero?', correct: true }));
    const tf = parsed.questions[0]!;
    expect(answerTexts(tf)).toEqual(['Pravda', 'Nepravda']);
    expect(correctIndexes(tf)).toEqual([0]);
    expect(correctIndexes({ ...tf, correct: false } as typeof tf)).toEqual([1]);
    expect(validateQuiz(quiz({ type: 'truefalse', text: 'x', correct: 'ano' })).result.valid).toBe(false);
  });

  it('choice: 2–6 odpovědí a právě jedna správná', () => {
    expect(validateQuiz(quiz(q({ answers: [{ text: 'Jen jedna', correct: true }] }))).result.valid).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({ text: `O${i}`, ...(i === 0 ? { correct: true } : {}) }));
    expect(validateQuiz(quiz(q({ answers: six }))).result.valid).toBe(true);
    expect(validateQuiz(quiz(q({ answers: [...six, { text: 'Sedmá' }] }))).result.valid).toBe(false);
    expect(validateQuiz(quiz(q({ answers: [{ text: 'A' }, { text: 'B' }] }))).result.valid).toBe(false); // žádná správná
    const two = validateQuiz(quiz(q({ answers: [{ text: 'A', correct: true }, { text: 'B', correct: true }] })));
    expect(two.result.valid).toBe(false);
    expect(two.result.errors[0]?.message).toMatch(/Právě jedna/);
  });

  it('poll (anketa) se odmítne srozumitelnou českou chybou', () => {
    const { result } = validateQuiz(quiz({ type: 'poll', text: 'Co?', answers: [{ text: 'A' }, { text: 'B' }] }));
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.path).toBe('questions[0].type');
    expect(result.errors[0]?.message).toMatch(/anketa.*už není podporovaný/);
  });

  it('neznámý typ otázky se odmítne a vypíše povolené typy', () => {
    const { result } = validateQuiz(quiz({ type: 'slider', text: 'Co?' }));
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.message).toMatch(/Neznámý typ otázky.*choice, truefalse/);
  });

  it('limity textů: otázka 200, odpověď 80', () => {
    expect(validateQuiz(quiz(q({ text: 'x'.repeat(200) }))).result.valid).toBe(true);
    const long = validateQuiz(quiz(q({ text: 'x'.repeat(201) })));
    expect(long.result.valid).toBe(false);
    expect(long.result.errors[0]?.path).toBe('questions[0].text');
    expect(validateQuiz(quiz(q({ answers: [{ text: 'y'.repeat(80), correct: true }, { text: 'n' }] }))).result.valid).toBe(true);
    expect(validateQuiz(quiz(q({ answers: [{ text: 'y'.repeat(81), correct: true }, { text: 'n' }] }))).result.valid).toBe(false);
    expect(validateQuiz(quiz(q({ text: '   ' }))).result.valid).toBe(false);
  });

  it('časový limit 5–120 s a násobič 0/1/2', () => {
    for (const ok of [5, 20, 120]) expect(validateQuiz(quiz(q({ timeLimitSec: ok }))).result.valid).toBe(true);
    for (const bad of [4, 121, 7.5, '20']) expect(validateQuiz(quiz(q({ timeLimitSec: bad }))).result.valid).toBe(false);
    for (const ok of [0, 1, 2]) expect(validateQuiz(quiz(q({ pointsMultiplier: ok }))).result.valid).toBe(true);
    for (const bad of [3, -1, 1.5]) expect(validateQuiz(quiz(q({ pointsMultiplier: bad }))).result.valid).toBe(false);
  });

  it('neznámý klíč v otázce je chyba (překlepy se nepřehlédnou); neznámý typ také', () => {
    const typo = validateQuiz(quiz(q({ timeLimit: 10 })));
    expect(typo.result.valid).toBe(false);
    expect(validateQuiz(quiz({ type: 'ordering', text: 'x' })).result.valid).toBe(false);
  });

  it('obrázek: http(s), cesta, nebo data URL', () => {
    expect(validateQuiz(quiz(q({ image: 'https://example.com/a.png' }))).result.valid).toBe(true);
    expect(validateQuiz(quiz(q({ image: '/assets/a.png' }))).result.valid).toBe(true);
    expect(validateQuiz(quiz(q({ image: 'javascript:alert(1)' }))).result.valid).toBe(false);
  });

  it('chybné cesty jsou čitelné; varování nejsou chyby', () => {
    const r = validateQuiz({ title: '', questions: [q({ text: '' })] }).result;
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.path)).toContain('title');
    expect(r.errors.map((e) => e.path)).toContain('questions[0].text');
    const w = validateQuiz(quiz(q({ text: 'Stejná' }), q({ text: 'Stejná' }))).result;
    expect(w.valid).toBe(true);
    expect(w.warnings.length).toBeGreaterThan(0);
    expect(validateQuiz({ title: 'Prázdný', questions: [] }).result.warnings[0]?.message).toMatch(/žádné otázky/);
  });

  it('slug: bez diakritiky, malá písmena, pomlčky', () => {
    expect(slugify('Námořnická zkouška!')).toBe('namornicka-zkouska');
    expect(slugify('???')).toBe('kviz');
    expect(validateQuiz({ slug: 'Špatný Slug', title: 'T', questions: [] }).result.valid).toBe(false);
  });

  it('export → import je beze ztráty (round trip)', () => {
    const parsed = QuizInputSchema.parse(example);
    const file = toQuizFile(parsed);
    expect(QuizInputSchema.parse(file)).toEqual(file);
    expect(file.questions).toHaveLength(10);
  });
});

describe('QuizStore', () => {
  const store = () => new QuizStore(new Db(':memory:'));
  const input = QuizInputSchema.parse(example);

  it('CRUD otázek, pořadí a export bez ID', () => {
    const s = store();
    const created = s.create(input);
    expect(created.questions).toHaveLength(10);
    expect(created.slug).toBe('namornicka-zkouska');
    const { question } = s.addQuestion(created.id, { type: 'truefalse', text: 'Nová?', correct: false }, 0);
    expect(s.get(created.id).questions[0]?.id).toBe(question.id);
    s.updateQuestion(created.id, question.id, { type: 'truefalse', text: 'Upravená?', correct: true });
    expect(s.get(created.id).questions[0]).toMatchObject({ id: question.id, text: 'Upravená?', correct: true });
    const ids = s.get(created.id).questions.map((x) => x.id).reverse();
    s.reorder(created.id, ids);
    expect(s.get(created.id).questions.map((x) => x.id)).toEqual(ids);
    expect(() => s.reorder(created.id, ids.slice(1))).toThrow();
    s.deleteQuestion(created.id, question.id);
    expect(s.get(created.id).questions).toHaveLength(10);
    expect(JSON.stringify(s.export(created.id))).not.toContain('"id"');
  });

  it('kolize slugu: API vrací 409 s návrhem, duplicate a import přidají příponu', () => {
    const s = store();
    s.create(input);
    expect(() => s.create(input)).toThrowError(/Slug/);
    expect(s.duplicate('namornicka-zkouska').slug).toBe('namornicka-zkouska-kopie');
    expect(s.create({ ...input, slug: undefined, title: 'Námořnická zkouška' }).slug).toBe('namornicka-zkouska-2');
  });

  it('kvíz ze souboru: stabilní import, aktualizace podle jména souboru, readonly přes API', () => {
    const s = store();
    const a = s.importFile('a.json', input);
    expect(a.action).toBe('created');
    expect(s.importFile('a.json', input).action).toBe('unchanged');
    const changed = s.importFile('a.json', { ...input, title: 'Změněno' });
    expect(changed.action).toBe('updated');
    expect(changed.quiz.id).toBe(a.quiz.id);
    // jiný soubor se stejným slugem dostane jiný slug
    const b = s.importFile('b.json', input);
    expect(b.quiz.slug).not.toBe(a.quiz.slug);
    expect(() => s.replace(a.quiz.id, input)).toThrowError(/ze souboru/);
    expect(() => s.addQuestion(a.quiz.id, input.questions[0]!)).toThrowError(/ze souboru/);
    // kopie je editovatelná
    const copy = s.duplicate(a.quiz.id);
    expect(copy.source).toBe('api');
    expect(() => s.replace(copy.id, { ...input, slug: undefined })).not.toThrow();
    expect(() => s.replace(copy.id, input)).toThrowError(/Slug/); // slug patří souboru
  });
});

describe('konfigurace a profil', () => {
  it('mergeConfig: přepis hodnot, zachování zbytku, neovlivní výchozí objekt', () => {
    const c = mergeConfig({ basePoints: 500 }, { underdogEnabled: false }, undefined);
    expect(c.basePoints).toBe(500);
    expect(c.underdogEnabled).toBe(false);
    expect(c.speedPenalty).toBe(0.5);
    expect(DEFAULT_GAME_CONFIG.basePoints).toBe(1000);
    c.streakTiers.pop();
    expect(DEFAULT_GAME_CONFIG.streakTiers).toHaveLength(6);
  });

  it('jména: čištění, návrh varianty; avatary: 40 emoji a 12 barev', () => {
    expect(sanitizeName('  Tom   <b>Jerry</b> ')).toBe('Tom bJerry/b');
    expect(sanitizeName('a‮b​c')).toBe('abc');
    expect(suggestName('Tom', new Set([nameKey('Tom 2')]))).toBe('Tom 3');
    expect(suggestName('Čtrnáctiznakový-xx', new Set()).length).toBeLessThanOrEqual(16);
    expect(AVATAR_EMOJIS).toHaveLength(40);
    expect(new Set(AVATAR_EMOJIS).size).toBe(40);
    expect(PLAYER_COLORS).toHaveLength(12);
    const p = randomProfile();
    expect(AVATAR_EMOJIS).toContain(p.emoji);
    expect(PLAYER_COLORS).toContain(p.color);
  });
});

describe('starý kvíz s anketou v databázi', () => {
  it('při načtení se odebraný typ otázky přeskočí a nic nespadne', async () => {
    const { Db } = await import('../../src/server/db.ts');
    const { QuizStore } = await import('../../src/server/quizStore.ts');
    const db = new Db(':memory:');
    const data = {
      title: 'Starý kvíz',
      language: 'cs',
      defaults: { timeLimitSec: 20, pointsMultiplier: 1 },
      questions: [
        { id: 'q1', type: 'choice', text: 'Ano?', answers: [{ text: 'Ano', correct: true }, { text: 'Ne' }] },
        { id: 'q2', type: 'poll', text: 'Káva?', answers: [{ text: 'Ano' }, { text: 'Ne' }] },
      ],
    };
    db.insertQuiz({ id: 'old1', slug: 'stary', source: 'api', file_name: null, data: JSON.stringify(data), created_at: 1, updated_at: 1 });
    const store = new QuizStore(db);
    expect(store.list()[0]?.questionCount).toBe(1);
    expect(store.get('stary').questions.map((x) => x.id)).toEqual(['q1']);
  });
});
