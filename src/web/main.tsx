// Vstup SPA: jednoduchý router podle cesty. / a /play = hráč, /screen/:gameId = plátno, /captain = Kapitán.
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';

const PlayerApp = lazy(() => import('./player/PlayerApp.tsx').then((m) => ({ default: m.PlayerApp })));
const ScreenApp = lazy(() => import('./screen/ScreenApp.tsx').then((m) => ({ default: m.ScreenApp })));
const LauncherApp = lazy(() => import('./screen/Launcher.tsx').then((m) => ({ default: m.Launcher })));
const CaptainApp = lazy(() => import('./captain/CaptainApp.tsx').then((m) => ({ default: m.CaptainApp })));

function Router() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const screen = /^\/screen\/([^/]+)$/.exec(path);
  if (path === '/screen') return <LauncherApp />;
  if (screen) return <ScreenApp gameId={decodeURIComponent(screen[1] as string)} />;
  if (path === '/captain' || path.startsWith('/captain/')) return <CaptainApp />;
  return <PlayerApp />;
}

function Loading() {
  return <div style={{ minHeight: '100dvh', background: 'var(--oxford-blue)' }} aria-busy="true" />;
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <Suspense fallback={<Loading />}>
        <Router />
      </Suspense>
    </StrictMode>,
  );
}
