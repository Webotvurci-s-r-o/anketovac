// Plátno — arénové hlášky („Turkey!“, „Blesková rána!“ + jméno) podle společné smlouvy `deriveCallouts`.
// Fronta: z jednoho přechodu stavu nejvýš 2 hlášky po ~1,8 s. Nový přechod s hláškami přeruší starou frontu
// (rychle odklikaný Kapitán nemá vidět hlášky z minulé scény). Nápis zabírá jen střední pás a pak zmizí,
// takže správnou odpověď (popisky dole) nikdy nepřekryje trvale.
import { FunSticker } from '../components/FunSticker.tsx';
import './crew.css';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PublicGameState } from '../../shared/types.ts';
import { deriveCallouts } from '../lib/callouts.ts';
import type { Callout, CalloutId } from '../lib/callouts.ts';
import { useReducedMotion } from '../lib/device.ts';
import './callout.css';

export const CALLOUT_MS = 1800;
const MAX_PER_TRANSITION = 2;

type Tone = 'fire' | 'bolt' | 'sea' | 'gold' | 'storm' | 'start';

/** Vtipná nálepka po stranách hlášky (assets/fun, offline). */
const STICKER: Partial<Record<CalloutId, string>> = {
  first_blood: 'parrot_laugh',
  streak_3: 'octopus_clap',
  streak_4: 'octopus_clap',
  streak_5: 'shark_cool',
  streak_6: 'fireworks_ship',
  lightning: 'shark_cool',
  flawless: 'octopus_clap',
  wipeout: 'ship_sinking',
  comeback: 'shark_cool',
  new_leader: 'captain_crown',
  underdog: 'parrot_laugh',
  last_question: 'spyglass',
  cannon_ready: 'cannonball',
};

const LOOK: Record<CalloutId, { icon: string; tone: Tone }> = {
  first_blood: { icon: '🎣', tone: 'fire' },
  streak_2: { icon: '🔥', tone: 'fire' },
  streak_3: { icon: '🦃', tone: 'fire' },
  streak_4: { icon: '🍖', tone: 'fire' },
  streak_5: { icon: '🖐️', tone: 'fire' },
  streak_6: { icon: '☄️', tone: 'fire' },
  lightning: { icon: '⚡', tone: 'bolt' },
  flawless: { icon: '⚓', tone: 'sea' },
  wipeout: { icon: '🌊', tone: 'storm' },
  comeback: { icon: '🚀', tone: 'bolt' },
  new_leader: { icon: '👑', tone: 'gold' },
  underdog: { icon: '🐺', tone: 'gold' },
  last_question: { icon: '🏁', tone: 'start' },
  game_start: { icon: '⛵', tone: 'start' },
  cannon_ready: { icon: '💣', tone: 'storm' },
};

interface Shown extends Callout {
  key: number;
}

/** Délka nápisu → velikost písma (dlouhé „Všichni pod vodou!“ se musí vejít na šířku 1920). */
function titleSize(title: string): number {
  const n = title.length;
  if (n <= 8) return 210;
  if (n <= 12) return 176;
  if (n <= 16) return 148;
  return 128;
}

const SHARDS = Array.from({ length: 14 }, (_, i) => i);

export function CalloutOverlay({ state }: { state: PublicGameState }) {
  const reduced = useReducedMotion();
  const prev = useRef<PublicGameState | null>(null);
  const [current, setCurrent] = useState<Shown | null>(null);
  const queue = useRef<Callout[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);
  const host = useRef<HTMLDivElement>(null);

  const playNext = (): void => {
    window.clearTimeout(timer.current);
    const next = queue.current.shift();
    if (!next) {
      setCurrent(null);
      return;
    }
    seq.current += 1;
    setCurrent({ ...next, key: seq.current });
    timer.current = window.setTimeout(playNext, CALLOUT_MS);
  };

  useEffect(() => {
    const before = prev.current;
    prev.current = state;
    // Stupně vítězů mají vlastní dramaturgii: hlášky z poslední otázky do nich nepřetékají.
    if (state.status === 'podium' || state.status === 'finished') {
      if (before?.status !== state.status) {
        queue.current = [];
        window.clearTimeout(timer.current);
        setCurrent(null);
      }
      return;
    }
    // První stav po načtení plátna (reload uprostřed hry) nehlásí nic kromě startu — ten je přímo v úvodu.
    const list = deriveCallouts(before, state);
    if (list.length === 0) return;
    queue.current = list.slice(0, MAX_PER_TRANSITION);
    playNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Otřes celé scény při nárazu nápisu (jen bez omezeného pohybu).
  useEffect(() => {
    if (!current || reduced) return;
    const stage = host.current?.closest('.scr-stage');
    if (!stage) return;
    stage.removeAttribute('data-shake');
    // Reflow, ať se animace spustí znovu i u druhé hlášky za sebou.
    void (stage as HTMLElement).offsetWidth;
    stage.setAttribute('data-shake', current.id.startsWith('streak') || current.id === 'wipeout' ? 'hard' : 'soft');
    const t = window.setTimeout(() => stage.removeAttribute('data-shake'), 520);
    return () => window.clearTimeout(t);
  }, [current, reduced]);

  const look = current ? LOOK[current.id] : null;
  return (
    <div ref={host} className={`co ${reduced ? 'co--reduced' : ''}`} aria-live="polite" aria-atomic="true">
      {current && look && (
        <div key={current.key} className={`co-item co--${look.tone}`} data-testid="callout" data-callout={current.id} style={{ '--co-ms': `${CALLOUT_MS}ms`, '--co-size': `${titleSize(current.title)}px` } as CSSProperties}>
          <div className="co-flash" />
          <div className="co-band">
            <div className="co-band-stripes" />
          </div>
          <div className="co-ring" />
          <div className="co-shards">
            {SHARDS.map((i) => (
              <i key={i} style={{ '--a': `${(i / SHARDS.length) * 360 + (i % 2) * 9}deg`, '--dist': `${360 + (i % 3) * 140}px` } as CSSProperties} />
            ))}
          </div>
          {STICKER[current.id] && (
            <>
              <FunSticker id={STICKER[current.id]} anim="pop" size={220} decorative className="co-sticker co-sticker--l" delay={0.15} />
              <FunSticker id={STICKER[current.id]} anim="pop" size={220} decorative className="co-sticker co-sticker--r" delay={0.3} />
            </>
          )}
          <div className="co-content">
            <span className="co-icon" aria-hidden>
              {look.icon}
            </span>
            <p className="co-title" data-text={current.title}>
              {current.title}
            </p>
            {current.subtitle && <p className="co-sub">{current.subtitle}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
