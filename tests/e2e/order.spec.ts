// Mobil: otázka „Seřaď odpovědi“ — ťukací režim (ťuknutí přidá / odebere), odeslání, vyhodnocení se správným pořadím.
import { expect, test } from '@playwright/test';
import { ORDER_ITEMS, act, api, createOrderGame, waitForStatus } from './helpers.ts';

test('hráč seřadí položky ťukáním a vidí výsledek', async ({ page, request }) => {
  const game = await createOrderGame(request);
  await page.goto(`/?k=${game.code}`);
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();

  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');
  await expect(page.getByTestId('order-answer')).toBeVisible();
  const admin = await api<{ adminQuestion: { correctOrder: number[] } }>(request, 'GET', `/games/${game.id}`);
  const right = admin.adminQuestion.correctOrder;
  expect(right).toHaveLength(4);

  // Odeslat jde až s kompletním pořadím.
  await expect(page.getByTestId('order-submit')).toBeDisabled();
  // Ťuknutí přidá, druhé ťuknutí odebere.
  await page.getByTestId(`order-item-${right[1]}`).tap();
  await expect(page.getByTestId(`order-item-${right[1]}`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(`order-item-${right[1]}`).tap();
  await expect(page.getByTestId(`order-item-${right[1]}`)).toHaveAttribute('aria-pressed', 'false');

  // Tři ťuknutí — čtvrtá položka se doplní sama.
  for (const idx of right.slice(0, 3)) await page.getByTestId(`order-item-${idx}`).tap();
  await expect(page.getByTestId(`order-item-${right[3]}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId(`order-item-${right[0]}`)).toContainText('1');
  await page.getByTestId('order-submit').tap();
  await expect(page.getByTestId('answer-sent')).toBeVisible();
  await expect(page.getByTestId('answer-sent')).toContainText(ORDER_ITEMS[0] as string);

  await waitForStatus(request, game.id, 'reveal');
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'correct');
});

test('částečně správné pořadí: částečné body a správné pořadí na mobilu', async ({ page, request }) => {
  const game = await createOrderGame(request);
  await page.goto(`/?k=${game.code}`);
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();
  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');
  const admin = await api<{ adminQuestion: { correctOrder: number[] } }>(request, 'GET', `/games/${game.id}`);
  const r = admin.adminQuestion.correctOrder;
  // Prohozené první dvě → 2 ze 4 na místě.
  for (const idx of [r[1], r[0], r[2]]) await page.getByTestId(`order-item-${idx}`).tap();
  await page.getByTestId('order-submit').tap();
  await waitForStatus(request, game.id, 'reveal');
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'wrong');
  await expect(page.getByTestId('order-result')).toContainText('2');
  await expect(page.getByTestId('order-result')).toContainText(ORDER_ITEMS[0] as string);
  await expect(page.getByRole('heading', { name: 'Skoro!' })).toBeVisible();
});
