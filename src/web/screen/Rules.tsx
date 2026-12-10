// Plátno — „Pravidla plavby“ (stav `rules`): karty z `state.rules.cards` (data posílá server, viz shared/rules.ts),
// ke každé kartě animovaná ilustrace podle `id` (neznámé id = velká ikona), na konci cinematic „Vyplouváme!“.
import { DecreeIllu, KingIllu, OrderIllu, PowerupsIllu, SoloIllu, TeamsIllu } from './Crew.tsx';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PublicGameState, PublicPlayer, RuleCard } from '../../shared/types.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Kocabka, Logo, Waves } from '../components/brand.tsx';
import './rules.css';

interface IlluProps {
  state: PublicGameState;
  card: RuleCard;
}

const FALLBACK_CREW: PublicPlayer[] = [
  { id: 'a', name: 'Jára', emoji: '🦜', color: '#FFD166', isBot: false, connected: true, answered: false },
  { id: 'b', name: 'Péťa', emoji: '🐙', color: '#FF7A6B', isBot: false, connected: true, answered: false },
];

/** Dva hráči do ilustrací (skuteční z lobby, jinak vymyšlení). */
function crew(state: PublicGameState): [PublicPlayer, PublicPlayer] {
  const humans = state.players.filter((p) => !p.isBot);
  const pool = [...humans, ...state.players.filter((p) => p.isBot), ...FALLBACK_CREW];
  return [pool[0] as PublicPlayer, (pool.find((p, i) => i > 0 && p.id !== pool[0]?.id) ?? FALLBACK_CREW[1]) as PublicPlayer];
}

function SpeedIllu({ state }: IlluProps) {
  const base = state.config.basePoints;
  const slow = Math.round(base * (1 - state.config.speedPenalty));
  return (
    <div className="rl-speed">
      <div className="rl-watch" aria-hidden>
        <span className="rl-watch-hand" />
        <span className="rl-watch-dot" />
      </div>
      <div className="rl-bars">
        <div className="rl-bar">
          <span className="rl-bar-label">Hned</span>
          <span className="rl-bar-track">
            <span className="rl-bar-fill" style={{ width: '100%' }} />
          </span>
          <span className="rl-bar-val num">{base.toLocaleString('cs-CZ')}</span>
        </div>
        <div className="rl-bar rl-bar--slow">
          <span className="rl-bar-label">Na poslední chvíli</span>
          <span className="rl-bar-track">
            <span className="rl-bar-fill" style={{ width: `${(slow / base) * 100}%` }} />
          </span>
          <span className="rl-bar-val num">{slow.toLocaleString('cs-CZ')}</span>
        </div>
        <div className="rl-bar rl-bar--zero">
          <span className="rl-bar-label">Špatně</span>
          <span className="rl-bar-track" />
          <span className="rl-bar-val num">0</span>
        </div>
      </div>
    </div>
  );
}

function StreakIllu({ state }: IlluProps) {
  const tiers = state.config.streakTiers.filter((t) => t.bonus > 0).slice(0, 4);
  return (
    <div className="rl-streak">
      {tiers.map((t, i) => (
        <motion.div key={t.streak} className="rl-streak-step" initial={{ y: 60, opacity: 0, scale: 0.7 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ delay: 0.5 + i * 0.45, type: 'spring', stiffness: 240, damping: 13 }}>
          <span className="rl-streak-flames" aria-hidden style={{ fontSize: 34 + i * 6 }}>
            {'🔥'.repeat(Math.min(t.streak, 3))}
          </span>
          <span className="rl-streak-name">{t.name}!</span>
          <span className="rl-streak-bonus num">+{t.bonus}</span>
        </motion.div>
      ))}
    </div>
  );
}

function SabotageIllu({ state }: IlluProps) {
  const [shooter, target] = crew(state);
  return (
    <div className="rl-sab">
      <div className="rl-phone" aria-hidden>
        <span className="rl-phone-notch" />
        <span className="rl-phone-who">
          <Avatar emoji={shooter.emoji} color={shooter.color} size={44} /> {shooter.name}
        </span>
        <span className="rl-phone-answers">
          <i style={{ background: 'var(--answer-1)' }} />
          <i style={{ background: 'var(--answer-2)' }} />
          <i style={{ background: 'var(--answer-3)' }} />
          <i style={{ background: 'var(--answer-4)' }} />
        </span>
        <span className="rl-phone-btn">
          <b>Pal! 💣</b>
          <small>→ {target.emoji} {target.name}</small>
        </span>
        <span className="rl-phone-tap" />
      </div>
      <span className="rl-ball" aria-hidden />
      <div className="rl-target">
        <Avatar emoji={target.emoji} color={target.color} size={150} />
        <span className="rl-target-name">{target.name}</span>
        <span className="rl-boom" aria-hidden>
          💥
        </span>
        <span className="rl-fog" aria-hidden />
      </div>
    </div>
  );
}

function PunishmentIllu({ state }: IlluProps) {
  const [, last] = crew(state);
  return (
    <div className="rl-pun">
      <div className="rl-pun-stage">
        <span className="rl-pun-spot" aria-hidden />
        <Avatar emoji={last.emoji} color={last.color} size={150} />
        <span className="rl-pun-mask" aria-hidden>
          🎭
        </span>
      </div>
      <div className="rl-pun-votes">
        <span className="rl-pun-vote rl-pun-vote--yes">✅ Splnil</span>
        <span className="rl-pun-vote rl-pun-vote--no">❌ Nesplnil</span>
      </div>
    </div>
  );
}

/** Ilustrace podle id karty. Novou kartu stačí přidat do shared/rules.ts — bez ilustrace dostane velkou ikonu. */
const ILLUSTRATIONS: Partial<Record<string, (p: IlluProps) => ReactNode>> = {
  speed: SpeedIllu,
  streak: StreakIllu,
  sabotage: SabotageIllu,
  punishment: PunishmentIllu,
  teams: TeamsIllu,
  solo: SoloIllu,
  powerups: PowerupsIllu,
  captain_order: OrderIllu,
  king: KingIllu,
  decree: DecreeIllu,
};

function CardTimer({ remaining, totalMs }: { remaining: number | null; totalMs: number }) {
  if (remaining === null || totalMs <= 0) return null;
  const frac = Math.max(0, Math.min(1, remaining / totalMs));
  return (
    <div className="rl-timer" aria-hidden>
      <span style={{ transform: `scaleX(${frac})` }} />
    </div>
  );
}

function Launch({ state, reduced }: { state: PublicGameState; reduced: boolean }) {
  const letters = [...'Vyplouváme!'];
  return (
    <div className="rl-launch" data-testid="screen-launch">
      <div className="rl-launch-sun" aria-hidden />
      <h1 className="rl-launch-title" aria-label="Vyplouváme!">
        {letters.map((ch, i) => (
          <motion.span key={i} initial={reduced ? false : { y: 140, opacity: 0, rotate: -12 }} animate={{ y: 0, opacity: 1, rotate: 0 }} transition={{ delay: 0.15 + i * 0.05, type: 'spring', stiffness: 260, damping: 14 }}>
            {ch}
          </motion.span>
        ))}
      </h1>
      <motion.p className="rl-launch-quiz" initial={reduced ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9 }}>
        {state.quiz.title}
      </motion.p>
      <motion.p className="rl-launch-meta" initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2 }}>
        {state.rules?.cards[state.rules.index]?.points[0]}
      </motion.p>
      <div className="rl-launch-sea" aria-hidden>
        <Waves scale={1.1} color="var(--line)" speed={20} reverse className="rl-launch-wave-back" />
        <motion.div className="rl-launch-boat" initial={reduced ? false : { x: -360, rotate: -4 }} animate={{ x: 2000, rotate: 3 }} transition={{ duration: Math.max(3, state.config.rulesLaunchSec + 1.5), ease: [0.25, 0.1, 0.5, 1] }}>
          <span className="rl-launch-wake" />
          <Kocabka className="rl-launch-kocabka" />
        </motion.div>
        <Waves scale={1.1} color="var(--aquamarine)" speed={12} />
      </div>
    </div>
  );
}

export function RulesView({ state, remaining }: { state: PublicGameState; remaining: number | null }) {
  const reduced = useReducedMotion();
  const rules = state.rules;
  if (!rules) return null;
  const card = rules.cards[rules.index];
  if (!card) return null;
  if (card.kind === 'launch') return <Launch state={state} reduced={reduced} />;
  const ruleCards = rules.cards.filter((c) => c.kind === 'rule');
  const Illu = ILLUSTRATIONS[card.id];
  return (
    <div className="rl" data-testid="screen-rules" data-card={card.id}>
      <header className="rl-head">
        <Logo className="scr-logo" />
        <p className="rl-kicker">⚓ Pravidla plavby</p>
        <ol className="rl-dots" aria-label={`Karta ${rules.index + 1} z ${ruleCards.length}`}>
          {ruleCards.map((c, i) => (
            <li key={c.id} className={i === rules.index ? 'is-on' : i < rules.index ? 'is-done' : ''}>
              <span aria-hidden>{c.icon}</span>
            </li>
          ))}
        </ol>
      </header>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.section
          key={card.id}
          className={`rl-card rl-card--${card.id}`}
          initial={reduced ? false : { x: 420, opacity: 0, rotate: 2 }}
          animate={{ x: 0, opacity: 1, rotate: 0 }}
          exit={{ x: -420, opacity: 0, rotate: -2, transition: { duration: 0.3 } }}
          transition={{ type: 'spring', stiffness: 160, damping: 20 }}
        >
          <div className="rl-text">
            <motion.span className="rl-icon" aria-hidden initial={reduced ? false : { scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.15, type: 'spring', stiffness: 260, damping: 11 }}>
              {card.icon}
            </motion.span>
            <h1 className="rl-title">{card.title}</h1>
            <p className="rl-lead">{card.lead}</p>
            <ul className="rl-points">
              {card.points.map((p, i) => (
                <motion.li key={p} initial={reduced ? false : { x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ delay: 0.45 + i * 0.35 }}>
                  {p}
                </motion.li>
              ))}
            </ul>
          </div>
          <div className="rl-illu">{Illu ? <Illu state={state} card={card} /> : <span className="rl-illu-icon">{card.icon}</span>}</div>
          {rules.autoAdvance && <CardTimer remaining={remaining} totalMs={state.config.rulesCardSec * 1000} />}
        </motion.section>
      </AnimatePresence>
    </div>
  );
}
