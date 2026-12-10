// Mobil: výběr cíle dělové koule. Výchozí cíl (hráč přímo přede mnou) je předvybraný → „Pal!“ + potvrzení = 2 ťuknutí,
// jiný cíl = „Pal!“ + řádek + potvrzení = 3 ťuknutí. Seznam hráčů nad i pod mnou (v posádkách jen soupeři) posílá server.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import type { PlayerGameState, SabotageTarget } from '../../shared/types.ts';
import { Avatar } from '../components/avatar.tsx';
import { formatPoints } from '../lib/game.ts';

export function TargetPicker({ state, busy, onFire, onClose }: { state: PlayerGameState; busy: boolean; onFire: (targetId: string) => void; onClose: () => void }) {
  const s = state.me.sabotage;
  const [picked, setPicked] = useState<string | null>(s.target?.playerId ?? null);
  const myRank = state.me.rank;
  const target = s.targets.find((t) => t.playerId === picked) ?? null;
  const above = s.targets.filter((t) => t.rank < myRank || (t.rank === myRank && t.points > state.me.points));
  const below = s.targets.filter((t) => !above.includes(t));
  const row = (t: SabotageTarget) => (
    <li key={t.playerId}>
      <button
        type="button"
        className={`dyn-tp-row ${picked === t.playerId ? 'is-picked' : ''}`}
        disabled={!t.available || busy}
        onClick={() => setPicked(t.playerId)}
        data-testid="target-row"
        data-target={t.playerId}
        aria-pressed={picked === t.playerId}
      >
        <span className="dyn-tp-rank num">{t.rank}.</span>
        <Avatar emoji={t.emoji} color={t.color} size={36} />
        <span className="dyn-tp-name">{t.name}</span>
        <span className="dyn-tp-pts num">{t.available ? formatPoints(t.points) : 'už má zásah'}</span>
      </button>
    </li>
  );
  // Portál do body: lišta s dělem má transformace, `position: fixed` uvnitř by se ořízl.
  return createPortal(
    <div className="dyn-tp-backdrop" role="dialog" aria-label="Vyber cíl dělové koule" data-testid="target-picker" onClick={onClose}>
      <motion.div className="dyn-tp-sheet" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }} onClick={(e) => e.stopPropagation()}>
        <div className="dyn-tp-head">
          <p className="pl-kicker">💣 Na koho pálíš?</p>
          <button type="button" className="dyn-tp-close" onClick={onClose} aria-label="Zavřít">
            ✕
          </button>
        </div>
        <ul className="dyn-tp-list">
          {above.map(row)}
          <li className="dyn-tp-me" aria-hidden>
            <span className="num">{myRank}.</span> Ty · <span className="num">{formatPoints(state.me.points)}</span>
          </li>
          {below.map(row)}
        </ul>
        <button type="button" className="mech-cannon-btn dyn-tp-fire" disabled={!target || !target.available || busy || state.paused} onClick={() => target && onFire(target.playerId)} data-testid="target-fire">
          {target ? `Pal na ${target.emoji} ${target.name}!` : 'Vyber cíl'}
        </button>
      </motion.div>
    </div>,
    document.body,
  );
}
