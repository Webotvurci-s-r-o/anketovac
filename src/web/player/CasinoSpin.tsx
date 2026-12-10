// Mobil: kolo štěstí (kasino), odpočet „Čti otázku…“ v úvodu a karta zvratu „Bouře na obzoru!“.
// Výsledek kola rozhoduje server; mobil jen ťukne „Roztočit“ a ukáže dojezd a výsledek.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PlayerGameState } from '../../shared/types.ts';
import { CASINO_DEFS, CASINO_SPIN_ANIM_MS, TWIST_DEFS } from '../../shared/dynamics.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { useRemainingMs } from '../lib/game.ts';
import { vibrate } from '../lib/device.ts';
import { funImageOr } from '../lib/funAssets.ts';
import './dynamics.css';

/** Úvod otázky: „Čti otázku… 5“ (introSec). */
export function IntroCountdown({ state, offset }: { state: PlayerGameState; offset: number }) {
  const remaining = useRemainingMs(state, offset, 200);
  const secs = remaining === null ? null : Math.max(1, Math.ceil(remaining / 1000));
  return (
    <h1 className="pl-intro-ready" data-testid="player-intro-countdown">
      Čti otázku…{' '}
      {secs !== null && (
        <motion.span key={secs} className="num dyn-pl-count" initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          {secs}
        </motion.span>
      )}
    </h1>
  );
}

/** Kolo štěstí přes celý mobil, když se točí (pro točícího s tlačítkem, ostatní jen sledují). */
export function CasinoSpin({ state, token, offset }: { state: PlayerGameState; token: string; offset: number }) {
  const c = state.status === 'scoreboard' ? state.casino : null;
  const remaining = useRemainingMs(state, offset, 250);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useState(0);
  const mine = c?.player.playerId === state.me.id;
  const vibrated = useRef('');

  // Po dojezdu kola překreslit (výsledek se ukáže až po animaci, stejně jako na plátně).
  useEffect(() => {
    if (c?.phase !== 'result' || !c.spunAt) return;
    const left = CASINO_SPIN_ANIM_MS - (Date.now() + offset - c.spunAt);
    if (left <= 0) return;
    const t = window.setTimeout(() => force((n) => n + 1), left + 50);
    return () => window.clearTimeout(t);
  }, [c?.id, c?.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setError(null), [c?.id]);

  if (!c) return null;
  const done = c.phase === 'result' && c.spunAt !== null && Date.now() + offset - c.spunAt >= CASINO_SPIN_ANIM_MS - 100;
  if (done && mine && vibrated.current !== c.id) {
    vibrated.current = c.id;
    vibrate(c.outcome === 'shark' ? [200] : [30, 50, 30, 50, 80]);
  }
  const secs = c.phase === 'waiting' && remaining !== null ? Math.ceil(remaining / 1000) : null;
  const img = funImageOr('casino_wheel', 'slot_machine', 'treasure_chest');

  const spin = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    vibrate(40);
    try {
      await api(`/games/${state.id}/casino/spin`, { method: 'POST', token, body: {} });
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'CASINO_NOT_WAITING')) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dyn-pl-casino" data-testid="player-casino" data-phase={c.phase}>
      <p className="pl-kicker">🎰 Kolo štěstí</p>
      {img && <img className={`dyn-pl-wheel ${c.phase === 'result' && !done ? 'is-spinning' : ''}`} src={img.url} alt="" width={150} height={150} />}
      <h1 className="dyn-pl-title">{mine ? 'Tvoje kolo štěstí!' : `${c.player.emoji} ${c.player.name} točí kolem štěstí`}</h1>
      {c.phase === 'waiting' && mine && (
        <button type="button" className="dyn-pl-spin" onClick={() => void spin()} disabled={busy || state.paused} data-testid="casino-spin">
          Roztoč kolo! 🎡
          {secs !== null && <small className="dyn-pl-spin-secs">automaticky za <span className="num">{secs}</span> s</small>}
        </button>
      )}
      {c.phase === 'waiting' && !mine && <p className="muted">Sleduj plátno…</p>}
      {c.phase === 'result' && !done && <p className="dyn-pl-rolling">Točí se…</p>}
      <AnimatePresence>
        {done && c.outcome && (
          <motion.p
            className={`dyn-pl-result ${CASINO_DEFS[c.outcome].good ? 'is-good' : 'is-bad'}`}
            initial={{ scale: 1.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            data-testid="player-casino-result"
          >
            <span className="dyn-pl-result-icon">{CASINO_DEFS[c.outcome].icon}</span>
            {c.text}
          </motion.p>
        )}
      </AnimatePresence>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Zvrat na mobilu: karta při oznámení, malý odznak v úvodu / při odpovídání. */
export function TwistBanner({ state }: { state: PlayerGameState }) {
  const t = state.twist;
  if (!t) return null;
  const def = TWIST_DEFS[t.type];
  const lucky = t.lucky.some((l) => l.playerId === state.me.id);
  const ghost = t.ghost?.playerId === state.me.id;
  if (t.phase === 'announce' && state.status === 'scoreboard' && !state.casino) {
    const img = funImageOr(def.sticker, 'storm_cloud', def.fallbackSticker);
    return (
      <motion.div className="dyn-pl-twist" initial={{ scale: 0.7, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: -1, opacity: 1 }} transition={{ type: 'spring', stiffness: 240, damping: 15 }} data-testid="player-twist">
        <p className="dyn-pl-twist-kicker">🌩️ Bouře na obzoru!</p>
        {img && <img src={img.url} alt="" width={96} height={96} />}
        <h2>
          {t.icon} {t.title}
        </h2>
        <p>{t.text}</p>
        {lucky && <p className="dyn-pl-twist-me">Láhev doplula k tobě: máš dělovou kouli! 💣</p>}
        {ghost && <p className="dyn-pl-twist-me">Jsi duch 👻 — na plátně tě do konce kola nikdo neuvidí.</p>}
      </motion.div>
    );
  }
  if (t.phase === 'active' && (state.status === 'question_intro' || state.status === 'answering')) {
    return (
      <div className="dyn-pl-twist-badge" data-testid="player-twist-badge">
        {t.icon} {t.title}
      </div>
    );
  }
  return null;
}
