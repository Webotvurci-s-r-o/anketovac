// Mobil — „Pravidla plavby“: stejná karta jako na plátně (server posílá `state.rules`), synchronně se všemi.
import { AnimatePresence, motion } from 'motion/react';
import type { PlayerGameState } from '../../shared/types.ts';
import { useReducedMotion } from '../lib/device.ts';
import { Kocabka, Waves } from '../components/brand.tsx';
import { ReactionBar } from './ReactionBar.tsx';
import { MyTeamReveal } from './CrewUI.tsx';
import { FunSticker } from '../components/FunSticker.tsx';
import './voyage.css';

/** Ilustrace ke kartám nových mechanik (karta posádek má vlastní maskot). */
const CARD_STICKERS: Record<string, string> = {
  solo: 'parrot_laugh',
  sabotage: 'cannonball',
  powerups: 'treasure_chest',
  captain_order: 'captain_crown',
  king: 'winner_pirate',
  decree: 'captain_hat',
};

export function RulesCardView({ state, token }: { state: PlayerGameState; token: string }) {
  const reduced = useReducedMotion();
  const rules = state.rules;
  const card = rules?.cards[rules.index];
  if (!rules || !card) return null;
  const ruleCards = rules.cards.filter((c) => c.kind === 'rule');

  if (card.kind === 'launch') {
    return (
      <main className="vy-rules vy-launch" data-testid="player-rules" data-card={card.id}>
        <motion.h1 className="vy-launch-title" initial={reduced ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 240, damping: 13 }}>
          Vyplouváme!
        </motion.h1>
        <p className="vy-launch-quiz">{card.lead}</p>
        <p className="muted">První otázka je na cestě. Palec připravený!</p>
        <div className="vy-launch-sea" aria-hidden>
          <Kocabka className="vy-launch-boat" />
          <Waves scale={0.5} color="var(--aquamarine)" speed={10} />
        </div>
      </main>
    );
  }

  return (
    <main className="vy-rules" data-testid="player-rules" data-card={card.id}>
      <header className="vy-rules-head">
        <p className="pl-kicker">⚓ Pravidla plavby</p>
        <ol className="vy-dots" aria-label={`Karta ${rules.index + 1} z ${ruleCards.length}`}>
          {ruleCards.map((c, i) => (
            <li key={c.id} className={i === rules.index ? 'is-on' : i < rules.index ? 'is-done' : ''} />
          ))}
        </ol>
      </header>
      <AnimatePresence mode="wait" initial={false}>
        <motion.section key={card.id} className={`vy-card vy-card--${card.id}`} initial={reduced ? false : { x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -60, opacity: 0 }} transition={{ duration: 0.28 }}>
          {/* Karta posádek: nejdůležitější je, kam patřím — nahoře místo ikony. */}
          {card.id === 'teams' && state.me.team ? (
            <MyTeamReveal state={state} />
          ) : (
            <span className="vy-card-icon" aria-hidden>
              {card.icon}
            </span>
          )}
          <h1 className="vy-card-title">{card.title}</h1>
          <p className="vy-card-lead">{card.lead}</p>
          <ul className="vy-card-points">
            {card.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          {CARD_STICKERS[card.id] && <FunSticker id={CARD_STICKERS[card.id]} anim="float" size={96} decorative className="vy-card-sticker" />}
          {card.id === 'sabotage' && (
            <div className="vy-card-demo" aria-hidden>
              <span className="vy-demo-btn">
                <b>Pal! 💣</b>
                <small>→ hráč před tebou</small>
              </span>
              <span className="vy-demo-note">Tohle tlačítko se ti rozsvítí nahoře na mobilu.</span>
            </div>
          )}
        </motion.section>
      </AnimatePresence>
      <p className="vy-rules-hint muted">Sleduj plátno — pravidla jedou i tam.</p>
      <ReactionBar gameId={state.id} token={token} />
    </main>
  );
}
