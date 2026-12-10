// Plátno: krátká animace výstřelu „💣 Jára vypálil! Cíl: Péťa“ pro každý nový výstřel (fronta, jeden po druhém).
// Data bere z veřejného `state.sabotageShots`; staré výstřely (po načtení plátna) se nepřehrávají.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PublicGameState, SabotageEffect, SabotageShot } from '../../shared/types.ts';
import { Avatar } from '../components/avatar.tsx';
import { FunSticker } from '../components/FunSticker.tsx';
import { sound } from '../lib/sound.ts';
import './mechanics.css';

const SHOW_MS = 2600;
/** Odražená / zablokovaná koule se ukazuje déle (je co číst). */
const SHOW_DEFENDED_MS = 3400;
/** Výstřel starší než tohle (čas serveru) se po načtení plátna už neanimuje. */
const FRESH_MS = 5000;

export const EFFECT_LABELS: Record<SabotageEffect, string> = {
  fog: 'Mlha na palubě',
  shuffle: 'Zamíchaná tlačítka',
  ink: 'Chobotnice stříká inkoust',
};

export function SabotageFx({ state, offset }: { state: PublicGameState; offset: number }) {
  const seen = useRef<Set<string>>(new Set());
  const [queue, setQueue] = useState<SabotageShot[]>([]);
  // Na stupních vítězů se výstřely neukazují (koule po poslední otázce už nic neovlivní a rušily by vyhlášení).
  const ended = state.status === 'podium' || state.status === 'finished';
  const current = ended ? null : (queue[0] ?? null);

  useEffect(() => {
    const now = Date.now() + offset;
    const fresh: SabotageShot[] = [];
    for (const shot of state.sabotageShots) {
      if (seen.current.has(shot.id)) continue;
      seen.current.add(shot.id);
      if (now - shot.at < FRESH_MS) fresh.push(shot);
    }
    if (fresh.length > 0) setQueue((q) => [...q, ...fresh].slice(-6));
  }, [state.sabotageShots, offset]);

  useEffect(() => {
    if (!current) return;
    // Zvuk výstřelu (dělo / mlhovka / inkoust) pouští useScreenAudio podle `state.sabotage.kind`.
    // Hlasatel: zásah / štít / zrcadlo (po dopadu koule).
    const voice = current.outcome === 'blocked' ? 'shield_block' : current.outcome === 'reflected' ? 'mirror_reflect' : 'sabotage_hit';
    const v = window.setTimeout(() => sound.voice(voice), 900);
    const t = window.setTimeout(() => setQueue((q) => q.slice(1)), current.outcome === 'hit' ? SHOW_MS : SHOW_DEFENDED_MS);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(v);
    };
  }, [current?.id]);

  return (
    <div className="mech-fx" aria-live="polite" data-testid="sabotage-fx">
      <AnimatePresence>
        {current && (
          <motion.div
            key={current.id}
            className={`mech-fx-card mech-fx-card--${current.outcome}`}
            data-outcome={current.outcome}
            initial={{ y: -160, opacity: 0, rotate: -4 }}
            animate={{ y: 0, opacity: 1, rotate: 0 }}
            exit={{ y: -120, opacity: 0, transition: { duration: 0.3 } }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            data-testid="sabotage-fx-card"
          >
            <span className="mech-fx-who">
              <Avatar emoji={current.shooter.emoji} color={current.shooter.color} size={72} />
              <span className="mech-fx-name">{current.shooter.name}</span>
            </span>
            <span className="mech-fx-mid">
              <span className="mech-fx-title">💣 Pal!</span>
              <span className="mech-fx-track" aria-hidden>
                <motion.span
                  className="mech-fx-ball"
                  initial={{ x: -150, y: 0 }}
                  animate={current.outcome === 'reflected' ? { x: [-150, 0, 150, 0, -150], y: [0, -46, 0, -46, 0] } : current.outcome === 'blocked' ? { x: [-150, 0, 120], y: [0, -46, 0], opacity: [1, 1, 0] } : { x: [-150, 0, 150], y: [0, -46, 0] }}
                  transition={{ duration: current.outcome === 'reflected' ? 1.6 : 0.9, ease: 'easeInOut' }}
                >
                  ●
                </motion.span>
                <motion.span className="mech-fx-boom" initial={{ scale: 0, opacity: 0 }} animate={{ scale: [0, 1.4, 1], opacity: [0, 1, 1] }} transition={{ delay: 0.85, duration: 0.4 }}>
                  {current.outcome === 'hit' ? '💥' : <FunSticker id={current.outcome === 'blocked' ? 'shield' : 'mirror'} anim="shake" size={64} decorative delay={0.85} />}
                </motion.span>
              </span>
              <span className="mech-fx-effect">
                {current.outcome === 'blocked'
                  ? `Štít! ${current.target.name} je v bezpečí`
                  : current.outcome === 'reflected'
                    ? `Zrcadlo! Koule se vrací, schytá to ${current.shooter.name}`
                    : EFFECT_LABELS[current.effect]}
              </span>
            </span>
            <span className="mech-fx-who mech-fx-who--target">
              <motion.span animate={{ rotate: [0, -12, 10, -6, 0] }} transition={{ delay: 0.9, duration: 0.5 }}>
                <Avatar emoji={current.target.emoji} color={current.target.color} size={72} />
              </motion.span>
              <span className="mech-fx-name">{current.target.name}</span>
            </span>
            <span className="sr-only">
              {current.shooter.name} vypálil na hráče {current.target.name}:{' '}
              {current.outcome === 'blocked' ? 'koule se rozbila o štít' : current.outcome === 'reflected' ? 'zrcadlo ji vrátilo střelci' : EFFECT_LABELS[current.effect]}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
