// Plátno — živé pozadí pod všemi scénami: světelné paprsky, třpyt, racci, bubliny a moře ve třech vrstvách (parallax).
// Vše jsou CSS transformace/opacity (kompozitor), žádný canvas; při omezeném pohybu stojí.
import type { CSSProperties } from 'react';
import vlnkaUrl from '../../../assets/brand/vlnka.svg?url';
import { Kocabka } from '../components/brand.tsx';
import './backdrop.css';

// Deterministické „náhodné“ rozmístění (stejné při každém renderu, žádné poskakování).
const seeded = (i: number, salt: number): number => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const SPARKLES = Array.from({ length: 26 }, (_, i) => ({ x: seeded(i, 1) * 100, y: seeded(i, 2) * 55, d: 2.5 + seeded(i, 3) * 4, delay: -seeded(i, 4) * 6, s: 2 + Math.round(seeded(i, 5) * 3) }));
const BUBBLES = Array.from({ length: 16 }, (_, i) => ({ x: 3 + seeded(i, 6) * 94, size: 8 + seeded(i, 7) * 22, d: 11 + seeded(i, 8) * 12, delay: -seeded(i, 9) * 20, sway: 10 + seeded(i, 10) * 30 }));
const GULLS = [
  { top: 13, d: 46, delay: -8, scale: 1 },
  { top: 19, d: 58, delay: -30, scale: 0.7 },
  { top: 9, d: 70, delay: -50, scale: 0.55 },
];

export type BackdropMood = 'calm' | 'tense' | 'bright' | 'gold';

export function moodFor(status: string): BackdropMood {
  if (status === 'answering') return 'tense';
  if (status === 'reveal' || status === 'scoreboard') return 'bright';
  if (status === 'podium' || status === 'finished') return 'gold';
  return 'calm';
}

function Gull({ style }: { style: CSSProperties }) {
  return (
    <div className="bd-gull" style={style}>
      <svg viewBox="0 0 60 24" aria-hidden>
        <path className="bd-gull-wing bd-gull-wing--l" d="M30 14 Q20 2 4 8" />
        <path className="bd-gull-wing bd-gull-wing--r" d="M30 14 Q40 2 56 8" />
      </svg>
    </div>
  );
}

export function SeaBackdrop({ status }: { status: string }) {
  const mood = moodFor(status);
  const wave = { '--bd-wave': `url("${vlnkaUrl}")` } as CSSProperties;
  return (
    <div className="bd" data-mood={mood} aria-hidden style={wave}>
      <div className="bd-glow bd-glow--a" />
      <div className="bd-glow bd-glow--b" />
      <div className="bd-rays">
        <span style={{ '--r': '-28deg', '--w': '220px', '--d': '13s', '--delay': '0s' } as CSSProperties} />
        <span style={{ '--r': '-18deg', '--w': '120px', '--d': '17s', '--delay': '-5s' } as CSSProperties} />
        <span style={{ '--r': '-8deg', '--w': '300px', '--d': '21s', '--delay': '-9s' } as CSSProperties} />
        <span style={{ '--r': '4deg', '--w': '160px', '--d': '15s', '--delay': '-3s' } as CSSProperties} />
      </div>
      <div className="bd-sparkles">
        {SPARKLES.map((s, i) => (
          <i key={i} style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, animationDuration: `${s.d}s`, animationDelay: `${s.delay}s` }} />
        ))}
      </div>
      <div className="bd-gulls">
        {GULLS.map((g, i) => (
          <Gull key={i} style={{ top: `${g.top}%`, animationDuration: `${g.d}s`, animationDelay: `${g.delay}s`, '--gs': g.scale } as CSSProperties} />
        ))}
      </div>
      <div className="bd-horizon">
        <div className="bd-horizon-boat">
          <Kocabka className="bd-horizon-kocabka" />
        </div>
      </div>
      <div className="bd-bubbles">
        {BUBBLES.map((b, i) => (
          <i key={i} style={{ left: `${b.x}%`, width: b.size, height: b.size, animationDuration: `${b.d}s`, animationDelay: `${b.delay}s`, '--sway': `${b.sway}px` } as CSSProperties} />
        ))}
      </div>
      <div className="bd-sea">
        <div className="bd-layer bd-layer--3">
          <div className="bd-wave" />
          <div className="bd-water" />
        </div>
        <div className="bd-layer bd-layer--2">
          <div className="bd-wave" />
          <div className="bd-water" />
        </div>
        <div className="bd-layer bd-layer--1">
          <div className="bd-wave" />
          <div className="bd-water" />
        </div>
      </div>
      <div className="bd-vignette" />
    </div>
  );
}
