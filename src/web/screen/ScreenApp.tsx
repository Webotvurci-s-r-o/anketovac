// Plátno (projektor 16:9): jen zobrazuje. Navrženo na 1920×1080 a škálované na velikost okna.
// S admin tokenem (v `#token=`, nebo uložený z Kapitána) fungují klávesy: Enter / mezerník / → / klik = další krok,
// S = přeskočit pravidla plavby, P = pauza, M = ztlumit, F = fullscreen. Ve stavu finished Enter vrací na spouštěč /screen (nová hra).
import { CrewRegata, OrderOverlay, teamsPlaying } from './Crew.tsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GameAction, GameEvent, PublicGameState } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useGameConnection, useRemainingMs } from '../lib/game.ts';
import { useWakeLock } from '../lib/device.ts';
import { sound } from '../lib/sound.ts';
import { useScreenAudio } from './useScreenAudio.ts';
import { KEYS, load, tokenFromHash } from '../lib/storage.ts';
import { Kocabka } from '../components/brand.tsx';
import { AnnouncementBanner } from '../components/effects.tsx';
import { LobbyView, ReactionLayer } from './Lobby.tsx';
import type { FlyingReaction } from './Lobby.tsx';
import { AnsweringView, IntroView, RevealView } from './Question.tsx';
import { Regata } from './Regata.tsx';
import { PodiumView } from './Podium.tsx';
import { PunishmentView } from './Punishment.tsx';
import { SabotageFx } from './SabotageFx.tsx';
import { advanceAction, nextStepLabel, skipAction, skipStepLabel } from './nextStep.ts';
import { RulesView } from './Rules.tsx';
import { AwardsCeremony } from './Awards.tsx';
import { SeaBackdrop } from './SeaBackdrop.tsx';
import { SceneWipe } from './SceneWipe.tsx';
import { CalloutOverlay } from './CalloutOverlay.tsx';
import { CasinoOverlay, TwistOverlay } from './Dynamics.tsx';
import './screen.css';
import './screen-fx.css';
import { appTitle } from '../lib/branding.ts';

const STAGE_W = 1920;
const STAGE_H = 1080;

function useStageScale(): number {
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const fit = (): void => setScale(Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return scale;
}

function useMuted(): boolean {
  const [muted, setMuted] = useState(sound.muted);
  const [, force] = useState(0);
  useEffect(() => sound.subscribe(() => {
    setMuted(sound.muted);
    force((n) => n + 1);
  }), []);
  return muted;
}

export function ScreenApp({ gameId }: { gameId: string }) {
  const [token, setToken] = useState<string | null>(() => tokenFromHash(false) ?? load<string>(KEYS.adminToken));
  const [tokenRejected, setTokenRejected] = useState(false);
  const [reactions, setReactions] = useState<FlyingReaction[]>([]);
  const reactionSeq = useRef(0);
  const scale = useStageScale();
  const muted = useMuted();

  const onEvent = useCallback((e: GameEvent) => {
    if (e.type === 'reaction') {
      const d = e.data as { emoji: string; name: string; color: string };
      const id = ++reactionSeq.current;
      setReactions((list) => [...list.slice(-40), { id, emoji: d.emoji, name: d.name, color: d.color, x: 6 + Math.random() * 88, drift: (Math.random() - 0.5) * 160 }]);
      window.setTimeout(() => setReactions((list) => list.filter((r) => r.id !== id)), 3600);
      sound.reaction();
    }
  }, []);

  const { state, connected, error, offset } = useGameConnection<PublicGameState>({
    gameId,
    role: 'screen',
    token,
    onEvent,
    onError: (e) => {
      if (e.code === 'UNAUTHORIZED' && token) {
        setTokenRejected(true);
        setToken(null);
      }
    },
  });

  useWakeLock(true);
  useScreenAudio(state);
  useEffect(() => {
    document.title = `Plátno · ${appTitle}`;
  }, []);

  // Zvuk se smí pustit až po interakci (autoplay politika prohlížečů).
  useEffect(() => {
    const unlock = (): void => sound.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Klávesy.
  const stateRef = useRef(state);
  stateRef.current = state;
  // Jedna akce v letu: další klávesa se zahodí, dokud požadavek nedoběhne a nedorazí nový stav (nebo 600 ms).
  const inFlight = useRef<{ seq: number; done: boolean; timer?: number } | null>(null);
  const release = (): void => {
    if (inFlight.current?.timer) window.clearTimeout(inFlight.current.timer);
    inFlight.current = null;
  };
  useEffect(() => {
    const f = inFlight.current;
    if (f?.done && state && state.eventSeq !== f.seq) release();
  }, [state?.eventSeq]);
  useEffect(() => {
    const act = (action: GameAction): void => {
      const s = stateRef.current;
      if (!token || !s || inFlight.current || !s.allowedActions.includes(action)) return;
      const flight: { seq: number; done: boolean; timer?: number } = { seq: s.eventSeq, done: false };
      inFlight.current = flight;
      void api(`/games/${s.id}/actions`, { method: 'POST', token, body: { action } })
        .catch(() => {})
        .finally(() => {
          if (inFlight.current !== flight) return;
          flight.done = true;
          if (stateRef.current && stateRef.current.eventSeq !== flight.seq) release();
          else flight.timer = window.setTimeout(release, 600);
        });
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Podržená klávesa generuje opakované keydown — ignorovat (jinak by mezerník přeskočil víc fází).
      if (e.repeat) {
        if (e.code === 'Space' || e.key === ' ') e.preventDefault();
        return;
      }
      const s = stateRef.current;
      const key = e.key.toLowerCase();
      if (key === 'm') sound.toggleMute();
      else if (key === 'f') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => {});
      } else if (key === ' ' || e.code === 'Space' || key === 'enter' || key === 'arrowright') {
        e.preventDefault();
        if (!s || !token) return;
        if (s.status === 'finished') {
          if (key === 'enter') window.location.assign(`/screen#token=${encodeURIComponent(token)}`);
          return;
        }
        const a = advanceAction(s);
        if (a) act(a);
      } else if (key === 'p') {
        if (!s) return;
        act(s.paused ? 'resume' : 'pause');
      } else if (key === 's') {
        if (!s || !token) return;
        const a = skipAction(s);
        if (a) act(a);
      }
    };
    // Klik / tap kamkoli na stage posune hru (kromě prvků s vlastní akcí).
    const onClick = (e: MouseEvent): void => {
      const target = e.target as Element | null;
      if (!target?.closest('.scr-stage') || target.closest('button, a, input, select, textarea, [data-no-advance]')) return;
      const s = stateRef.current;
      if (!s || s.status === 'finished') return;
      const a = advanceAction(s);
      if (a) act(a);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [token]);

  return (
    <div className="scr-viewport">
      <div className="scr-stage" style={{ width: STAGE_W, height: STAGE_H, transform: `translate(-50%, -50%) scale(${scale})` }} data-status={state?.status ?? 'loading'} data-announce={state?.announcement ? '1' : '0'} data-testid="screen-stage">
        {!state ? (
          <div className="scr-loading">
            <Kocabka className="scr-loading-boat" />
            <p>{error && error.code !== 'UNAUTHORIZED' ? error.message : connected ? 'Načítám hru…' : 'Připojuju se k serveru…'}</p>
          </div>
        ) : (
          <ScreenContent state={state} offset={offset} reactions={reactions} />
        )}
        <div className="scr-corner">
          {!connected && state && <span className="scr-corner-chip scr-corner-chip--warn">Bez spojení</span>}
          {tokenRejected && <span className="scr-corner-chip scr-corner-chip--warn">Admin token neplatí — klávesy vypnuté</span>}
          {!muted && !sound.ready && <span className="scr-corner-chip">Klikni pro zvuk</span>}
          {muted && <span className="scr-corner-chip">Ztlumeno (M)</span>}
          {token && state && skipStepLabel(state) && (
            <span className="scr-corner-chip" data-testid="screen-skip-hint">
              <kbd>S</kbd> ▸ {skipStepLabel(state)}
            </span>
          )}
          {token && state && nextStepLabel(state) && (
            <span className="scr-corner-chip scr-corner-chip--hint" data-testid="screen-hint">
              <kbd>Enter</kbd> ▸ {nextStepLabel(state)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function ScreenContent({ state, offset, reactions }: { state: PublicGameState; offset: number; reactions: FlyingReaction[] }) {
  const remaining = useRemainingMs(state, offset, 50);
  const podiumKey = state.podium?.stage === 'awards' ? 'podium-awards' : state.podium?.stage === 'stands' ? 'podium' : 'podium-table';
  const key =
    state.status === 'question_intro' || state.status === 'answering' || state.status === 'reveal'
      ? `${state.status}-${state.questionIndex}`
      : state.status === 'podium' || state.status === 'finished'
        ? podiumKey
        : state.status;
  return (
    <>
      <SeaBackdrop status={state.status} />
      {/* Crossfade: stará scéna mizí, zatímco nová naskakuje (mode="wait" mezi nimi nechával prázdný snímek). */}
      <div className="scr-shaker">
        <AnimatePresence initial={false}>
          <motion.div key={key} className="scr-scene" initial={{ opacity: 0, scale: 1.035 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.985, transition: { duration: 0.25 } }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
            {state.status === 'lobby' && <LobbyView state={state} />}
            {state.status === 'rules' && <RulesView state={state} remaining={remaining} />}
            {state.status === 'question_intro' && <IntroView state={state} remaining={remaining} />}
            {state.status === 'answering' && <AnsweringView state={state} remaining={remaining} />}
            {state.status === 'reveal' && <RevealView state={state} />}
            {state.status === 'scoreboard' && (teamsPlaying(state) ? <CrewRegata state={state} /> : <Regata state={state} />)}
            {state.status === 'punishment' && <PunishmentView state={state} remaining={remaining} />}
            {(state.status === 'podium' || state.status === 'finished') && (state.podium?.stage === 'awards' ? <AwardsCeremony state={state} /> : <PodiumView state={state} />)}
          </motion.div>
        </AnimatePresence>
      </div>
      <SceneWipe status={state.status} sceneKey={key} />
      <CalloutOverlay state={state} />
      <ReactionLayer reactions={reactions} />
      <SabotageFx state={state} offset={offset} />
      <OrderOverlay state={state} offset={offset} />
      <TwistOverlay state={state} />
      <CasinoOverlay state={state} offset={offset} remaining={remaining} />
      <div className="scr-announce-slot">
        <AnnouncementBanner announcement={state.announcement} />
      </div>
      {state.paused && (
        <div className="scr-pause" data-testid="screen-paused">
          <Kocabka className="scr-pause-boat" />
          <h2>Pauza</h2>
          <p>Kapitán zastavil hodiny. Za chvíli plujeme dál.</p>
        </div>
      )}
    </>
  );
}
