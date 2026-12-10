// Efekty: naskakující čísla, vlastní konfety (canvas, bez knihovny), banner hlášení.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ActiveAnnouncement } from '../../shared/types.ts';
import { useReducedMotion } from '../lib/device.ts';

/** Číslo, které naskakuje z předchozí hodnoty na novou. */
export function CountUp({ value, duration = 700, format = (n: number) => n.toLocaleString('cs-CZ'), className, from: start }: { value: number; duration?: number; format?: (n: number) => string; className?: string; from?: number }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced || start === undefined ? value : start);
  const from = useRef(start ?? value);
  useEffect(() => {
    if (reduced || duration <= 0) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(a + (value - a) * eased));
      if (t < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = value;
    };
  }, [value, duration, reduced]);
  return <span className={`num ${className ?? ''}`}>{format(shown)}</span>;
}

const CONFETTI_COLORS = ['#6AEACA', '#FF7A6B', '#FFD166', '#A99BFF', '#6CC4FF', '#FF9ED8', '#FFFFFF'];

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  vr: number;
  w: number;
  h: number;
  color: string;
  shape: 0 | 1;
}

/** Konfety přes celou plochu. Každá změna `burst` vystřelí novou dávku. */
export function Confetti({ burst, pieces = 180 }: { burst: number; pieces?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!burst || reduced) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = (): void => {
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    resize();
    const W = (): number => canvas.width;
    const H = (): number => canvas.height;
    const list: Piece[] = [];
    for (let i = 0; i < pieces; i++) {
      const fromLeft = i % 2 === 0;
      list.push({
        x: fromLeft ? W() * 0.05 : W() * 0.95,
        y: H() * 0.85,
        vx: (fromLeft ? 1 : -1) * (6 + Math.random() * 14) * dpr,
        vy: -(18 + Math.random() * 16) * dpr,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        w: (8 + Math.random() * 8) * dpr,
        h: (5 + Math.random() * 6) * dpr,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length] as string,
        shape: Math.random() < 0.3 ? 1 : 0,
      });
    }
    let raf = 0;
    const started = performance.now();
    const frame = (now: number): void => {
      ctx.clearRect(0, 0, W(), H());
      for (const p of list) {
        p.vy += 0.45 * dpr;
        p.vx *= 0.985;
        p.vy *= 0.985;
        p.x += p.vx + Math.sin((now + p.w * 100) / 300) * 0.8 * dpr;
        p.y += p.vy;
        p.r += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.color;
        if (p.shape === 1) {
          ctx.beginPath();
          ctx.arc(0, 0, p.h / 1.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.scale(1, Math.cos(now / 120 + p.w));
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }
      if (now - started < 7000) raf = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W(), H());
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, W(), H());
    };
  }, [burst, pieces, reduced]);
  return <canvas ref={ref} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 50 }} />;
}

/** Banner hlášení z můstku (fronta řeší server — tady se zobrazí jen aktivní). */
export function AnnouncementBanner({ announcement, className }: { announcement: ActiveAnnouncement | null; className?: string }) {
  return (
    <AnimatePresence>
      {announcement && (
        <motion.div
          key={announcement.id}
          role="status"
          aria-live="polite"
          className={`announcement announcement--${announcement.style} ${className ?? ''}`}
          initial={{ y: -40, opacity: 0, scale: 0.96 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: -30, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 28 }}
          data-testid="announcement"
        >
          <span className="announcement-icon" aria-hidden>
            {announcement.style === 'hype' ? '📣' : '⚓'}
          </span>
          <span className="announcement-text">{announcement.text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
