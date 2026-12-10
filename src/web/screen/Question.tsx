// Plátno — otázka: úvod, odpovídání (odpočet + počítadlo), vyhodnocení (graf, správná se rozsvítí).
import { OrderBadge } from './Crew.tsx';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PublicGameState, PublicQuestion } from '../../shared/types.ts';
import { formatPoints } from '../lib/game.ts';
import { safeImageSrc } from '../lib/image.ts';
import { sound } from '../lib/sound.ts';
import { useReducedMotion } from '../lib/device.ts';
import { AnswerIcon, Kocabka, Waves, answerColor } from '../components/brand.tsx';
import vlnkaUrl from '../../../assets/brand/vlnka.svg?url';
import { CountUp } from '../components/effects.tsx';
import { ParticleCanvas, useParticles } from '../components/particles.tsx';
import { OrderReveal, OrderTiles } from './OrderQuestion.tsx';

function QuestionBadges({ q }: { q: PublicQuestion }) {
  return (
    <>
      {q.pointsMultiplier === 2 && <span className="scr-badge scr-badge--gold">Dvojnásobné body</span>}
      {q.pointsMultiplier === 0 && <span className="scr-badge">Bez bodů</span>}
    </>
  );
}

/** Obrázek otázky (jen bezpečné URL, viz `safeImageSrc`); bez platného obrázku nevykreslí nic. */
function QuestionImage({ q, className }: { q: PublicQuestion; className: string }) {
  const src = safeImageSrc(q.image);
  if (!src) return null;
  return (
    <div className={`scr-qimg ${className}`} data-testid="screen-question-image">
      <img src={src} alt="" referrerPolicy="no-referrer" />
    </div>
  );
}

function Kicker({ state }: { state: PublicGameState }) {
  return (
    <p className="scr-kicker">
      Otázka <span className="num">{state.questionIndex + 1}</span> z <span className="num">{state.questionCount}</span>
    </p>
  );
}

export function IntroView({ state, remaining }: { state: PublicGameState; remaining: number | null }) {
  const q = state.question;
  const total = state.config.introSec * 1000;
  const frac = remaining === null || total <= 0 ? 0 : 1 - remaining / total;
  if (!q) return null;
  const hasImage = safeImageSrc(q.image) !== null;
  const ghost = remaining === null ? null : Math.max(1, Math.ceil(remaining / 1000));
  return (
    <div className={`scr-intro ${hasImage ? 'has-image' : ''}`}>
      <div className="scr-intro-ghost" aria-hidden>
        <AnimatePresence>
          {ghost !== null && (
            <motion.span key={ghost} className="num" initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.7, opacity: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
              {ghost}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="scr-intro-top">
        <Kicker state={state} />
        <QuestionBadges q={q} />
        <OrderBadge state={state} big />
      </div>
      <div className="scr-intro-body">
        <motion.h1 className="scr-intro-text" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 160, damping: 20 }}>
          {q.text}
        </motion.h1>
        <QuestionImage q={q} className="scr-qimg--intro" />
      </div>
      <div className="scr-intro-bar" aria-hidden>
        <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, frac))})` }} />
      </div>
      <p className="scr-intro-hint" data-testid="intro-countdown">
        Čti otázku…{ghost !== null && <span className="num"> {ghost}</span>}
      </p>
      <div className="scr-intro-sea" aria-hidden>
        <Kocabka className="scr-intro-boat" />
        <Waves scale={0.7} color="var(--line)" speed={24} />
      </div>
    </div>
  );
}

/** Odpočet: kruh se vyprazdňuje, ke konci mění barvu a zrychluje pulz i tikání. */
function Countdown({ remaining, totalMs, paused }: { remaining: number | null; totalMs: number; paused: boolean }) {
  const ms = remaining ?? totalMs;
  const frac = Math.max(0, Math.min(1, ms / totalMs));
  const secs = Math.ceil(ms / 1000);
  const color = frac > 0.5 ? 'var(--aquamarine)' : frac > 0.25 ? 'var(--answer-3)' : 'var(--error)';
  const pulse = Math.max(0.28, Math.min(1.4, (ms / 1000) * 0.12));
  const R = 92;
  const C = 2 * Math.PI * R;

  // Tikání: každou vteřinu, posledních 5 s dvakrát za vteřinu a ostřeji.
  const lastBucket = useRef<number | null>(null);
  useEffect(() => {
    if (paused || remaining === null || remaining <= 0) return;
    const urgent = remaining <= 5000;
    const bucket = urgent ? Math.ceil(remaining / 500) : Math.ceil(remaining / 1000) * 10;
    if (lastBucket.current !== null && lastBucket.current !== bucket) sound.tick(urgent, remaining);
    lastBucket.current = bucket;
  }, [remaining, paused]);

  const final = !paused && remaining !== null && ms <= 5000 && ms > 0;
  return (
    <div className={`scr-countdown ${frac <= 0.25 ? 'is-urgent' : ''} ${final ? 'is-final' : ''}`} style={{ '--cd-color': color, '--cd-pulse': `${pulse}s`, '--cd-rot': `${(1 - frac) * 540}deg` } as CSSProperties} data-testid="countdown">
      <AnswerIcon index={0} className="scr-countdown-helm" />
      <svg viewBox="0 0 200 200" aria-hidden>
        <circle cx="100" cy="100" r={R} className="scr-countdown-track" />
        <circle cx="100" cy="100" r={R + 4} className="scr-countdown-ticks" />
        <circle cx="100" cy="100" r={R} className="scr-countdown-arc" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
      </svg>
      {final && <span key={secs} className="scr-countdown-shock" aria-hidden />}
      <span key={final ? secs : 'n'} className={`scr-countdown-num num ${final ? 'is-pop' : ''}`}>
        {secs}
      </span>
    </div>
  );
}

function AnsweredCounter({ answered, total }: { answered: number; total: number }) {
  const [bump, setBump] = useState(0);
  const prev = useRef(answered);
  useEffect(() => {
    if (answered !== prev.current) setBump((b) => b + 1);
    prev.current = answered;
  }, [answered]);
  return (
    <div className="scr-answered" data-testid="answered-counter">
      <span className="scr-answered-label">odpovědělo</span>
      <motion.span key={bump} className="scr-answered-num num" initial={{ scale: 1.35, color: '#6AEACA' }} animate={{ scale: 1, color: '#FFFFFF' }} transition={{ duration: 0.35 }}>
        <CountUp value={answered} duration={250} />
        <span className="scr-answered-total">/{total}</span>
      </motion.span>
    </div>
  );
}

function AnswerTiles({ q, correct, distribution, revealed }: { q: PublicQuestion; correct?: number[]; distribution?: number[]; revealed: boolean }) {
  const n = q.answers.length;
  return (
    <div className={`scr-tiles scr-tiles--${n}`}>
      {q.answers.map((a, i) => {
        const isCorrect = correct?.includes(a.index) ?? false;
        const dim = revealed && !isCorrect;
        return (
          <motion.div
            key={a.index}
            className={`scr-tile ${isCorrect ? 'is-correct' : ''} ${dim ? 'is-dim' : ''}`}
            style={{ background: answerColor(a.index), '--float-delay': `${-i * 0.9}s` } as CSSProperties}
            initial={{ opacity: 0, y: 90, rotate: i % 2 ? 3 : -3, scale: 0.85 }}
            animate={{ opacity: dim ? 0.28 : 1, y: 0, rotate: 0, scale: isCorrect ? 1.02 : 1 }}
            transition={{ delay: revealed ? 0 : 0.05 + i * 0.08, type: 'spring', stiffness: 260, damping: 18 }}
          >
            <span className="scr-tile-shine" aria-hidden style={{ animationDelay: `${1.2 + i * 0.35}s` }} />
            <AnswerIcon index={a.index} className="scr-tile-icon" />
            <span className="scr-tile-text">{a.text}</span>
            {distribution && <span className="scr-tile-count num">{distribution[a.index] ?? 0}</span>}
          </motion.div>
        );
      })}
    </div>
  );
}

export function AnsweringView({ state, remaining }: { state: PublicGameState; remaining: number | null }) {
  const q = state.question;
  if (!q) return null;
  const hasImage = safeImageSrc(q.image) !== null;
  const finalSecs = !state.paused && remaining !== null && remaining <= 5000 && remaining > 0 ? Math.ceil(remaining / 1000) : null;
  return (
    <div className={`scr-question ${hasImage ? 'has-image' : ''} ${finalSecs !== null ? 'is-final' : ''}`}>
      {finalSecs !== null && <div key={finalSecs} className="scr-final-pulse" aria-hidden />}
      <header className="scr-question-head">
        <div className="scr-question-meta">
          <Kicker state={state} />
          <QuestionBadges q={q} />
          <OrderBadge state={state} />
        </div>
        <h1 className="scr-question-text" data-testid="screen-question">
          {q.text}
        </h1>
        <QuestionImage q={q} className="scr-qimg--question" />
        <Countdown remaining={remaining} totalMs={q.timeLimitSec * 1000} paused={state.paused} />
      </header>
      {q.type === 'order' ? <OrderTiles q={q} /> : <AnswerTiles q={q} revealed={false} />}
      <footer className="scr-question-foot">
        <AnsweredCounter answered={state.answeredCount} total={state.playerCount} />
      </footer>
    </div>
  );
}

export function RevealView({ state }: { state: PublicGameState }) {
  const q = state.question;
  const r = state.reveal;
  const reduced = useReducedMotion();
  const fx = useParticles();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    sound.ding();
  }, []);
  // Šplouchnutí + konfety nad správným sloupcem, jakmile dorostl (sloupce rostou ~1 s).
  useEffect(() => {
    if (reduced || !r) return;
    const t = window.setTimeout(() => {
      const el = root.current;
      const api = fx.api();
      if (!el || !api) return;
      const box = el.getBoundingClientRect();
      const k = el.offsetWidth > 0 ? box.width / el.offsetWidth : 1;
      const bars = el.querySelectorAll<HTMLElement>('.scr-col.is-correct .scr-col-bar');
      bars.forEach((bar) => {
        const b = bar.getBoundingClientRect();
        const x = (b.left + b.width / 2 - box.left) / k;
        const y = (b.top - box.top) / k;
        const color = bar.style.background || '#6AEACA';
        api.burst({ x, y, kind: 'drop', count: 46, colors: [color, '#FFFFFF', '#6AEACA'], speed: [7, 17], angle: -90, spread: 110, life: [700, 1300] });
        api.burst({ x, y, kind: 'confetti', count: r.correctCount > 0 ? 110 : 0, speed: [9, 22], angle: -90, spread: 120 });
      });
    }, 1050);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, r?.correctIndexes.join(',')]);
  if (!q || !r) return null;
  const max = Math.max(1, ...r.distribution);
  const pct = state.playerCount > 0 ? Math.round((r.correctCount / state.playerCount) * 100) : 0;

  return (
    <div className={`scr-reveal ${r.correctCount === 0 ? 'is-wipeout' : ''}`} data-testid="screen-reveal" ref={root}>
      <ParticleCanvas onReady={fx.onReady} style={{ zIndex: 5 }} />
      <header className={`scr-reveal-head ${safeImageSrc(q.image) ? 'has-image' : ''}`}>
        <Kicker state={state} />
        <h1 className="scr-reveal-text">{q.text}</h1>
        <QuestionImage q={q} className="scr-qimg--reveal" />
      </header>

      {q.type === 'order' ? <OrderReveal q={q} r={r} playerCount={state.playerCount} /> : (
      <div className={`scr-chart scr-chart--${q.answers.length}`} style={{ '--wave-url': `url("${vlnkaUrl}")` } as CSSProperties}>
        {q.answers.map((a, i) => {
          const count = r.distribution[a.index] ?? 0;
          const isCorrect = r.correctIndexes.includes(a.index);
          const dim = !isCorrect;
          const h = (count / max) * 100;
          return (
            <div key={a.index} className={`scr-col ${isCorrect ? 'is-correct' : ''} ${dim ? 'is-dim' : ''}`} data-correct={isCorrect || undefined}>
              <div className="scr-col-bar-wrap">
                <motion.div
                  className="scr-col-bar"
                  style={{ background: answerColor(a.index) }}
                  initial={reduced ? false : { height: '0%' }}
                  animate={{ height: `${Math.max(h, 1.5)}%` }}
                  transition={{ delay: 0.15 + i * 0.08, duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                >
                  <span className="scr-col-count num">
                    <CountUp value={count} from={0} duration={reduced ? 0 : 1000} />
                  </span>
                </motion.div>
              </div>
              <div className="scr-col-label" style={{ background: answerColor(a.index) }}>
                <AnswerIcon index={a.index} className="scr-col-icon" />
                <span className="scr-col-text">{a.text}</span>
                {isCorrect && (
                  <span className="scr-col-check" aria-label="Správná odpověď">
                    ✓
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}

      <footer className="scr-reveal-foot">
        {r.explanation ? (
          <div className="scr-explain">
            <span className="scr-explain-label">Proč</span>
            <p>{r.explanation}</p>
          </div>
        ) : (
          <div className="scr-explain scr-explain--plain">
            <p>{q.type === 'order' ? 'Přesně seřadilo' : 'Správně odpovědělo'} {r.correctCount} z {state.playerCount} ({pct} %).</p>
          </div>
        )}
        <div className="scr-reveal-side">
          {r.explanation && (
            <p className="scr-reveal-stat">
              Správně <strong className="num">{r.correctCount}</strong> z <span className="num">{state.playerCount}</span>
            </p>
          )}
          {r.fastest && (
            <p className="scr-reveal-stat">
              Nejrychlejší prst: <strong>{r.fastest.name}</strong> <span className="num">({(r.fastest.timeMs / 1000).toFixed(1).replace('.', ',')} s)</span>
            </p>
          )}
          {r.underdogWins.slice(0, 3).map((u, i) => (
            <motion.p key={u.playerId} className="scr-underdog-win" initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 1 + i * 0.3, type: 'spring', stiffness: 260, damping: 20 }}>
              Underdog úlovek! <strong>{u.name}</strong> ×{String(u.multiplier).replace('.', ',')} <span className="num">+{formatPoints(u.points)}</span>
            </motion.p>
          ))}
        </div>
      </footer>
    </div>
  );
}
