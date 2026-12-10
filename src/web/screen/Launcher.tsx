// Spouštěč /screen (bez gameId): z jedné obrazovky vybereš běžící hru nebo kvíz a hru založíš.
// Ovládání: šipky nahoru/dolů + Enter, nebo myš. Token z `#token=` (nebo uložený z Kapitána) zůstává v hashi.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ORDER_DEFS } from '../../shared/crew.ts';
import type { GameSummary, PendingDecree, QuizSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { STATUS_LABELS, plural } from '../lib/game.ts';
import { KEYS, load, tokenFromHash } from '../lib/storage.ts';
import { Kocabka, Logo } from '../components/brand.tsx';
import './screen.css';
import { appTitle } from '../lib/branding.ts';

const STAGE_W = 1920;
const STAGE_H = 1080;

type Item = { kind: 'game'; game: GameSummary } | { kind: 'quiz'; quiz: QuizSummary };

export function Launcher() {
  const token = useMemo(() => tokenFromHash(false) ?? load<string>(KEYS.adminToken), []);
  const [quizzes, setQuizzes] = useState<QuizSummary[] | null>(null);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [decree, setDecree] = useState<PendingDecree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [scale, setScale] = useState(1);
  const busyRef = useRef(false);

  useLayoutEffect(() => {
    const fit = (): void => setScale(Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    document.title = `Plátno · ${appTitle}`;
  }, []);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    Promise.all([api<{ quizzes: QuizSummary[] }>('/quizzes', { token }), api<{ games: GameSummary[] }>('/games', { token })])
      .then(([q, g]) => {
        if (!alive) return;
        setQuizzes(q.quizzes);
        setGames(g.games.filter((x) => x.status !== 'finished'));
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    api<{ pending: PendingDecree | null }>('/king-decree', { token })
      .then((r) => alive && setDecree(r.pending))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [token]);

  const items = useMemo<Item[]>(() => {
    const list: Item[] = games.map((game) => ({ kind: 'game', game }));
    for (const quiz of quizzes ?? []) list.push({ kind: 'quiz', quiz });
    return list;
  }, [games, quizzes]);

  // Výchozí výběr: první kvíz s otázkami (jinak první položka).
  useEffect(() => {
    if (selected !== null || items.length === 0) return;
    const firstQuiz = items.findIndex((i) => i.kind === 'quiz' && i.quiz.questionCount > 0);
    setSelected(firstQuiz >= 0 ? firstQuiz : 0);
  }, [items, selected]);

  const choose = useCallback(
    async (item: Item): Promise<void> => {
      if (!token || busyRef.current) return;
      const go = (id: string): void => window.location.assign(`/screen/${encodeURIComponent(id)}#token=${encodeURIComponent(token)}`);
      if (item.kind === 'game') return go(item.game.id);
      if (item.quiz.questionCount === 0) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const g = await api<{ id: string }>('/games', { method: 'POST', token, body: { quizId: item.quiz.id } });
        go(g.id);
      } catch (e) {
        setError((e as Error).message);
        busyRef.current = false;
        setBusy(false);
      }
    },
    [token],
  );

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'f' || e.key === 'F') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => {});
        return;
      }
      const n = itemsRef.current.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (n === 0) return;
        setSelected((cur) => (((cur ?? 0) + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.repeat) return;
        const item = itemsRef.current[selectedRef.current ?? -1];
        if (item) void choose(item);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose]);

  useEffect(() => {
    document.querySelector('.scr-launch-item[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const firstQuizIdx = items.findIndex((i) => i.kind === 'quiz');

  return (
    <div className="scr-viewport">
      <div className="scr-stage" style={{ width: STAGE_W, height: STAGE_H, transform: `translate(-50%, -50%) scale(${scale})` }} data-status="launcher" data-testid="screen-launcher">
        <div className="scr-launch">
          <Logo className="scr-logo" />
          {!token ? (
            <>
              <Kocabka className="scr-loading-boat" />
              <p className="scr-launch-msg" data-testid="launcher-no-token">
                Plátno potřebuje odkaz s admin tokenem. Najdeš ho ve výpisu serveru po startu (řádek „Plátno“), vypadá jako <code>/screen#token=…</code>, nebo klikni na „Hrát z plátna“ v Kapitánovi.
              </p>
            </>
          ) : error ? (
            <p className="scr-launch-msg" data-testid="launcher-error">
              {error}
            </p>
          ) : !quizzes ? (
            <p className="scr-launch-msg">Načítám kvízy…</p>
          ) : (
            <>
              <h1>Co budeme hrát?</h1>
              {decree && (
                <p className="scr-launch-help" data-testid="launcher-decree">
                  📜 Výnos Krále moří {decree.emoji} {decree.kingName}: {ORDER_DEFS[decree.decree].icon} {ORDER_DEFS[decree.decree].title} — platí na 1. otázku příští hry
                </p>
              )}
              {items.length === 0 ? (
                <p className="scr-launch-msg">Žádný kvíz. Přidej ho v Kapitánovi (/captain).</p>
              ) : (
                <ul className="scr-launch-list" role="listbox" aria-label="Hry a kvízy" data-no-advance>
                  {items.map((item, i) => (
                    <li key={item.kind === 'game' ? `g-${item.game.id}` : `q-${item.quiz.id}`} style={{ display: 'contents' }}>
                      {i === 0 && item.kind === 'game' && <h2 className="scr-launch-h">Rozehrané hry</h2>}
                      {i === firstQuizIdx && <h2 className="scr-launch-h">Nová hra z kvízu</h2>}
                      <div
                        className="scr-launch-item"
                        role="option"
                        aria-selected={selected === i}
                        data-testid={item.kind === 'game' ? 'launcher-game' : 'launcher-quiz'}
                        onMouseEnter={() => setSelected(i)}
                        onClick={() => void choose(item)}
                      >
                        {item.kind === 'game' ? (
                          <>
                            <span>{item.game.quizTitle}</span>
                            <small>
                              {item.game.code} · {STATUS_LABELS[item.game.status]} · {item.game.playerCount} {plural(item.game.playerCount, 'hráč', 'hráči', 'hráčů')}
                            </small>
                          </>
                        ) : (
                          <>
                            <span>{item.quiz.title}</span>
                            <small>
                              {item.quiz.questionCount} {plural(item.quiz.questionCount, 'otázka', 'otázky', 'otázek')}
                            </small>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="scr-launch-help">
                {busy ? 'Zakládám hru…' : (
                  <>
                    <kbd>↑</kbd> <kbd>↓</kbd> výběr · <kbd>Enter</kbd> spustit · <kbd>F</kbd> celá obrazovka
                  </>
                )}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
