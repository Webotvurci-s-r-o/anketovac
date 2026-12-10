// Mobil: trest pro posledního. Potrestaný vidí „Jsi na řadě!“ s úkolem, ostatní hlasují Splnil ✅ / Nesplnil ❌.
import { FunSticker } from '../components/FunSticker.tsx';
import { useState } from 'react';
import { motion } from 'motion/react';
import type { PlayerGameState, PunishmentVote as Vote } from '../../shared/types.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { formatPoints, useRemainingMs } from '../lib/game.ts';
import { vibrate } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import './mechanics.css';

export function PunishmentVote({ state, token, offset }: { state: PlayerGameState; token: string; offset: number }) {
  const p = state.punishment;
  const mine = state.me.punishment;
  const remaining = useRemainingMs(state, offset, 250);
  const [sent, setSent] = useState<{ id: string; vote: Vote } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!p || !mine) return null;

  const myVote = mine.myVote ?? (sent && sent.id === `${p.id}:${p.rerolls}` ? sent.vote : null);
  const secs = remaining === null ? null : Math.ceil(remaining / 1000);
  const voting = p.phase === 'voting';
  const reading = p.phase === 'reading';
  const readingNote = reading && (
    <p className="mech-pv-reading" data-testid="punishment-reading">
      {mine.isPunished ? 'Přečti si úkol' : 'Čte se úkol'} · hlasování za <span className="num">{secs ?? ''}</span> s
    </p>
  );

  const vote = async (v: Vote): Promise<void> => {
    if (busy || myVote) return;
    setBusy(true);
    setError(null);
    setSent({ id: `${p.id}:${p.rerolls}`, vote: v });
    vibrate(20);
    try {
      await api(`/games/${state.id}/punishment/vote`, { method: 'POST', token, body: { vote: v } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_VOTED') return;
      setSent(null);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const result = !voting && !reading && (
    <motion.p className={`mech-pv-result ${p.passed ? 'is-pass' : 'is-fail'}`} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} data-testid="punishment-result">
      {p.passed ? `Splněno! ${mine.isPunished ? 'Máš' : `${p.player.name} má`} +${formatPoints(p.bonus)} b.` : 'Nesplněno — bez bodů.'}
      <span className="num">
        ✅ {p.yes} · ❌ {p.no}
      </span>
    </motion.p>
  );

  if (mine.isPunished) {
    return (
      <main className="mech-pv mech-pv--me" data-testid="punishment-me">
        <p className="pl-kicker">Záchrana z prkna</p>
        <FunSticker id="pirate_cry" anim="wobble" size={96} decorative testId="punishment-sticker" />
        <motion.h1 className="mech-pv-title" initial={{ scale: 0.6, rotate: -6 }} animate={{ scale: 1, rotate: -2 }} transition={{ type: 'spring', stiffness: 260, damping: 12 }}>
          Jsi na řadě!
        </motion.h1>
        <p className="mech-pv-task">{p.task}</p>
        {readingNote}
        {voting || reading ? (
          <p className="muted">
            Předveď to celé posádce. Ostatní hlasují, jestli jsi splnil — záchrana z prkna je <strong>+{formatPoints(p.bonus)} b.</strong>
            {secs !== null && (
              <>
                {' '}
                Zbývá <span className="num">{secs}</span> s.
              </>
            )}
          </p>
        ) : (
          result
        )}
        {voting && (
          <p className="mech-pv-live num" aria-live="polite">
            ✅ {p.yes} · ❌ {p.no}
          </p>
        )}
      </main>
    );
  }

  return (
    <main className="mech-pv" data-testid="punishment-vote">
      <p className="pl-kicker">Záchrana z prkna</p>
      <div className="mech-pv-who">
        <Avatar emoji={p.player.emoji} color={p.player.color} size={56} />
        <span className="mech-pv-name">{p.player.name}</span>
      </div>
      <p className="mech-pv-task">{p.task}</p>
      {readingNote}
      {reading ? null : voting ? (

        myVote ? (
          <p className="mech-pv-sent" data-testid="punishment-voted">
            Hlas odeslán: {myVote === 'yes' ? 'Splnil ✅' : 'Nesplnil ❌'}
          </p>
        ) : (
          <>
            <p className="mech-pv-q">
              Splnil?{secs !== null && <span className="num"> ({secs} s)</span>}
            </p>
            <div className="mech-pv-buttons">
              <button type="button" className="mech-pv-btn mech-pv-btn--yes" onClick={() => void vote('yes')} disabled={busy || state.paused || !mine.canVote} data-testid="vote-yes">
                Splnil ✅
              </button>
              <button type="button" className="mech-pv-btn mech-pv-btn--no" onClick={() => void vote('no')} disabled={busy || state.paused || !mine.canVote} data-testid="vote-no">
                Nesplnil ❌
              </button>
            </div>
          </>
        )
      ) : (
        result
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
