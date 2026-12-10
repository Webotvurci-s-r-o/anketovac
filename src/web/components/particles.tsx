// Lehký částicový engine na jednom canvasu (bez knihovny): konfety, šplouchnutí, jiskry, ohňostroj.
// Smyčka requestAnimationFrame běží jen dokud žijí částice; při omezeném pohybu se nic nevystřelí.
import { useCallback, useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useReducedMotion } from '../lib/device.ts';

export const BRAND_FX_COLORS = ['#6AEACA', '#FF7A6B', '#FFD166', '#A99BFF', '#6CC4FF', '#FF9ED8', '#FFFFFF'];

type Kind = 'confetti' | 'drop' | 'spark' | 'rocket';

interface P {
  kind: Kind;
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  g: number;
  drag: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  born: number;
  life: number;
  round: boolean;
  /** Raketa: barvy výbuchu. */
  burstColors?: string[];
}

export interface BurstOptions {
  x: number;
  y: number;
  count?: number;
  kind?: Exclude<Kind, 'rocket'>;
  colors?: string[];
  /** Rychlost v px/snímek (60 fps). */
  speed?: [number, number];
  /** Směr ve stupních (0 = doprava, -90 = nahoru). */
  angle?: number;
  /** Rozptyl ve stupních (360 = všemi směry). */
  spread?: number;
  gravity?: number;
  life?: [number, number];
  size?: [number, number];
}

const MAX_PARTICLES = 1100;
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)] as T;

export interface ParticleApi {
  burst: (o: BurstOptions) => void;
  /** Raketa ohňostroje: vyletí z `x, y` a ve výšce `toY` vybuchne. */
  rocket: (x: number, y: number, toY: number, colors?: string[]) => void;
  clear: () => void;
}

/** Canvas přes celého rodiče (rodič musí mít position). Vrací `api` přes `onReady`. */
export function ParticleCanvas({ onReady, style, className }: { onReady: (api: ParticleApi | null) => void; style?: CSSProperties; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const list: P[] = [];
    let raf = 0;
    let k = 1;
    let last = 0;
    const fit = (): void => {
      const w = canvas.offsetWidth;
      const h = canvas.offsetHeight;
      const rect = canvas.getBoundingClientRect();
      // Plátno je škálované transformací: hustota pixelů = DPR × skutečná velikost / logická velikost (max 2).
      k = Math.min(2, Math.max(0.5, (w > 0 ? rect.width / w : 1) * (window.devicePixelRatio || 1)));
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
    };
    fit();
    window.addEventListener('resize', fit);

    const spawnExplosion = (x: number, y: number, colors: string[], now: number): void => {
      const n = 70;
      const main = pick(colors);
      const second = pick(colors);
      for (let i = 0; i < n && list.length < MAX_PARTICLES; i++) {
        const a = (i / n) * Math.PI * 2 + rand(-0.05, 0.05);
        const sp = rand(3.2, 7.5);
        list.push({ kind: 'spark', x, y, px: x, py: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.07, drag: 0.965, size: rand(2.2, 3.6), rot: 0, vr: 0, color: i % 3 === 0 ? second : main, born: now, life: rand(1100, 1700), round: true });
      }
      // Třpytky uprostřed.
      for (let i = 0; i < 18 && list.length < MAX_PARTICLES; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.5, 2.2);
        list.push({ kind: 'spark', x, y, px: x, py: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.03, drag: 0.97, size: 1.8, rot: 0, vr: 0, color: '#FFFFFF', born: now, life: rand(600, 1000), round: true });
      }
    };

    const frame = (now: number): void => {
      const dt = last ? Math.min(3, (now - last) / 16.67) : 1;
      last = now;
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.clearRect(0, 0, canvas.width / k, canvas.height / k);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i] as P;
        const age = now - p.born;
        if (age >= p.life) {
          list.splice(i, 1);
          if (p.kind === 'rocket') spawnExplosion(p.x, p.y, p.burstColors ?? BRAND_FX_COLORS, now);
          continue;
        }
        p.px = p.x;
        p.py = p.y;
        p.vy += p.g * dt;
        const d = Math.pow(p.drag, dt);
        p.vx *= d;
        p.vy *= d;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        const t = age / p.life;
        const alpha = p.kind === 'confetti' ? (t > 0.75 ? (1 - t) / 0.25 : 1) : 1 - t * t;
        ctx.globalAlpha = Math.max(0, alpha);
        if (p.kind === 'confetti') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          if (p.round) {
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.scale(1, Math.cos(now / 110 + p.size * 7));
            ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
          }
          ctx.restore();
        } else if (p.kind === 'drop') {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size * 0.7, p.size, Math.atan2(p.vy, p.vx) + Math.PI / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Jiskra / raketa: krátká čára ve směru pohybu.
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.px - p.vx * 1.5, p.py - p.vy * 1.5);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      if (list.length > 0) raf = requestAnimationFrame(frame);
      else {
        raf = 0;
        last = 0;
      }
    };
    const kick = (): void => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const api: ParticleApi = {
      burst: (o) => {
        if (reduced) return;
        const now = performance.now();
        const kind = o.kind ?? 'confetti';
        const colors = o.colors ?? BRAND_FX_COLORS;
        const [s0, s1] = o.speed ?? [6, 16];
        const base = ((o.angle ?? -90) * Math.PI) / 180;
        const spread = ((o.spread ?? 70) * Math.PI) / 180;
        const [l0, l1] = o.life ?? (kind === 'confetti' ? [2600, 4200] : [700, 1300]);
        const [z0, z1] = o.size ?? (kind === 'confetti' ? [9, 17] : kind === 'drop' ? [4, 9] : [2, 4]);
        const count = Math.min(o.count ?? 80, MAX_PARTICLES - list.length);
        for (let i = 0; i < count; i++) {
          const a = base + rand(-spread / 2, spread / 2);
          const sp = rand(s0, s1);
          list.push({
            kind,
            x: o.x,
            y: o.y,
            px: o.x,
            py: o.y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            g: o.gravity ?? (kind === 'confetti' ? 0.32 : kind === 'drop' ? 0.5 : 0.12),
            drag: kind === 'confetti' ? 0.975 : 0.985,
            size: rand(z0, z1),
            rot: rand(0, Math.PI),
            vr: rand(-0.25, 0.25),
            color: pick(colors),
            born: now,
            life: rand(l0, l1),
            round: Math.random() < 0.3,
          });
        }
        kick();
      },
      rocket: (x, y, toY, colors) => {
        if (reduced || list.length >= MAX_PARTICLES) return;
        const now = performance.now();
        // Doba letu tak, aby raketa zpomalila zhruba ve výšce `toY`.
        const g = 0.12;
        const vy = -Math.sqrt(2 * g * Math.max(60, y - toY));
        const frames = -vy / g;
        list.push({ kind: 'rocket', x, y, px: x, py: y, vx: rand(-0.6, 0.6), vy, g, drag: 1, size: 3, rot: 0, vr: 0, color: '#FFE8A8', born: now, life: frames * 16.67 * 0.92, round: true, burstColors: colors ?? BRAND_FX_COLORS });
        kick();
      },
      clear: () => {
        list.length = 0;
      },
    };
    ready.current(api);
    return () => {
      ready.current(null);
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', fit);
      list.length = 0;
    };
  }, [reduced]);

  return <canvas ref={ref} aria-hidden className={className} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', ...style }} />;
}

/** Pohodlný hook: `const fx = useParticles(); <ParticleCanvas onReady={fx.onReady} />; fx.api()?.burst(...)`. */
export function useParticles(): { onReady: (api: ParticleApi | null) => void; api: () => ParticleApi | null } {
  const ref = useRef<ParticleApi | null>(null);
  const onReady = useCallback((a: ParticleApi | null) => {
    ref.current = a;
  }, []);
  const api = useCallback(() => ref.current, []);
  return { onReady, api };
}
