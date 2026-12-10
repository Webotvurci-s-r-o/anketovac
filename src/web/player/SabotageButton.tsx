// Mobil: lišta s dělem „Pal! 💣“ — otevře výběr cíle (výchozí = nejbližší hráč přede mnou, předvybraný).
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GameStatus, PlayerGameState } from '../../shared/types.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { vibrate } from '../lib/device.ts';
import { TargetPicker } from './TargetPicker.tsx';
import './mechanics.css';

const FIRE_STATUSES: readonly GameStatus[] = ['question_intro', 'answering', 'reveal', 'scoreboard', 'punishment'];

export function SabotageButton({ state, token }: { state: PlayerGameState; token: string }) {
  const s = state.me.sabotage;
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prevCharges = useRef(s.charges);
  const [fresh, setFresh] = useState(false);
  const [picking, setPicking] = useState(false);

  // Nový náboj → krátké zvýraznění lišty.
  useEffect(() => {
    if (s.charges > prevCharges.current) {
      setFresh(true);
      vibrate([20, 40, 20]);
      const t = window.setTimeout(() => setFresh(false), 2400);
      prevCharges.current = s.charges;
      return () => window.clearTimeout(t);
    }
    prevCharges.current = s.charges;
    return undefined;
  }, [s.charges]);

  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(t);
  }, [flash]);

  useEffect(() => setError(null), [state.status, state.questionIndex]);
  useEffect(() => {
    if (!s.canFire) setPicking(false);
  }, [s.canFire]);

  const visible = FIRE_STATUSES.includes(state.status) && !(state.status === 'answering' && state.me.answered) && (s.charges > 0 || flash !== null);
  if (!visible) return null;

  const fire = async (targetId?: string): Promise<void> => {
    if (busy || !s.canFire) return;
    setBusy(true);
    setError(null);
    vibrate(30);
    try {
      const r = await api<{ shot: { target: { name: string } } }>(`/games/${state.id}/sabotage`, { method: 'POST', token, body: targetId ? { targetId } : {} });
      setPicking(false);
      setFlash(`💥 Zásah! ${r.shot.target.name} to schytal.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`mech-cannon ${fresh ? 'is-fresh' : ''}`} data-testid="sabotage-bar">
      <AnimatePresence mode="wait" initial={false}>
        {flash ? (
          <motion.p key="flash" className="mech-cannon-flash" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}>
            {flash}
          </motion.p>
        ) : (
          <motion.div key="btn" className="mech-cannon-row" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <button type="button" className="mech-cannon-btn" onClick={() => (s.targets.length > 0 ? setPicking(true) : void fire())} disabled={!s.canFire || busy || state.paused} data-testid="sabotage-fire">
              <span className="mech-cannon-label">Pal! 💣</span>
              {s.target && s.canFire && (
                <span className="mech-cannon-target" data-testid="sabotage-target">
                  → {s.target.emoji} {s.target.name}
                </span>
              )}
              <span className="mech-cannon-count num" aria-label={`Nábojů: ${s.charges}`}>
                ×{s.charges}
              </span>
            </button>
            {(error ?? (!s.canFire ? s.reason : null)) && <p className="mech-cannon-note">{error ?? s.reason}</p>}
            {fresh && !error && s.canFire && <p className="mech-cannon-note mech-cannon-note--hot">Nový náboj za sérii!</p>}
          </motion.div>
        )}
      </AnimatePresence>
      {picking && s.canFire && <TargetPicker state={state} busy={busy} onFire={(id) => void fire(id)} onClose={() => setPicking(false)} />}
    </div>
  );
}
