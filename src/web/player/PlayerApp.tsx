// Hráč (mobil): kód hry → profil → hra. Token a profil v localStorage, po reloadu automatický návrat do hry.
// Návrat bez tokenu (jiný prohlížeč, in-app prohlížeč fotoaparátu, smazaná data): stejné jméno → „Vrátit se jako …“,
// nebo odkaz od Kapitána `/?k=<kód>&r=<ticket>` (rozhodnutí „Znovupřipojení“).
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { PlayerGameState } from '../../shared/types.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { KEYS, load, save } from '../lib/storage.ts';
import { Avatar } from '../components/avatar.tsx';
import { Button, Kocabka, Logo, Waves } from '../components/brand.tsx';
import { ProfileEditor, randomDraft } from './ProfileEditor.tsx';
import type { ProfileDraft } from './ProfileEditor.tsx';
import { PlayerGame } from './PlayerGame.tsx';
import './player.css';

export interface Session {
  token: string;
  gameId: string;
  code: string;
}

interface JoinResponse {
  token: string;
  player: { id: string; name: string; emoji: string; color: string };
  game: PlayerGameState;
  rejoined: boolean;
}

type Step =
  | { kind: 'boot' }
  | { kind: 'kicked' }
  | { kind: 'code'; notice?: string }
  | { kind: 'profile'; code: string; notice?: string }
  | { kind: 'game'; session: Session };

function codeFromUrl(): string | null {
  const k = new URLSearchParams(window.location.search).get('k');
  return k && /^\d{6}$/.test(k.trim()) ? k.trim() : null;
}

/** Ticket z odkazu pro návrat od Kapitána (`?r=…`). */
function ticketFromUrl(): string | null {
  const r = new URLSearchParams(window.location.search).get('r');
  return r && /^[\w-]{4,64}$/.test(r.trim()) ? r.trim() : null;
}

function rememberJoin(res: JoinResponse): Session {
  save(KEYS.profile, { name: res.player.name, emoji: res.player.emoji, color: res.player.color });
  const session = { token: res.token, gameId: res.game.id, code: res.game.code };
  save(KEYS.session, session);
  return session;
}

function cleanUrl(): void {
  try {
    window.history.replaceState(null, '', '/play');
  } catch {
    /* nevadí */
  }
}

export function PlayerApp() {
  const [step, setStep] = useState<Step>({ kind: 'boot' });

  // Start: platný token → rovnou do hry; jinak kód (z QR předvyplněný → rovnou profil).
  useEffect(() => {
    const urlCode = codeFromUrl();
    const ticket = ticketFromUrl();
    const session = load<Session>(KEYS.session);
    let cancelled = false;
    void (async () => {
      // Odkaz pro návrat od Kapitána má přednost (výslovně „tohle jsi ty“).
      if (urlCode && ticket) {
        try {
          const res = await api<JoinResponse>('/join', { method: 'POST', body: { code: urlCode, rejoinTicket: ticket } });
          if (cancelled) return;
          const s = rememberJoin(res);
          cleanUrl();
          setStep({ kind: 'game', session: s });
          return;
        } catch (err) {
          if (cancelled) return;
          cleanUrl();
          // Starý token mohl zůstat platný (odkaz otevřený podruhé ve stejném prohlížeči) → zkusí se níž.
          if (!session?.token || session.code !== urlCode) {
            setStep({ kind: 'profile', code: urlCode, notice: errorMessage(err) });
            return;
          }
        }
      }
      if (session?.token) {
        try {
          const me = await api<{ game: PlayerGameState }>('/me', { token: session.token });
          if (cancelled) return;
          // Znovu naskenovaný QR téže hry (nebo adresa bez kódu) → rovnou zpět do hry, bez formuláře.
          if (!urlCode || urlCode === me.game.code) {
            cleanUrl();
            setStep({ kind: 'game', session: { ...session, gameId: me.game.id, code: me.game.code } });
            return;
          }
        } catch (err) {
          if (cancelled) return;
          if (err instanceof ApiError && err.code === 'PLAYER_KICKED') {
            save(KEYS.session, null);
            setStep({ kind: 'kicked' });
            return;
          }
          if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
            save(KEYS.session, null);
            if (err.status === 401 && session.code && (!urlCode || urlCode === session.code)) {
              setStep({ kind: 'profile', code: session.code, notice: lostNotice(err.code) });
              return;
            }
          } else if (!urlCode || urlCode === session.code) {
            // Server nedostupný (restart, výpadek Wi-Fi): zkusíme socket, ten se sám připojí, až server naběhne.
            cleanUrl();
            setStep({ kind: 'game', session });
            return;
          }
        }
      }
      if (cancelled) return;
      setStep(urlCode ? { kind: 'profile', code: urlCode } : { kind: 'code' });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const leave = (notice?: string): void => {
    save(KEYS.session, null);
    setStep({ kind: 'code', ...(notice ? { notice } : {}) });
  };

  const kicked = (): void => {
    save(KEYS.session, null);
    setStep({ kind: 'kicked' });
  };

  /** Token přestal platit (návrat na jiném zařízení…) → přihlášení do téže hry, kde jde „Vrátit se jako …“. */
  const lost = (code: string, notice: string): void => {
    save(KEYS.session, null);
    setStep({ kind: 'profile', code, notice });
  };

  return (
    <div className="pl">
      {step.kind === 'kicked' && <KickedScreen onJoinOther={() => leave()} />}
      {step.kind === 'boot' && <div className="pl-boot" aria-busy="true" />}
      {step.kind === 'code' && <CodeStep notice={step.notice} onCode={(code) => setStep({ kind: 'profile', code })} />}
      {step.kind === 'profile' && (
        <JoinStep
          key={step.code}
          code={step.code}
          notice={step.notice}
          onBack={() => setStep({ kind: 'code' })}
          onJoined={(session) => {
            cleanUrl();
            setStep({ kind: 'game', session });
          }}
        />
      )}
      {step.kind === 'game' && (
        <PlayerGame session={step.session} onLeave={leave} onKicked={kicked} onLost={(notice) => lost(step.session.code, notice)} />
      )}
    </div>
  );
}

function KickedScreen({ onJoinOther }: { onJoinOther: () => void }) {
  return (
    <main className="pl-kicked" data-testid="kicked">
      <Kocabka className="pl-boat-bob" />
      <h1>Kapitán tě vysadil na břeh</h1>
      <p className="muted">Z téhle hry jsi vypadl. Můžeš se připojit do jiné hry, nebo se zeptat Kapitána, co se stalo.</p>
      <Button onClick={onJoinOther} block testId="kicked-join-other">
        Připojit se do jiné hry
      </Button>
      <Waves scale={0.5} color="var(--line)" className="pl-kicked-waves" />
    </main>
  );
}

function CodeStep({ notice, onCode }: { notice?: string | undefined; onCode: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      setError('Kód hry má 6 číslic — najdeš ho na plátně.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Ověření, že hra existuje (veřejný stav hry podle kódu).
      const game = await api<{ status: string }>(`/games/${clean}`);
      if (game.status === 'finished') setError('Tahle hra už doplula do přístavu. Zeptej se na nový kód.');
      else onCode(clean);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? 'Hra s tímhle kódem neexistuje. Zkontroluj číslice na plátně.' : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="pl-entry">
      <header className="pl-entry-head">
        <Logo className="pl-logo" />
      </header>
      <section className="pl-entry-hero">
        <Kocabka className="pl-entry-boat" />
        <Waves scale={0.42} color="var(--aquamarine)" />
      </section>
      <form className="pl-entry-form" onSubmit={submit}>
        <h1>Nastup na palubu</h1>
        {notice && <p className="pl-notice" role="status">{notice}</p>}
        <label className="field">
          <span>Kód hry z plátna</span>
          <input
            className="input pl-code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={7}
            placeholder="000000"
            value={code}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
            data-testid="code-input"
          />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" block disabled={busy} testId="code-submit">
          {busy ? 'Hledám loď…' : 'Pokračovat'}
        </Button>
      </form>
    </main>
  );
}

interface ReclaimOffer {
  name: string;
  emoji: string;
  color: string;
  available: boolean;
  /** Smí se vrátit jen podle jména? (false = server to nepovoluje, jen odkaz od Kapitána) */
  byName?: boolean;
}

function JoinStep({ code, notice, onJoined, onBack }: { code: string; notice?: string | undefined; onJoined: (s: Session) => void; onBack: () => void }) {
  const [initial] = useState<ProfileDraft>(() => load<ProfileDraft>(KEYS.profile) ?? randomDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [reclaim, setReclaim] = useState<ReclaimOffer | null>(null);
  const [reclaimError, setReclaimError] = useState<string | null>(null);
  const [reclaimSuggestion, setReclaimSuggestion] = useState<string | null>(null);

  const join = async (p: ProfileDraft): Promise<void> => {
    setBusy(true);
    setError(null);
    setSuggestion(null);
    setReclaim(null);
    setReclaimError(null);
    try {
      const res = await api<JoinResponse>('/join', { method: 'POST', body: { code, name: p.name, emoji: p.emoji, color: p.color } });
      onJoined(rememberJoin(res));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NAME_TAKEN') {
        const offer = err.data.reclaim as ReclaimOffer | undefined;
        const sug = typeof err.data.suggestion === 'string' ? err.data.suggestion : null;
        if (offer && typeof offer.name === 'string') {
          setReclaim(offer);
          setSuggestion(null);
          setReclaimSuggestion(sug);
        } else {
          setError('Tohle jméno už na palubě někdo má.');
          setSuggestion(sug);
        }
      } else if (err instanceof ApiError && err.code === 'GAME_LOCKED') {
        setError('Kapitán zvedl kotvu — hra je zamčená a nové hráče nepouští. Zeptej se Kapitána, ať hru odemkne, a zkus to znovu.');
      } else if (err instanceof ApiError && err.code === 'GAME_NOT_FOUND') {
        setError('Hra s tímhle kódem neexistuje.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const reclaimJoin = async (offer: ReclaimOffer): Promise<void> => {
    setBusy(true);
    setReclaimError(null);
    try {
      const res = await api<JoinResponse>('/join', { method: 'POST', body: { code, name: offer.name, reclaim: true } });
      onJoined(rememberJoin(res));
    } catch (err) {
      setReclaimError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="pl-join">
      <ProfileEditor
        initial={initial}
        submitLabel="Nastoupit na palubu"
        busy={busy}
        error={error}
        suggestion={suggestion}
        onSubmit={(p) => void join(p)}
        extra={
          reclaim && (
            <div className="pl-reclaim" role="alert" data-testid="reclaim">
              <div className="pl-reclaim-who">
                <Avatar emoji={reclaim.emoji} color={reclaim.color} size={48} />
                <p>
                  <strong>{reclaim.name}</strong> už na palubě je.{' '}
                  {reclaim.byName === false ? 'Jsi to ty? Požádej Kapitána o odkaz pro návrat — vrátíš se ke svým bodům.' : 'Jsi to ty? Vrať se ke svým bodům.'}
                </p>
              </div>
              {reclaim.byName === false ? (
                <p className="muted pl-reclaim-hint" data-testid="reclaim-ask-captain">
                  Kapitán u tvého jména v seznamu hráčů klikne na 🔗 a ukáže ti QR kód. Návrat jen podle jména je tady kvůli bezpečnosti vypnutý.
                </p>
              ) : (
                <Button onClick={() => void reclaimJoin(reclaim)} disabled={busy} block testId="reclaim-submit">
                  Vrátit se jako {reclaim.name}
                </Button>
              )}
              {reclaimError ? (
                <p className="error-text" data-testid="reclaim-error">
                  {reclaimError}
                </p>
              ) : (
                !reclaim.available &&
                reclaim.byName !== false && (
                  <p className="muted pl-reclaim-hint">
                    {reclaim.name} se ještě tváří jako připojený. Hraješ na jiném zařízení? Zavři ho tam, nebo požádej Kapitána o odkaz pro návrat.
                  </p>
                )
              )}
              {reclaimSuggestion && (
                <p className="muted pl-reclaim-hint">
                  Nejsi to ty? Zvol jiné jméno, třeba{' '}
                  <button type="button" className="pl-link" onClick={() => void join({ ...initial, name: reclaimSuggestion })} data-testid="profile-suggestion">
                    „{reclaimSuggestion}“
                  </button>
                  .
                </p>
              )}
            </div>
          )
        }
        header={
          <div className="pl-join-head">
            {notice && (
              <p className="pl-notice" role="status" data-testid="join-notice">
                {notice}
              </p>
            )}
            <h1>Kdo jsi, námořníku?</h1>
            <button type="button" className="pl-code-chip" onClick={onBack} aria-label={`Kód hry ${code}, změnit`}>
              Hra <span className="num">{code}</span> (změnit)
            </button>
          </div>
        }
      />
    </main>
  );
}

function lostNotice(code: string): string {
  return code === 'PLAYER_REPLACED'
    ? 'Do hry ses vrátil na jiném zařízení, tady už spojení neplatí. Chceš hrát tady? Zadej svoje jméno a vrať se.'
    : 'Tvoje připojení ke hře už neplatí. Zadej stejné jméno jako předtím a vrátíš se ke svým bodům.';
}
