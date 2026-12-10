// Správná odpověď nesmí ke klientům (hráč, plátno) dorazit dřív než ve stavu `reveal` — ani přes REST, ani přes socket.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ORDER_ITEMS, act, adminState, api, createGame, createOrderGame, waitForStatus } from './helpers.ts';

/** Zachytí všechny příchozí zprávy stránky: HTTP odpovědi /api a /socket.io (polling) i websocket rámce. */
function capture(page: Page): string[] {
  const messages: string[] = [];
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => messages.push(typeof f.payload === 'string' ? f.payload : f.payload.toString('utf8')));
  });
  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/') && !url.includes('/socket.io/')) return;
    try {
      messages.push(await res.text());
    } catch {
      /* tělo není k dispozici (redirect apod.) */
    }
  });
  return messages;
}

/** Zprávy před první, která už nese stav `reveal`. */
function beforeReveal(messages: string[]): string[] {
  const idx = messages.findIndex((m) => m.includes('"status":"reveal"'));
  return idx === -1 ? messages : messages.slice(0, idx);
}

const LEAKS = ['correctIndexes', '"correct"', 'adminQuestion', 'Příď je vpředu'];

test('síťová komunikace hráče a plátna před reveal neobsahuje správnou odpověď', async ({ browser, request }) => {
  const game = await createGame(request);

  const screenCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const screen = await screenCtx.newPage();
  const screenMessages = capture(screen);
  await screen.goto(`/screen/${game.id}`);
  await expect(screen.getByTestId('screen-stage')).toHaveAttribute('data-status', 'lobby');

  const playerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const player = await playerCtx.newPage();
  const playerMessages = capture(player);
  await player.goto(`/?k=${game.code}`);
  await player.getByTestId('profile-submit').click();
  await expect(player.getByTestId('lobby-title')).toBeVisible();

  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');
  await expect(player.getByTestId('answer-1')).toBeVisible();
  await expect(screen.getByTestId('screen-stage')).toHaveAttribute('data-status', 'answering');
  // Hráč obnoví stránku uprostřed otázky (GET /me, nový socket) — ani to nesmí nic prozradit.
  await player.reload();
  await expect(player.getByTestId('answer-1')).toBeVisible();
  const correct = (await adminState(request, game.id)).adminQuestion?.correctIndexes[0] ?? 1;
  await player.getByTestId(`answer-${correct}`).click();

  await waitForStatus(request, game.id, 'reveal');
  await expect(player.getByTestId('result')).toBeVisible();
  await expect(screen.getByTestId('screen-reveal')).toBeVisible();

  for (const [who, messages] of [
    ['hráč', playerMessages],
    ['plátno', screenMessages],
  ] as const) {
    const early = beforeReveal(messages);
    expect(early.length, `${who}: žádné zprávy před reveal`).toBeGreaterThan(0);
    // Otázka už v answering dorazila (jinak by test nic neověřil).
    expect(early.some((m) => m.includes('Kterým směrem je příď?')), `${who}: otázka dorazila`).toBe(true);
    for (const leak of LEAKS) {
      const hit = early.find((m) => m.includes(leak));
      expect(hit, `${who}: před reveal se objevilo „${leak}“`).toBeUndefined();
    }
    // A po reveal správná odpověď opravdu dorazí (test by jinak nic nehlídal).
    expect(messages.some((m) => m.includes('correctIndexes')), `${who}: reveal nese správnou odpověď`).toBe(true);
  }

  await screenCtx.close();
  await playerCtx.close();
});

/** Pořadí, v jakém se texty položek objevují ve zprávě (jen pokud jsou tam všechny). */
function textOrder(message: string, texts: readonly string[]): string[] | null {
  const pos = texts.map((t) => message.indexOf(t));
  if (pos.some((p) => p < 0)) return null;
  return [...texts].sort((a, b) => message.indexOf(a) - message.indexOf(b));
}

test('order otázka: správné pořadí nedorazí před reveal (položky jen zamíchané)', async ({ browser, request }) => {
  const game = await createOrderGame(request);

  const screenCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const screen = await screenCtx.newPage();
  const screenMessages = capture(screen);
  await screen.goto(`/screen/${game.id}`);
  await expect(screen.getByTestId('screen-stage')).toHaveAttribute('data-status', 'lobby');

  const playerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const player = await playerCtx.newPage();
  const playerMessages = capture(player);
  await player.goto(`/?k=${game.code}`);
  await player.getByTestId('profile-submit').click();
  await expect(player.getByTestId('lobby-title')).toBeVisible();

  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');
  await expect(player.getByTestId('order-answer')).toBeVisible();
  await expect(screen.getByTestId('screen-order')).toBeVisible();
  await player.reload();
  await expect(player.getByTestId('order-answer')).toBeVisible();
  const correct = (await api<{ adminQuestion: { correctOrder: number[] } }>(request, 'GET', `/games/${game.id}`)).adminQuestion.correctOrder;
  for (const idx of correct.slice(0, 3)) await player.getByTestId(`order-item-${idx}`).tap();
  await player.getByTestId('order-submit').tap();

  await waitForStatus(request, game.id, 'reveal');
  await expect(player.getByTestId('result')).toBeVisible();
  await expect(screen.getByTestId('screen-order-reveal')).toBeVisible();

  for (const [who, messages] of [
    ['hráč', playerMessages],
    ['plátno', screenMessages],
  ] as const) {
    const early = beforeReveal(messages);
    const withItems = early.filter((m) => textOrder(m, ORDER_ITEMS) !== null);
    expect(withItems.length, `${who}: položky dorazily před reveal`).toBeGreaterThan(0);
    for (const m of withItems) expect(textOrder(m, ORDER_ITEMS), `${who}: položky před reveal ve správném pořadí`).not.toEqual(ORDER_ITEMS);
    for (const leak of ['correctOrder', 'orderStats', '"items"', 'adminQuestion', 'Gíza, Koloseum']) {
      expect(early.find((m) => m.includes(leak)), `${who}: před reveal se objevilo „${leak}“`).toBeUndefined();
    }
    expect(messages.some((m) => m.includes('correctOrder')), `${who}: reveal nese správné pořadí`).toBe(true);
  }

  await screenCtx.close();
  await playerCtx.close();
});
