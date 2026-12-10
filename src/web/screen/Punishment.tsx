// Plátno: trest pro posledního — kdo, jaký úkol, živé počty hlasů, odpočet a výsledek.
import { motion } from 'motion/react';
import type { PublicGameState } from '../../shared/types.ts';
import { formatPoints } from '../lib/game.ts';
import { Avatar } from '../components/avatar.tsx';
import { Waves } from '../components/brand.tsx';
import './mechanics.css';

export function PunishmentView({ state, remaining }: { state: PublicGameState; remaining: number | null }) {
  const p = state.punishment;
  if (!p) return null;
  const voting = p.phase === 'voting';
  const reading = p.phase === 'reading';
  const votes = p.yes + p.no;
  const secs = remaining === null ? null : Math.ceil(remaining / 1000);
  const yesFrac = votes > 0 ? p.yes / votes : 0;
  return (
    <div className="mech-pun" data-testid="screen-punishment" data-phase={p.phase}>
      <p className="mech-pun-kicker">⚓ Záchrana z prkna: +{formatPoints(p.bonus)} b. za splnění</p>
      <div className="mech-pun-card">
        <motion.div className="mech-pun-who" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16 }}>
          <Avatar emoji={p.player.emoji} color={p.player.color} size={180} />
          <h1 className="mech-pun-name">{p.player.name}</h1>
        </motion.div>
        <div className="mech-pun-body">
          <motion.p key={p.task} className="mech-pun-task" initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 }} data-testid="screen-punishment-task">
            {p.task}
          </motion.p>
          {reading ? (
            <div className="mech-pun-reading" data-testid="screen-punishment-reading">
              <p className="mech-pun-cta">Čti úkol… hlasování za</p>
              <motion.span key={secs ?? 0} className="mech-pun-countdown num" initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
                {secs ?? ''}
              </motion.span>
            </div>
          ) : voting ? (
            <div className="mech-pun-vote">
              <p className="mech-pun-cta">Hlasujte na mobilech: splnil?</p>
              <div className="mech-pun-bars" aria-label={`Splnil ${p.yes}, nesplnil ${p.no}`}>
                <span className="mech-pun-bar mech-pun-bar--yes">
                  ✅ <span className="num">{p.yes}</span>
                </span>
                <span className="mech-pun-meter" aria-hidden>
                  <span style={{ transform: `scaleX(${yesFrac})` }} />
                </span>
                <span className="mech-pun-bar mech-pun-bar--no">
                  <span className="num">{p.no}</span> ❌
                </span>
              </div>
              <p className="mech-pun-meta">
                Hlasovalo <span className="num">{votes}</span> z <span className="num">{p.voterCount}</span>
                {secs !== null && (
                  <>
                    {' '}· zbývá <span className="num">{secs}</span> s
                  </>
                )}
              </p>
            </div>
          ) : (
            <motion.div
              className={`mech-pun-result ${p.passed ? 'is-pass' : 'is-fail'}`}
              initial={{ scale: 2.2, rotate: -14, opacity: 0 }}
              animate={{ scale: 1, rotate: -6, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 260, damping: 14 }}
              data-testid="screen-punishment-result"
            >
              <span className="mech-pun-result-main">
                {p.passed ? (
                  <>
                    Zachráněn z prkna! <span className="num">+{formatPoints(p.bonus)}</span>&nbsp;b.

                  </>
                ) : (
                  'Nesplnil'
                )}
              </span>
              <span className="mech-pun-result-sub num">
                ✅ {p.yes} · ❌ {p.no}
              </span>
            </motion.div>
          )}
        </div>
      </div>
      <div className="mech-pun-sea" aria-hidden>
        <Waves scale={0.7} color="var(--line)" speed={16} />
      </div>
    </div>
  );
}
