// Pracovní kopie kvízu v editoru (řetězce pro inputy) a převod z/do formátu API.
import type { QuestionInput, QuizInput } from '../../shared/schemas.ts';
import { LIMITS } from '../../shared/schemas.ts';
import type { Quiz } from '../../shared/types.ts';
import { validateQuiz } from '../../shared/validate.ts';
import type { GameConfigOverride } from '../../shared/schemas.ts';

export type QType = 'choice' | 'truefalse' | 'order';

export interface AnswerDraft {
  text: string;
  correct: boolean;
}

export interface QDraft {
  /** Lokální klíč pro React (id otázky z API se objeví až po uložení). */
  key: string;
  id?: string;
  type: QType;
  text: string;
  image: string;
  /** Prázdné = výchozí z kvízu. */
  timeLimitSec: string;
  /** Prázdné = výchozí z kvízu. */
  pointsMultiplier: '' | '0' | '1' | '2';
  explanation: string;
  answers: AnswerDraft[];
  /** Jen order: položky ve SPRÁVNÉM pořadí. */
  items: Array<{ text: string }>;
  labelFirst: string;
  labelLast: string;
  tfCorrect: boolean;
}

export interface Draft {
  slug?: string;
  title: string;
  description: string;
  language: string;
  defaultTime: string;
  defaultMultiplier: '0' | '1' | '2';
  config?: GameConfigOverride;
  questions: QDraft[];
}

let counter = 0;
export const newKey = (): string => `k${Date.now().toString(36)}${(counter++).toString(36)}`;

export const TYPE_LABELS: Record<QType, string> = { choice: 'Výběr', truefalse: 'Pravda / Nepravda', order: 'Seřaď' };

export function emptyQuestion(type: QType): QDraft {
  const base = { key: newKey(), type, text: '', image: '', timeLimitSec: '', pointsMultiplier: '' as const, explanation: '', tfCorrect: true, items: [] as Array<{ text: string }>, labelFirst: '', labelLast: '' };
  if (type === 'order') return { ...base, answers: [], items: [{ text: '' }, { text: '' }, { text: '' }] };
  if (type === 'choice') return { ...base, answers: [{ text: '', correct: true }, { text: '', correct: false }, { text: '', correct: false }, { text: '', correct: false }] };
  return { ...base, answers: [] };
}

export function emptyDraft(): Draft {
  return { title: '', description: '', language: 'cs', defaultTime: String(LIMITS.defaultTimeLimitSec), defaultMultiplier: '1', questions: [emptyQuestion('choice')] };
}

export function fromQuiz(quiz: Quiz): Draft {
  return {
    slug: quiz.slug,
    title: quiz.title,
    description: quiz.description ?? '',
    language: quiz.language,
    defaultTime: String(quiz.defaults.timeLimitSec),
    defaultMultiplier: String(quiz.defaults.pointsMultiplier) as '0' | '1' | '2',
    ...(quiz.config ? { config: quiz.config } : {}),
    questions: quiz.questions.map((q) => ({
      key: q.id,
      id: q.id,
      type: q.type,
      text: q.text,
      image: q.image ?? '',
      timeLimitSec: q.timeLimitSec === undefined ? '' : String(q.timeLimitSec),
      pointsMultiplier: q.pointsMultiplier === undefined ? '' : (String(q.pointsMultiplier) as '0' | '1' | '2'),
      explanation: q.explanation ?? '',
      answers: q.type === 'choice' ? q.answers.map((a) => ({ text: a.text, correct: 'correct' in a && a.correct === true })) : [],
      items: q.type === 'order' ? q.items.map((it) => ({ text: it.text })) : [],
      labelFirst: q.type === 'order' ? (q.orderLabels?.first ?? '') : '',
      labelLast: q.type === 'order' ? (q.orderLabels?.last ?? '') : '',
      tfCorrect: q.type === 'truefalse' ? q.correct : true,
    })),
  };
}

/** Prázdné odpovědi na konci (nad minimální počet 2) se při uložení vynechají, ať nepřekážejí. */
function trimmedAnswers(answers: AnswerDraft[]): AnswerDraft[] {
  const out = [...answers];
  while (out.length > LIMITS.minAnswers && (out[out.length - 1] as AnswerDraft).text.trim() === '' && !(out[out.length - 1] as AnswerDraft).correct) out.pop();
  return out;
}

function trimmedItems(items: Array<{ text: string }>): Array<{ text: string }> {
  const out = [...items];
  while (out.length > LIMITS.minOrderItems && (out[out.length - 1] as { text: string }).text.trim() === '') out.pop();
  return out;
}

function toQuestion(q: QDraft): QuestionInput {
  const common = {
    ...(q.id ? { id: q.id } : {}),
    text: q.text,
    ...(q.image.trim() ? { image: q.image.trim() } : {}),
    ...(q.timeLimitSec.trim() !== '' ? { timeLimitSec: Number(q.timeLimitSec) } : {}),
    ...(q.pointsMultiplier !== '' ? { pointsMultiplier: Number(q.pointsMultiplier) as 0 | 1 | 2 } : {}),
    ...(q.explanation.trim() ? { explanation: q.explanation } : {}),
  };
  if (q.type === 'truefalse') return { type: 'truefalse', ...common, correct: q.tfCorrect };
  if (q.type === 'order') {
    const first = q.labelFirst.trim();
    const last = q.labelLast.trim();
    return { type: 'order', ...common, items: trimmedItems(q.items).map((it) => ({ text: it.text })), ...(first && last ? { orderLabels: { first, last } } : {}) };
  }
  return { type: 'choice', ...common, answers: trimmedAnswers(q.answers).map((a) => ({ text: a.text, ...(a.correct ? { correct: true } : {}) })) };
}

export function toInput(d: Draft): QuizInput {
  return {
    ...(d.slug ? { slug: d.slug } : {}),
    title: d.title,
    ...(d.description.trim() ? { description: d.description } : {}),
    language: d.language,
    defaults: {
      ...(d.defaultTime.trim() !== '' ? { timeLimitSec: Number(d.defaultTime) } : {}),
      pointsMultiplier: Number(d.defaultMultiplier) as 0 | 1 | 2,
    },
    ...(d.config ? { config: d.config } : {}),
    questions: d.questions.map(toQuestion),
  };
}

/** Chyby podle cesty (`questions[1].answers[0].text`) — první zpráva na cestu. */
export function errorMap(d: Draft): Map<string, string> {
  const { result } = validateQuiz(toInput(d));
  const map = new Map<string, string>();
  for (const e of result.errors) if (!map.has(e.path)) map.set(e.path, e.message);
  return map;
}

/** Přepnutí typu otázky se zachováním toho, co jde (texty odpovědí). */
export function changeType(q: QDraft, type: QType): QDraft {
  if (q.type === type) return q;
  if (type === 'truefalse') return { ...q, type, answers: [], items: [] };
  if (type === 'order') {
    const texts = q.type === 'choice' ? q.answers.map((a) => a.text) : [];
    const items = (texts.length >= LIMITS.minOrderItems ? texts.slice(0, LIMITS.maxOrderItems) : ['', '', '']).map((text) => ({ text }));
    return { ...q, type, answers: [], items };
  }
  if (q.type === 'order') {
    const texts = q.items.map((it) => it.text);
    return { ...q, type, items: [], answers: (texts.length >= 2 ? texts : ['', '', '', '']).map((text, i) => ({ text, correct: i === 0 })) };
  }
  const texts = q.answers.map((a) => a.text);
  const answers = (texts.length >= 2 ? texts : ['', '', '', '']).map((text, i) => ({ text, correct: i === 0 }));
  return { ...q, type, answers };
}

/** Zmenší nahraný obrázek (max 1280 px, JPEG) a vrátí data URL. */
export function imageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1280;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Obrázek se nepovedlo zpracovat.'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Tenhle soubor jako obrázek nejde otevřít.'));
    };
    img.src = url;
  });
}
