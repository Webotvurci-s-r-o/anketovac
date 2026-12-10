// Plátno — „Ocenění posádky“ (podium, fáze `awards`): tituly počítá server (`state.podium.awards`),
// plátno je odhaluje jeden po druhém: nejdřív titul a víření („kdo to bude?“), pak jméno s efektem a zvukem.
// Odhalené tituly se řadí do police dole. Enter kdykoli → konec hry (souhrn).
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Award, PublicGameState } from '../../shared/types.ts';
import { AWARD_FUNNY, AWARD_ICONS, AWARD_SUBTITLES, awardValue } from '../lib/game.ts';
import { sound } from '../lib/sound.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Logo } from '../components/brand.tsx';
import { ParticleCanvas, useParticles } from '../components/particles.tsx';
import './rules.css';

/** Napětí před jménem a jak dlouho jméno visí (ms). */
const SUSPENSE_MS = 1300;
const SHOW_MS = 2700;

export function AwardsCeremony({ state }: { state: PublicGameState }) {
  const reduced = useReducedMotion();
  const awards = state.podium?.awards ?? [];
  // step: 2·i = napětí i-tého ocenění, 2·i + 1 = odhalené; 2·n = vše odhaleno.
  const [step, setStep] = useState(reduced ? awards.length * 2 : 0);
  const particles = useParticles();

  useEffect(() => {
    if (reduced || step >= awards.length * 2) return;
    const revealing = step % 2 === 0;
    const t = window.setTimeout(() => setStep((s) => s + 1), revealing ? SUSPENSE_MS : SHOW_MS);
    return () => window.clearTimeout(t);
  }, [step, awards.length, reduced]);

  const index = Math.min(Math.floor(step / 2), awards.length - 1);
  const current: Award | undefined = step < awards.length * 2 ? awards[index] : undefined;
  const shown = step % 2 === 1;

  // Zvuk a efekty: víření při napětí, při odhalení fanfára / jásot (u smolných titulů smutný trombon) a konfety.
  useEffect(() => {
    if (reduced || !current) return;
    if (!shown) {
      sound.drumroll(SUSPENSE_MS / 1000);
      return;
    }
    if (AWARD_FUNNY.has(current.type)) sound.sadTrombone();
    else if (current.type === 'perfect_game' || index === 0) sound.fanfare();
    else sound.cheer();
    const api = particles.api();
    if (api && !AWARD_FUNNY.has(current.type)) {
      api.burst({ x: 960, y: 520, kind: 'confetti', count: 140, speed: [10, 24], angle: -90, spread: 160, colors: [current.color, '#FFFFFF', '#FFD166'] });
    } else if (api) {
      api.burst({ x: 960, y: 420, kind: 'drop', count: 60, speed: [4, 10], angle: 90, spread: 140 });
    }
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = step >= awards.length * 2;
  const revealed = awards.slice(0, done ? awards.length : shown ? index + 1 : index);

  return (
    <div className="aw" data-testid="screen-awards" data-step={step}>
      <ParticleCanvas onReady={particles.onReady} style={{ zIndex: 3 }} />
      <header className="aw-head">
        <Logo className="scr-logo" />
        <h1 className="aw-kicker">🏅 Ocenění posádky</h1>
        {awards.length > 0 && (
          <span className="aw-count num">
            {Math.min(revealed.length, awards.length)} / {awards.length}
          </span>
        )}
      </header>
      <div className="aw-stage">
        <AnimatePresence mode="wait">
          {awards.length === 0 ? (
            <p key="empty" className="aw-empty">
              Tentokrát bez ocenění — všichni plavali stejně dobře.
            </p>
          ) : current ? (
            <motion.div
              key={`${current.type}-${current.playerId}`}
              className={`aw-hero ${shown ? '' : 'is-suspense'}`}
              style={{ '--aw-color': current.color } as CSSProperties}
              initial={{ scale: 0.7, opacity: 0, rotate: -4 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              exit={{ scale: 0.4, opacity: 0, y: 260, transition: { duration: 0.35 } }}
              transition={{ type: 'spring', stiffness: 220, damping: 16 }}
              data-testid="screen-award"
              data-award={current.type}
            >
              <span className="aw-hero-icon" aria-hidden>
                {AWARD_ICONS[current.type]}
              </span>
              <h2 className="aw-hero-title">{current.title}</h2>
              {AWARD_SUBTITLES[current.type] && <p className="aw-hero-sub">{AWARD_SUBTITLES[current.type]}</p>}
              <AnimatePresence mode="wait">
                {shown ? (
                  <motion.div key="who" className="aw-hero-who" initial={{ scale: 2.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 15 }}>
                    <Avatar emoji={current.emoji} color={current.color} size={120} />
                    <span className="aw-hero-name">{current.playerName}</span>
                  </motion.div>
                ) : (
                  <motion.span key="q" className="aw-question" aria-label="Kdo to bude?" exit={{ opacity: 0, scale: 0.5 }}>
                    ?
                  </motion.span>
                )}
              </AnimatePresence>
              {shown && (
                <motion.p className="aw-hero-value" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }}>
                  {awardValue(current, state.questionCount)}
                </motion.p>
              )}
            </motion.div>
          ) : (
            <motion.p key="done" className="aw-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              Gratulujeme celé posádce! ⚓
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <div className="aw-shelf">
        <AnimatePresence>
          {revealed
            .filter((a) => a !== current)
            .map((a) => (
              <motion.div key={`${a.type}-${a.playerId}`} className="aw-chip" initial={{ opacity: 0, y: 40, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} data-testid="screen-award-chip">
                <span className="aw-chip-icon" aria-hidden>
                  {AWARD_ICONS[a.type]}
                </span>
                <Avatar emoji={a.emoji} color={a.color} size={52} />
                <span className="aw-chip-text">
                  <span className="aw-chip-title">{a.title}</span>
                  <span className="aw-chip-name">{a.playerName}</span>
                </span>
              </motion.div>
            ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
