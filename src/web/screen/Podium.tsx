// Plátno — stupně vítězů: odhalení 3 → 2 → 1 s napětím, konfety, ohňostroj, kocábka připluje s vítězem (fáze `stands`).
// Další Enter: celková tabulka (`table`), pak ocenění posádky (Awards.tsx), na konci souhrn (`final`).
import { KingCard, TeamStand } from './Crew.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { LeaderboardEntry, PublicGameState } from '../../shared/types.ts';
import { AWARD_ICONS, AWARD_SUBTITLES, awardValue, formatPoints } from '../lib/game.ts';
import { sound } from '../lib/sound.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Kocabka, Logo, Waves } from '../components/brand.tsx';
import { Confetti, CountUp } from '../components/effects.tsx';
import { ParticleCanvas, useParticles } from '../components/particles.tsx';

const FIREWORK_SETS = [
  ['#FFD166', '#FFFFFF'],
  ['#6AEACA', '#FFFFFF'],
  ['#FF7A6B', '#FFD166'],
  ['#A99BFF', '#6CC4FF'],
  ['#FF9ED8', '#FFFFFF'],
];

/** Ohňostroj: od vyhlášení vítěze hustě ~9 s, pak občas jedna raketa (nejdýl 40 s — šetří výkon). */
function useFireworks(active: boolean, api: () => ReturnType<ReturnType<typeof useParticles>['api']>): void {
  useEffect(() => {
    if (!active) return;
    const started = performance.now();
    let n = 0;
    let t = 0;
    const launch = (): void => {
      const a = api();
      const age = performance.now() - started;
      if (a) {
        const count = age < 9000 ? 1 + (n % 2) : 1;
        for (let i = 0; i < count; i++) {
          const x = 220 + Math.random() * 1480;
          a.rocket(x, 1080, 140 + Math.random() * 360, FIREWORK_SETS[(n + i) % FIREWORK_SETS.length]);
        }
      }
      n += 1;
      if (age < 40000) t = window.setTimeout(launch, age < 9000 ? 420 + Math.random() * 260 : 1500 + Math.random() * 1400);
    };
    launch();
    return () => window.clearTimeout(t);
  }, [active, api]);
}

/**
 * Fáze odhalení ve `stands`: 0 = napětí, 1 = třetí, 2 = druhý, 3 = vítěz (zůstane, dokud moderátor nepustí tabulku).
 * 4 = tabulka (`table`) nebo souhrn s oceněními (`final`).
 */
const TIMELINE_MS = [0, 2200, 4800, 8200];

export function PodiumView({ state }: { state: PublicGameState }) {
  const reduced = useReducedMotion();
  const stage = state.podium?.stage ?? (state.status === 'finished' ? 'final' : 'stands');
  const instant = reduced || stage !== 'stands';
  const showAwards = stage === 'final';
  const [phase, setPhase] = useState(instant ? 4 : 0);
  // Hra se uzavřela (nebo se zapnul omezený pohyb) uprostřed vyhlašování → rovnou finální fáze.
  useEffect(() => {
    if (instant) setPhase(4);
  }, [instant]);
  const [burst, setBurst] = useState(0);
  const top = state.podium?.top ?? [];
  const board = state.leaderboard ?? top;
  const awards = state.podium?.awards ?? [];

  useEffect(() => {
    if (instant) return;
    const timers = TIMELINE_MS.slice(1).map((ms, i) =>
      window.setTimeout(() => {
        const next = i + 1;
        setPhase(next);
        if (next === 1 || next === 2) sound.drumroll(1.6);
        if (next === 3) {
          sound.fanfare();
          window.setTimeout(() => sound.voice('winner'), 1200);
          setBurst((b) => b + 1);
        }
      }, ms),
    );
    sound.drumroll(1.8);
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [instant]);

  // Celková tabulka: krátké víření a jásot, ať přechod není potichu.
  useEffect(() => {
    if (stage !== 'table' || reduced) return;
    sound.whoosh();
    const t = window.setTimeout(() => sound.coins(), 400);
    return () => window.clearTimeout(t);
  }, [stage, reduced]);

  const fireworks = useParticles();
  useFireworks(phase >= 3 && !reduced, fireworks.api);

  // Stupně podle serverového `rank` (ne podle pozice v poli): při shodě 1, 1, 3 stojí spoluvítězové na stejném stupni.
  const onStand = (place: 1 | 2 | 3): LeaderboardEntry[] => top.filter((e) => Math.min(3, Math.max(1, e.rank)) === place);
  // Posádky: na stupních stojí posádky (maskoti), nejlepší námořník je Král moří vedle.
  const teamStands = state.podium?.teams ?? [];
  const teamPodium = teamStands.length > 0;
  const teamsOn = (place: 1 | 2 | 3) => teamStands.filter((t) => Math.min(3, Math.max(1, t.rank)) === place && t.rank <= 3);

  return (
    <div className={`scr-podium ${phase >= 4 ? 'is-final' : ''} ${phase >= 3 ? 'has-winner' : ''} ${stage === 'table' ? 'is-table' : ''}`} data-testid="screen-podium" data-phase={phase} data-stage={stage}>
      <div className="scr-podium-spots" aria-hidden>
        <span className="scr-spot scr-spot--l" />
        <span className="scr-spot scr-spot--r" />
      </div>
      <div className="scr-podium-rays" aria-hidden />
      <ParticleCanvas onReady={fireworks.onReady} style={{ zIndex: 1 }} />
      <Confetti burst={burst} />
      <header className="scr-podium-head">
        <Logo className="scr-logo" />
        <AnimatePresence mode="wait">
          <motion.h1 key={phase >= 4 ? stage : 'podium'} className="scr-podium-title" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {phase >= 4 ? (stage === 'table' ? 'Celkové pořadí' : 'Doplouváme do přístavu') : phase === 0 ? 'A teď stupně vítězů…' : 'Stupně vítězů'}
          </motion.h1>
        </AnimatePresence>
      </header>

      <div className="scr-podium-body">
        <div className="scr-stands">
          {teamPodium ? (
            <>
              <TeamStand teams={teamsOn(2)} place={2} shown={phase >= 2} compact={phase >= 4} />
              <TeamStand teams={teamsOn(1)} place={1} shown={phase >= 3} compact={phase >= 4} />
              {teamStands.length >= 3 && <TeamStand teams={teamsOn(3)} place={3} shown={phase >= 1} compact={phase >= 4} />}
            </>
          ) : (
            <>
              <Stand entries={onStand(2)} place={2} shown={phase >= 2} compact={phase >= 4} />
              <Stand entries={onStand(1)} place={1} shown={phase >= 3} compact={phase >= 4} />
              <Stand entries={onStand(3)} place={3} shown={phase >= 1} compact={phase >= 4} />
            </>
          )}
        </div>
        {phase === 3 && <div className="cr-king-float">{teamPodium ? <KingCard state={state} /> : null}</div>}

        <AnimatePresence>
          {phase >= 4 && (
            <motion.aside className="scr-final" initial={{ opacity: 0, x: 80 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: instant ? 0 : 0.6 }} data-testid="screen-final">
              <KingCard state={state} compact />
              {showAwards && awards.length > 0 && (
                <section className={`scr-awards ${awards.length > 4 ? 'is-compact' : ''}`}>
                  {awards.map((a, i) => (
                    <motion.div key={a.type} className={`scr-award ${a.type === 'perfect_game' ? 'is-perfect' : ''}`} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: instant ? 0 : 0.3 + i * 0.25 }}>
                      <span className="scr-award-icon" aria-hidden>
                        {AWARD_ICONS[a.type]}
                      </span>
                      <span className="scr-award-title">
                        {a.title}
                        {AWARD_SUBTITLES[a.type] && <small className="scr-award-sub">{AWARD_SUBTITLES[a.type]}</small>}
                      </span>
                      <span className="scr-award-who">
                        <Avatar emoji={a.emoji} color={a.color} size={32} />
                        <span className="scr-award-name">{a.playerName}</span>
                      </span>
                      <span className="scr-award-value">{awardValue(a, state.questionCount)}</span>
                    </motion.div>
                  ))}
                </section>
              )}
              <FullTable board={board} animate={stage === 'table' && !reduced} big={stage === 'table'} />
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      <div className="scr-podium-sea" aria-hidden>
        <motion.div className="scr-podium-boat" initial={{ x: -2200 }} animate={{ x: phase >= 3 ? 0 : -2200 }} transition={{ duration: instant ? 0 : 3, ease: [0.22, 1, 0.36, 1] }}>
          <Kocabka className="scr-podium-kocabka" />
        </motion.div>
        <Waves scale={0.8} color="var(--line)" speed={26} reverse className="scr-wave-back" />
        <Waves scale={0.8} color="var(--aquamarine)" speed={16} />
      </div>
    </div>
  );
}

function Stand({ entries, place, shown, compact }: { entries: LeaderboardEntry[]; place: 1 | 2 | 3; shown: boolean; compact: boolean }) {
  const shared = entries.length > 1;
  const many = entries.length >= 3;
  const avatarSize = shared ? (many ? (compact ? 44 : 72) : compact ? 64 : place === 1 ? 112 : 96) : compact ? 96 : place === 1 ? 168 : 132;
  return (
    <div className={`scr-stand scr-stand--${place} ${compact ? 'is-compact' : ''} ${shared ? 'is-shared' : ''}`} data-place={place} data-count={entries.length}>
      <div className="scr-stand-group">
        <AnimatePresence>
          {shown &&
            entries.map((entry) => (
              <motion.div key={entry.playerId} className="scr-stand-who" initial={{ y: 80, opacity: 0, scale: 0.6 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 14 }}>
                {place === 1 && (
                  <motion.span className="scr-crown" aria-hidden initial={{ y: -420, rotate: -50, opacity: 0 }} animate={{ y: 0, rotate: 0, opacity: 1 }} transition={{ delay: compact ? 0 : 0.9, type: 'spring', stiffness: 220, damping: 9 }}>
                    👑
                  </motion.span>
                )}
                {place === 1 && <span className="scr-winner-halo" aria-hidden />}
                <Avatar emoji={entry.emoji} color={entry.color} size={avatarSize} isBot={entry.isBot} />
                <span className="scr-stand-name">{entry.name}</span>
                <span className="scr-stand-points">
                  <CountUp value={entry.points} duration={1200} /> b.
                </span>
              </motion.div>
            ))}
        </AnimatePresence>
      </div>
      <div className="scr-stand-block">
        <span className="num">{place}</span>
      </div>
    </div>
  );
}


/** Celá tabulka ve dvou sloupcích; počet řádků se přizpůsobí výšce, co se nevejde, shrne „+N dalších“. */
function FullTable({ board, animate, big }: { board: LeaderboardEntry[]; animate: boolean; big: boolean }) {
  const rowH = big ? 58 : 42;
  const pitch = rowH + 4;
  const ref = useRef<HTMLElement>(null);
  const [fit, setFit] = useState(10);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => setFit(Math.max(3, Math.floor((el.clientHeight + 4) / pitch)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pitch]);
  const sorted = [...board].sort((a, b) => a.rank - b.rank);
  const capacity = fit * 2;
  const rows = sorted.length > capacity ? sorted.slice(0, capacity - 1) : sorted;
  const hidden = sorted.length - rows.length;
  return (
    <section className={`scr-table ${big ? 'scr-table--big' : ''}`} ref={ref}>
      <ol style={{ gridTemplateRows: `repeat(${fit}, ${rowH}px)` }}>
        {rows.map((e, i) => (
          <motion.li key={e.playerId} initial={animate ? { opacity: 0, x: 60 } : false} animate={{ opacity: 1, x: 0 }} transition={{ delay: animate ? 0.35 + Math.min(i, 24) * 0.05 : 0, duration: 0.35 }}>
            <span className="scr-table-rank num">{e.rank}.</span>
            <Avatar emoji={e.emoji} color={e.color} size={30} isBot={e.isBot} />
            <span className="scr-table-name">{e.name}</span>
            <span className="scr-table-points num">{formatPoints(e.points)}</span>
          </motion.li>
        ))}
        {hidden > 0 && <li className="scr-table-more">+{hidden} dalších</li>}
      </ol>
    </section>
  );
}
