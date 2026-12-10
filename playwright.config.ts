// E2E (Playwright): vlastní server na samostatném portu s čerstvou databází a pevným admin tokenem.
// `npm run test:e2e` nejdřív postaví frontend (vite build), pak spustí server, který ho servíruje.
import { defineConfig, devices } from '@playwright/test';

export const E2E_PORT = Number(process.env.E2E_PORT) || 3217;
export const E2E_ADMIN_TOKEN = 'e2e-admin-token-anketovac';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mobile', testMatch: /(player|rejoin|order)\.spec\.ts/, use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
    { name: 'captain', testMatch: /captain\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'screen', testMatch: /(screen|secrecy)\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
  ],
  webServer: {
    command: 'npm run build && node src/server/index.ts',
    url: `http://localhost:${E2E_PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(E2E_PORT),
      ADMIN_TOKEN: E2E_ADMIN_TOKEN,
      PUBLIC_URL: `http://localhost:${E2E_PORT}`,
      DB_PATH: `test-results/e2e-${Date.now()}.db`,
      LOG_LEVEL: 'error',
      // E2E hraje hráče z localhostu: bez toho by zasáhl limit joinů a strop hráčů na IP.
      RATE_LIMIT_ALLOW_LOOPBACK: '1',
      // Testy nesmí otevírat veřejný Cloudflare tunel.
      TUNNEL: 'off',
    },
  },
});
