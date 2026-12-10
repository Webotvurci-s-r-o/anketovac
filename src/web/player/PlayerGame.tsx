// Hráč ve hře: lobby → intro → odpovídání → vyhodnocení → pořadí → stupně vítězů. Stav posílá server přes socket.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { REACTION_EMOJIS } from '../../shared/avatars.ts';
import type { LastResult, LeaderboardEntry, PlayerGameState } from '../../shared/types.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { AWARD_SUBTITLES, formatPoints, plural, useGameConnection, useRemainingMs } from '../lib/game.ts';
import { safeImageSrc } from '../lib/image.ts';
import { useReducedMotion, useWakeLock, vibrate } from '../lib/device.ts';
import { sound } from '../lib/sound.ts';
import { KEYS, save } from '../lib/storage.ts';
import { Avatar, Flame } from '../components/avatar.tsx';
import { AnswerIcon, Button, Kocabka, Waves, answerColor } from '../components/brand.tsx';
import { AnnouncementBanner, CountUp } from '../components/effects.tsx';
import { ProfileEditor } from './ProfileEditor.tsx';
import { PunishmentVote } from './PunishmentVote.tsx';
import { ReactionBar } from './ReactionBar.tsx';
import { RulesCardView } from './RulesCard.tsx';
import { VoyageView } from './Voyage.tsx';
import { CannonExplainer } from './CannonExplainer.tsx';
import { ChestFound, DefendedToast, FogCurtain, MechanicExplainer, MyTeamStanding, OrderBanner, OrderChooser, OrderStatus, PowerupChip, TeamBadge, TeamVote } from './CrewUI.tsx';
import { FunSticker } from '../components/FunSticker.tsx';
import { SabotageButton } from './SabotageButton.tsx';
import { CasinoSpin, IntroCountdown, TwistBanner } from './CasinoSpin.tsx';
import { SabotageOverlay, SabotageWarning, orderAnswers } from './SabotageEffects.tsx';
import { CorrectBurst, MyBoat, SinkingBoat, StreakFire } from './PlayerFx.tsx';
import { OrderAnswer, OrderResult } from './OrderAnswer.tsx';
import type { ProfileDraft } from './ProfileEditor.tsx';
import type { Session } from './PlayerApp.tsx';


export function PlayerGame({
  session,
  onLeave,
  onKicked,
  onLost,
}: {
  session: Session;
  onLeave: (notice?: string) => void;
  onKicked: () => void;
  /** Token už neplatí (návrat na jiném zařízení / neznámý token) → zpět na přihlášení do téže hry s vysvětlením. */
  onLost: (notice: string) => void;
}) {
  const { state, connected, error, offset } = useGameConnection<PlayerGameState>({
    gameId: session.gameId,
    role: 'player',
    token: session.token,
    onKicked,
    onReplaced: () => onLost('Do hry ses vrátil na jiném zařízení, tady už spojení neplatí. Chceš hrát tady? Zadej svoje jméno a vrať se.'),
    onError: (e) => {
      if (e.code === 'PLAYER_KICKED' || e.code === 'PLAYER_REPLACED') return; // řeší onKicked / onReplaced
      if (e.code === 'UNAUTHORIZED') onLost('Tvoje připojení ke hře už neplatí. Zadej stejné jméno jako předtím a vrátíš se ke svým bodům.');
      if (e.code === 'GAME_NOT_FOUND') onLeave('Hra už neexistuje.');
    },
  });
  useWakeLock(true);
  useEffect(() => sound.initPlayerSounds(), []);

  if (!state) {
    return (
      <main className="pl-wait-connect">
        <Kocabka className="pl-boat-bob" />
        <p className="muted" data-testid="player-connecting">
          {error ? error.message : connected ? 'Načítám palubu…' : 'Připojuju se k lodi…'}
        </p>
      </main>
    );
  }
  return <GameView state={state} session={session} connected={connected} offset={offset} onLeave={onLeave} />;
}

function GameView({ state, session, connected, offset, onLeave }: { state: PlayerGameState; session: Session; connected: boolean; offset: number; onLeave: (n?: string) => void }) {
  const me = state.me;
  const showBar = state.status !== 'lobby' && state.status !== 'rules';
  return (
    <div className={`pl-game pl-status-${state.status}`} data-status={state.status} data-testid="player-game">
      {showBar && <TopBar state={state} />}
      <SabotageButton state={state} token={session.token} />
      <CannonExplainer state={state} />
      <MechanicExplainer state={state} />
      <OrderChooser state={state} token={session.token} offset={offset} />
      <CasinoSpin state={state} token={session.token} offset={offset} />
      <DefendedToast state={state} />
      <div className="pl-banner-slot">
        <AnnouncementBanner announcement={state.announcement} />
      </div>
      {!connected && (
        <div className="pl-offline" role="status" data-testid="player-reconnecting">
          Připojuju zpět… Zkontroluj Wi-Fi, hra tě připojí sama a body ti zůstanou.
        </div>
      )}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={state.status === 'answering' || state.status === 'question_intro' ? `q-${state.questionIndex}-${state.status}` : state.status}
          className="pl-stage"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22 }}
        >
          {state.status === 'lobby' && <Lobby state={state} session={session} />}
          {state.status === 'rules' && <RulesCardView state={state} token={session.token} />}
          {state.status === 'question_intro' && <Intro state={state} offset={offset} />}
          {state.status === 'answering' && <Answering state={state} session={session} offset={offset} />}
          {state.status === 'reveal' && <Reveal state={state} />}
          {state.status === 'scoreboard' && <TwistBanner state={state} />}
          {state.status === 'scoreboard' && <Standing state={state} offset={offset} />}
          {state.status === 'punishment' && <PunishmentVote state={state} token={session.token} offset={offset} />}
          {(state.status === 'podium' || state.status === 'finished') && <VoyageView state={state} token={session.token} onLeave={onLeave} />}
        </motion.div>
      </AnimatePresence>
      {state.paused && (
        <div className="pl-pause" role="alertdialog" aria-label="Pauza">
          <div className="pl-pause-card">
            <span className="pl-pause-icon" aria-hidden>
              ⏸
            </span>
            <h2>Pauza</h2>
            <p>Kapitán zastavil hodiny. Nadechni se.</p>
          </div>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {me.name}
      </span>
    </div>
  );
}

function TopBar({ state }: { state: PlayerGameState }) {
  const me = state.me;
  const q = state.questionIndex >= 0 && state.status !== 'podium' && state.status !== 'finished';
  return (
    <header className="pl-bar">
      <Avatar emoji={me.emoji} color={me.color} size={34} />
      <div className="pl-bar-who">
        <span className="pl-bar-name">{me.name}</span>
        <span className="pl-bar-points">
          <CountUp value={me.points} /> b. <TeamBadge team={me.team} />
        </span>
      </div>
      {q && (
        <span className="pl-bar-q" aria-label={`Otázka ${state.questionIndex + 1} z ${state.questionCount}`} data-testid="bar-question">
          Otázka <span className="num">{state.questionIndex + 1}/{state.questionCount}</span>
        </span>
      )}
      <PowerupChip state={state} />
      <span className="pl-bar-streak" data-testid="bar-streak">
        <Flame streak={me.streak} size={16} label={false} />
        <span>
          Série <span className="num">{me.streak}</span>
        </span>
      </span>
    </header>
  );
}

// --- Lobby --------------------------------------------------------------------

function Lobby({ state, session }: { state: PlayerGameState; session: Session }) {
  const me = state.me;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const others = state.playerCount - 1;

  const saveProfile = async (p: ProfileDraft): Promise<void> => {
    setBusy(true);
    setError(null);
    setSuggestion(null);
    try {
      await api('/me', { method: 'PATCH', token: session.token, body: p });
      save(KEYS.profile, p);
      setEditing(false);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NAME_TAKEN') {
        setError('Tohle jméno už na palubě někdo má.');
        setSuggestion(typeof err.data.suggestion === 'string' ? err.data.suggestion : null);
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <main className="pl-join">
        <ProfileEditor
          initial={{ name: me.name, emoji: me.emoji, color: me.color }}
          submitLabel="Uložit profil"
          busy={busy}
          error={error}
          suggestion={suggestion}
          onSubmit={(p) => void saveProfile(p)}
          onCancel={() => setEditing(false)}
          header={<h1 className="pl-join-title">Uprav si profil</h1>}
        />
      </main>
    );
  }

  return (
    <main className="pl-lobby">
      <section className="pl-lobby-me">
        <Avatar emoji={me.emoji} color={me.color} size={112} />
        <h1 className="pl-lobby-name">{me.name}</h1>
        <p className="pl-lobby-title" data-testid="lobby-title">
          Jsi na palubě!
        </p>
        <p className="muted pl-lobby-sub">
          Čekáme na Kapitána.{' '}
          {others > 0 ? `Na palubě je s tebou ${others} ${plural(others, 'námořník', 'námořníci', 'námořníků')}.` : 'Zatím jsi tu první.'}
        </p>
        <Button variant="outline" small onClick={() => setEditing(true)} testId="edit-profile">
          Upravit profil
        </Button>
        <ScoringHelp config={state.config} />
      </section>

      <TeamVote state={state} token={session.token} />

      <section className="pl-lobby-sea" aria-hidden>
        <MyBoat emoji={me.emoji} color={me.color} />
        <Waves scale={0.5} color="var(--aquamarine)" speed={14} />
        <Waves scale={0.5} color="var(--line)" speed={22} reverse className="pl-wave-back" />
      </section>

      <ReactionBar gameId={state.id} token={session.token} />
    </main>
  );
}

/** Malé „i“ s vysvětlením, jak fungují série a underdog. */
function ScoringHelp({ config }: { config: PlayerGameState['config'] }) {
  const [open, setOpen] = useState(false);
  const tiers = config.streakTiers;
  const turkey = tiers.find((t) => t.streak >= config.streakAnnounceFrom) ?? tiers[2];
  return (
    <div className="pl-help">
      <button type="button" className="pl-help-btn" aria-expanded={open} aria-controls="pl-help-text" onClick={() => setOpen(!open)} data-testid="scoring-help">
        <span className="pl-help-i" aria-hidden>
          i
        </span>
        Jak se počítají body?
      </button>
      {open && (
        <div id="pl-help-text" className="pl-help-text" role="note">
          {config.streakEnabled && (
            <p>
              <strong>Série</strong>: správné odpovědi v řadě za sebou. Od {turkey?.streak ?? 3}. v řadě ({turkey?.name ?? 'Turkey'}) dostaneš bonus{turkey ? ` +${formatPoints(turkey.bonus)}` : ''}, a čím delší série, tím větší. Špatná odpověď sérii přetrhne.
            </p>
          )}
          {config.underdogEnabled && (
            <p>
              <strong>Underdog</strong> (outsider): když jsi v pořadí na chvostu, dostaneš za správnou odpověď násobek bodů, ať se dotáhneš na ostatní.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// --- Intro --------------------------------------------------------------------

function Intro({ state, offset }: { state: PlayerGameState; offset: number }) {
  const q = state.question;
  const ud = state.me.underdog;
  return (
    <main className="pl-intro">
      <p className="pl-kicker">
        Otázka {state.questionIndex + 1} z {state.questionCount}
      </p>
      <IntroCountdown state={state} offset={offset} />
      <TwistBanner state={state} />
      {q && <p className="pl-intro-q">{q.text}</p>}
      {q && <PlayerQuestionImage q={q} className="pl-qimg--intro" />}
      <OrderBanner state={state} />
      <div className="pl-intro-badges">
        {q && q.pointsMultiplier === 2 && <span className="pl-badge pl-badge--gold">Dvojnásobné body</span>}
        {q && q.pointsMultiplier === 0 && <span className="pl-badge">Za tuhle otázku nejsou body</span>}
      </div>
      {ud && (
        <motion.div className="pl-underdog" initial={{ scale: 0.6, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }} data-testid="underdog-badge">
          <span className="pl-underdog-x num">Underdog ×{String(ud.multiplier).replace('.', ',')}</span>
          <span>outsider: body navíc, teď nebo nikdy</span>
        </motion.div>
      )}
      <SabotageWarning hit={state.me.sabotage.hit} />
      <div className="pl-intro-sea" aria-hidden>
        <Kocabka className="pl-boat-bob pl-intro-boat" />
        <Waves scale={0.45} color="var(--line)" speed={12} />
      </div>
    </main>
  );
}

// --- Odpovídání ---------------------------------------------------------------

/** Písmo otázky se zmenšuje s délkou textu, ať se vejde celá a odpovědi zůstanou bez scrollu. */
function questionFontPx(text: string): number {
  const n = text.length;
  if (n <= 60) return 17;
  if (n <= 110) return 15.5;
  if (n <= 170) return 14.5;
  if (n <= 240) return 13.5;
  return 12.5;
}

/** Obrázek otázky (jen bezpečné URL); `zoomable` = klepnutím se zvětší na celou obrazovku. */
function PlayerQuestionImage({ q, className, zoomable }: { q: PublicQuestionLike; className: string; zoomable?: boolean }) {
  const [zoom, setZoom] = useState(false);
  const src = safeImageSrc(q.image);
  if (!src) return null;
  const img = <img src={src} alt="Obrázek k otázce" referrerPolicy="no-referrer" />;
  if (!zoomable) return <div className={`pl-qimg ${className}`}>{img}</div>;
  return (
    <>
      <button type="button" className={`pl-qimg ${className}`} onClick={() => setZoom(true)} aria-label="Zvětšit obrázek k otázce" data-testid="player-question-image">
        {img}
      </button>
      {zoom && (
        <div className="pl-qimg-zoom" role="dialog" aria-label="Obrázek k otázce" onClick={() => setZoom(false)}>
          <img src={src} alt="Obrázek k otázce" referrerPolicy="no-referrer" />
          <span>Klepnutím zavřeš</span>
        </div>
      )}
    </>
  );
}
type PublicQuestionLike = { image?: string | undefined };

function Answering({ state, session, offset }: { state: PlayerGameState; session: Session; offset: number }) {
  const q = state.question;
  const me = state.me;
  // Optimistická volba platí jen pro konkrétní běh otázky (`questionRunId`): po restartu serveru se stejná
  // otázka pustí znovu s novým id a odpověď už je na serveru smazaná (rozhoduje `me.answerIndex`); pauza id nemění.
  const runKey = `${state.id}:${state.questionIndex}:${state.questionRunId ?? ''}`;
  const [pickedState, setPickedState] = useState<{ key: string; index: number } | null>(null);
  const picked = pickedState && pickedState.key === runKey ? pickedState.index : null;
  const setPicked = (index: number | null): void => setPickedState(index === null ? null : { key: runKey, index });
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const globalRemaining = useRemainingMs(state, offset, 250);
  // Kraken z kapitánského rozkazu mi zkrátil okno na odpověď: odpočet jede do `answerEndsAt`.
  const krakenEnd = me.captainOrder?.answerEndsAt ?? null;
  const remaining = krakenEnd !== null && globalRemaining !== null && !state.paused ? Math.max(0, Math.min(globalRemaining, krakenEnd - (Date.now() + offset))) : globalRemaining;
  const chosen = me.answerIndex ?? picked;

  useEffect(() => {
    setPickedState(null);
    setError(null);
  }, [runKey]);

  if (!q) return null;
  // Otázka „Seřaď odpovědi“ má vlastní ťukací obrazovku (OrderAnswer.tsx).
  if (q.type === 'order') {
    const orderTotal = krakenEnd !== null && state.phaseStartedAt !== null ? Math.max(1000, krakenEnd - state.phaseStartedAt) : q.timeLimitSec * 1000;
    return <OrderAnswer state={state} session={session} offset={offset} remaining={remaining} totalMs={orderTotal} />;
  }

  const answer = async (index: number): Promise<void> => {
    if (chosen !== null || sending || state.paused) return;
    setPicked(index);
    setSending(true);
    setError(null);
    vibrate(15);
    try {
      await api(`/games/${state.id}/answers`, { method: 'POST', token: session.token, body: { answerIndex: index, questionIndex: state.questionIndex } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_ANSWERED') return;
      setPicked(null);
      // Zastaralá odpověď (otázka se mezitím změnila) — tiše zahodit, nový stav dorazí socketem.
      if (err instanceof ApiError && err.code === 'QUESTION_MISMATCH') return;
      setError(err instanceof ApiError && err.code === 'QUESTION_CLOSED' ? 'Pozdě — čas už vypršel.' : errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  if (chosen !== null) {
    const text = q.answers[chosen]?.text ?? '';
    return (
      <main className="pl-sent" data-testid="answer-sent">
        <div className="pl-sent-card" style={{ background: answerColor(chosen) }}>
          <AnswerIcon index={chosen} className="pl-sent-icon" />
          <span className="pl-sent-text">{text}</span>
        </div>
        <h1>Odpověď je na palubě</h1>
        <p className="muted">
          Čekáme na ostatní, zatím odpovědělo <span className="num">{state.answeredCount}</span> z <span className="num">{state.playerCount}</span>.
        </p>
        <div className="pl-sent-sea" aria-hidden>
          <Waves scale={0.4} color="var(--line)" speed={10} />
        </div>
      </main>
    );
  }

  const seconds = remaining === null ? null : Math.ceil(remaining / 1000);
  const total = krakenEnd !== null && state.phaseStartedAt !== null ? Math.max(1000, krakenEnd - state.phaseStartedAt) : q.timeLimitSec * 1000;
  const frac = remaining === null ? 1 : Math.max(0, Math.min(1, remaining / total));

  return (
    <main className={`pl-answer pl-answer--${q.answers.length}`}>
      <div className="pl-answer-head">
        <p className="pl-answer-q" style={{ fontSize: questionFontPx(q.text) }} data-testid="player-question">
          {q.text}
        </p>
        <span className={`pl-timer num ${seconds !== null && seconds <= 5 ? 'is-urgent' : ''}`} aria-label={`Zbývá ${seconds ?? '?'} sekund`}>
          {seconds ?? ''}
        </span>
      </div>
      <div className="pl-timebar" aria-hidden>
        <span style={{ transform: `scaleX(${frac})` }} className={frac < 0.25 ? 'is-urgent' : ''} />
      </div>
      <PlayerQuestionImage q={q} className="pl-qimg--answer" zoomable />
      <OrderBanner state={state} compact />
      {me.underdog && <p className="pl-answer-ud num">Underdog ×{String(me.underdog.multiplier).replace('.', ',')} — body navíc, teď nebo nikdy</p>}
      {error && (
        <p className="error-text pl-answer-error" role="alert">
          {error}
        </p>
      )}
      <SabotageOverlay hit={me.sabotage.hit} offset={offset} />
      <FogCurtain visibleAt={me.answersVisibleAt ?? null} offset={offset} />
      <div className="pl-answers" role="group" aria-label="Odpovědi">
        {orderAnswers(q.answers, me.sabotage.hit).map((a) => (
          <button
            key={a.index}
            type="button"
            className="pl-answer-btn"
            style={{ background: answerColor(a.index) }}
            onClick={() => void answer(a.index)}
            disabled={state.paused || sending}
            data-testid={`answer-${a.index}`}
          >
            <AnswerIcon index={a.index} className="pl-answer-icon" />
            <span className="pl-answer-text">{a.text}</span>
          </button>
        ))}
      </div>
    </main>
  );
}

// --- Vyhodnocení --------------------------------------------------------------

function Reveal({ state }: { state: PlayerGameState }) {
  const r = state.me.lastResult;
  const reveal = state.reveal;
  const q = state.question;
  const reduced = useReducedMotion();
  const buzzed = useRef(-1);

  useEffect(() => {
    if (!r || buzzed.current === r.questionIndex) return;
    buzzed.current = r.questionIndex;
    vibrate(r.correct ? [30, 40, 60] : [180]);
    sound.playerResult(r.correct); // jen když si hráč zapnul zvuky (?zvuk=1)
  }, [r]);

  if (!r) {
    return (
      <main className="pl-result pl-result--none">
        <h1>Tuhle otázku jsi nehrál</h1>
        <p className="muted">Přidal ses až během ní. Další je tvoje.</p>
      </main>
    );
  }

  const correctIdx = reveal?.correctIndexes[0];
  const correctText = correctIdx !== undefined && q ? q.answers[correctIdx]?.text : undefined;

  if (r.correct) {
    return (
      <main className="pl-result pl-result--correct" data-testid="result" data-result="correct">
        {!reduced && <CorrectBurst big={r.streak >= 3} />}
        <motion.div className="pl-green-wave" initial={reduced ? false : { y: '100%' }} animate={{ y: '0%' }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} aria-hidden>
          <Waves scale={0.9} color="var(--aquamarine)" speed={8} className="pl-green-wave-top" />
          <div className="pl-green-wave-body" />
        </motion.div>
        <div className="pl-result-content">
          <motion.h1 className="pl-result-title" initial={reduced ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 12, delay: 0.2 }}>
            Správně! <span className="pl-result-strike">🎳 Strike</span>
          </motion.h1>
          <div className="pl-result-chips">
            <span className="pl-chip pl-chip--streak" data-testid="result-streak">
              Série <span className="num">{r.streak}</span>
            </span>
            <StreakFire streak={r.streak} />
            {r.streakName && r.streak >= state.config.streakAnnounceFrom && (
              <span className="pl-chip pl-chip--tier" data-testid="result-tier">
                {r.streakName}
                {r.streakBonus > 0 && <> +{formatPoints(r.streakBonus)}</>}
              </span>
            )}
          </div>
          <Breakdown r={r} />
          <ChestFound state={state} />
        </div>
        <FunSticker tag="win" seed={r.questionIndex} anim="bounce" size={96} className="pl-result-fun" delay={0.6} testId="result-sticker" />
      </main>
    );
  }

  return (
    <main className="pl-result pl-result--wrong" data-testid="result" data-result="wrong">
      <SinkingBoat />
      <motion.div
        className="pl-result-content"
        initial={reduced ? false : { x: 0 }}
        animate={reduced ? {} : { x: [0, -18, 16, -12, 9, -5, 0] }}
        transition={{ duration: 0.55 }}
      >
        <h1 className="pl-result-title">{r.partial ? 'Skoro!' : 'Žlábek!'}</h1>
        <p className="pl-result-sub">
          {!r.answered ? 'Nestihl jsi odpovědět.' : r.partial ? `Za správně umístěné položky +${formatPoints(r.points)} bodů.` : r.streakBroken ? 'Série se přetrhla. Příště to klapne.' : 'Tentokrát vedle.'}
        </p>
        <OrderResult state={state} r={r} />
        {correctText !== undefined && correctIdx !== undefined && (
          <div className="pl-correct-was">
            <span className="field-label">Správně bylo</span>
            <MiniAnswer index={correctIdx} text={correctText} />
          </div>
        )}
        <p className="pl-result-rank">
          Jsi <strong className="num">{state.me.rank}.</strong> z {state.me.playerCount}
        </p>
        <FunSticker tag="lose" seed={r.questionIndex} anim="wobble" size={96} className="pl-result-fun pl-result-fun--lose" delay={0.5} testId="result-sticker" />
      </motion.div>
    </main>
  );
}

function MiniAnswer({ index, text }: { index: number; text: string }) {
  return (
    <div className="pl-mini-answer" style={{ background: answerColor(index) }}>
      <AnswerIcon index={index} className="pl-mini-icon" />
      <span>{text}</span>
    </div>
  );
}

/** Body naskakují po složkách: rychlost → série → underdog → celkem. */
function Breakdown({ r }: { r: LastResult }) {
  const reduced = useReducedMotion();
  const rows: Array<{ label: string; value: number; key: string }> = [{ key: 'speed', label: r.timeMs !== null ? `Rychlost: odpověděl jsi za ${(r.timeMs / 1000).toFixed(1).replace('.', ',')} s` : 'Rychlost', value: r.speedPoints }];
  if (r.streakBonus > 0) rows.push({ key: 'streak', label: `Série ${r.streak}${r.streakName ? ` (${r.streakName})` : ''}`, value: r.streakBonus });
  if (r.orderBonus > 0) rows.push({ key: 'order', label: 'Kapitánský rozkaz', value: r.orderBonus });
  if (r.underdogPoints > 0) rows.push({ key: 'ud', label: `Underdog (outsider) ×${String(r.underdogMultiplier).replace('.', ',')}`, value: r.underdogPoints });
  const [shown, setShown] = useState(reduced ? rows.length : 0);
  useEffect(() => {
    if (reduced) return;
    const timers = rows.map((_, i) => window.setTimeout(() => setShown(i + 1), 500 + i * 650));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.questionIndex]);
  const total = rows.slice(0, shown).reduce((s, x) => s + x.value, 0);
  return (
    <div className="pl-breakdown">
      <div className="pl-breakdown-total">
        <span className="num">+</span>
        <CountUp value={shown >= rows.length ? r.points : total} duration={500} />
      </div>
      <ul className="pl-breakdown-rows">
        {rows.map((row, i) => (
          <motion.li key={row.key} initial={{ opacity: 0, x: -16 }} animate={i < shown ? { opacity: 1, x: 0 } : { opacity: 0, x: -16 }} transition={{ duration: 0.3 }}>
            <span>{row.label}</span>
            <span className="num">+{formatPoints(row.value)}</span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

// --- Pořadí -------------------------------------------------------------------

function Standing({ state, offset }: { state: PlayerGameState; offset: number }) {
  const me = state.me;
  const entry = state.leaderboard?.find((e) => e.playerId === me.id);
  // Po první otázce mají všichni „předchozí místo 1“ — posun dává smysl až od druhé.
  const change = state.questionIndex > 0 ? (entry?.rankChange ?? 0) : 0;
  return (
    <main className="pl-standing" data-testid="standing">
      <p className="pl-kicker">Průběžné pořadí</p>
      <div className="pl-rank">
        <CountUp className="pl-rank-num" value={me.rank} from={Math.max(1, me.rank + change)} duration={900} format={(n) => `${n}.`} />
        <span className="pl-rank-of">z {me.playerCount}</span>
      </div>
      {change !== 0 && (
        <p className={`pl-rank-change ${change > 0 ? 'is-up' : 'is-down'}`}>
          {change > 0 ? `▲ Poskočil jsi o ${change} ${plural(change, 'místo', 'místa', 'míst')}` : `▼ O ${-change} ${plural(-change, 'místo', 'místa', 'míst')} níž`}
        </p>
      )}
      <p className="pl-standing-points">
        <CountUp value={me.points} /> bodů
      </p>
      <div className="pl-ahead card">
        {me.ahead ? (
          <>
            <span className="field-label">Před tebou pluje</span>
            <span className="pl-ahead-name">{me.ahead.name}</span>
            <span className="pl-ahead-gap">
              ztrácíš <strong className="num">{formatPoints(me.ahead.gap)}</strong> {plural(me.ahead.gap, 'bod', 'body', 'bodů')}
            </span>
          </>
        ) : me.rank === 1 ? (
          <>
            <span className="pl-ahead-name">Vedeš celou flotilu!</span>
            <span className="muted">Drž kurz.</span>
          </>
        ) : (
          <span className="pl-ahead-name">Sdílíš místo s ostatními</span>
        )}
      </div>
      <MyTeamStanding state={state} />
      <OrderStatus state={state} offset={offset} />
      {me.streak >= 2 && (
        <p className="pl-standing-streak">
          <Flame streak={me.streak} size={22} label={false} /> Série {me.streak}{me.streakName ? ` — ${me.streakName}` : ''}
        </p>
      )}
    </main>
  );
}
