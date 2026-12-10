// Návrat hráče na mobilu: výpadek sítě, znovu naskenovaný QR, jiný prohlížeč bez úložiště („Vrátit se jako …“)
// a odkaz pro návrat od Kapitána (rozhodnutí „Znovupřipojení“).
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { act, adminState, api, createGame, waitForStatus } from './helpers.ts';

interface AdminPlayerLite {
  id: string;
  name: string;
  connected: boolean;
  points: number;
}

async function playersOf(request: APIRequestContext, gameId: string): Promise<AdminPlayerLite[]> {
  return (await api<{ players: AdminPlayerLite[] }>(request, 'GET', `/games/${gameId}/players`)).players;
}

async function joinAs(page: Page, code: string, name: string): Promise<void> {
  await page.goto(`/?k=${code}`);
  await page.getByTestId('profile-name').fill(name);
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();
}

/** Odpoví správně na aktuální otázku. */
async function answerCorrect(page: Page, request: APIRequestContext, gameId: string): Promise<void> {
  await waitForStatus(request, gameId, 'answering');
  const correct = (await adminState(request, gameId)).adminQuestion?.correctIndexes[0] ?? 0;
  await page.getByTestId(`answer-${correct}`).click();
  await expect(page.getByTestId('answer-sent')).toBeVisible();
}

test('výpadek Wi-Fi: „Připojuju zpět…“, po návratu sítě hráč pokračuje ve hře; znovu naskenovaný QR vrátí rovnou do hry', async ({ page, context, request }) => {
  const game = await createGame(request, { rulesEnabled: false });
  await joinAs(page, game.code, 'Wifina');

  await context.setOffline(true);
  await expect(page.getByTestId('player-reconnecting')).toBeVisible();
  await expect(page.getByTestId('player-reconnecting')).toContainText('Připojuju zpět');

  // Mezitím se hra rozjede.
  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');

  await context.setOffline(false);
  await expect(page.getByTestId('player-reconnecting')).toBeHidden();
  await answerCorrect(page, request, game.id);
  await waitForStatus(request, game.id, 'reveal');
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'correct');

  // Návrat do aplikace (visibilitychange) spojení ověří a stav zůstane.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByTestId('result')).toBeVisible();

  // Znovu naskenovaný QR ve stejném prohlížeči: žádný formulář, rovnou hra.
  await page.goto(`/?k=${game.code}`);
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'correct');
  await expect(page.getByTestId('profile-submit')).toHaveCount(0);
});

test('jiný prohlížeč bez úložiště: stejné jméno → „Vrátit se jako …“ → stejný hráč se stejnými body', async ({ browser, page, request }) => {
  const game = await createGame(request, { rulesEnabled: false });
  await joinAs(page, game.code, 'Jára');
  await act(request, game.id, 'start');
  await answerCorrect(page, request, game.id);
  await waitForStatus(request, game.id, 'reveal');
  const before = (await playersOf(request, game.id)).find((p) => p.name === 'Jára');
  expect(before?.points).toBeGreaterThan(0);

  // Mobil zhasne / prohlížeč se zavře.
  await page.close();
  await expect.poll(async () => (await playersOf(request, game.id)).find((p) => p.name === 'Jára')?.connected).toBe(false);
  await new Promise((r) => setTimeout(r, 5500)); // PRESENCE.reclaimAfterMs

  // QR otevřený v in-app prohlížeči fotoaparátu = prázdné úložiště.
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await fresh.newPage();
  await mobile.goto(`/?k=${game.code}`);
  await mobile.getByTestId('profile-name').fill('jara');
  await mobile.getByTestId('profile-submit').click();
  await expect(mobile.getByTestId('reclaim')).toBeVisible();
  await expect(mobile.getByTestId('reclaim-submit')).toHaveText(/Vrátit se jako Jára/);
  await mobile.screenshot({ path: 'test-results/rejoin-reclaim-390.png' });
  await mobile.getByTestId('reclaim-submit').click();
  await expect(mobile.getByTestId('result')).toHaveAttribute('data-result', 'correct');

  const after = await playersOf(request, game.id);
  expect(after).toHaveLength(1);
  expect(after[0]?.id).toBe(before?.id);
  expect(after[0]?.points).toBe(before?.points);
  await fresh.close();
});

test('odkaz pro návrat od Kapitána: nový mobil rovnou ve hře, starý dostane vysvětlení', async ({ browser, page, request }) => {
  const game = await createGame(request, { rulesEnabled: false });
  await joinAs(page, game.code, 'Odkazník');
  const me = (await playersOf(request, game.id)).find((p) => p.name === 'Odkazník');
  const link = await api<{ url: string }>(request, 'POST', `/games/${game.id}/players/${me?.id}/rejoin-link`);

  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await fresh.newPage();
  await mobile.goto(link.url);
  await expect(mobile.getByTestId('lobby-title')).toBeVisible();
  expect(new URL(mobile.url()).search).toBe('');

  // Starý telefon: token nahrazen → přihlášení do téže hry s vysvětlením.
  await expect(page.getByTestId('join-notice')).toContainText('jiném zařízení');
  expect((await playersOf(request, game.id)).map((p) => p.id)).toEqual([me?.id]);

  // Odkaz podruhé (v jiném prohlížeči) už neplatí.
  const third = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p3 = await third.newPage();
  await p3.goto(link.url);
  await expect(p3.getByTestId('join-notice')).toContainText('Odkaz pro návrat už neplatí');
  await third.close();
  await fresh.close();
});
