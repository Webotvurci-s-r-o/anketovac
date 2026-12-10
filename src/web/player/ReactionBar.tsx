// Mobil: řada emoji reakcí, které létají přes plátno (lobby, pravidla, konec hry — server je jinde nepustí).
import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { REACTION_EMOJIS } from '../../shared/avatars.ts';
import { api } from '../lib/api.ts';
import { vibrate } from '../lib/device.ts';

export function ReactionBar({ gameId, token, label = 'Pošli reakci na plátno' }: { gameId: string; token: string; label?: string }) {
  const [sent, setSent] = useState<Array<{ id: number; emoji: string }>>([]);
  const last = useRef(0);
  const react = (emoji: string): void => {
    const now = Date.now();
    if (now - last.current < 350) return;
    last.current = now;
    vibrate(8);
    setSent((s) => [...s.slice(-6), { id: now, emoji }]);
    window.setTimeout(() => setSent((s) => s.filter((x) => x.id !== now)), 1200);
    void api(`/games/${gameId}/reactions`, { method: 'POST', token, body: { emoji } }).catch(() => {});
  };
  return (
    <section className="pl-reactions" aria-label={label}>
      <p className="field-label">{label}</p>
      <div className="pl-reaction-row">
        {REACTION_EMOJIS.map((emoji) => (
          <button key={emoji} type="button" className="pl-reaction" onClick={() => react(emoji)} aria-label={`Reakce ${emoji}`}>
            {emoji}
          </button>
        ))}
      </div>
      <div className="pl-reaction-fly" aria-hidden>
        <AnimatePresence>
          {sent.map((s) => (
            <motion.span key={s.id} initial={{ y: 0, opacity: 1, scale: 1 }} animate={{ y: -140, opacity: 0, scale: 1.6 }} transition={{ duration: 1.1 }}>
              {s.emoji}
            </motion.span>
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
}
