// Mobil — konec hry: během odhalování stupňů „Sleduj plátno…“, pak osobní karta „Tvoje plavba“ (`me.voyage` od serveru).
// Ocenění se na mobilu ukážou až po jejich vyhlášení na plátně (fáze `final`), ať mobil nic nevyzradí předem.
import { KingDecree } from './CrewUI.tsx';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { PlayerGameState, PlayerVoyage } from '../../shared/types.ts';
import { AWARD_ICONS, AWARD_SUBTITLES, formatPoints } from '../lib/game.ts';
import { useReducedMotion, vibrate } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Button, Kocabka } from '../components/brand.tsx';
import { CountUp } from '../components/effects.tsx';
import { CorrectBurst } from './PlayerFx.tsx';
import { ReactionBar } from './ReactionBar.tsx';
import './voyage.css';

const MEDALS: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

function verdict(v: PlayerVoyage): string {
  if (v.rank === 1) return 'Kapitán celé flotily!';
  if (v.rank <= 3) return 'Na stupních vítězů!';
  if (v.worstRank !== null && v.worstRank - v.rank >= 3) return `Z ${v.worstRank}. místa až sem. Parádní obrat!`;
  if (v.correctCount === 0) return 'Moře bylo dnes rozbouřené. Příště to vyjde!';
  return 'Díky za plavbu, námořníku.';
}

export function VoyageView({ state, token, onLeave }: { state: PlayerGameState; token: string; onLeave: (n?: string) => void }) {
  const me = state.me;
  const reduced = useReducedMotion();
  const stage = state.podium?.stage ?? (state.status === 'finished' ? 'final' : 'stands');
  // Starší server `voyage` neposílá → souhrn z pořadí (bez výstřelů a nejrychlejší odpovědi).
  const entry = state.leaderboard?.find((e) => e.playerId === me.id);
  const v: PlayerVoyage | null =
    me.voyage ??
    (entry
      ? {
          rank: entry.rank,
          playerCount: state.leaderboard?.length ?? me.playerCount,
          points: entry.points,
          correctCount: entry.correctCount,
          questionCount: state.questionCount,
          bestStreak: entry.bestStreak,
          fastestCorrectMs: null,
          shotsFired: 0,
          hitsTaken: 0,
          worstRank: null,
          awards: (state.podium?.awards ?? []).filter((a) => a.playerId === me.id).map((a) => ({ type: a.type, title: a.title })),
        }
      : null);
  const rank = v?.rank ?? me.rank;
  // Plátno odhaluje 3 → 2 → 1 (~8 s); mobil počká, ať výsledek nevyzradí dřív.
  const [revealed, setRevealed] = useState(stage !== 'stands');
  useEffect(() => {
    if (stage !== 'stands') setRevealed(true);
  }, [stage]);
  useEffect(() => {
    if (revealed) return;
    const t = window.setTimeout(() => setRevealed(true), rank <= 3 ? 9000 : 1500);
    return () => window.clearTimeout(t);
  }, [rank, revealed]);
  useEffect(() => {
    if (revealed && rank <= 3) vibrate([30, 60, 30, 60, 90]);
  }, [revealed, rank]);

  if (!revealed || !v) {
    return (
      <main className="pl-final pl-final--wait">
        <Kocabka className="pl-boat-bob" />
        <h1>Sleduj plátno…</h1>
        <p className="muted">Vyhlašují se stupně vítězů.</p>
      </main>
    );
  }

  const showAwards = stage === 'final';
  const fromBottom = v.worstRank !== null && v.worstRank > v.rank ? v.worstRank - v.rank : 0;
  return (
    <main className="pl-final vy-final" data-testid="final" data-stage={stage}>
      {rank <= 3 && !reduced && <CorrectBurst big={rank === 1} />}
      <p className="pl-kicker">Tvoje plavba</p>
      <motion.div className="vy-hero" initial={reduced ? false : { scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 15 }}>
        <Avatar emoji={me.emoji} color={me.color} size={64} />
        <div className="pl-final-place">
          {MEDALS[rank] && (
            <span className="pl-final-medal" aria-hidden>
              {MEDALS[rank]}
            </span>
          )}
          <span className="pl-rank-num num">{rank}.</span>
          <span className="pl-rank-of">z {v.playerCount}</span>
        </div>
      </motion.div>
      <p className="pl-final-line">{verdict(v)}</p>
      <KingDecree state={state} token={token} />
      <p className="vy-points">
        <CountUp value={v.points} duration={1200} className="num" /> bodů
      </p>
      <dl className="vy-stats" data-testid="voyage-stats">
        <div>
          <dt>Správně</dt>
          <dd className="num">
            {v.correctCount}/{v.questionCount}
          </dd>
        </div>
        <div>
          <dt>Nejlepší série</dt>
          <dd className="num">{v.bestStreak > 0 ? `🔥 ${v.bestStreak}` : '—'}</dd>
        </div>
        <div>
          <dt>Nejrychlejší odpověď</dt>
          <dd className="num">{v.fastestCorrectMs !== null ? `⚡ ${seconds(v.fastestCorrectMs)}` : '—'}</dd>
        </div>
        {state.config.sabotageEnabled && (
          <>
            <div>
              <dt>Výstřely z děla</dt>
              <dd className="num">💣 {v.shotsFired}</dd>
            </div>
            <div>
              <dt>Schytané zásahy</dt>
              <dd className="num">🤕 {v.hitsTaken}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Nejhorší místo</dt>
          <dd className="num">{v.worstRank !== null ? `${v.worstRank}.${fromBottom > 0 ? ` ↑${fromBottom}` : ''}` : '—'}</dd>
        </div>
      </dl>
      {showAwards ? (
        v.awards.length > 0 && (
          <section className="vy-awards" data-testid="voyage-awards">
            <p className="field-label">Tvoje ocenění</p>
            <ul>
              {v.awards.map((a, i) => (
                <motion.li key={a.type} className="vy-award" initial={reduced ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.3 + i * 0.2, type: 'spring', stiffness: 260, damping: 14 }}>
                  <span className="vy-award-icon" aria-hidden>
                    {AWARD_ICONS[a.type]}
                  </span>
                  <span>
                    <b>{a.title}</b>
                    {AWARD_SUBTITLES[a.type] && <small>{AWARD_SUBTITLES[a.type]}</small>}
                  </span>
                </motion.li>
              ))}
            </ul>
          </section>
        )
      ) : (
        <p className="vy-wait-awards">{stage === 'awards' ? '🏅 Na plátně se právě rozdávají ocenění posádky…' : '🏅 Za chvíli se rozdávají ocenění posádky — sleduj plátno.'}</p>
      )}
      <ReactionBar gameId={state.id} token={token} label="Zatleskej posádce" />
      <Button variant="outline" onClick={() => onLeave()} testId="new-game">
        Nastoupit do další hry
      </Button>
      <p className="sr-only">{formatPoints(v.points)} bodů</p>
    </main>
  );
}
