// Mobil: když hráč poprvé v téhle hře získá dělovou kouli, velká karta vysvětlí, co s ní (zpětná vazba z ostré hry:
// sabotáž nikdo nepochopil). Ukáže se jen mimo odpovídání (vyhodnocení, pořadí, trest), ať nikoho nebrzdí.
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GameStatus, PlayerGameState, SabotageEffect } from '../../shared/types.ts';
import { load, save } from '../lib/storage.ts';
import { vibrate } from '../lib/device.ts';
import { Avatar } from '../components/avatar.tsx';
import { Button } from '../components/brand.tsx';
import './voyage.css';

const SHOW_IN: readonly GameStatus[] = ['reveal', 'scoreboard', 'punishment'];

const EFFECT_TEXT: Record<SabotageEffect, string> = { fog: 'zamlžíš', ink: 'pocákáš inkoustem', shuffle: 'přeházíš' };

function effectsText(effects: readonly SabotageEffect[]): string {
  const verbs = effects.map((e) => EFFECT_TEXT[e]);
  if (verbs.length <= 1) return `${verbs[0] ?? 'zamlžíš'} odpovědi`;
  return `${verbs.slice(0, -1).join(', ')} nebo ${verbs[verbs.length - 1]} odpovědi`;
}

export function CannonExplainer({ state }: { state: PlayerGameState }) {
  const me = state.me;
  const key = `anketovac.cannonExplained.${state.id}.${me.id}`;
  const [seen, setSeen] = useState(() => load<boolean>(key) === true);
  const s = me.sabotage;
  const open = !seen && s.charges > 0 && s.canFire && SHOW_IN.includes(state.status) && !state.paused;

  useEffect(() => {
    if (open) vibrate([40, 60, 40, 60, 120]);
  }, [open]);

  const dismiss = (): void => {
    save(key, true);
    setSeen(true);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="vy-explain" role="dialog" aria-modal="true" aria-labelledby="vy-explain-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="cannon-explainer">
          <motion.div className="vy-explain-card" initial={{ scale: 0.6, y: 60, rotate: -3 }} animate={{ scale: 1, y: 0, rotate: 0 }} exit={{ scale: 0.8, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
            <span className="vy-explain-bomb" aria-hidden>
              💣
            </span>
            <h2 id="vy-explain-title">Máš dělovou kouli!</h2>
            <p className="vy-explain-text">
              Ťukni na <b>Pal!</b> a vyber soupeře — na chvíli mu {effectsText(state.config.sabotageEffects)}.
            </p>
            {s.target && (
              <p className="vy-explain-target">
                Teď by koule letěla na <Avatar emoji={s.target.emoji} color="#FF7A6B" size={28} /> <b>{s.target.name}</b>
              </p>
            )}
            <div className="vy-explain-demo" aria-hidden>
              <span className="vy-demo-btn">
                <b>Pal! 💣</b>
                <small>→ {s.target ? `${s.target.emoji} ${s.target.name}` : 'hráč před tebou'}</small>
              </span>
              <span className="vy-demo-note">Tlačítko svítí nahoře. Střílet můžeš teď, nebo na začátku další otázky.</span>
            </div>
            <Button block onClick={dismiss} testId="cannon-explainer-ok" className="vy-explain-ok">
              Rozumím
            </Button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
