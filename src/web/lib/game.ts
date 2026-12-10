// Realtime: odběr stavu hry přes Socket.IO (snapshot `state` + `event`) a dopočet času podle hodin serveru.
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Award, AwardType, GameEvent, GameRole, PublicGameState } from '../../shared/types.ts';

export interface SubscribeError {
  code: string;
  message: string;
}

export interface GameConnection<S> {
  state: S | null;
  connected: boolean;
  error: SubscribeError | null;
  /** Odhad (čas serveru − čas klienta) v ms. */
  offset: number;
}

interface Options {
  gameId: string | null;
  role: GameRole;
  token?: string | null;
  onEvent?: (event: GameEvent) => void;
  onError?: (error: SubscribeError) => void;
  /** Server hráče vyhodil (událost `kicked`); spojení se pak už neobnovuje. */
  onKicked?: () => void;
  /** Hráč se vrátil do hry na jiném zařízení (událost `replaced`); tenhle token už neplatí, spojení se neobnovuje. */
  onReplaced?: () => void;
}

/** Jak dlouho čekat na potvrzení `subscribe` po návratu do aplikace, než spojení prohlásíme za mrtvé. */
const RESUBSCRIBE_TIMEOUT_MS = 2500;

export function useGameConnection<S extends PublicGameState>({ gameId, role, token, onEvent, onError, onKicked, onReplaced }: Options): GameConnection<S> {
  const [state, setState] = useState<S | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<SubscribeError | null>(null);
  const [offset, setOffset] = useState(0);
  const handlers = useRef({ onEvent, onError, onKicked, onReplaced });
  handlers.current = { onEvent, onError, onKicked, onReplaced };

  useEffect(() => {
    if (!gameId) return;
    setState(null);
    setError(null);
    let lastSeq: number | undefined;
    const socket: Socket = io({ path: '/socket.io', reconnectionDelay: 500, reconnectionDelayMax: 3000 });

    const subscribe = (): void => {
      socket.emit('subscribe', { gameId, role, ...(token ? { token } : {}), ...(lastSeq !== undefined ? { lastEventSeq: lastSeq } : {}) });
    };
    let retryTimer: number | undefined;
    let kicked = false;
    socket.on('kicked', () => {
      // Po vyhození server socket odpojí; znovu se nepřipojujeme (token už neplatí).
      kicked = true;
      window.clearTimeout(retryTimer);
      handlers.current.onKicked?.();
    });
    socket.on('replaced', () => {
      // Hráč se vrátil jinde (převzetí jménem / odkaz od Kapitána) → tenhle token už neplatí.
      kicked = true;
      window.clearTimeout(retryTimer);
      handlers.current.onReplaced?.();
    });
    socket.on('connect', () => {
      window.clearTimeout(retryTimer);
      setConnected(true);
      subscribe();
    });
    socket.on('disconnect', (reason) => {
      setConnected(false);
      // Při řádném vypnutí serveru (SIGTERM → io.close) zavře spojení server sám („io server disconnect“)
      // a Socket.IO se v tom případě samo znovu nepřipojuje. Připojíme se ručně, dokud server nenaběhne.
      if (reason === 'io server disconnect' && !kicked) {
        const retry = (): void => {
          if (socket.connected) return;
          socket.connect();
          retryTimer = window.setTimeout(retry, 2000);
        };
        retryTimer = window.setTimeout(retry, 500);
      }
    });
    // Mobil bez signálu: Socket.IO to pozná až po pingTimeout (~18 s). `offline`/`online` prohlížeče ukážou banner hned
    // a po návratu sítě se připojíme okamžitě, bez čekání na další pokus o reconnect.
    const onOffline = (): void => setConnected(false);
    const onOnline = (): void => {
      if (kicked) return;
      // Spojení mohlo za offline tiše umřít → zahodit a připojit znovu (subscribe doplní zmeškané události).
      if (socket.connected) socket.disconnect();
      socket.connect();
    };
    // Návrat do aplikace (zhasnutý / uspaný mobil, přepnutí aplikace): JS byl zmrazený a spojení může být mrtvé,
    // i když se tváří jako připojené. Pošleme `subscribe` znovu (čerstvý stav) a když server do chvíle neodpoví,
    // spojení zahodíme a navážeme nové.
    let checking = false;
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible' || kicked) return;
      if (!socket.connected) {
        socket.connect();
        return;
      }
      if (checking) return;
      checking = true;
      socket
        .timeout(RESUBSCRIBE_TIMEOUT_MS)
        .emitWithAck('subscribe', { gameId, role, ...(token ? { token } : {}), ...(lastSeq !== undefined ? { lastEventSeq: lastSeq } : {}) })
        .catch(() => {
          if (kicked) return;
          setConnected(false);
          socket.disconnect();
          socket.connect();
        })
        .finally(() => {
          checking = false;
        });
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    socket.on('state', (s: S) => {
      setOffset(s.serverNow - Date.now());
      if (lastSeq === undefined || s.eventSeq > lastSeq) lastSeq = s.eventSeq;
      setError(null);
      setState(s);
    });
    socket.on('event', (e: GameEvent) => {
      if (lastSeq === undefined || e.seq > lastSeq) lastSeq = e.seq;
      handlers.current.onEvent?.(e);
    });
    socket.on('subscribe_error', (e: SubscribeError) => {
      if (e.code === 'PLAYER_KICKED') {
        kicked = true;
        window.clearTimeout(retryTimer);
        handlers.current.onKicked?.();
      }
      if (e.code === 'PLAYER_REPLACED') {
        kicked = true;
        window.clearTimeout(retryTimer);
        handlers.current.onReplaced?.();
      }
      setError(e);
      handlers.current.onError?.(e);
    });
    return () => {
      window.clearTimeout(retryTimer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [gameId, role, token]);

  return { state, connected, error, offset };
}

/** Zbývající čas aktuální fáze v ms (null = fáze bez limitu). Překresluje se po `intervalMs`. */
export function useRemainingMs(state: PublicGameState | null, offset: number, intervalMs = 100): number | null {
  const compute = (): number | null => {
    if (!state) return null;
    if (state.paused) return state.remainingMs;
    if (state.phaseEndsAt === null) return null;
    return Math.max(0, state.phaseEndsAt - (Date.now() + offset));
  };
  const [remaining, setRemaining] = useState<number | null>(compute);
  useEffect(() => {
    setRemaining(compute());
    if (!state || state.paused || state.phaseEndsAt === null) return;
    const id = window.setInterval(() => setRemaining(compute()), intervalMs);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.phaseEndsAt, state?.paused, state?.remainingMs, state?.status, offset, intervalMs]);
  return remaining;
}

/** Celková délka fáze v ms (pro progress bar), pokud ji jde odvodit. */
export function phaseDurationMs(state: PublicGameState): number | null {
  if (state.status === 'answering' && state.question) return state.question.timeLimitSec * 1000;
  if (state.phaseStartedAt !== null && state.phaseEndsAt !== null) return state.phaseEndsAt - state.phaseStartedAt;
  if (state.status === 'question_intro') return state.config.introSec * 1000;
  return null;
}

export const STATUS_LABELS: Record<PublicGameState['status'], string> = {
  lobby: 'Nástup',
  rules: 'Pravidla plavby',
  question_intro: 'Úvod otázky',
  answering: 'Odpovídá se',
  reveal: 'Vyhodnocení',
  scoreboard: 'Pořadí',
  punishment: 'Trest',
  podium: 'Stupně vítězů',
  finished: 'Konec',
};

/** České skloňování: 1 hráč, 2 hráči, 5 hráčů. */
export function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n);
  if (abs === 1) return one;
  if (abs >= 2 && abs <= 4) return few;
  return many;
}

export function formatPoints(n: number): string {
  return n.toLocaleString('cs-CZ');
}

/** Ikony ocenění posádky (plátno i mobil). */
export const AWARD_ICONS: Record<AwardType, string> = {
  fastest_finger: '⚡',
  longest_streak: '🎯',
  climber: '🚀',
  comeback: '🔄',
  underdog_of_night: '🐺',
  cannoneer: '💣',
  target: '🤕',
  unlucky: '🌧️',
  perfect_game: '🎳',
};

/** Ocenění, která se vyhlašují se smíchem (smutný trombon místo fanfáry). */
export const AWARD_FUNNY: ReadonlySet<AwardType> = new Set(['target', 'unlucky']);

/** Hodnota ocenění česky („průměr 1,8 s“, „3 v řadě“…). */
export function awardValue(a: Pick<Award, 'type' | 'value'>, questionCount: number): string {
  switch (a.type) {
    case 'fastest_finger':
      return `průměr ${(a.value / 1000).toFixed(1).replace('.', ',')} s`;
    case 'longest_streak':
      return `${a.value} správně v řadě`;
    case 'climber':
      return `o ${a.value} ${plural(a.value, 'místo', 'místa', 'míst')} nahoru naráz`;
    case 'comeback':
      return `o ${a.value} ${plural(a.value, 'místo', 'místa', 'míst')} výš než na dně`;
    case 'underdog_of_night':
      return `${formatPoints(a.value)} bodů z underdogu`;
    case 'cannoneer':
      return `${a.value} ${plural(a.value, 'výstřel', 'výstřely', 'výstřelů')} z děla`;
    case 'target':
      return `${a.value}× zasažen dělovou koulí`;
    case 'unlucky':
      return `${a.value} ${plural(a.value, 'chyba', 'chyby', 'chyb')} za sebou`;
    case 'perfect_game':
      return a.value >= questionCount ? `všech ${a.value} otázek správně` : `${a.value} z ${a.value} bez chyby`;
  }
}

/** Podtitulek odznaku (anglický název nechán, vysvětlení česky). */
export const AWARD_SUBTITLES: Partial<Record<string, string>> = {
  perfect_game: 'všechno správně',
  longest_streak: 'nejdelší série',
  climber: 'největší skok v pořadí',
  comeback: 'ze dna až nahoru',
  cannoneer: 'nejvíc výstřelů',
  target: 'nejvíc zásahů schytal',
  unlucky: 'nejvíc chyb za sebou',
};
