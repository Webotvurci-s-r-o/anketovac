// E2E: Kapitán. Přihlášení tokenem, editor kvízu, nová hra, řízení hry s boty až do konce, CSV.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { E2E_ADMIN_TOKEN } from '../../playwright.config.ts';

async function login(page: Page): Promise<void> {
  await page.goto(`/captain#token=${E2E_ADMIN_TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Kvízy' })).toBeVisible();
}

test('neplatný token ukáže srozumitelnou hlášku a token zmizí z URL', async ({ page }) => {
  await page.goto('/captain#token=spatny-token');
  await expect(page.getByRole('alert')).toContainText('server nezná');
  expect(page.url()).not.toContain('token=');
  await page.getByTestId('token-input').fill(E2E_ADMIN_TOKEN);
  await page.getByTestId('token-submit').click();
  await expect(page.getByRole('heading', { name: 'Kvízy' })).toBeVisible();
});

test('kvíz ze souboru je jen ke čtení a jde z něj udělat kopie', async ({ page }) => {
  await login(page);
  const card = page.getByTestId('quiz-card').filter({ hasText: 'ze souboru' }).first();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Duplikovat a upravit' }).click();
  await expect(page.getByTestId('quiz-title')).toBeEnabled();
  await expect(page.getByTestId('quiz-title')).toHaveValue(/kopie/);
});

test('editor: validace u polí, uložení, přeřazení a odehrání hry s boty', async ({ page }) => {
  await login(page);

  // Nový kvíz: prázdný se neuloží a chyby jsou u polí.
  await page.getByTestId('new-quiz').click();
  await page.getByTestId('save-quiz').click();
  await expect(page.getByText('Kvíz potřebuje název')).toBeVisible();

  await page.getByTestId('quiz-title').fill('E2E kvíz Kapitána');
  await page.getByTestId('q-text').fill('Kolik je 2 + 2?');
  await page.getByLabel('Odpověď 1', { exact: true }).fill('4');
  await page.getByLabel('Odpověď 2', { exact: true }).fill('5');
  await page.getByLabel('Odpověď 3', { exact: true }).fill('3');
  await page.getByLabel('Odpověď 4', { exact: true }).fill('22');
  await page.getByTestId('add-truefalse').click();
  await page.getByTestId('q-text').fill('Voda vře při 100 °C.');
  await page.getByTestId('add-choice').click();
  await page.getByTestId('q-text').fill('Máš rád moře?');
  await page.getByLabel('Odpověď 1', { exact: true }).fill('Ano');
  await page.getByLabel('Odpověď 2', { exact: true }).fill('Ne');
  await page.getByTestId('save-quiz').click();
  await expect(page.getByText('Uloženo', { exact: true })).toBeVisible();

  // Přeřazení přes endpoint reorder zůstane „Uloženo“.
  await page.getByRole('button', { name: 'Posunout otázku 2 nahoru' }).click();
  await expect(page.getByText('Uloženo', { exact: true })).toBeVisible();

  // Nová hra z editoru.
  await page.getByTestId('editor-start').click();
  await page.getByTestId('create-game').click();
  await expect(page.getByTestId('game-code')).toBeVisible();
  await expect(page.getByTestId('action-start')).toBeDisabled();

  // Boti s rychlou reakcí, pak hra od lobby po stupně vítězů.
  await page.getByTestId('tab-bots').click();
  await page.getByTestId('bots-count').fill('5');
  await page.getByLabel('Odpoví nejdřív za (s)').fill('0');
  await page.getByLabel('Odpoví nejpozději za (s)').fill('0.5');
  await page.getByTestId('bots-add').click();
  await page.getByTestId('tab-players').click();
  await expect(page.getByTestId('player-row')).toHaveCount(5);

  await page.getByTestId('action-start').click();
  await expect(page.getByTestId('question')).toBeVisible();
  await expect(page.getByTestId('question')).toContainText('Voda vře při 100 °C.');
  await expect(page.getByTestId('question').locator('[data-correct]')).toHaveCount(1);
});

test('řízení hry: akce se řídí allowedActions a CSV jde stáhnout', async ({ page }) => {
  await login(page);
  const card = page.getByTestId('quiz-card').filter({ hasText: 'E2E kvíz Kapitána' }).first();
  await card.getByRole('button', { name: /Spustit hru/ }).click();
  await page.getByTestId('create-game').click();
  await page.getByTestId('tab-bots').click();
  await page.getByLabel('Odpoví nejdřív za (s)').fill('0');
  await page.getByLabel('Odpoví nejpozději za (s)').fill('0.3');
  await page.getByTestId('bots-add').click();
  await page.getByTestId('action-start').click();

  // Hru dojedeme klikáním na hlavní akci (Další) — po poslední otázce přijdou stupně vítězů. Úvod otázky trvá 5 s (introSec).
  for (let i = 0; i < 120; i++) {
    if (await page.getByTestId('results').isVisible()) break;
    const next = page.getByTestId('action-next');
    if (await next.isVisible()) await next.click({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(500);
  }
  await expect(page.getByTestId('results')).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-csv').click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);

  // Dokončit (stupně → tabulka → ocenění → konec) a vrátit se na přehled; hra je v seznamu mezi dokončenými.
  for (let i = 0; i < 5 && (await page.getByTestId('action-next').isVisible()); i++) {
    await page.getByTestId('action-next').click();
    await page.waitForTimeout(400);
  }
  await expect(page.getByTestId('action-next')).toHaveCount(0);
  await page.locator('.back-btn').click();
  await expect(page.getByText(/Dokončené hry/)).toBeVisible();
});

test('nová hra: předvolby Klasika / Standard / Párty a panel mechanik Základ / Zábava navíc', async ({ page, request }) => {
  await login(page);
  const card = page.getByTestId('quiz-card').first();
  await card.getByRole('button', { name: /Spustit hru/ }).click();
  // Výchozí je Standard: dělo + prkno zapnuté, zábava navíc zavřená.
  await expect(page.getByRole('radio', { name: 'Standard' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('newgame-extra')).not.toHaveAttribute('open', '');
  await page.getByRole('radio', { name: 'Párty' }).click();
  await expect(page.getByTestId('newgame-extra')).toHaveAttribute('open', '');
  await page.getByRole('radio', { name: 'Klasika' }).click();
  await expect(page.getByTestId('preset-desc')).toContainText('Jen kvíz');
  // Jeden přepínač navíc = vlastní výběr; pošle se jako config.
  await page.getByText('Dělové koule 💣').click();
  await expect(page.getByTestId('preset-desc')).toContainText('Vlastní');
  await page.getByTestId('create-game').click();
  await expect(page.getByTestId('game-code')).toBeVisible();
  const code = (await page.getByTestId('game-code').innerText()).replace(/\D/g, '');
  const game = (await (await request.get(`/api/v1/games/${code}`, { headers: { authorization: `Bearer ${E2E_ADMIN_TOKEN}` } })).json()) as { config: Record<string, unknown> };
  expect([game.config.sabotageEnabled, game.config.punishmentEnabled, game.config.casinoEnabled, game.config.teamMode]).toEqual([true, false, false, 'solo']);
  // Panel mechanik: posádky ani kolo štěstí se neukazují, dokud nejsou zapnuté.
  await expect(page.getByTestId('mechanics-panel')).toContainText('Základ');
  await expect(page.getByTestId('captain-teams')).toHaveCount(0);
});

test('mobil: sticky lišta s akcemi je dole a hlavní tlačítko je velké', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const card = page.getByTestId('quiz-card').first();
  await card.getByRole('button', { name: /Spustit hru/ }).click();
  await page.getByTestId('create-game').click();
  await page.getByTestId('tab-bots').click();
  await page.getByTestId('bots-add').click();
  const start = page.getByTestId('action-start');
  await expect(start).toBeEnabled();
  const box = await start.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(56);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(844 - 200);
});

test('QR kód: přehled nabídne založení hry a ukáže QR, lobby má velký QR a celoobrazovkový náhled', async ({ page }) => {
  await login(page);
  const quick = page.getByTestId('quick-start');
  if (await quick.isVisible()) await quick.click();
  const card = page.locator('[data-testid^="home-qr-"]').first();
  await expect(card).toBeVisible();
  const img = card.locator('img.qr-img');
  await expect(img).toBeVisible();
  const box = await img.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(240);

  await page.getByRole('button', { name: /^Otevřít/ }).first().click();
  const lobby = page.getByTestId('lobby-qr');
  await expect(lobby).toBeVisible();
  const big = await lobby.locator('img.qr-img').boundingBox();
  expect(big?.width ?? 0).toBeGreaterThanOrEqual(280);
  // QR (včetně kódu a tlačítek) je po založení hry vidět celý bez scrollu (1440×900).
  const frame = await lobby.boundingBox();
  expect((frame?.y ?? 0) + (frame?.height ?? 0)).toBeLessThanOrEqual(900);
  await page.getByTestId('qr-enlarge').click();
  await expect(page.getByTestId('qr-full')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('qr-full')).toBeHidden();
});
