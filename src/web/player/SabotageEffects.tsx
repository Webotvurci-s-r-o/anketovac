// Mobil: efekty sabotáže na odpovědní obrazovce cíle — mlha (setřít prstem), inkoust chobotnice, prohozená tlačítka.
// Efekt přijde jen cíli v `me.sabotage.hit`; časy jsou serverové (activeFrom + durationMs), převádí je `offset`.
import { FunSticker } from '../components/FunSticker.tsx';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { SabotageHit } from '../../shared/types.ts';
import { useReducedMotion, vibrate } from '../lib/device.ts';
import './mechanics.css';

const HIT_TEXT: Record<SabotageHit['effect'], string> = {
  fog: 'mlhu',
  shuffle: 'zmatek v tlačítkách',
  ink: 'chobotnici',
};

/** Úvod otázky: varování „💣 Jára na tebe vypálil!“ (efekt se spustí, až začne odpovídání). */
export function SabotageWarning({ hit }: { hit: SabotageHit | null }) {
  useEffect(() => {
    if (hit) vibrate([60, 40, 60]);
  }, [hit?.shotId]);
  if (!hit) return null;
  return (
    <motion.div className="mech-warn" initial={{ scale: 0.6, rotate: 4, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }} data-testid="sabotage-warning">
      <FunSticker id={hit.reflected ? 'mirror' : 'cannonball'} anim="shake" size={52} decorative className="mech-warn-sticker" />
      {hit.reflected ? (
        <span data-testid="sabotage-reflected">
          Tvoje koule se odrazila od zrcadla, které měl{' '}
          <strong>
            {hit.from.emoji} {hit.from.name}
          </strong>
          ! Schytáš {HIT_TEXT[hit.effect]} sám.
        </span>
      ) : (
        <span>
          <strong>
            {hit.from.emoji} {hit.from.name}
          </strong>{' '}
          na tebe vypálil {HIT_TEXT[hit.effect]}! Drž se.
        </span>
      )}
    </motion.div>
  );
}

/** Odpovědi v pořadí na obrazovce: při `shuffle` podle `hit.order`, jinak beze změny. Index odpovědi zůstává. */
export function orderAnswers<T extends { index: number }>(answers: readonly T[], hit: SabotageHit | null): T[] {
  if (!hit || hit.effect !== 'shuffle' || !hit.order || hit.order.length !== answers.length) return [...answers];
  const byIndex = new Map(answers.map((a) => [a.index, a] as const));
  const out = hit.order.map((i) => byIndex.get(i)).filter((a): a is T => a !== undefined);
  return out.length === answers.length ? out : [...answers];
}

/** Je časový efekt (fog / ink) právě aktivní? Přepne se sám, když vyprší. */
function useActive(hit: SabotageHit | null, offset: number): boolean {
  const [, force] = useState(0);
  const end = hit && hit.activeFrom !== null && hit.durationMs !== null ? hit.activeFrom + hit.durationMs - offset : null;
  const active = end !== null && Date.now() < end;
  useEffect(() => {
    if (end === null) return;
    const left = end - Date.now();
    if (left <= 0) return;
    const t = window.setTimeout(() => force((n) => n + 1), left + 30);
    return () => window.clearTimeout(t);
  }, [end]);
  return active;
}

/** Overlay přes odpovídání: mlha nebo inkoust; u shuffle jen krátký štítek. */
export function SabotageOverlay({ hit, offset }: { hit: SabotageHit | null; offset: number }) {
  const active = useActive(hit, offset);
  if (!hit) return null;
  if (hit.effect === 'shuffle') {
    return (
      <p className="mech-shuffle-note" data-testid="sabotage-shuffle">
        🌀 {hit.from.name} ti zamíchal tlačítka! Barvy a symboly sedí, hledej svou odpověď.
      </p>
    );
  }
  return (
    <AnimatePresence>
      {active && hit.effect === 'fog' && <FogLayer key={`fog-${hit.shotId}`} from={hit.from.name} />}
      {active && hit.effect === 'ink' && <InkLayer key={`ink-${hit.shotId}`} seed={hit.shotId} from={hit.from.name} />}
    </AnimatePresence>
  );
}

/** Mlha přes celý mobil; prstem se dá setřít (canvas, `destination-out`). Klepnutí skrz ní nepropadnou na odpovědi. */
function FogLayer({ from }: { from: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = 'rgba(206, 213, 228, 0.94)';
    ctx.fillRect(0, 0, w, h);
    // obláčky, ať mlha není plochá
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = 60 + Math.random() * 120;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.75)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'destination-out';
  }, []);

  const wipe = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 46);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 46, 0, Math.PI * 2);
    ctx.fill();
  };

  return (
    <motion.div className="mech-fog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.5 } }} data-testid="sabotage-fog">
      <canvas
        ref={canvasRef}
        className="mech-fog-canvas"
        onPointerDown={wipe}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch') wipe(e);
        }}
        aria-label="Mlha — setři ji prstem"
      />
      <p className="mech-fog-text">🌫️ {from} ti poslal mlhu! Setři ji prstem.</p>
    </motion.div>
  );
}

/** Deterministické „náhodné“ číslo z textu (pozice skvrn se při překreslení nemění). */
function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const INK_PATH =
  'M50 6c9 0 12 12 20 14s20-6 24 4-8 16-4 24 14 12 8 21-18 2-24 9-6 20-17 18-9-14-18-16-20 8-26-1 4-16-2-24-16-8-12-18 16-8 18-17S41 6 50 6z';

/** Inkoustové skvrny přes část tlačítek (náhodně, nezávisle na správné odpovědi); klepnutí jimi propadnou. */
function InkLayer({ seed, from }: { seed: string; from: string }) {
  const rnd = seeded(seed);
  const blots = Array.from({ length: 5 }, (_, i) => ({
    left: 4 + rnd() * 62,
    top: 30 + rnd() * 52,
    size: 120 + rnd() * 110,
    rotate: rnd() * 360,
    delay: i * 0.06,
  }));
  return (
    <motion.div className="mech-ink" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.6 } }} data-testid="sabotage-ink">
      {blots.map((b, i) => (
        <motion.svg
          key={i}
          viewBox="0 0 100 100"
          className="mech-ink-blot"
          style={{ left: `${b.left}%`, top: `${b.top}%`, width: b.size, height: b.size, rotate: b.rotate }}
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 380, damping: 16, delay: b.delay }}
          aria-hidden
        >
          <path d={INK_PATH} />
        </motion.svg>
      ))}
      <p className="mech-ink-text">🐙 {from} na tebe pustil chobotnici!</p>
    </motion.div>
  );
}
