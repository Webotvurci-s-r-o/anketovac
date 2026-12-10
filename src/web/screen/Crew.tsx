// Plátno — posádky (hlasování, odhalení, regata posádek, stupně), kapitánský rozkaz (výběr a oznámení),
// Král moří a ilustrace karet pravidel nových mechanik. Jen zobrazuje `state.teams`, `state.captainOrder`, `state.king`.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { ORDER_DEFS, POWERUP_DEFS, orderText } from '../../shared/crew.ts';
import type { PublicGameState, RuleCard, TeamStanding } from '../../shared/types.ts';
import { formatPoints } from '../lib/game.ts';
import { sound } from '../lib/sound.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Waves } from '../components/brand.tsx';
import { CountUp } from '../components/effects.tsx';
import { FunSticker } from '../components/FunSticker.tsx';
import './crew.css';

export function teamsPlaying(state: PublicGameState): boolean {
  return state.teams.resolved === 'teams' && state.teams.standings.length > 0;
}

// --- Lobby: hlasování ---------------------------------------------------------------

export function TeamVoteMeter({ state }: { state: PublicGameState }) {
  const t = state.teams;
  if (t.mode === 'solo') return null;
  if (t.mode === 'teams') {
    return (
      <div className="cr-vote cr-vote--fixed" data-testid="screen-team-vote">
        <FunSticker id="team_red" anim="bounce" size={84} decorative />
        <span>
          <b>Hrajeme v posádkách!</b>
          <small>Rozdělení náhodně, až začnou pravidla.</small>
        </span>
      </div>
    );
  }
  const total = t.vote.teams + t.vote.solo;
  const pct = total > 0 ? (t.vote.teams / total) * 100 : 50;
  return (
    <div className="cr-vote" data-testid="screen-team-vote">
      <p className="cr-vote-q">Jak poplujeme? Hlasuj na mobilu</p>
      <div className="cr-vote-row">
        <span className="cr-vote-side">
          ⚓ V posádkách <b className="num">{t.vote.teams}</b>
        </span>
        <div className="cr-vote-meter" aria-hidden>
          <motion.span initial={false} animate={{ width: `${pct}%` }} transition={{ type: 'spring', stiffness: 120, damping: 18 }} />
        </div>
        <span className="cr-vote-side cr-vote-side--solo">
          <b className="num">{t.vote.solo}</b> Každý sám 🦜
        </span>
      </div>
    </div>
  );
}

// --- Pravidla: ilustrace ---------------------------------------------------------------

interface IlluProps {
  state: PublicGameState;
  card: RuleCard;
}

/** Odhalení posádek: maskot, jméno a členové každé posádky. */
export function TeamsIllu({ state }: IlluProps) {
  const reduced = useReducedMotion();
  const st = state.teams.standings;
  const many = st.length > 2;
  return (
    <div className={`cr-reveal ${many ? 'is-many' : ''}`} data-testid="screen-teams-reveal">
      {st.map((t, i) => (
        <motion.div key={t.id} className="cr-reveal-team" style={{ ['--crew' as string]: t.color }} initial={reduced ? false : { y: 80, opacity: 0, scale: 0.7 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ delay: 0.3 + i * 0.45, type: 'spring', stiffness: 220, damping: 14 }}>
          <FunSticker id={t.mascot} anim="bounce" size={many ? 120 : 170} delay={0.3 + i * 0.45} decorative />
          <span className="cr-reveal-name">
            {t.emoji} {t.name}
          </span>
          <ul className="cr-reveal-members">
            {t.members.slice(0, 8).map((m) => (
              <li key={m.playerId}>
                <Avatar emoji={m.emoji} color={m.color} size={30} isBot={m.isBot} />
                <span>{m.name}</span>
              </li>
            ))}
            {t.members.length > 8 && <li className="muted">+{t.members.length - 8}</li>}
          </ul>
        </motion.div>
      ))}
    </div>
  );
}

function StickerIllu({ ids, caption }: { ids: string[]; caption?: string }) {
  return (
    <div className="cr-illu">
      <div className="cr-illu-row">
        {ids.map((id, i) => (
          <FunSticker key={id} id={id} anim={i === 0 ? 'bounce' : 'float'} size={ids.length > 2 ? 200 : 280} delay={0.2 + i * 0.4} decorative />
        ))}
      </div>
      {caption && <p className="cr-illu-caption">{caption}</p>}
    </div>
  );
}

export function SoloIllu() {
  return <StickerIllu ids={['parrot_laugh', 'shark_cool']} caption="Každý pluje na vlastní pěst" />;
}

export function PowerupsIllu({ state }: IlluProps) {
  return (
    <div className="cr-illu">
      <FunSticker id="treasure_chest" anim="bounce" size={260} decorative />
      <div className="cr-illu-row">
        {state.config.powerupTypes.map((p, i) => (
          <motion.div key={p} className="cr-illu-pu" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.8 + i * 0.4 }}>
            <FunSticker id={POWERUP_DEFS[p].sticker} anim="float" size={170} delay={0.8 + i * 0.4} decorative />
            <b>
              {POWERUP_DEFS[p].icon} {POWERUP_DEFS[p].title}
            </b>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

export function OrderIllu({ state }: IlluProps) {
  const types = state.config.orderTypes.filter((t) => t !== 'shield' || state.config.sabotageEnabled);
  return (
    <div className="cr-illu">
      <FunSticker id="captain_crown" anim="wobble" size={220} decorative />
      <div className="cr-illu-orders">
        {types.map((t, i) => (
          <motion.span key={t} className="cr-illu-order" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.6 + i * 0.25, type: 'spring', stiffness: 260, damping: 14 }}>
            <span aria-hidden>{ORDER_DEFS[t].icon}</span> {ORDER_DEFS[t].title}
          </motion.span>
        ))}
      </div>
    </div>
  );
}

export function KingIllu() {
  return <StickerIllu ids={['winner_pirate', 'captain_crown']} />;
}

export function DecreeIllu({ state, card }: IlluProps) {
  // Výnos se na otázku přiřadí až startem hry; v pravidlech ho poznáme z textu karty (server ho tam dosadil).
  const o = state.captainOrder;
  const def = o?.choice ? ORDER_DEFS[o.choice] : (Object.values(ORDER_DEFS).find((d) => card.lead.includes(d.title)) ?? null);
  return (
    <div className="cr-illu">
      <FunSticker id="captain_hat" anim="wobble" size={200} decorative />
      {def && (
        <motion.div className="cr-decree" initial={{ scale: 0.5, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ delay: 0.6, type: 'spring', stiffness: 220, damping: 12 }}>
          <span className="cr-decree-icon" aria-hidden>
            {def.icon}
          </span>
          <b>{def.title}</b>
          <FunSticker id={def.sticker} anim="float" size={150} decorative />
        </motion.div>
      )}
    </div>
  );
}

// --- Regata posádek -------------------------------------------------------------------

const springy = { type: 'spring', stiffness: 120, damping: 20 } as const;

export function CrewRegata({ state }: { state: PublicGameState }) {
  const st = state.teams.standings;
  const reduced = useReducedMotion();
  const [after, setAfter] = useState(reduced);
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setAfter(true), 1100);
    return () => window.clearTimeout(t);
  }, [reduced]);
  const showChanges = state.questionIndex > 0;
  const hi = Math.max(1, ...st.map((t) => t.points));
  const lo = Math.min(...st.map((t) => t.points));
  const lane = (p: number): number => (hi === lo ? 40 : 2 + 48 * Math.max(0, (p - lo) / (hi - lo)));
  const ordered = after || !showChanges ? st : [...st].sort((a, b) => (a.previousRank ?? a.rank) - (b.previousRank ?? b.rank));
  const best = [...(state.leaderboard ?? [])].sort((a, b) => a.rank - b.rank)[0];
  // Panel rozkazu dole: dráhy se zmenší, ať je nepřekryje.
  const hasOrder = !!state.captainOrder && state.captainOrder.forQuestionIndex === state.questionIndex + 1;
  return (
    <div className={`scr-regata cr-regata ${hasOrder ? 'has-order' : ''}`} data-testid="screen-scoreboard" data-mode="teams">
      <header className="scr-regata-head">
        <div>
          <p className="scr-kicker">
            Po otázce <span className="num">{state.questionIndex + 1}</span> z <span className="num">{state.questionCount}</span>
          </p>
          <h1 className="scr-regata-title">Regata posádek</h1>
        </div>
        {best && (
          <div className="cr-best" data-testid="screen-best-sailor">
            <span className="cr-best-label">Nejlepší námořník</span>
            <Avatar emoji={best.emoji} color={best.color} size={48} isBot={best.isBot} />
            <b>{best.name}</b>
            <span className="num">{formatPoints(best.points)}</span>
          </div>
        )}
      </header>
      <LayoutGroup>
        <ol className={`cr-lanes is-${st.length}`}>
          {ordered.map((t) => (
            <motion.li key={t.id} layout="position" transition={springy} className={`cr-lane ${t.rank === 1 ? 'is-leader' : ''}`} style={{ ['--crew' as string]: t.color }} data-team={t.id}>
              <span className="cr-lane-rank num">{t.rank}.</span>
              <div className="cr-lane-track">
                <div className="cr-lane-water" aria-hidden>
                  <Waves scale={0.32} color="var(--line)" speed={14} />
                </div>
                <motion.div className="cr-ship" initial={false} animate={{ left: `${lane(t.points)}%` }} transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}>
                  <FunSticker id={t.mascot} anim={t.rank === 1 ? 'bounce' : 'float'} size={st.length > 2 ? 120 : 150} decorative />
                  <div className="cr-ship-label">
                    <span className="cr-ship-name">
                      {t.emoji} {t.name}
                      {t.rank === 1 && <span aria-hidden> 👑</span>}
                    </span>
                    <span className="cr-ship-members">
                      {t.members.slice(0, 6).map((m) => (
                        <span key={m.playerId} className="cr-member">
                          {m.emoji} {m.name} <i className="num">{formatPoints(m.points)}</i>
                        </span>
                      ))}
                      {t.members.length > 6 && <span className="cr-member">+{t.members.length - 6}</span>}
                    </span>
                  </div>
                </motion.div>
              </div>
              <span className="cr-lane-points">
                <CountUp value={t.points} duration={1100} />
                <small>průměr · {t.memberCount} čl.</small>
                {showChanges && after && t.rankChange !== 0 && <small className={t.rankChange > 0 ? 'is-up' : 'is-down'}>{t.rankChange > 0 ? `▲ ${t.rankChange}` : `▼ ${-t.rankChange}`}</small>}
              </span>
            </motion.li>
          ))}
        </ol>
      </LayoutGroup>
    </div>
  );
}

// --- Kapitánský rozkaz ------------------------------------------------------------------

function useSecondsLeft(endsAt: number | null, offset: number): number | null {
  const compute = (): number | null => (endsAt === null ? null : Math.max(0, Math.ceil((endsAt - (Date.now() + offset)) / 1000)));
  const [left, setLeft] = useState(compute);
  useEffect(() => {
    setLeft(compute());
    if (endsAt === null) return;
    const id = window.setInterval(() => setLeft(compute()), 200);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, offset]);
  return left;
}

function exemptName(state: PublicGameState): string {
  const o = state.captainOrder;
  if (!o) return 'kapitán';
  if (o.choice === 'shield') return o.chooser.name; // štít dostane jen vybírající
  const team = o.chooser.teamId ? state.teams.standings.find((s) => s.id === o.chooser.teamId) : undefined;
  return team ? `posádka ${team.genitive}` : o.chooser.name;
}

/** Ve scoreboardu: lídr vybírá rozkaz (odpočet, nabídka), pak velké oznámení vybraného rozkazu. */
export function OrderOverlay({ state, offset }: { state: PublicGameState; offset: number }) {
  const o = state.captainOrder;
  const visible = !!o && state.status === 'scoreboard' && o.forQuestionIndex === state.questionIndex + 1;
  const left = useSecondsLeft(visible && o?.phase === 'choosing' ? o.endsAt : null, offset);
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!visible || !o) return;
    const key = `${o.id}:${o.phase}`;
    if (announced.current === key) return;
    announced.current = key;
    if (o.phase === 'choosing') {
      sound.voice('captain_order');
    } else if (o.choice) {
      sound.horn();
      if (o.choice === 'double_points') window.setTimeout(() => sound.voice('double_points'), 600);
      if (o.choice === 'kraken') window.setTimeout(() => sound.voice('kraken'), 600);
    }
  }, [visible, o?.id, o?.phase, o?.choice]);
  if (!visible || !o) return null;
  const def = o.choice ? ORDER_DEFS[o.choice] : null;
  return (
    <div className="cr-order-layer" data-testid="screen-order" data-phase={o.phase} data-order={o.choice ?? ''}>
      <AnimatePresence mode="wait">
        {o.phase === 'choosing' ? (
          <motion.div key="choosing" className="cr-order-card" initial={{ y: 260, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0, transition: { duration: 0.25 } }} transition={{ type: 'spring', stiffness: 200, damping: 18 }}>
            <FunSticker id="captain_crown" anim="wobble" size={150} className="cr-order-crown" />
            <div className="cr-order-main">
              <p className="cr-order-kicker">{o.source === 'king' ? 'Královský výnos' : 'Kapitánský rozkaz'}</p>
              <h2 className="cr-order-title">
                <Avatar emoji={o.chooser.emoji} color={o.chooser.color} size={56} /> {o.chooser.name} vybírá rozkaz…
              </h2>
              <div className="cr-order-options">
                {o.options.map((t, i) => (
                  <motion.span key={t} className="cr-order-option" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.3 + i * 0.2, type: 'spring', stiffness: 260, damping: 14 }}>
                    <span aria-hidden>{ORDER_DEFS[t].icon}</span> {ORDER_DEFS[t].title}
                  </motion.span>
                ))}
              </div>
            </div>
            {left !== null && <span className={`cr-order-left num ${left <= 3 ? 'is-urgent' : ''}`}>{left}</span>}
          </motion.div>
        ) : (
          def &&
          o.choice && (
            <motion.div key="chosen" className="cr-order-card cr-order-card--chosen" initial={{ scale: 0.3, rotate: -8, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 11 }}>
              <FunSticker id={def.sticker} anim="bounce" size={200} className="cr-order-sticker" />
              <div className="cr-order-main">
                <p className="cr-order-kicker">
                  {o.chosenBy === 'random' ? 'Los rozhodl' : o.chosenBy === 'admin' ? 'Kapitán nařídil' : `${o.chooser.emoji} ${o.chooser.name} nařídil`} · na příští otázku
                </p>
                <h2 className="cr-order-title cr-order-title--big">
                  {def.icon} {def.title}!
                </h2>
                <p className="cr-order-text">{orderText(o.choice, state.config, exemptName(state))}</p>
              </div>
            </motion.div>
          )
        )}
      </AnimatePresence>
    </div>
  );
}

/** Text rozkazu, který už platí („příští otázka“ → „tahle otázka“). */
function nowText(text: string): string {
  return text.replace('Za příští otázku', 'Za tuhle otázku').replace('příští otázky', 'téhle otázky');
}

/** V úvodu otázky a při odpovídání: platný rozkaz na tuhle otázku. */
export function OrderBadge({ state, big = false }: { state: PublicGameState; big?: boolean }) {
  const o = state.captainOrder;
  if (!o || o.phase !== 'chosen' || !o.choice || o.forQuestionIndex !== state.questionIndex) return null;
  const def = ORDER_DEFS[o.choice];
  return (
    <motion.div className={`cr-order-badge ${big ? 'is-big' : ''}`} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }} data-testid="screen-order-badge" data-order={o.choice}>
      {big && <FunSticker id={def.sticker} anim="wobble" size={96} decorative />}
      <span>
        {big && <small>{o.source === 'king' ? 'Královský výnos' : 'Kapitánský rozkaz'}</small>}
        <b>
          {def.icon} {def.title}
        </b>
        {big && <small className="cr-order-badge-text">{nowText(orderText(o.choice, state.config, exemptName(state)))}</small>}
      </span>
    </motion.div>
  );
}

// --- Stupně vítězů -----------------------------------------------------------------------

/** Stupeň posádky (stejné třídy jako stupně hráčů, místo avataru maskot). */
export function TeamStand({ teams, place, shown, compact }: { teams: TeamStanding[]; place: 1 | 2 | 3; shown: boolean; compact: boolean }) {
  const size = compact ? 110 : place === 1 ? 210 : 170;
  return (
    <div className={`scr-stand scr-stand--${place} ${compact ? 'is-compact' : ''} ${teams.length > 1 ? 'is-shared' : ''}`} data-place={place} data-count={teams.length} data-testid={`team-stand-${place}`}>
      <div className="scr-stand-group">
        <AnimatePresence>
          {shown &&
            teams.map((t) => (
              <motion.div key={t.id} className="scr-stand-who cr-stand-who" style={{ ['--crew' as string]: t.color }} initial={{ y: 80, opacity: 0, scale: 0.6 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 14 }}>
                {place === 1 && (
                  <motion.span className="scr-crown" aria-hidden initial={{ y: -420, rotate: -50, opacity: 0 }} animate={{ y: 0, rotate: 0, opacity: 1 }} transition={{ delay: compact ? 0 : 0.9, type: 'spring', stiffness: 220, damping: 9 }}>
                    👑
                  </motion.span>
                )}
                {place === 1 && <span className="scr-winner-halo" aria-hidden />}
                <FunSticker id={t.mascot} anim={place === 1 ? 'bounce' : 'float'} size={size} decorative />
                <span className="scr-stand-name">
                  {t.emoji} {t.name}
                </span>
                <span className="scr-stand-points">
                  <CountUp value={t.points} duration={1200} /> b.
                </span>
                {!compact && <span className="cr-stand-members">{t.members.map((m) => m.name).join(' · ')}</span>}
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

/** Král moří (vítěz jednotlivců) a jeho výnos pro příští hru. */
export function KingCard({ state, compact = false }: { state: PublicGameState; compact?: boolean }) {
  const k = state.king;
  if (!k) return null;
  const def = k.decree ? ORDER_DEFS[k.decree] : null;
  return (
    <motion.section className={`cr-king ${compact ? 'is-compact' : ''}`} initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.3 }} data-testid="screen-king">
      <FunSticker id="winner_pirate" anim="bounce" size={compact ? 84 : 130} decorative />
      <div className="cr-king-main">
        <p className="cr-king-kicker">{teamsPlaying(state) ? 'Nejlepší námořník · Král moří' : 'Král moří'}</p>
        <p className="cr-king-name">
          <Avatar emoji={k.emoji} color={k.color} size={compact ? 36 : 48} isBot={k.isBot} /> {k.name}
        </p>
        {state.config.kingDecreeEnabled && !k.isBot && (
          <p className="cr-king-decree" data-testid="screen-king-decree">
            {def ? (
              <>
                📜 Výnos pro příští hru: <b>{def.icon} {def.title}</b>
              </>
            ) : (
              '📜 Na mobilu vybírá královský výnos pro příští hru…'
            )}
          </p>
        )}
      </div>
    </motion.section>
  );
}
