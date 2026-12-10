// Mobil — posádky, kapitánský rozkaz, královský výnos a power-upy (štít, zrcadlo).
// Všechno jen zobrazuje stav ze serveru (`me.team`, `me.captainOrder`, `state.captainOrder`, `me.powerup`, `me.king`)
// a volá REST (`/team-vote`, `/order`, `/decree`). Server rozhoduje, kdo smí co a kdy.
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ORDER_DEFS, POWERUP_DEFS, decreeText, orderText } from '../../shared/crew.ts';
import type { GameStatus, OrderType, PlayerGameState, TeamChoice, TeamRef } from '../../shared/types.ts';
import { api, errorMessage } from '../lib/api.ts';
import { vibrate } from '../lib/device.ts';
import { load, save } from '../lib/storage.ts';
import { Button } from '../components/brand.tsx';
import { FunSticker } from '../components/FunSticker.tsx';
import './crew.css';

// --- Posádky --------------------------------------------------------------------

/** Hlasování v lobby: posádky, nebo každý sám. Živý stav hlasů ze serveru. */
export function TeamVote({ state, token }: { state: PlayerGameState; token: string }) {
  const t = state.teams;
  const mine = state.me.teamVote;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (t.mode === 'solo') return null;
  if (t.mode === 'teams') {
    return (
      <section className="crew-vote crew-vote--fixed" data-testid="team-vote">
        <p className="crew-vote-title">⚓ Kapitán rozhodl: hrajeme v posádkách!</p>
        <p className="muted crew-vote-sub">Do posádky tě los přidělí, až začnou pravidla.</p>
      </section>
    );
  }
  const vote = async (choice: TeamChoice): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    vibrate(15);
    try {
      await api(`/games/${state.id}/team-vote`, { method: 'POST', token, body: { choice } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const total = t.vote.teams + t.vote.solo;
  const teamsPct = total > 0 ? Math.round((t.vote.teams / total) * 100) : 50;
  return (
    <section className="crew-vote" data-testid="team-vote">
      <p className="crew-vote-title">Jak poplujeme?</p>
      <div className="crew-vote-btns">
        <button type="button" className={`crew-vote-btn ${mine === 'teams' ? 'is-on' : ''}`} onClick={() => void vote('teams')} disabled={busy} aria-pressed={mine === 'teams'} data-testid="vote-teams">
          <span className="crew-vote-icon" aria-hidden>
            ⚓
          </span>
          V posádkách
          <span className="crew-vote-count num">{t.vote.teams}</span>
        </button>
        <button type="button" className={`crew-vote-btn ${mine === 'solo' ? 'is-on' : ''}`} onClick={() => void vote('solo')} disabled={busy} aria-pressed={mine === 'solo'} data-testid="vote-solo">
          <span className="crew-vote-icon" aria-hidden>
            🦜
          </span>
          Každý sám
          <span className="crew-vote-count num">{t.vote.solo}</span>
        </button>
      </div>
      <div className="crew-vote-meter" aria-hidden>
        <span style={{ width: `${teamsPct}%` }} />
      </div>
      <p className="muted crew-vote-sub">
        {mine ? 'Hlas můžeš změnit, dokud Kapitán nespustí pravidla.' : 'Hlasuj! Při remíze vyhrávají posádky.'}
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Odznak posádky do horní lišty. */
export function TeamBadge({ team }: { team: TeamRef | null }) {
  if (!team) return null;
  return (
    <span className="crew-badge" style={{ borderColor: team.color, color: team.color }} title={`Posádka ${team.genitive}`} data-testid="team-badge" data-team={team.id}>
      <span aria-hidden>{team.emoji}</span>
      <span className="crew-badge-name">{team.name}</span>
    </span>
  );
}

/** Na kartě pravidel „Hrajeme v posádkách“: velké „Jsi v posádce Krabů 🦀“ s maskotem. */
export function MyTeamReveal({ state }: { state: PlayerGameState }) {
  const team = state.me.team;
  const key = `anketovac.crewExplained.${state.id}.${state.me.id}`;
  useEffect(() => {
    // Kdo viděl kartu pravidel, nepotřebuje vysvětlivku znovu.
    if (team) save(key, true);
  }, [team, key]);
  if (!team) return null;
  const mates = state.teams.standings.find((s) => s.id === team.id)?.members.filter((m) => m.playerId !== state.me.id) ?? [];
  return (
    <div className="crew-reveal" style={{ ['--crew' as string]: team.color }} data-testid="my-team">
      <FunSticker id={team.mascot} anim="bounce" size={110} />
      <p className="crew-reveal-line">
        Jsi v posádce <b>{team.genitive}</b> {team.emoji}
      </p>
      {mates.length > 0 && <p className="crew-reveal-mates">S tebou: {mates.map((m) => `${m.emoji} ${m.name}`).join(', ')}</p>}
    </div>
  );
}

/** Pořadí mé posádky (pod mým pořadím ve scoreboardu). */
export function MyTeamStanding({ state }: { state: PlayerGameState }) {
  const team = state.me.team;
  if (!team) return null;
  const st = state.teams.standings.find((s) => s.id === team.id);
  if (!st) return null;
  return (
    <div className="crew-standing" style={{ ['--crew' as string]: team.color }} data-testid="team-standing">
      <span className="crew-standing-emoji" aria-hidden>
        {team.emoji}
      </span>
      <span>
        <b>{team.name}</b> jsou <b className="num">{st.rank}.</b> z {state.teams.standings.length}
        <small className="num"> · průměr {st.points.toLocaleString('cs-CZ')} b.</small>
      </span>
    </div>
  );
}

// --- Kapitánský rozkaz ------------------------------------------------------------

function useCountdown(endsAt: number | null, offset: number): number | null {
  const compute = (): number | null => (endsAt === null ? null : Math.max(0, Math.ceil((endsAt - (Date.now() + offset)) / 1000)));
  const [left, setLeft] = useState(compute);
  useEffect(() => {
    setLeft(compute());
    if (endsAt === null) return;
    const id = window.setInterval(() => setLeft(compute()), 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, offset]);
  return left;
}

function exemptFor(state: PlayerGameState, isChooser: boolean, type?: OrderType): string {
  const o = state.captainOrder;
  // Štít dostane jen vybírající; kraken a mlha šetří celou jeho posádku.
  if (type === 'shield') return isChooser ? 'tebe' : (o?.chooser.name ?? 'kapitána');
  if (isChooser) return state.me.team ? `ty a tvoje posádka` : 'ty';
  if (!o) return 'kapitán';
  const team = o.chooser.teamId ? state.teams.standings.find((s) => s.id === o.chooser.teamId) : undefined;
  return team ? `posádka ${team.genitive}` : o.chooser.name;
}

/** Celoobrazovkový výběr rozkazu pro lídra (jen když `me.captainOrder.canChoose`). */
export function OrderChooser({ state, token, offset }: { state: PlayerGameState; token: string; offset: number }) {
  const o = state.captainOrder;
  const open = !!o && o.phase === 'choosing' && !!state.me.captainOrder?.canChoose && !state.paused;
  const left = useCountdown(open ? (o?.endsAt ?? null) : null, offset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) vibrate([50, 50, 50, 50, 150]);
  }, [open]);
  const choose = async (order: OrderType): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    vibrate(20);
    try {
      await api(`/games/${state.id}/order`, { method: 'POST', token, body: { order } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AnimatePresence>
      {open && o && (
        <motion.div className="vy-explain crew-order-pick" role="dialog" aria-modal="true" aria-labelledby="crew-order-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="order-chooser">
          <motion.div className="vy-explain-card crew-order-card" initial={{ scale: 0.6, y: 60 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.8, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
            <FunSticker id="captain_crown" anim="wobble" size={104} className="crew-order-crown" />
            <h2 id="crew-order-title">Kapitánský rozkaz!</h2>
            <p className="vy-explain-text">
              {o.source === 'king' ? 'Jako Král moří vybíráš' : 'Vedeš, takže vybíráš'} rozkaz na <b>příští otázku</b>.
            </p>
            <div className="crew-order-options">
              {o.options.map((t) => (
                <button key={t} type="button" className="crew-order-option" onClick={() => void choose(t)} disabled={busy} data-testid={`order-option-${t}`}>
                  <span className="crew-order-icon" aria-hidden>
                    {ORDER_DEFS[t].icon}
                  </span>
                  <span>
                    <b>{ORDER_DEFS[t].title}</b>
                    <small>{orderText(t, state.config, exemptFor(state, true, t))}</small>
                  </span>
                </button>
              ))}
            </div>
            {left !== null && (
              <p className={`crew-order-left num ${left <= 3 ? 'is-urgent' : ''}`}>
                {left > 0 ? `Zbývá ${left} s, pak rozhodne los.` : 'Losuju…'}
              </p>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Ve scoreboardu pro ostatní: kdo vybírá / co vybral. */
export function OrderStatus({ state, offset }: { state: PlayerGameState; offset: number }) {
  const o = state.captainOrder;
  const left = useCountdown(o?.phase === 'choosing' ? o.endsAt : null, offset);
  if (!o || o.forQuestionIndex !== state.questionIndex + 1) return null;
  const isMe = state.me.captainOrder?.isChooser ?? false;
  if (o.phase === 'choosing') {
    if (isMe) return null; // vybírám v překryvu
    return (
      <div className="crew-order-status" data-testid="order-status" data-phase="choosing">
        <span className="crew-order-status-icon" aria-hidden>
          👑
        </span>
        <span>
          <b>
            {o.chooser.emoji} {o.chooser.name}
          </b>{' '}
          vybírá kapitánský rozkaz…{left !== null && left > 0 && <span className="num"> ({left} s)</span>}
        </span>
      </div>
    );
  }
  if (!o.choice) return null;
  const def = ORDER_DEFS[o.choice];
  return (
    <motion.div className="crew-order-status crew-order-status--chosen" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 280, damping: 14 }} data-testid="order-status" data-phase="chosen" data-order={o.choice}>
      <FunSticker id={def.sticker} anim="pop" size={64} decorative />
      <span>
        <small>{o.chosenBy === 'random' ? 'Los rozhodl' : `${o.chooser.emoji} ${o.chooser.name} nařídil`}</small>
        <b>
          {def.icon} {def.title}
        </b>
        <small>{orderText(o.choice, state.config, exemptFor(state, isMe, o.choice))}</small>
      </span>
    </motion.div>
  );
}

/** Banner platného rozkazu v úvodu otázky a při odpovídání. */
export function OrderBanner({ state, compact = false }: { state: PlayerGameState; compact?: boolean }) {
  const o = state.captainOrder;
  if (!o || o.phase !== 'chosen' || !o.choice || o.forQuestionIndex !== state.questionIndex) return null;
  const def = ORDER_DEFS[o.choice];
  const mine = state.me.captainOrder;
  let line: string;
  if (o.choice === 'kraken') line = mine?.affected ? `Kraken ti sebral ${state.config.orderKrakenSec} s. Pohni!` : 'Kraken tě nechá v klidu.';
  else if (o.choice === 'fog') line = mine?.affected ? 'Mlha ti na chvíli zakryje odpovědi.' : 'Mlha se ti vyhne.';
  else if (o.choice === 'double_points') line = `Za tuhle otázku ×${String(state.config.orderDoubleMultiplier).replace('.', ',')} bodů!`;
  else if (o.choice === 'bonanza') line = `Nejrychlejší správná odpověď +${state.config.orderBonanzaPoints.toLocaleString('cs-CZ')} b.`;
  else line = mine?.isChooser ? 'Máš štít proti dělové kouli.' : `${o.chooser.name} má štít.`;
  return (
    <motion.div className={`crew-order-banner ${compact ? 'is-compact' : ''} ${mine?.affected ? 'is-hit' : ''}`} initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} data-testid="order-banner" data-order={o.choice}>
      <span className="crew-order-banner-icon" aria-hidden>
        {def.icon}
      </span>
      <span>
        {!compact && <small>{o.source === 'king' ? 'Královský výnos' : 'Kapitánský rozkaz'}</small>}
        <b>{def.title}</b> <span className="crew-order-banner-line">{line}</span>
      </span>
    </motion.div>
  );
}

/** Mlha z rozkazu i zvratu fog_all: zakryje odpovědi, dokud nejsou vidět (`answersVisibleAt`). */
export function FogCurtain({ visibleAt, offset }: { visibleAt: number | null; offset: number }) {
  const [, force] = useState(0);
  const localEnd = visibleAt === null ? null : visibleAt - offset;
  const active = localEnd !== null && Date.now() < localEnd;
  useEffect(() => {
    if (localEnd === null) return;
    const left = localEnd - Date.now();
    if (left <= 0) return;
    const t = window.setTimeout(() => force((n) => n + 1), left + 30);
    return () => window.clearTimeout(t);
  }, [localEnd]);
  if (!active) return null;
  return (
    <div className="crew-fog" role="status" data-testid="order-fog">
      <FunSticker id="fog_eyes" anim="float" size={120} decorative />
      <p>Mlha nad mořem! Odpovědi se za chvilku vynoří…</p>
    </div>
  );
}

// --- Power-upy ---------------------------------------------------------------------

/** Ikonka drženého power-upu do horní lišty (tajné, vidí jen hráč). */
export function PowerupChip({ state }: { state: PlayerGameState }) {
  const p = state.me.powerup;
  if (!p) return null;
  return (
    <span className="crew-powerup-chip" title={`${POWERUP_DEFS[p].title}: ${POWERUP_DEFS[p].text}`} data-testid="powerup-chip" data-powerup={p}>
      {POWERUP_DEFS[p].icon}
    </span>
  );
}

/** Ve vyhodnocení: našel jsi truhlu. */
export function ChestFound({ state }: { state: PlayerGameState }) {
  const p = state.me.lastResult?.powerupFound;
  if (!p) return null;
  const def = POWERUP_DEFS[p];
  return (
    <motion.div className="crew-chest" initial={{ scale: 0.5, rotate: -8, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ delay: 1.2, type: 'spring', stiffness: 260, damping: 13 }} data-testid="powerup-found" data-powerup={p}>
      <FunSticker id="treasure_chest" anim="bounce" size={72} decorative delay={1.2} />
      <span>
        <b>Truhla s pokladem!</b>
        <small>
          Máš {def.icon} {def.title.toLowerCase()}. {def.text}
        </small>
      </span>
    </motion.div>
  );
}

/** Krátké oznámení, když štít / zrcadlo zafungovaly (jako cíl i jako střelec). */
export function DefendedToast({ state }: { state: PlayerGameState }) {
  const list = state.me.sabotage.defended;
  const last = list[list.length - 1];
  const [hidden, setHidden] = useState<string | null>(null);
  useEffect(() => {
    if (!last) return;
    vibrate(last.role === 'target' ? [30, 30, 90] : [90, 40, 90]);
    const t = window.setTimeout(() => setHidden(last.shotId), 5000);
    return () => window.clearTimeout(t);
  }, [last?.shotId]);
  const show = !!last && hidden !== last.shotId;
  let text = '';
  if (last) {
    const who = `${last.other.emoji} ${last.other.name}`;
    if (last.role === 'target') text = last.outcome === 'blocked' ? `Štít drží! Koule od ${who} se rozbila.` : `Zrcadlo! Koule od ${who} letí zpátky na střelce.`;
    else text = last.outcome === 'blocked' ? `${who} měl štít — tvoje koule se rozbila.` : `${who} měl zrcadlo — koule se ti vrátila!`;
  }
  return (
    <AnimatePresence>
      {show && last && (
        <motion.div key={last.shotId} className={`crew-toast crew-toast--${last.outcome}`} initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -40, opacity: 0 }} role="status" data-testid="defended-toast" data-outcome={last.outcome}>
          <FunSticker id={last.outcome === 'blocked' ? 'shield' : 'mirror'} anim="shake" size={48} decorative />
          <span>{text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// --- Vysvětlivky napoprvé ------------------------------------------------------------

const EXPLAIN_IN: readonly GameStatus[] = ['reveal', 'scoreboard', 'punishment'];

interface Explainer {
  key: string;
  sticker: string;
  title: string;
  text: string;
  note?: string;
}

/**
 * Napoprvé velká karta s vysvětlením (posádka pro pozdě příchozí, štít, zrcadlo). Jen mimo odpovídání
 * a až po vysvětlivce děla (CannonExplainer má přednost), vždy jedna naráz.
 */
export function MechanicExplainer({ state }: { state: PlayerGameState }) {
  const me = state.me;
  const base = `anketovac.${state.id}.${me.id}`;
  const [, bump] = useState(0);
  const cannonPending = load<boolean>(`anketovac.cannonExplained.${state.id}.${me.id}`) !== true && me.sabotage.charges > 0 && me.sabotage.canFire;
  const candidates: Explainer[] = [];
  if (me.team) {
    candidates.push({
      key: `anketovac.crewExplained.${state.id}.${me.id}`,
      sticker: me.team.mascot,
      title: `Jsi v posádce ${me.team.genitive} ${me.team.emoji}`,
      text: 'Hrajete v posádkách. Skóre posádky je průměr bodů všech členů, takže se počítá každá tvoje správná odpověď.',
    });
  }
  if (me.powerup) {
    const def = POWERUP_DEFS[me.powerup];
    candidates.push({ key: `${base}.powerup.${me.powerup}`, sticker: def.sticker, title: `Máš ${def.title.toLowerCase()}!`, text: def.text, note: 'Spustí se samo, nemusíš nic mačkat. Je tajný, ostatní o něm nevědí.' });
  }
  const next = candidates.find((c) => load<boolean>(c.key) !== true);
  const open = !!next && !cannonPending && EXPLAIN_IN.includes(state.status) && !state.paused && !me.captainOrder?.canChoose;
  useEffect(() => {
    if (open) vibrate([40, 60, 40]);
  }, [open, next?.key]);
  const dismiss = (): void => {
    if (!next) return;
    save(next.key, true);
    bump((n) => n + 1);
  };
  return (
    <AnimatePresence>
      {open && next && (
        <motion.div key={next.key} className="vy-explain" role="dialog" aria-modal="true" aria-labelledby="crew-explain-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} data-testid="mechanic-explainer">
          <motion.div className="vy-explain-card crew-explain-card" initial={{ scale: 0.6, y: 60, rotate: -3 }} animate={{ scale: 1, y: 0, rotate: 0 }} exit={{ scale: 0.8, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
            <FunSticker id={next.sticker} anim="wobble" size={112} className="crew-explain-sticker" />
            <h2 id="crew-explain-title">{next.title}</h2>
            <p className="vy-explain-text">{next.text}</p>
            {next.note && <p className="vy-explain-target">{next.note}</p>}
            <Button block onClick={dismiss} testId="mechanic-explainer-ok" className="vy-explain-ok">
              Rozumím
            </Button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// --- Král moří a královský výnos ---------------------------------------------------

/** Ve „Tvoje plavba“ pro vítěze: koruna a výběr výnosu pro příští hru. */
export function KingDecree({ state, token }: { state: PlayerGameState; token: string }) {
  const k = state.king;
  const mine = state.me.king;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!k || !mine) return null;
  const choose = async (decree: OrderType): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    vibrate(20);
    try {
      await api(`/games/${state.id}/decree`, { method: 'POST', token, body: { decree } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="crew-king" data-testid="king-decree">
      <FunSticker id="winner_pirate" anim="bounce" size={120} />
      <h2>Jsi Král moří! 👑</h2>
      {mine.decree ? (
        <p className="crew-king-done" data-testid="king-decree-done">
          Výnos vydán: <b>{ORDER_DEFS[mine.decree].icon} {ORDER_DEFS[mine.decree].title}</b>. Platí na 1. otázku příští hry.
        </p>
      ) : (
        <>
          <p className="crew-king-lead">Vydej královský výnos — platí na první otázku příští hry.</p>
          <div className="crew-order-options">
            {k.options.map((t) => (
              <button key={t} type="button" className="crew-order-option" onClick={() => void choose(t)} disabled={busy || !mine.canChoose} data-testid={`decree-option-${t}`}>
                <span className="crew-order-icon" aria-hidden>
                  {ORDER_DEFS[t].icon}
                </span>
                <span>
                  <b>{ORDER_DEFS[t].title}</b>
                  <small>{decreeText(t, state.config, t === 'shield' ? 'tebe' : 'ty')}</small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
