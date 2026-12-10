// Plátno 1920×1080 projde všechny stavy hry. Hru řídí REST (jako agent), odpovídají boti.
import { expect, test } from '@playwright/test';
import { E2E_ADMIN_TOKEN } from '../../playwright.config.ts';
import { E2E_QUIZ, act, api, createGame, waitForStatus } from './helpers.ts';

test('plátno projde lobby → intro → answering → reveal → scoreboard → podium → finished', async ({ page, request }) => {
  const game = await createGame(request);
  const stage = page.getByTestId('screen-stage');

  await page.goto(`/screen/${game.id}`);
  await expect(stage).toHaveAttribute('data-status', 'lobby');
  await expect(page.getByTestId('screen-code')).toContainText(game.code.slice(0, 3));
  await expect(page.getByRole('heading', { name: 'Všichni na palubě?' })).toBeVisible();
  await expect(page.locator('.scr-qr-svg svg')).toBeVisible();

  // Boti přibývají v lobby.
  await api(request, 'POST', `/games/${game.id}/bots`, { count: 6, accuracy: 0.8, reactionMinMs: 200, reactionMaxMs: 900 });
  await expect(page.locator('.scr-crew-chip')).toHaveCount(6);

  // Otázka 1.
  await act(request, game.id, 'start');
  await expect(stage).toHaveAttribute('data-status', 'question_intro');
  await expect(stage).toHaveAttribute('data-status', 'answering');
  await expect(page.getByTestId('screen-question')).toHaveText('Kterým směrem je příď?');
  await expect(page.getByTestId('countdown')).toBeVisible();
  await expect(page.getByTestId('answered-counter')).toBeVisible();
  const size = await page.getByTestId('screen-question').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(56);

  // Boti odpoví všichni → reveal.
  await waitForStatus(request, game.id, 'reveal');
  await expect(stage).toHaveAttribute('data-status', 'reveal');
  await expect(page.getByTestId('screen-reveal')).toBeVisible();
  await expect(page.locator('.scr-col[data-correct]')).toContainText('Vpředu');
  await expect(page.getByText('Příď je vpředu, záď vzadu.')).toBeVisible();

  // Regata.
  await act(request, game.id, 'next');
  await expect(stage).toHaveAttribute('data-status', 'scoreboard');
  await expect(page.getByTestId('screen-scoreboard')).toBeVisible();
  await expect(page.locator('.scr-lane')).toHaveCount(5);

  // Hlášení z můstku.
  await api(request, 'POST', `/games/${game.id}/announce`, { text: 'Posádka drží kurz!', target: 'screen', style: 'hype', durationSec: 5 });
  await expect(page.getByTestId('announcement')).toContainText('Posádka drží kurz!');

  // Otázka 2 přeskočená adminem (skip) + pauza.
  await act(request, game.id, 'next');
  await waitForStatus(request, game.id, 'answering');
  await act(request, game.id, 'pause');
  await expect(page.getByTestId('screen-paused')).toBeVisible();
  await act(request, game.id, 'resume');
  await expect(page.getByTestId('screen-paused')).toHaveCount(0);
  const st = await api<{ status: string }>(request, 'GET', `/games/${game.id}`);
  if (st.status === 'answering') await act(request, game.id, 'skip');
  await waitForStatus(request, game.id, 'reveal');
  await expect(stage).toHaveAttribute('data-status', 'reveal');

  // Po poslední otázce rovnou stupně vítězů (finalSkipScoreboard), pak celková tabulka a ocenění posádky.
  await act(request, game.id, 'next');
  await expect(stage).toHaveAttribute('data-status', 'podium');
  await expect(page.getByTestId('screen-podium')).toBeVisible();
  await act(request, game.id, 'next');
  await expect(page.getByTestId('screen-final')).toBeVisible();
  await act(request, game.id, 'next');
  await expect(stage).toHaveAttribute('data-status', 'podium');
  await expect(page.getByTestId('screen-awards')).toBeVisible();
  await expect(page.getByTestId('screen-award').first()).toBeVisible({ timeout: 10_000 });

  await act(request, game.id, 'next');
  await expect(stage).toHaveAttribute('data-status', 'finished');
  await expect(page.getByTestId('screen-final')).toBeVisible();

  // Reload plátna: vrátí se do aktuálního stavu.
  await page.reload();
  await expect(stage).toHaveAttribute('data-status', 'finished');
});

test('plátno s admin tokenem: mezerník spustí a posune hru, P pauzne', async ({ page, request }) => {
  const game = await createGame(request);
  await api(request, 'POST', `/games/${game.id}/bots`, { count: 3, accuracy: 1, reactionMinMs: 100, reactionMaxMs: 300 });
  await page.goto(`/screen/${game.id}#token=${E2E_ADMIN_TOKEN}`);
  const stage = page.getByTestId('screen-stage');
  await expect(stage).toHaveAttribute('data-status', 'lobby');
  await page.keyboard.press('Space');
  await expect(stage).toHaveAttribute('data-status', 'rules');
  await expect(page.getByTestId('screen-rules')).toBeVisible();
  await expect(page.getByTestId('screen-skip-hint')).toContainText('Přeskočit pravidla');
  await page.keyboard.press('s');
  await expect(stage).toHaveAttribute('data-status', /question_intro|answering|reveal/);
  await waitForStatus(request, game.id, 'reveal');
  await expect(stage).toHaveAttribute('data-status', 'reveal');
  await page.keyboard.press('Space');
  await expect(stage).toHaveAttribute('data-status', 'scoreboard');
  await page.keyboard.press('p');
  await expect(page.getByTestId('screen-paused')).toBeVisible();
  await page.keyboard.press('p');
  await expect(page.getByTestId('screen-paused')).toHaveCount(0);
});

test('plátno: podržený mezerník (opakované keydown) posune hru jen o jednu fázi', async ({ page, request }) => {
  const game = await createGame(request, { introSec: 5, rulesEnabled: false });
  // Člověk bez odpovědi, ať se otázka sama neuzavře.
  await request.post('/api/v1/join', { data: { code: game.code, name: 'Spící námořník' } });
  await page.goto(`/screen/${game.id}#token=${E2E_ADMIN_TOKEN}`);
  const stage = page.getByTestId('screen-stage');
  await expect(stage).toHaveAttribute('data-status', 'lobby');

  await page.keyboard.down('Space');
  for (let i = 0; i < 8; i++) {
    await page.keyboard.down('Space'); // další keydown s e.repeat = true
    await page.waitForTimeout(80);
  }
  await page.keyboard.up('Space');

  await expect(stage).toHaveAttribute('data-status', 'question_intro');
  await page.waitForTimeout(700);
  await expect(stage).toHaveAttribute('data-status', 'question_intro');
});

test('hra z jedné obrazovky: spouštěč → Enter založí hru → Enter provede start, odpovídání, reveal a další otázku', async ({ page, request }) => {
  await api(request, 'POST', '/quizzes', E2E_QUIZ);
  await page.goto(`/screen#token=${E2E_ADMIN_TOKEN}`);
  await expect(page.getByTestId('screen-launcher')).toBeVisible();
  const quizItem = page.getByTestId('launcher-quiz').filter({ hasText: E2E_QUIZ.title }).first();
  await expect(quizItem).toBeVisible();
  await expect(page.getByTestId('launcher-quiz').first()).toHaveAttribute('aria-selected', 'true');
  await quizItem.hover();
  await expect(quizItem).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');

  // Hra vznikla, plátno je v lobby a token zůstal v hashi.
  const stage = page.getByTestId('screen-stage');
  await page.waitForURL(/\/screen\/[^/#]+#token=/);
  await expect(stage).toHaveAttribute('data-status', 'lobby');
  const gameId = /\/screen\/([^/#]+)/.exec(page.url())?.[1] ?? '';
  const hint = page.getByTestId('screen-hint');
  await expect(hint).toContainText('Čekám na hráče');

  // Hráč se připojí přes API → Enter spustí hru.
  const game = await api<{ code: string }>(request, 'GET', `/games/${gameId}`);
  await request.post('/api/v1/join', { data: { code: game.code, name: 'Jarmila' } });
  await expect(hint).toContainText('Pravidla plavby');
  await page.keyboard.press('Enter');
  await expect(stage).toHaveAttribute('data-status', 'rules');
  await expect(page.getByTestId('screen-rules')).toBeVisible();
  await expect(hint).toContainText('Další pravidlo');
  // Proklikání všech karet: poslední Enter na kartě „Vyplouváme!“ spustí hru.
  for (let i = 0; i < 8; i++) {
    const status = await stage.getAttribute('data-status');
    if (status !== 'rules') break;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
  }
  await expect(stage).toHaveAttribute('data-status', /question_intro|answering/);
  await expect(stage).toHaveAttribute('data-status', 'answering');
  await expect(hint).toContainText('Ukončit odpovídání');

  // Enter ukončí odpovídání → reveal → regata → další otázka.
  await page.keyboard.press('Enter');
  await expect(stage).toHaveAttribute('data-status', 'reveal');
  await expect(hint).toContainText('Výsledky');
  await page.keyboard.press('Enter');
  await expect(stage).toHaveAttribute('data-status', 'scoreboard');
  await expect(hint).toContainText('Další otázka');
  await page.keyboard.press('ArrowRight');
  await expect(stage).toHaveAttribute('data-status', 'question_intro');
});
