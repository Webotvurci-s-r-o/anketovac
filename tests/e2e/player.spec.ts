// Hráč na mobilu: vstup přes odkaz z QR → profil → lobby → odpověď → výsledek → pořadí → konec. Reload hru nerozbije.
import { expect, test } from '@playwright/test';
import { act, adminState, api, createGame, waitForStatus } from './helpers.ts';

test('hráč projde vstup → odpověď → výsledek na mobilu', async ({ page, request }) => {
  const game = await createGame(request);

  // Vstup: odkaz z QR předvyplní kód → rovnou profil (náhodný) → jedno klepnutí na „Nastoupit na palubu“.
  await page.goto(`/?k=${game.code}`);
  await expect(page.getByTestId('profile-submit')).toBeVisible();
  await page.getByTestId('profile-name').fill('Plavčík Pepa');
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toHaveText('Jsi na palubě!');

  // Reload v lobby: token z localStorage vrátí hráče bez ptaní.
  await page.reload();
  await expect(page.getByTestId('lobby-title')).toBeVisible();

  // Kapitán (REST) spustí hru.
  await act(request, game.id, 'start');
  await waitForStatus(request, game.id, 'answering');
  const state = await adminState(request, game.id);
  const correct = state.adminQuestion?.correctIndexes[0] ?? 0;

  const answer = page.getByTestId(`answer-${correct}`);
  await expect(answer).toBeVisible();
  // Tlačítka odpovědí: přes celou šířku a aspoň 64 px vysoká, bez scrollování.
  const box = await answer.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(64);
  expect(box?.width ?? 0).toBeGreaterThan(330);
  const scrolls = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 1);
  expect(scrolls).toBe(false);

  await answer.click();
  await expect(page.getByTestId('answer-sent')).toBeVisible();

  // Jediný hráč odpověděl → server hned vyhodnotí.
  await waitForStatus(request, game.id, 'reveal');
  const result = page.getByTestId('result');
  await expect(result).toBeVisible();
  await expect(result).toHaveAttribute('data-result', 'correct');
  await expect(page.getByText('Správně!')).toBeVisible();
  await expect(page.getByTestId('result-streak')).toContainText('Série 1');
  await expect(page.getByTestId('bar-question')).toContainText('Otázka 1/2');

  // Pořadí po otázce.
  await act(request, game.id, 'next');
  await expect(page.getByTestId('standing')).toBeVisible();
  await expect(page.getByText('Vedeš celou flotilu!')).toBeVisible();

  // Druhá otázka: tentokrát špatně → Žlábek!
  await act(request, game.id, 'next');
  await waitForStatus(request, game.id, 'answering');
  const s2 = await adminState(request, game.id);
  const wrong = (s2.adminQuestion?.correctIndexes[0] ?? 0) === 0 ? 1 : 0;
  await page.getByTestId(`answer-${wrong}`).click();
  await waitForStatus(request, game.id, 'reveal');
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'wrong');
  await expect(page.getByText('Žlábek!')).toBeVisible();

  // Reload uprostřed hry: návrat do stejného stavu se stejným skóre.
  await page.reload();
  await expect(page.getByTestId('result')).toHaveAttribute('data-result', 'wrong');

  // Konec hry: stupně vítězů → výsledky.
  await act(request, game.id, 'next');
  await waitForStatus(request, game.id, 'podium');
  await act(request, game.id, 'next'); // stupně → celková tabulka
  await expect(page.getByTestId('final')).toBeVisible();
  await expect(page.getByTestId('voyage-stats')).toBeVisible();
  await expect(page.getByTestId('final')).toContainText('1.');
});

test('hráč na 320 px: profil s obsazeným jménem nabídne variantu', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const game = await createGame(request);
  await request.post('/api/v1/join', { data: { code: game.code, name: 'Kormorán' } });

  await page.goto('/');
  await page.getByTestId('code-input').fill(game.code);
  await page.getByTestId('code-submit').click();
  await page.getByTestId('profile-name').fill('Kormorán');
  await page.getByTestId('profile-submit').click();
  const suggestion = page.getByTestId('profile-suggestion');
  await expect(suggestion).toBeVisible();
  await suggestion.click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('vyhozený hráč uvidí „Kapitán tě vysadil na břeh“ hned i po reloadu', async ({ page, request }) => {
  const game = await createGame(request);
  await page.goto(`/?k=${game.code}`);
  await page.getByTestId('profile-name').fill('Vyhozený Venca');
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();

  const players = await api<{ players: Array<{ id: string; name: string }> }>(request, 'GET', `/games/${game.id}/players`);
  const me = players.players.find((p) => p.name === 'Vyhozený Venca');
  expect(me).toBeTruthy();
  await api(request, 'DELETE', `/games/${game.id}/players/${me?.id}`);

  // Událost `kicked` po socketu.
  await expect(page.getByTestId('kicked')).toBeVisible();
  await expect(page.getByText('Kapitán tě vysadil na břeh')).toBeVisible();

  // Z obrazovky se dá připojit do jiné hry (zpět na zadání kódu).
  await page.getByTestId('kicked-join-other').click();
  await expect(page.getByTestId('code-input')).toBeVisible();
});

test('vyhozený hráč po reloadu se starým tokenem: PLAYER_KICKED → obrazovka vysazení', async ({ page, request }) => {
  const game = await createGame(request);
  await page.goto(`/?k=${game.code}`);
  await page.getByTestId('profile-name').fill('Vyhozená Vlasta');
  await page.getByTestId('profile-submit').click();
  await expect(page.getByTestId('lobby-title')).toBeVisible();
  const session = await page.evaluate(() => localStorage.getItem('anketovac.session'));
  expect(session).not.toBeNull();

  const players = await api<{ players: Array<{ id: string; name: string }> }>(request, 'GET', `/games/${game.id}/players`);
  const me = players.players.find((p) => p.name === 'Vyhozená Vlasta');
  await api(request, 'DELETE', `/games/${game.id}/players/${me?.id}`);
  await expect(page.getByTestId('kicked')).toBeVisible();

  // Nové načtení se zachovanou (vrácenou) session: server odpoví 401 PLAYER_KICKED.
  await page.evaluate((v) => localStorage.setItem('anketovac.session', v as string), session);
  await page.reload();
  await expect(page.getByTestId('kicked')).toBeVisible();
});
