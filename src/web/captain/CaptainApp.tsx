// Kapitán (moderátor): přihlášení admin tokenem, správa kvízů a editor, spuštění a řízení hry.
// UI je jen klient nad REST /api/v1 a Socket.IO (role `captain`) — nic, co by neuměl agent.
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { KEYS, load, save, tokenFromHash } from '../lib/storage.ts';
import { Button, Kocabka, Logo, Waves } from '../components/brand.tsx';
import { CaptainProvider, useCaptain } from './ui.tsx';
import { GameControl } from './GameControl.tsx';
import { Home } from './Home.tsx';
import { NewGame } from './NewGame.tsx';
import { QuizEditor } from './QuizEditor.tsx';
import './captain.css';
import { appTitle } from '../lib/branding.ts';

export type View = { name: 'home' } | { name: 'editor'; quizId: string | null } | { name: 'newgame'; quizId: string } | { name: 'game'; gameId: string };

type Phase = { kind: 'checking' } | { kind: 'login'; message?: string } | { kind: 'offline'; message: string } | { kind: 'ready'; token: string };

export function CaptainApp() {
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = `Kapitán · ${appTitle}`;
  }, []);

  const verify = useCallback(async (candidate: string, fromUrl: boolean): Promise<void> => {
    setPhase({ kind: 'checking' });
    try {
      await api('/info', { token: candidate });
      save(KEYS.adminToken, candidate);
      setPhase({ kind: 'ready', token: candidate });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        save(KEYS.adminToken, null);
        setPhase({
          kind: 'login',
          message: fromUrl ? 'Token z odkazu server nezná. Zkontroluj, jestli je odkaz celý, nebo token zadej ručně.' : 'Uložený token už neplatí. Zadej nový.',
        });
      } else if (err instanceof ApiError && err.status === 0) {
        setPhase({ kind: 'offline', message: err.message });
      } else {
        setPhase({ kind: 'offline', message: err instanceof Error ? err.message : 'Server neodpovídá.' });
      }
    }
  }, []);

  useEffect(() => {
    const fromHash = tokenFromHash(true);
    const stored = load<string>(KEYS.adminToken);
    const candidate = fromHash ?? stored;
    if (candidate) void verify(candidate, fromHash !== null);
    else setPhase({ kind: 'login' });
  }, [verify, attempt]);

  // Token vložený do adresy za běhu (změna #hash bez reloadu) se zpracuje taky.
  useEffect(() => {
    const onHash = (): void => {
      const t = tokenFromHash(true);
      if (t) void verify(t, true);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [verify]);

  const logout = useCallback(() => {
    save(KEYS.adminToken, null);
    save(KEYS.captainGame, null);
    setPhase({ kind: 'login' });
  }, []);

  if (phase.kind === 'checking') {
    return (
      <div className="cap-center" aria-busy="true">
        <Kocabka className="cap-boat" />
        <p className="muted">Zvedám kotvu…</p>
      </div>
    );
  }
  if (phase.kind === 'offline') {
    return (
      <div className="cap-center">
        <Kocabka className="cap-boat" />
        <h1>Bez spojení</h1>
        <p className="muted">{phase.message}</p>
        <Button onClick={() => setAttempt((a) => a + 1)}>Zkusit znovu</Button>
      </div>
    );
  }
  if (phase.kind === 'login') {
    return <Login message={phase.message} onSubmit={(t) => void verify(t, false)} />;
  }
  return (
    <CaptainProvider token={phase.token} onLogout={logout}>
      <Shell />
    </CaptainProvider>
  );
}

function Login({ message, onSubmit }: { message?: string | undefined; onSubmit: (token: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <main className="cap-center cap-login">
      <Logo className="cap-login-logo" />
      <h1>Kapitánský můstek</h1>
      <p className="muted">Tady se řídí celá hra. Pro vstup potřebuješ admin token. Najdeš ho v konzoli serveru při startu, nebo v souboru <code>.env</code> (<code>ADMIN_TOKEN</code>).</p>
      <form
        className="cap-login-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSubmit(value.trim());
        }}
      >
        <label className="field">
          <span>Admin token</span>
          <input className="input" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={message ? true : undefined} aria-describedby={message ? 'login-error' : undefined} data-testid="token-input" />
        </label>
        {message && (
          <p id="login-error" className="field-error" role="alert">
            {message}
          </p>
        )}
        <Button type="submit" disabled={!value.trim()} testId="token-submit">
          Na palubu
        </Button>
      </form>
      <Waves className="cap-login-waves" scale={0.6} color="var(--line)" />
    </main>
  );
}

function Shell() {
  const { call, logout } = useCaptain();
  const [view, setView] = useState<View>({ name: 'home' });
  const [booted, setBooted] = useState(false);

  // Návrat do rozehrané hry po reloadu.
  useEffect(() => {
    const saved = load<string>(KEYS.captainGame);
    if (!saved) {
      setBooted(true);
      return;
    }
    call<{ status: string }>(`/games/${encodeURIComponent(saved)}`)
      .then((g) => {
        if (g.status !== 'finished') setView({ name: 'game', gameId: saved });
        else save(KEYS.captainGame, null);
      })
      .catch(() => save(KEYS.captainGame, null))
      .finally(() => setBooted(true));
  }, [call]);

  const go = useCallback((v: View) => {
    if (v.name === 'game') save(KEYS.captainGame, v.gameId);
    else save(KEYS.captainGame, null);
    window.scrollTo(0, 0);
    setView(v);
  }, []);

  if (!booted) {
    return (
      <div className="cap-center" aria-busy="true">
        <Kocabka className="cap-boat" />
      </div>
    );
  }

  return (
    <div className="cap">
      <a
        className="skip-link"
        href="#cap-main"
        onClick={(e) => {
          // Hash v adrese by spustil zpracování tokenu z #hash; fokus přesuneme ručně.
          e.preventDefault();
          document.getElementById('cap-main')?.focus();
        }}
      >
        Přeskočit na obsah
      </a>
      <header className="cap-top">
        <nav className="cap-nav" aria-label="Hlavní navigace">
          <button type="button" className="cap-brand" onClick={() => go({ name: 'home' })} aria-label="Kapitánský můstek, přehled">
            <Logo className="cap-brand-logo" />
            <span className="cap-brand-title">Kapitán</span>
          </button>
          <button type="button" className="cap-logout" onClick={logout}>
            Odhlásit
          </button>
        </nav>
      </header>
      <Waves className="cap-waves" scale={0.4} color="var(--line)" speed={40} />
      <div className="cap-body" id="cap-main" tabIndex={-1}>
        {view.name === 'home' && <Home go={go} />}
        {view.name === 'editor' && <QuizEditor key={view.quizId ?? 'new'} quizId={view.quizId} go={go} />}
        {view.name === 'newgame' && <NewGame quizId={view.quizId} go={go} />}
        {view.name === 'game' && <GameControl key={view.gameId} gameId={view.gameId} go={go} />}
      </div>
    </div>
  );
}
