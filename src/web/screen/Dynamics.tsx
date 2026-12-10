// Plátno: kolo štěstí (kasino) a zvraty „Bouře na obzoru!“ — překryvy nad scoreboardem, odznak zvratu v úvodu otázky.
// Výsledek kola i zvrat rozhoduje server; plátno jen animuje dojezd na `casino.segment`.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PublicGameState } from '../../shared/types.ts';
import { CASINO_DEFS, CASINO_SPIN_ANIM_MS, CASINO_WHEEL, casinoLabel, TWIST_DEFS } from '../../shared/dynamics.ts';
import { Avatar } from '../components/avatar.tsx';
import { funImageOr } from '../lib/funAssets.ts';
import { formatPoints } from '../lib/game.ts';
import { sound } from '../lib/sound.ts';
import type { VoiceId } from '../lib/voices.ts';
import './dynamics.css';

const SEG = 360 / CASINO_WHEEL.length;

/** Natočení kola tak, aby výseč `segment` stála pod ukazatelem nahoře (+ 6 celých otáček). */
export function wheelAngle(segment: number): number {
  return 360 * 6 - (segment * SEG + SEG / 2);
}

function Sticker({ ids, size, className = '' }: { ids: string[]; size: number; className?: string }) {
  const img = funImageOr(...ids);
  if (!img) return null;
  return <img className={`dyn-sticker ${className}`} src={img.url} alt="" width={size} height={size} draggable={false} />;
}

export function Wheel({ state, offset, size }: { state: PublicGameState; offset: number; size: number }) {
  const c = state.casino;
  const cfg = state.config;
  const r = size / 2;
  const spun = c?.phase === 'result' && c.segment !== null && c.spunAt !== null;
  const elapsed = spun ? Date.now() + offset - (c.spunAt as number) : 0;
  const remainingMs = spun ? Math.max(0, CASINO_SPIN_ANIM_MS - elapsed) : 0;
  const target = spun ? wheelAngle(c.segment as number) : 0;
  return (
    <div className="dyn-wheel" style={{ width: size, height: size }}>
      <span className="dyn-wheel-pointer" aria-hidden>
        ▼
      </span>
      <motion.svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className={spun ? '' : 'dyn-wheel-idle'}
        initial={false}
        animate={{ rotate: target }}
        transition={spun ? { duration: remainingMs / 1000, ease: [0.12, 0.8, 0.18, 1] } : { duration: 0 }}
        data-testid="casino-wheel"
      >
        {CASINO_WHEEL.map((o, i) => {
          const a0 = ((i * SEG - 90) * Math.PI) / 180;
          const a1 = (((i + 1) * SEG - 90) * Math.PI) / 180;
          const mid = (((i + 0.5) * SEG - 90) * Math.PI) / 180;
          const path = `M${r},${r} L${r + r * Math.cos(a0)},${r + r * Math.sin(a0)} A${r},${r} 0 0 1 ${r + r * Math.cos(a1)},${r + r * Math.sin(a1)} Z`;
          const tx = r + r * 0.67 * Math.cos(mid);
          const ty = r + r * 0.67 * Math.sin(mid);
          const def = CASINO_DEFS[o];
          return (
            <g key={i}>
              <path d={path} fill={def.color} stroke="#000b22" strokeWidth={size / 120} />
              <g transform={`translate(${tx} ${ty}) rotate(${(i + 0.5) * SEG})`}>
                <text textAnchor="middle" y={-size * 0.02} fontSize={size * 0.075} aria-hidden>
                  {def.icon}
                </text>
                <text textAnchor="middle" y={size * 0.06} fontSize={size * (casinoLabel(o, cfg).length > 5 ? 0.031 : 0.045)} fontWeight={800} fill="#000b22">
                  {casinoLabel(o, cfg)}
                </text>
              </g>
            </g>
          );
        })}
        <circle cx={r} cy={r} r={r * 0.1} fill="#000b22" stroke="#ffd166" strokeWidth={size / 70} />
      </motion.svg>
    </div>
  );
}

/** Kolo štěstí přes celé plátno (fáze uvnitř scoreboardu). */
export function CasinoOverlay({ state, offset, remaining }: { state: PublicGameState; offset: number; remaining: number | null }) {
  const c = state.status === 'scoreboard' ? state.casino : null;
  const played = useRef<string>('');
  const [, force] = useState(0);
  // Po dojezdu kola překreslit (bez časovače fáze se plátno samo nepřekresluje).
  useEffect(() => {
    if (c?.phase !== 'result' || !c.spunAt) return;
    const left = CASINO_SPIN_ANIM_MS - (Date.now() + offset - c.spunAt);
    if (left <= 0) return;
    const t = window.setTimeout(() => force((n) => n + 1), left + 50);
    return () => window.clearTimeout(t);
  }, [c?.id, c?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!c) return;
    const key = `${c.id}:${c.phase}`;
    if (played.current === key) return;
    played.current = key;
    if (c.phase === 'waiting') {
      sound.voice('casino_spin' as VoiceId);
      sound.shipBell();
      return;
    }
    sound.drumroll(CASINO_SPIN_ANIM_MS / 1000 - 0.4);
    const elapsed = c.spunAt ? Date.now() + offset - c.spunAt : 0;
    const t = window.setTimeout(
      () => {
        if (c.outcome === 'jackpot') {
          sound.leaderFanfare();
          sound.voice('casino_jackpot' as VoiceId);
        } else if (c.outcome === 'shark') {
          sound.sadTrombone();
          sound.voice('casino_bust' as VoiceId);
        } else {
          sound.coins();
          sound.cheer();
        }
      },
      Math.max(0, CASINO_SPIN_ANIM_MS - elapsed),
    );
    return () => window.clearTimeout(t);
  }, [c?.id, c?.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const showResult = c?.phase === 'result' && c.spunAt !== null && Date.now() + offset - c.spunAt >= CASINO_SPIN_ANIM_MS - 100;
  const secs = c?.phase === 'waiting' && remaining !== null ? Math.ceil(remaining / 1000) : null;
  return (
    <AnimatePresence>
      {c && (
        <motion.div key={c.id} className="dyn-overlay dyn-casino" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="screen-casino" data-phase={c.phase}>
          <div className="dyn-casino-side">
            <p className="dyn-kicker">🎰 Kolo štěstí</p>
            <div className="dyn-casino-who">
              <Avatar emoji={c.player.emoji} color={c.player.color} size={140} />
              <h1>{c.player.name}</h1>
              <p className="dyn-casino-why">má sérii {state.config.casinoEveryStreak} správných v řadě!</p>
            </div>
            <AnimatePresence mode="wait">
              {c.phase === 'waiting' ? (
                <motion.p key="wait" className="dyn-casino-cta" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}>
                  Roztoč kolo na mobilu!{secs !== null && <span className="num"> {secs}</span>}
                </motion.p>
              ) : showResult && c.outcome ? (
                <motion.div
                  key="res"
                  className={`dyn-casino-result ${CASINO_DEFS[c.outcome].good ? 'is-good' : 'is-bad'}`}
                  initial={{ scale: 2, rotate: -10, opacity: 0 }}
                  animate={{ scale: 1, rotate: -3, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 14 }}
                  data-testid="screen-casino-result"
                >
                  <span className="dyn-casino-result-icon">{CASINO_DEFS[c.outcome].icon}</span>
                  <span>{c.text}</span>
                  {c.pointsDelta !== 0 && <span className="num dyn-casino-delta">{c.pointsDelta > 0 ? `+${formatPoints(c.pointsDelta)}` : `−${formatPoints(-c.pointsDelta)}`}</span>}
                </motion.div>
              ) : (
                <motion.p key="spin" className="dyn-casino-cta" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  Točí se…
                </motion.p>
              )}
            </AnimatePresence>
          </div>
          <div className="dyn-casino-stage">
            <Wheel state={state} offset={offset} size={760} />
            <Sticker ids={['casino_wheel', 'slot_machine', 'treasure_chest']} size={200} className="dyn-casino-sticker" />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Zvrat: celoobrazovková karta při oznámení, malý odznak v úvodu a při odpovídání. */
export function TwistOverlay({ state }: { state: PublicGameState }) {
  const t = state.twist;
  const announce = t?.phase === 'announce' && state.status === 'scoreboard';
  const played = useRef('');
  useEffect(() => {
    if (!t || !announce || played.current === t.id) return;
    played.current = t.id;
    sound.fogHorn();
    sound.voice('twist_announce' as VoiceId);
    const id = TWIST_DEFS[t.type].voice as VoiceId;
    const timer = window.setTimeout(() => sound.voice(id), 900);
    return () => window.clearTimeout(timer);
  }, [t?.id, announce]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!t) return null;
  const def = TWIST_DEFS[t.type];
  if (announce) {
    return (
      <AnimatePresence>
        <motion.div key={t.id} className="dyn-overlay dyn-twist" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="screen-twist" data-twist={t.type}>
          <div className="dyn-twist-flash" aria-hidden />
          <motion.p className="dyn-twist-kicker" initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.1 }}>
            🌩️ Bouře na obzoru!
          </motion.p>
          <motion.div className="dyn-twist-card" initial={{ scale: 0.4, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ delay: 0.5, type: 'spring', stiffness: 200, damping: 13 }}>
            <Sticker ids={[def.sticker, 'storm_cloud', def.fallbackSticker]} size={220} className="dyn-twist-sticker" />
            <h1>
              <span aria-hidden>{t.icon}</span> {t.title}
            </h1>
            <p className="dyn-twist-text">{t.text}</p>
            {t.lucky.length > 0 && (
              <p className="dyn-twist-lucky">
                {t.lucky.map((l) => (
                  <span key={l.playerId}>
                    {l.emoji} {l.name}
                  </span>
                ))}
              </p>
            )}
            <p className="dyn-twist-for">Platí na otázku {t.forQuestionIndex + 1}</p>
          </motion.div>
        </motion.div>
      </AnimatePresence>
    );
  }
  if (t.phase === 'active' && (state.status === 'question_intro' || state.status === 'answering')) {
    return (
      <div className="dyn-twist-badge" data-testid="screen-twist-badge">
        <span aria-hidden>{t.icon}</span> {t.title}
      </div>
    );
  }
  return null;
}
