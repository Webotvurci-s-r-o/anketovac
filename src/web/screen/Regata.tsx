// Plátno — průběžné pořadí jako regata: lodě (avatary) plují po drahách, předjíždění je animované (Motion layout).
import { useEffect, useMemo, useState } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import type { LeaderboardEntry, PublicGameState } from '../../shared/types.ts';
import { formatPoints, plural } from '../lib/game.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Avatar, Flame } from '../components/avatar.tsx';
import { Waves } from '../components/brand.tsx';
import { CountUp } from '../components/effects.tsx';

const TOP = 5;
const COMPACT_ROWS = 4; // tolik řad se vejde pod pětici lodí; sloupců je 3 (s hláškami) nebo 4
const CALLOUT_SLOTS = 3;

interface Row {
  e: LeaderboardEntry;
  rank: number;
  points: number;
}

/** Pořadí před poslední otázkou (body − body za poslední otázku), ať je vidět předjíždění. */
function previousRows(board: LeaderboardEntry[]): Row[] {
  return [...board]
    .map((e) => ({ e, rank: e.previousRank ?? Number.MAX_SAFE_INTEGER, points: e.points - e.lastPoints }))
    .sort((a, b) => a.rank - b.rank || b.points - a.points)
    .map((r, i) => ({ ...r, rank: r.rank === Number.MAX_SAFE_INTEGER ? i + 1 : r.rank }));
}

function currentRows(board: LeaderboardEntry[]): Row[] {
  return [...board].sort((a, b) => a.rank - b.rank).map((e) => ({ e, rank: e.rank, points: e.points }));
}

const springy = { type: 'spring' as const, stiffness: 120, damping: 20, mass: 1 };

export function Regata({ state }: { state: PublicGameState }) {
  // Zvrat „Duch lodi“: duch na plátně do konce kola zmizí (jen vizuálně, body mu zůstávají).
  const ghostId = state.twist?.type === 'ghost' && state.twist.phase === 'active' ? state.twist.ghost?.playerId : undefined;
  const board = (state.leaderboard ?? []).filter((e) => e.playerId !== ghostId);
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<'before' | 'after'>(reduced ? 'after' : 'before');
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setPhase('after'), 1100);
    return () => window.clearTimeout(t);
  }, [reduced]);

  const rows = useMemo(() => (phase === 'before' ? previousRows(board) : currentRows(board)), [board, phase]);
  const top = rows.slice(0, TOP);
  // Pozice lodí: rozpětí bodů první pětky přes dráhu, ať jsou vidět mezery (vedoucí vpředu, pátý vzadu).
  const finalTop = currentRows(board).slice(0, TOP);
  const hi = Math.max(1, ...finalTop.map((r) => r.points));
  const lo = Math.min(...finalTop.map((r) => r.points), ...top.map((r) => r.points));
  const lane = (points: number): number => (hi === lo ? 52 : 4 + 52 * Math.max(0, (points - lo) / (hi - lo)));
  // Po první otázce mají všichni „předchozí místo 1“ — posuny by mátly, ukazují se až od druhé.
  const showChanges = state.questionIndex > 0;
  const callouts = state.reveal?.streakCallouts ?? [];
  const underdogs = state.reveal?.underdogWins ?? [];
  const after = phase === 'after' && showChanges;
  const jump = showChanges ? [...board].sort((a, b) => b.rankChange - a.rankChange)[0] : undefined;
  const biggestJump = jump && jump.rankChange >= 2 ? jump : undefined;
  // Do pravého sloupce se vejdou nejvýš 3 hlášky (jinak by poslední sjela pod okraj plátna):
  // skok pořadím, série (od Turkey) a úlovek underdoga si místo rozdělí podle toho, co se stalo.
  const hasCallouts = callouts.length > 0 || underdogs.length > 0 || Boolean(biggestJump);
  const compactCapacity = COMPACT_ROWS * (hasCallouts ? 3 : 4);
  const restAll = rows.slice(TOP);
  // Když se zbytek nevejde, poslední buňka tabulky je „+N dalších“ (nic se neuřízne napůl).
  const rest = restAll.length > compactCapacity ? restAll.slice(0, compactCapacity - 1) : restAll;
  const hidden = restAll.length - rest.length;
  const freeSlots = CALLOUT_SLOTS - (biggestJump ? 1 : 0);
  const underdogSlots = Math.min(underdogs.length, freeSlots >= 2 && callouts.length > 0 ? 1 : freeSlots);
  const streakSlots = Math.min(callouts.length, freeSlots - underdogSlots);

  if (board.length === 0) {
    return (
      <div className="scr-regata scr-regata--empty">
        <h1>Zatím nikdo nevyplul</h1>
      </div>
    );
  }

  return (
    <div className="scr-regata" data-testid="screen-scoreboard">
      <header className="scr-regata-head">
        <div>
          <p className="scr-kicker">
            Po otázce <span className="num">{state.questionIndex + 1}</span> z <span className="num">{state.questionCount}</span>
          </p>
          <h1 className="scr-regata-title">Regata</h1>
        </div>
      </header>

      <LayoutGroup>
        <ol className="scr-lanes">
          {top.map((row) => {
            return (
              <motion.li key={row.e.playerId} layout="position" layoutId={`p-${row.e.playerId}`} transition={springy} className={`scr-lane ${row.rank === 1 ? 'is-leader' : ''} ${after && row.e.rankChange > 0 ? 'is-overtake' : ''}`}>
                <span className="scr-lane-rank num">{row.rank}.</span>
                <div className="scr-lane-track">
                  <div className="scr-lane-water" aria-hidden>
                    <Waves scale={0.32} color="var(--line)" speed={12 + (row.rank % 3) * 4} />
                  </div>
                  <span className="scr-lane-finish" aria-hidden />
                  <motion.div className="scr-boat" initial={false} animate={{ left: `${lane(row.points)}%`, maxWidth: `${96 - lane(row.points)}%` }} transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}>
                    <span className="scr-boat-wake" aria-hidden />
                    <span className="scr-boat-ship">
                      {row.rank === 1 && (
                        <span className="scr-boat-crown" aria-hidden>
                          👑
                        </span>
                      )}
                      <Avatar emoji={row.e.emoji} color={row.e.color} size={84} isBot={row.e.isBot} className="scr-boat-avatar" />
                      <svg className="scr-boat-hull" viewBox="0 0 120 40" aria-hidden>
                        <path d="M2 6 H118 L104 36 Q60 42 16 36 Z" style={{ fill: row.e.color }} />
                        <path d="M2 6 H118" className="scr-boat-hull-rim" />
                        <circle cx="38" cy="19" r="4" />
                        <circle cx="60" cy="19" r="4" />
                        <circle cx="82" cy="19" r="4" />
                      </svg>
                    </span>
                    <div className="scr-boat-label">
                      <span className="scr-boat-name" title={row.e.name}>
                        {row.e.name}
                        {row.e.isBot && <span className="scr-bot-tag">bot</span>}
                      </span>
                      <span className="scr-boat-meta">
                        {row.e.streak >= 2 && <Flame streak={row.e.streak} size={24} />}
                        {after && row.e.rankChange !== 0 && <RankChange change={row.e.rankChange} />}
                        {after && row.e.lastPoints > 0 && <span className="scr-boat-gain num">+{formatPoints(row.e.lastPoints)}</span>}
                      </span>
                    </div>
                  </motion.div>
                </div>
                <span className="scr-lane-points">
                  <CountUp value={row.points} duration={1100} />
                </span>
              </motion.li>
            );
          })}
        </ol>

        <div className="scr-regata-bottom">
          {rest.length > 0 && (
            <ol className="scr-compact" start={TOP + 1}>
              {rest.map((row) => (
                <motion.li key={row.e.playerId} layout="position" layoutId={`p-${row.e.playerId}`} transition={springy} className="scr-compact-row">
                  <span className="scr-compact-rank num">{row.rank}.</span>
                  <Avatar emoji={row.e.emoji} color={row.e.color} size={36} isBot={row.e.isBot} />
                  <span className="scr-compact-name">
                    {row.e.name}
                    {row.e.isBot && <span className="scr-bot-tag">bot</span>}
                  </span>
                  {after && row.e.rankChange !== 0 && <RankChange change={row.e.rankChange} small />}
                  <span className="scr-compact-points num">{formatPoints(row.points)}</span>
                </motion.li>
              ))}
              {hidden > 0 && <li className="scr-compact-more">+{hidden} dalších</li>}
            </ol>
          )}
          {hasCallouts && (
            <aside className="scr-callouts">
              {biggestJump && (
                <motion.div className="scr-callout scr-callout--jump" initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 1.4 }}>
                  <span className="scr-callout-icon" aria-hidden>
                    🚀
                  </span>
                  <span>
                    <strong>{biggestJump.name}</strong> poskočil o {biggestJump.rankChange} {plural(biggestJump.rankChange, 'místo', 'místa', 'míst')}
                  </span>
                </motion.div>
              )}
              {callouts.slice(0, streakSlots).map((c, i) => (
                <motion.div key={c.playerId} className="scr-callout scr-callout--streak" initial={{ scale: 0.6, opacity: 0, rotate: -4 }} animate={{ scale: 1, opacity: 1, rotate: -1.5 }} transition={{ delay: 1.6 + i * 0.4, type: 'spring', stiffness: 260, damping: 14 }}>
                  <Flame streak={c.streak} size={30} label={false} />
                  <span>
                    <strong>{c.name}</strong> má {c.streakName}!
                  </span>
                </motion.div>
              ))}
              {underdogs.slice(0, underdogSlots).map((u, i) => (
                <motion.div key={u.playerId} className="scr-callout scr-callout--underdog" initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 2.2 + i * 0.4 }}>
                  <span>
                    Underdog úlovek: <strong>{u.name}</strong> ×{String(u.multiplier).replace('.', ',')} <span className="num">+{formatPoints(u.points)}</span>
                  </span>
                </motion.div>
              ))}
            </aside>
          )}
        </div>
      </LayoutGroup>
    </div>
  );
}

function RankChange({ change, small }: { change: number; small?: boolean }) {
  const up = change > 0;
  return (
    <span className={`scr-change ${up ? 'is-up' : 'is-down'} ${small ? 'is-small' : ''}`} aria-label={up ? `Posun nahoru o ${change}` : `Posun dolů o ${-change}`}>
      {up ? '▲' : '▼'}
      <span className="num">{Math.abs(change)}</span>
    </span>
  );
}
