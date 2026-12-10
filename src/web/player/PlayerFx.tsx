// Mobil hráče — lehké efekty: loďka v lobby, ohnivá série, potápějící se kocábka, konfety po správné odpovědi.
// Jen CSS transformace + jeden malý canvas (konfety ~70 kusů, 3 s). Omezený pohyb vše vypne.
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Avatar } from '../components/avatar.tsx';
import { Kocabka, Waves } from '../components/brand.tsx';
import { ParticleCanvas, useParticles } from '../components/particles.tsx';
import { useReducedMotion, vibrate } from '../lib/device.ts';
import './player-fx.css';

/** Tvoje loďka v lobby: avatar stojí na palubě, klepnutím vyskočí. */
export function MyBoat({ emoji, color }: { emoji: string; color: string }) {
  const [jump, setJump] = useState(0);
  const reduced = useReducedMotion();
  return (
    <button
      type="button"
      className="plfx-myboat"
      aria-label="Tvoje loďka — klepni a hopni"
      onClick={() => {
        vibrate(12);
        setJump((j) => j + 1);
      }}
    >
      <motion.span
        key={jump}
        className="plfx-myboat-sailor"
        initial={false}
        animate={jump && !reduced ? { y: [0, -70, 0, -14, 0], rotate: [0, -20, 360, 360, 360] } : { y: 0, rotate: 0 }}
        transition={{ duration: 0.9, ease: 'easeOut' }}
      >
        <Avatar emoji={emoji} color={color} size={46} />
      </motion.span>
      <Kocabka className="plfx-myboat-hull" />
    </button>
  );
}

/** Série jako řada plamínků (do 5), od Turkey s hvězdami; každý naskočí zvlášť. */
export function StreakFire({ streak }: { streak: number }) {
  if (streak < 2) return null;
  const flames = Math.min(streak, 5);
  return (
    <span className={`plfx-fire ${streak >= 3 ? 'is-hot' : ''}`} aria-hidden>
      {Array.from({ length: flames }, (_, i) => (
        <span key={i} className="plfx-fire-flame" style={{ animationDelay: `${0.35 + i * 0.12}s, ${i * 0.13}s` }}>
          🔥
        </span>
      ))}
      {streak > 5 && <span className="plfx-fire-more num">×{streak}</span>}
      {streak >= 3 && (
        <span className="plfx-stars">
          <i>✦</i>
          <i>✦</i>
          <i>✦</i>
        </span>
      )}
    </span>
  );
}

/** Správně: konfety shora z obou rohů a z místa bodů. */
export function CorrectBurst({ big }: { big: boolean }) {
  const fx = useParticles();
  useEffect(() => {
    const t = window.setTimeout(() => {
      const a = fx.api();
      if (!a) return;
      const w = window.innerWidth;
      a.burst({ x: w * 0.1, y: 120, count: big ? 45 : 30, angle: -60, spread: 50, speed: [8, 15], size: [7, 12] });
      a.burst({ x: w * 0.9, y: 120, count: big ? 45 : 30, angle: -120, spread: 50, speed: [8, 15], size: [7, 12] });
    }, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <ParticleCanvas onReady={fx.onReady} style={{ position: 'fixed', zIndex: 5 }} />;
}

/** Špatně: kocábka se nakloní a vtipně potopí, z vody stoupají bubliny. */
export function SinkingBoat() {
  return (
    <div className="plfx-sink" aria-hidden>
      <div className="plfx-sink-boat">
        <Kocabka className="plfx-sink-kocabka" />
      </div>
      <div className="plfx-sink-bubbles">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <Waves scale={0.6} color="var(--line)" speed={9} reverse className="plfx-sink-wave-back" />
      <Waves scale={0.6} color="#1a3f80" speed={6} className="plfx-sink-wave" />
      <div className="plfx-sink-water" />
    </div>
  );
}
