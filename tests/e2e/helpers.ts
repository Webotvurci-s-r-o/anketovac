// Pomocníci E2E: hru řídí REST API (jako agent), prohlížeč jen zobrazuje.
import type { APIRequestContext } from '@playwright/test';
import { E2E_ADMIN_TOKEN } from '../../playwright.config.ts';

const auth = { authorization: `Bearer ${E2E_ADMIN_TOKEN}` };

export interface CreatedGame {
  id: string;
  code: string;
}

/** Krátký kvíz pro E2E: výběr ze 4 + pravda/nepravda, nejkratší povolené časy. */
export const E2E_QUIZ = {
  title: 'E2E plavba',
  description: 'Krátký kvíz pro end-to-end testy.',
  questions: [
    {
      type: 'choice',
      text: 'Kterým směrem je příď?',
      timeLimitSec: 20,
      answers: [{ text: 'Vzadu' }, { text: 'Vpředu', correct: true }, { text: 'Nahoře' }, { text: 'Dole' }],
      explanation: 'Příď je vpředu, záď vzadu.',
    },
    { type: 'truefalse', text: 'Kotva drží loď na místě.', timeLimitSec: 20, correct: true },
  ],
};

export async function api<T>(request: APIRequestContext, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await request.fetch(`/api/v1${path}`, { method, headers: auth, ...(body !== undefined ? { data: body } : {}) });
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function createGame(request: APIRequestContext, config: Record<string, unknown> = {}): Promise<CreatedGame> {
  const quiz = await api<{ id: string }>(request, 'POST', '/quizzes', E2E_QUIZ);
  const game = await api<{ id: string; code: string }>(request, 'POST', '/games', { quizId: quiz.id, config: { introSec: 1, ...config } });
  return { id: game.id, code: game.code };
}

export async function act(request: APIRequestContext, gameId: string, action: string): Promise<{ status: string; allowedActions: string[] }> {
  return api(request, 'POST', `/games/${gameId}/actions`, { action });
}

export async function waitForStatus(request: APIRequestContext, gameId: string, status: string): Promise<{ status: string; adminQuestion: { correctIndexes: number[] } | null }> {
  const r = await api<{ state: { status: string; adminQuestion: { correctIndexes: number[] } | null } }>(request, 'GET', `/games/${gameId}/wait?status=${status}&timeoutSec=30`);
  if (r.state.status !== status) throw new Error(`Hra se nedostala do stavu ${status} (je ${r.state.status}).`);
  return r.state;
}

/** Kvíz s otázkou „Seřaď odpovědi“ (order): položky jsou ve SPRÁVNÉM pořadí. */
export const ORDER_ITEMS = ['Pyramidy v Gíze', 'Koloseum', 'Karlův most', 'Eiffelova věž'];
export const E2E_ORDER_QUIZ = {
  title: 'E2E seřazovačka',
  questions: [
    {
      type: 'order',
      text: 'Seřaď stavby od nejstarší po nejmladší',
      timeLimitSec: 30,
      items: ORDER_ITEMS.map((text) => ({ text })),
      orderLabels: { first: 'Nejstarší', last: 'Nejmladší' },
      explanation: 'Gíza, Koloseum, Karlův most, Eiffelova věž.',
    },
  ],
};

export async function createOrderGame(request: APIRequestContext, config: Record<string, unknown> = {}): Promise<CreatedGame> {
  const quiz = await api<{ id: string }>(request, 'POST', '/quizzes', E2E_ORDER_QUIZ);
  const game = await api<{ id: string; code: string }>(request, 'POST', '/games', { quizId: quiz.id, config: { introSec: 1, rulesEnabled: false, ...config } });
  return { id: game.id, code: game.code };
}

export async function adminState(request: APIRequestContext, gameId: string): Promise<{ status: string; adminQuestion: { correctIndexes: number[] } | null; allowedActions: string[] }> {
  return api(request, 'GET', `/games/${gameId}`);
}
