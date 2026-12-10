// Plátno — lobby: logo, QR, adresa, kód hry, přibývající posádka, vylétající emoji reakce.
import { TeamVoteMeter } from './Crew.tsx';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { JoinInfo, PublicGameState, PublicPlayer } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { plural } from '../lib/game.ts';
import { Avatar } from '../components/avatar.tsx';
import { Kocabka, Logo, Waves } from '../components/brand.tsx';

export interface FlyingReaction {
  id: number;
  emoji: string;
  name: string;
  color: string;
  x: number;
  drift: number;
}

// Seznam posádky má pevnou výšku (nad kocábkou). Čím víc lidí, tím menší žetony, ať se vejdou a nic
// se tiše neuřízne; co se nevejde, ukáže „+N dalších“.
const CREW_DENSITY = [
  { max: 12, name: 'normal', avatar: 52, cap: 12 },
  { max: 30, name: 'dense', avatar: 34, cap: 30 },
  { max: Infinity, name: 'tiny', avatar: 26, cap: 54 },
] as const;

function useJoinInfo(gameId: string): JoinInfo | null {
  const [info, setInfo] = useState<JoinInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      api<JoinInfo>(`/games/${gameId}/join-info`)
        .then((i) => alive && setInfo(i))
        .catch(() => {});
    };
    load();
    // Kapitán může přepnout síťové rozhraní → QR se obnoví.
    const id = window.setInterval(load, 15000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [gameId]);
  return info;
}

export function LobbyView({ state }: { state: PublicGameState }) {
  const info = useJoinInfo(state.id);
  const host = (info?.publicUrl ?? '').replace(/^https?:\/\//, '');
  const players = state.players;
  const density = CREW_DENSITY.find((d) => players.length <= d.max) ?? CREW_DENSITY[2];
  const visible = players.slice(-density.cap);
  const hidden = players.length - visible.length;
  const code = state.code;
  const { fresh, greeter } = useNewcomers(players);

  return (
    <div className="scr-lobby">
      <header className="scr-lobby-head">
        <Logo className="scr-logo" />
        <span className="scr-quiz-chip">{state.quiz.title}</span>
      </header>

      <section className="scr-lobby-main">
        <div className="scr-lobby-copy">
          <h1 className="scr-lobby-title">Všichni na palubě?</h1>
          <ol className="scr-lobby-steps">
            <li>
              Naskenuj QR kód, nebo otevři <strong className="scr-host">{host || '…'}</strong>
            </li>
            <li>Zadej kód hry</li>
          </ol>
          <div className="scr-code num" aria-label={`Kód hry ${code}`} data-testid="screen-code">
            <span>{code.slice(0, 3).split('').map((c, i) => <i key={i} className="scr-code-digit" style={{ animationDelay: `${i * 0.18}s` }}>{c}</i>)}</span>
            <span>{code.slice(3).split('').map((c, i) => <i key={i} className="scr-code-digit" style={{ animationDelay: `${(i + 3) * 0.18}s` }}>{c}</i>)}</span>
          </div>
          <TeamVoteMeter state={state} />
        </div>
        <div className="scr-qr" aria-label="QR kód pro připojení">
          {info ? <div className="scr-qr-svg" dangerouslySetInnerHTML={{ __html: info.qrSvg }} /> : <div className="scr-qr-placeholder" />}
        </div>
      </section>

      <section className="scr-crew" aria-label="Posádka">
        <div className="scr-crew-head">
          <span className="scr-crew-count num">{players.length}</span>
          <span className="scr-crew-label">{players.length === 0 ? 'Paluba je zatím prázdná. Kdo nastoupí první?' : `${plural(players.length, 'námořník', 'námořníci', 'námořníků')} na palubě`}</span>
          {state.locked && <span className="scr-crew-locked">Hra je zamčená</span>}
        </div>
        <div className={`scr-crew-list is-${density.name}`}>
          <AnimatePresence initial={false}>
            {visible.map((p) => (
              <motion.div
                key={p.id}
                layout
                className={`scr-crew-chip ${p.isBot ? 'is-bot' : ''} ${fresh.has(p.id) ? 'is-new' : ''}`}
                initial={{ scale: 0.2, opacity: 0, y: 120, rotate: -12 }}
                animate={{ scale: 1, opacity: 1, y: 0, rotate: 0 }}
                exit={{ scale: 0.5, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 380, damping: 16 }}
              >
                <Avatar emoji={p.emoji} color={p.color} size={density.avatar} isBot={p.isBot} />
                <span className="scr-crew-name">{p.name}</span>
                {p.isBot && <span className="scr-bot-tag">bot</span>}
              </motion.div>
            ))}
          </AnimatePresence>
          {hidden > 0 && <div className="scr-crew-more">+{hidden} dalších</div>}
        </div>
      </section>

      <div className="scr-lobby-sea" aria-hidden>
        <Deck players={players} greeter={greeter} />
        <Waves scale={0.9} color="var(--line)" speed={30} reverse className="scr-wave-back" />
        <Waves scale={0.9} color="var(--aquamarine)" speed={20} />
      </div>
    </div>
  );
}

const GREETINGS = ['Ahoj, posádko!', 'Ahoooj!', 'Nalodit!', 'Jsem tu!', 'Čau, námořníci!', 'Kde je kormidlo?', 'Ahoj, Kapitáne!'];

/** Kdo právě nastoupil: id nováčků (na 2,4 s) a poslední z nich, který zdraví z paluby. Hráči při načtení se nepočítají. */
function useNewcomers(players: PublicPlayer[]): { fresh: Set<string>; greeter: { player: PublicPlayer; text: string; n: number } | null } {
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [greeter, setGreeter] = useState<{ player: PublicPlayer; text: string; n: number } | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const ids = new Set(players.map((p) => p.id));
    if (!known.current) {
      known.current = ids;
      return;
    }
    const added = players.filter((p) => !known.current?.has(p.id));
    known.current = ids;
    if (added.length === 0) return;
    setFresh((f) => new Set([...f, ...added.map((p) => p.id)]));
    const last = added[added.length - 1] as PublicPlayer;
    seq.current += 1;
    setGreeter({ player: last, text: GREETINGS[seq.current % GREETINGS.length] as string, n: seq.current });
    const t = window.setTimeout(() => {
      setFresh((f) => {
        const n = new Set(f);
        added.forEach((p) => n.delete(p.id));
        return n;
      });
    }, 2400);
    return () => window.clearTimeout(t);
  }, [players]);
  useEffect(() => {
    if (!greeter) return;
    const t = window.setTimeout(() => setGreeter((g) => (g && g.n === greeter.n ? null : g)), 2600);
    return () => window.clearTimeout(t);
  }, [greeter]);
  return { fresh, greeter };
}

/** Kocábka s posádkou: posledních pět námořníků stojí na palubě, nováček na ni skočí a pozdraví. */
function Deck({ players, greeter }: { players: PublicPlayer[]; greeter: { player: PublicPlayer; text: string; n: number } | null }) {
  const crew = players.slice(-5);
  return (
    <div className="scr-deck">
      <AnimatePresence>
        {greeter && (
          <motion.div key={greeter.n} className="scr-deck-bubble" initial={{ opacity: 0, y: 20, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -16, scale: 0.9 }} transition={{ type: 'spring', stiffness: 420, damping: 20 }}>
            <strong>{greeter.player.name}:</strong> {greeter.text}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="scr-deck-crew">
        <AnimatePresence initial={false}>
          {crew.map((p, i) => (
            <motion.div
              key={p.id}
              layout="position"
              className="scr-deck-sailor"
              style={{ animationDelay: `${-i * 0.7}s` }}
              initial={{ y: -340, x: -260, opacity: 0, rotate: -200 }}
              animate={{ y: 0, x: 0, opacity: 1, rotate: 0 }}
              exit={{ y: 80, opacity: 0, transition: { duration: 0.3 } }}
              transition={{ type: 'spring', stiffness: 170, damping: 13 }}
            >
              <Avatar emoji={p.emoji} color={p.color} size={54} isBot={p.isBot} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <Kocabka className="scr-deck-boat" />
    </div>
  );
}

export function ReactionLayer({ reactions }: { reactions: FlyingReaction[] }) {
  return (
    <div className="scr-reactions" aria-hidden>
      <AnimatePresence>
        {reactions.map((r) => (
          <motion.div
            key={r.id}
            className="scr-reaction"
            style={{ left: `${r.x}%` }}
            initial={{ y: 0, opacity: 0, scale: 0.4 }}
            animate={{ y: -290, x: r.drift, opacity: [0, 1, 1, 0], scale: [0.4, 1.3, 1.1, 1] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 3.4, ease: 'easeOut' }}
          >
            <span className="scr-reaction-emoji">{r.emoji}</span>
            <span className="scr-reaction-name" style={{ background: r.color }}>
              {r.name}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
