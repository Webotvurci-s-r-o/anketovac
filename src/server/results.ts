// Výsledky hry: JSON (kompletní) a CSV (jeden řádek na hráče).
import { answerTexts, correctIndexes, resolveMultiplier, resolveTimeLimitSec } from '../shared/quiz.ts';
import type { GameConfig } from '../shared/schemas.ts';
import type { Award, GameStatus, LeaderboardEntry, PlayerVoyage } from '../shared/types.ts';
import type { AnswerRecord, Game } from './engine/game.ts';

export interface QuestionResult {
  index: number;
  id: string;
  type: string;
  text: string;
  timeLimitSec: number;
  pointsMultiplier: number;
  /** false = otázka ještě nebyla vyhodnocena. */
  closed: boolean;
  correctIndexes: number[];
  /** U order: `answers` jsou položky ve SPRÁVNÉM pořadí a `count` = kolik hráčů položku umístilo správně. */
  answers: Array<{ index: number; text: string; correct: boolean; count: number }>;
  /** Jen u order: kolik hráčů mělo přesné pořadí a průměr správně umístěných položek. */
  orderStats?: { itemCount: number; exactCount: number; avgCorrectPositions: number | null };
  answeredCount: number;
  correctCount: number;
  avgCorrectTimeMs: number | null;
}

export interface PlayerResult extends LeaderboardEntry {
  answers: AnswerRecord[];
  /** Osobní souhrn „Tvoje plavba“ (stejný, jaký vidí hráč na mobilu na konci hry). */
  voyage: PlayerVoyage;
}

export interface GameResults {
  game: {
    id: string;
    code: string;
    status: GameStatus;
    quizId: string;
    quizTitle: string;
    createdAt: number;
    startedAt: number | null;
    finishedAt: number | null;
    questionCount: number;
    playerCount: number;
    config: GameConfig;
  };
  leaderboard: LeaderboardEntry[];
  awards: Award[];
  questions: QuestionResult[];
  players: PlayerResult[];
}

export function buildResults(game: Game): GameResults {
  const board = game.leaderboard();
  const questions: QuestionResult[] = game.quiz.questions.map((q, index) => {
    const recs = game.records.get(index);
    const texts = answerTexts(q);
    const correct = correctIndexes(q);
    const counts = new Array<number>(texts.length).fill(0);
    let answered = 0;
    let correctCount = 0;
    let timeSum = 0;
    const display = game.orderDisplay(q);
    let exactCount = 0;
    let positionsSum = 0;
    for (const rec of recs?.values() ?? []) {
      if (rec.answered && rec.answerIndex !== null) {
        counts[rec.answerIndex] = (counts[rec.answerIndex] ?? 0) + 1;
        answered++;
      }
      if (rec.answered && rec.answerOrder) {
        answered++;
        rec.answerOrder.forEach((shown, pos) => {
          if (display[shown] === pos) counts[pos] = (counts[pos] ?? 0) + 1;
        });
        positionsSum += rec.correctPositions ?? 0;
        if (rec.correctPositions === display.length) exactCount++;
      }
      if (rec.correct && rec.timeMs !== null) {
        correctCount++;
        timeSum += rec.timeMs;
      }
    }
    return {
      index,
      id: q.id,
      type: q.type,
      text: q.text,
      timeLimitSec: resolveTimeLimitSec(q, game.quiz.defaults, game.config.orderDefaultTimeSec),
      pointsMultiplier: resolveMultiplier(q, game.quiz.defaults),
      closed: recs !== undefined,
      correctIndexes: correct,
      answers: texts.map((text, i) => ({ index: i, text, correct: q.type === 'order' || correct.includes(i), count: counts[i] ?? 0 })),
      ...(q.type === 'order'
        ? { orderStats: { itemCount: display.length, exactCount, avgCorrectPositions: answered > 0 ? Math.round((positionsSum / answered) * 10) / 10 : null } }
        : {}),
      answeredCount: answered,
      correctCount,
      avgCorrectTimeMs: correctCount > 0 ? Math.round(timeSum / correctCount) : null,
    };
  });
  const awards = game.computePodium().awards;
  const players: PlayerResult[] = board.map((entry) => ({
    ...entry,
    voyage: game.voyageFor(entry.playerId, board, awards),
    answers: [...game.records.entries()]
      .sort((a, b) => a[0] - b[0])
      .flatMap(([, byPlayer]) => {
        const rec = byPlayer.get(entry.playerId);
        return rec ? [rec] : [];
      }),
  }));
  return {
    game: {
      id: game.id,
      code: game.code,
      status: game.status,
      quizId: game.quiz.id,
      quizTitle: game.quiz.title,
      createdAt: game.createdAt,
      startedAt: game.startedAt,
      finishedAt: game.finishedAt,
      questionCount: game.quiz.questions.length,
      playerCount: game.playerCount,
      config: game.config,
    },
    leaderboard: board,
    awards,
    questions,
    players,
  };
}

function csvCell(value: string | number | boolean | null): string {
  let s = value === null ? '' : String(value);
  // Ochrana proti vložení vzorce při otevření v Excelu / Numbers.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(game: Game): string {
  const results = buildResults(game);
  const header = ['Pořadí', 'Jméno', 'Ikonka', 'Bot', 'Body', 'Správně', 'Nejdelší série', 'Body z underdoga'];
  results.questions.forEach((q, i) => header.push(`Q${i + 1} odpověď`, `Q${i + 1} čas (s)`, `Q${i + 1} body`));
  const lines = [header.map(csvCell).join(',')];
  for (const p of results.players) {
    const row: Array<string | number | boolean | null> = [p.rank, p.name, p.emoji, p.isBot ? 'ano' : 'ne', p.points, p.correctCount, p.bestStreak, p.underdogPoints];
    const byQuestion = new Map(p.answers.map((a) => [a.questionIndex, a] as const));
    game.quiz.questions.forEach((q, i) => {
      const rec = byQuestion.get(i);
      if (rec?.answered && rec.answerOrder) {
        // Order: seřazené texty položek, jak je hráč poslal.
        const shown = game.orderDisplay(q).map((item) => answerTexts(q)[item] ?? '');
        row.push(rec.answerOrder.map((i) => shown[i] ?? '?').join(' › '), rec.timeMs === null ? '' : (rec.timeMs / 1000).toFixed(2), rec.points);
      } else if (!rec || !rec.answered || rec.answerIndex === null) {
        row.push('', '', rec ? rec.points : '');
      } else {
        row.push(answerTexts(q)[rec.answerIndex] ?? '', rec.timeMs === null ? '' : (rec.timeMs / 1000).toFixed(2), rec.points);
      }
    });
    lines.push(row.map(csvCell).join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
