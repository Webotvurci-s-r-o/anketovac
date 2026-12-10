// Řízení hry: stav, otázka (se správnou odpovědí), odpočet, akce podle `allowedActions`, hráči, boti, hlášení, výsledky.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { GameAction } from '../../shared/schemas.ts';
import { AWARD_TITLES } from '../../shared/types.ts';
import type { AdminGameState, Award, JoinInfo } from '../../shared/types.ts';
import { Avatar } from '../components/avatar.tsx';
import { AnswerIcon, Button, answerColor } from '../components/brand.tsx';
import { download, saveBlob } from '../lib/api.ts';
import { AWARD_SUBTITLES, STATUS_LABELS, formatPoints, phaseDurationMs, plural, useGameConnection, useRemainingMs } from '../lib/game.ts';
import { safeImageSrc } from '../lib/image.ts';
import { KEYS, save } from '../lib/storage.ts';
import type { View } from './CaptainApp.tsx';
import { IconBack, IconCopy, IconDownload, IconExternal, IconLock, IconTrash } from './icons.tsx';
import { NetworkPicker } from './NetworkPicker.tsx';
import { LanNotice, QrBlock, QrFullscreen, formatCode, useSystemInfo } from './QrJoin.tsx';
import { MechanicsPanel } from './MechanicsPanel.tsx';
import { PlayersPanel } from './PlayersPanel.tsx';
import { AnnouncePanel, BotsPanel, LeaderboardPanel } from './SidePanels.tsx';
import { Chip, copyText, useCaptain } from './ui.tsx';

const ACTION_LABEL: Record<GameAction, string> = {
  start: 'Vyplout!',
  rules: 'Pravidla plavby',
  next: 'Další',
  skip: 'Přeskočit',
  pause: 'Pauza',
  resume: 'Pokračovat',
  lock: 'Zamknout',
  unlock: 'Odemknout',
  finish: 'Ukončit',
  restart: 'Restart',
};

const SECONDARY_ORDER: GameAction[] = ['rules', 'skip', 'pause', 'resume', 'lock', 'unlock', 'finish', 'restart'];

function nextHint(state: AdminGameState): string {
  switch (state.status) {
    case 'reveal':
      return 'Ukáže pořadí';
    case 'scoreboard':
      if (state.punishmentDue) return 'Spustí trest pro posledního';
      return state.questionIndex + 1 < state.questionCount ? 'Pustí další otázku' : 'Pustí stupně vítězů';
    case 'punishment':
      if (state.punishment?.phase === 'voting') return 'Ukončí hlasování a ukáže výsledek';
      return state.questionIndex + 1 < state.questionCount ? 'Pustí další otázku' : 'Pustí stupně vítězů';
    case 'rules':
      return state.rules && state.rules.index + 1 < state.rules.cards.length ? 'Další karta pravidel' : 'Spustí první otázku';
    case 'podium':
      if (state.podium?.stage === 'stands') return 'Ukáže celkovou tabulku';
      if (state.podium?.stage === 'table' && state.podium.awards.length > 0) return 'Ukáže ocenění posádky';
      return 'Zavře výsledky, hra se uloží';
    default:
      return '';
  }
}

type SideTab = 'players' | 'board' | 'announce' | 'bots';

export function GameControl({ gameId, go }: { gameId: string; go: (v: View) => void }) {
  const { token, call, fail, toast, confirm } = useCaptain();
  const { state, connected, error, offset } = useGameConnection<AdminGameState>({ gameId, role: 'captain', token });
  const remaining = useRemainingMs(state, offset);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<SideTab>('players');
  const [join, setJoin] = useState<JoinInfo | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const loadJoin = useCallback(() => {
    call<JoinInfo>(`/games/${gameId}/join-info`).then(setJoin).catch(() => setJoin(null));
  }, [call, gameId]);
  useEffect(loadJoin, [loadJoin]);

  // Výška sticky lišty na mobilu → odsazení obsahu a toastů.
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const apply = (): void => document.documentElement.style.setProperty('--bar-h', `${el.offsetHeight}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--bar-h');
    };
  }, [state === null]);

  useEffect(() => {
    if (state) document.title = `${formatCode(state.code)} · Kapitán`;
  }, [state?.code]);

  if (error && !state) {
    return (
      <div className="cap-pad">
        <h1>Hru se nepovedlo otevřít</h1>
        <p className="error-text">{error.message}</p>
        <Button
          variant="outline"
          onClick={() => {
            save(KEYS.captainGame, null);
            go({ name: 'home' });
          }}
        >
          Zpět na přehled
        </Button>
      </div>
    );
  }
  if (!state) return <p className="muted cap-pad">Navazuju spojení s lodí…</p>;

  const allowed = state.allowedActions;
  const primary: GameAction | null = state.status === 'rules' && allowed.includes('next') ? 'next' : allowed.includes('start') ? 'start' : state.paused && allowed.includes('resume') ? 'resume' : allowed.includes('next') ? 'next' : allowed.includes('skip') ? 'skip' : allowed.includes('resume') ? 'resume' : null;
  // V lobby bez hráčů server `start` nepovolí — tlačítko ukážeme vypnuté s vysvětlením.
  const waitingForCrew = primary === null && state.status === 'lobby' && !state.paused;
  // Na stupních vítězů je hlavní akce „Uzavřít hru“ (`next`); duplicitní „Ukončit“ (`finish`) se skryje.
  const onPodium = state.status === 'podium';
  const secondary = SECONDARY_ORDER.filter((a) => allowed.includes(a) && a !== primary && !(onPodium && a === 'finish'));

  const run = async (action: GameAction): Promise<void> => {
    if (action === 'finish') {
      const ok = await confirm({
        title: state.status === 'podium' ? 'Dokončit hru?' : 'Ukončit hru předčasně?',
        body: <p>{state.status === 'podium' ? 'Hra se uzavře a zůstanou jen výsledky.' : 'Hra přeskočí rovnou na stupně vítězů. Nezodpovězené otázky se nezapočítají.'}</p>,
        confirmLabel: state.status === 'podium' ? 'Dokončit' : 'Ukončit hru',
        danger: true,
      });
      if (!ok) return;
    }
    if (action === 'restart') {
      const ok = await confirm({ title: 'Restart hry?', body: <p>Hra se vrátí do lobby. Body a odpovědi se smažou, hráči zůstanou na palubě.</p>, confirmLabel: 'Restartovat', danger: true });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await call(`/games/${state.id}/actions`, { method: 'POST', body: { action } });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const openScreen = (): void => {
    window.open(`/screen/${state.id}#token=${encodeURIComponent(token)}`, '_blank', 'noopener');
  };

  const removeGame = async (): Promise<void> => {
    const ok = await confirm({ title: 'Smazat hru?', body: <p>Hra {state.code} se smaže i s výsledky. Stáhni si je dřív jako CSV.</p>, confirmLabel: 'Smazat hru', danger: true });
    if (!ok) return;
    try {
      await call(`/games/${state.id}`, { method: 'DELETE' });
      toast('Hra je smazaná.');
      go({ name: 'home' });
    } catch (e) {
      fail(e);
    }
  };

  const finished = state.status === 'podium' || state.status === 'finished';
  const hint = primary === 'next' ? nextHint(state) : primary === 'start' ? 'Pustí první otázku' : primary === 'resume' ? 'Hra je pozastavená' : primary === 'skip' ? 'Ukončí otázku hned' : '';

  const tabs: Array<{ id: SideTab; label: string }> = [
    { id: 'players', label: `Hráči (${state.playerCount})` },
    { id: 'board', label: 'Pořadí' },
    { id: 'announce', label: 'Hlášení' },
    { id: 'bots', label: 'Boti' },
  ];

  return (
    <main className="game" data-status={state.status} data-testid="game">
      <div className="game-top">
        <button type="button" className="back-btn" onClick={() => go({ name: 'home' })}>
          <IconBack /> <span>Přehled</span>
        </button>
        <div className="game-top-title">
          <h1>{state.quiz.title}</h1>
        </div>
        <Button small variant="outline" onClick={openScreen} testId="open-screen">
          <span className="btn-icon-text">
            Otevřít plátno <IconExternal />
          </span>
        </Button>
      </div>

      {!connected && (
        <div className="banner banner--warn" role="status">
          Spojení s lodí se přerušilo, zkouším ho obnovit. Tlačítka mezitím mohou být zastaralá.
        </div>
      )}

      <div className="game-grid">
        <div className="game-main">
          <StatusCard state={state} remaining={remaining} join={join} />

          {/* QR hned pod stavem: po založení hry je vidět bez scrollu (akce pod ním drží lepivý panel). */}
          {state.status === 'lobby' && <JoinPanel state={state} join={join} onJoinChange={loadJoin} openScreen={openScreen} />}

          <div className="actionbar" ref={barRef} role="group" aria-label="Řízení hry">
            {waitingForCrew && (
              <div className="actionbar-primary">
                <Button onClick={() => undefined} disabled className="btn--xl" testId="action-start" block>
                  Vyplout!
                </Button>
                <span className="actionbar-hint">Nejdřív musí na palubu aspoň jeden hráč (nebo bot).</span>
              </div>
            )}
            {primary && (
              <div className="actionbar-primary">
                <Button onClick={() => void run(primary)} disabled={busy} className="btn--xl" testId={`action-${primary}`} block>
                  {onPodium && primary === 'next' ? 'Uzavřít hru' : ACTION_LABEL[primary]}
                </Button>
                {hint && <span className="actionbar-hint">{hint}</span>}
              </div>
            )}
            {secondary.length > 0 && (
              <div className="actionbar-secondary">
                {secondary.map((a) => (
                  <Button key={a} small variant={a === 'finish' || a === 'restart' ? 'danger' : 'outline'} arrow={false} disabled={busy} onClick={() => void run(a)} testId={`action-${a}`}>
                    {ACTION_LABEL[a]}
                  </Button>
                ))}
              </div>
            )}
            {!primary && !waitingForCrew && secondary.length === 0 && <p className="muted">Teď není co ovládat.</p>}
          </div>

          {state.status !== 'lobby' && state.adminQuestion ? <QuestionPanel state={state} /> : null}

          {!finished && <MechanicsPanel state={state} />}

          {finished && <ResultsPanel state={state} onDelete={() => void removeGame()} />}
        </div>

        <aside className="game-side card" aria-label="Posádka a nástroje">
          <div className="tabs" role="tablist" aria-label="Nástroje">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="tabpanel">
            {tab === 'players' && <PlayersPanel state={state} />}
            {tab === 'board' && <LeaderboardPanel state={state} />}
            {tab === 'announce' && <AnnouncePanel state={state} />}
            {tab === 'bots' && <BotsPanel state={state} />}
          </div>
        </aside>
      </div>
    </main>
  );
}

// --- Stav, čas, počítadlo ---------------------------------------------------------------

function StatusCard({ state, remaining, join }: { state: AdminGameState; remaining: number | null; join: JoinInfo | null }) {
  const { toast } = useCaptain();
  const total = phaseDurationMs(state);
  const secs = remaining === null ? null : Math.ceil(remaining / 1000);
  const frac = remaining !== null && total ? Math.max(0, Math.min(1, remaining / total)) : null;
  const answering = state.status === 'answering';
  const playersTotal = state.playerCount;
  const copy = (text: string, what: string): void => {
    void copyText(text).then((ok) => toast(ok ? `${what} je ve schránce.` : 'Kopírování se nepovedlo, označ text ručně.', ok ? 'ok' : 'error'));
  };
  const timerLabel =
    state.paused ? 'pozastaveno' : state.status === 'question_intro' ? 'do odpovědí' : answering ? 'do konce času' : state.status === 'reveal' || state.status === 'scoreboard' ? (state.autopilot ? 'autopilot přepne za' : '') : '';

  return (
    <section className="card status-card" aria-label="Stav hry">
      <div className="status-code">
        <span className="status-label">Kód hry</span>
        <button type="button" className="code num" onClick={() => copy(state.code, 'Kód')} title="Zkopírovat kód" data-testid="game-code" aria-label={`Kód hry ${state.code.split('').join(' ')}, klepnutím zkopíruješ`}>
          {formatCode(state.code)}
        </button>
        {join && (
          <button type="button" className="join-url" onClick={() => copy(join.url, 'Odkaz')} title="Zkopírovat odkaz">
            {join.url.replace(/^https?:\/\//, '')} <IconCopy />
          </button>
        )}
      </div>
      <div className="status-info">
        <div className="chips-row">
          <Chip tone={state.status === 'answering' ? 'ok' : 'info'}>{STATUS_LABELS[state.status]}</Chip>
          {state.paused && <Chip tone="warn">Pauza</Chip>}
          {state.locked && (
            <Chip tone="warn">
              <IconLock /> Zamčeno
            </Chip>
          )}
          {state.autopilot && <Chip>Autopilot</Chip>}
        </div>
        <p className="status-q">
          {state.questionIndex >= 0 && state.status !== 'finished' && state.status !== 'podium' ? (
            <>
              Otázka <span className="num">{state.questionIndex + 1}</span> z <span className="num">{state.questionCount}</span>
            </>
          ) : state.status === 'rules' ? (
            'Pravidla plavby, pak první otázka'
          ) : state.status === 'lobby' ? (
            <>
              {state.questionCount} {plural(state.questionCount, 'otázka', 'otázky', 'otázek')} čeká na vyplutí
            </>
          ) : (
            'Plavba skončila'
          )}
        </p>
        {secs !== null && timerLabel !== '' && (
          <div className={`timer ${answering && secs <= 5 ? 'timer--hot' : ''}`}>
            <span className="timer-num num" data-testid="timer">
              {secs}
            </span>
            <span className="timer-unit">s · {timerLabel}</span>
          </div>
        )}
        {frac !== null && timerLabel !== '' && (
          <div className="bar" aria-hidden>
            <span style={{ width: `${frac * 100}%` }} />
          </div>
        )}
        {answering && (
          <p className="answered" data-testid="answered">
            Odpovědělo <strong className="num">{state.answeredCount}</strong> z <span className="num">{playersTotal}</span>
          </p>
        )}
      </div>
    </section>
  );
}

// --- Lobby: QR a odkazy ----------------------------------------------------------------------

function JoinPanel({ state, join, onJoinChange, openScreen }: { state: AdminGameState; join: JoinInfo | null; onJoinChange: () => void; openScreen: () => void }) {
  const { toast } = useCaptain();
  const [info, setInfo] = useSystemInfo();
  const [full, setFull] = useState(false);

  const copy = (text: string, what: string): void => {
    void copyText(text).then((ok) => toast(ok ? `${what} je ve schránce.` : 'Kopírování se nepovedlo.', ok ? 'ok' : 'error'));
  };

  return (
    <section className="card join-card join-card--qr" aria-label="Připojení posádky">
      <QrBlock join={join} size={300} onEnlarge={() => setFull(true)} testId="lobby-qr" />
      <div className="join-info">
        <h2 className="cap-h3">Všichni na palubě?</h2>
        <p className="muted">Posádka se připojí z mobilu: načte QR kód, nebo otevře odkaz a opíše kód {formatCode(state.code)}.</p>
        <LanNotice join={join} info={info} />
        {join && (
          <dl className="kv">
            <dt>Plátno</dt>
            <dd>
              <button type="button" className="link-btn" onClick={openScreen}>
                otevřít v novém okně <IconExternal />
              </button>
              <button type="button" className="icon-btn" aria-label="Zkopírovat odkaz na plátno" title="Zkopírovat" onClick={() => copy(`${join.screenUrl}`, 'Odkaz na plátno')}>
                <IconCopy />
              </button>
            </dd>
          </dl>
        )}
        <p className="muted tiny">Odkaz na plátno ve schránce je bez tokenu, zkratky na plátně fungují jen po otevření tlačítkem.</p>
        <details className="advanced">
          <summary>Změnit adresu pro QR kód</summary>
          {info ? (
            <NetworkPicker
              info={info}
              onChange={(i) => {
                setInfo(i);
                onJoinChange();
              }}
            />
          ) : (
            <p className="muted">Načítám síťová rozhraní…</p>
          )}
        </details>
      </div>
      {full && join && <QrFullscreen join={join} onClose={() => setFull(false)} />}
    </section>
  );
}

// --- Otázka (Kapitán vidí i správnou odpověď) ---------------------------------------------------

const TYPE_NAMES = { choice: 'Výběr', truefalse: 'Pravda / Nepravda', order: 'Seřaď' } as const;

function QuestionPanel({ state }: { state: AdminGameState }) {
  const q = state.adminQuestion;
  const reveal = state.reveal;
  if (!q) {
    return (
      <section className="card question-card">
        <p className="muted">{state.status === 'finished' ? 'Hra skončila.' : 'Žádná otázka.'}</p>
      </section>
    );
  }
  const max = reveal ? Math.max(1, ...reveal.distribution) : 1;
  const showAnswers = q.answers.length > 0;
  return (
    <section className="card question-card" aria-label="Aktuální otázka" data-testid="question">
      <div className="question-meta">
        <Chip>{TYPE_NAMES[q.type]}</Chip>
        <span className="num">{q.timeLimitSec} s</span>
        <span>×{q.pointsMultiplier}</span>
        <span className="chip chip--info">Správná odpověď vidíš jen ty</span>
      </div>
      <h2 className="question-text">{q.text}</h2>
      {safeImageSrc(q.image) && <img className="question-img" src={safeImageSrc(q.image) ?? ''} alt="Obrázek k otázce" referrerPolicy="no-referrer" />}
      {showAnswers && q.type === 'order' && q.correctOrder ? (
        <div data-testid="correct-order">
          {q.orderLabels && (
            <p className="muted">
              {q.orderLabels.first} → {q.orderLabels.last}
            </p>
          )}
          <ol className="answers">
            {q.correctOrder.map((idx, pos) => {
              const a = q.answers.find((x) => x.index === idx);
              return (
                <li key={idx} className="answer" style={{ '--c': answerColor(idx) } as CSSProperties}>
                  <span className="answer-text">
                    {pos + 1}. {a?.text ?? ''} <span className="muted">({String.fromCharCode(65 + idx)})</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      ) : showAnswers ? (
        <ul className="answers">
          {q.answers.map((a) => {
            const correct = q.correctIndexes.includes(a.index);
            const votes = reveal?.distribution[a.index];
            return (
              <li key={a.index} className={`answer ${correct ? 'answer--correct' : ''}`} style={{ '--c': answerColor(a.index) } as CSSProperties} data-correct={correct || undefined}>
                <span className="answer-sym">
                  <AnswerIcon index={a.index} />
                </span>
                <span className="answer-text">{a.text}</span>
                {correct && (
                  <span className="answer-flag">
                    <span aria-hidden>✓</span> správně
                  </span>
                )}
                {votes !== undefined && (
                  <>
                    <span className="answer-votes num">{votes}</span>
                    <span className="answer-bar" aria-hidden style={{ width: `${(votes / max) * 100}%` }} />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Odpovědi se ukážou, až naskočí odpovídání.</p>
      )}
      {(q.explanation || reveal?.explanation) && (
        <p className="explanation">
          <strong>Vysvětlení:</strong> {q.explanation ?? reveal?.explanation}
        </p>
      )}
      {reveal && (
        <p className="reveal-sum muted">
          Odpovědělo {reveal.answeredCount}, správně {reveal.correctCount}.
          {reveal.fastest && <> Nejrychlejší: <strong>{reveal.fastest.name}</strong> ({(reveal.fastest.timeMs / 1000).toFixed(1)} s).</>}
          {reveal.underdogWins.length > 0 && <> Underdog: {reveal.underdogWins.map((u) => u.name).join(', ')}.</>}
        </p>
      )}
    </section>
  );
}

// --- Výsledky -------------------------------------------------------------------------------------

function awardValue(a: Award): string {
  switch (a.type) {
    case 'fastest_finger':
      return `${(a.value / 1000).toFixed(2).replace('.', ',')} s`;
    case 'longest_streak':
      return `${a.value} v řadě`;
    case 'climber':
      return `+${a.value} ${plural(a.value, 'místo', 'místa', 'míst')}`;
    case 'underdog_of_night':
      return `${formatPoints(a.value)} b.`;
    default:
      return `${a.value} ${plural(a.value, 'otázka', 'otázky', 'otázek')}`;
  }
}

/** Víc hráčů se stejným oceněním (Perfect Game) sloučíme do jednoho řádku. */
function groupAwards(awards: Award[]): Award[][] {
  const map = new Map<string, Award[]>();
  for (const a of awards) map.set(a.type, [...(map.get(a.type) ?? []), a]);
  return [...map.values()];
}

function ResultsPanel({ state, onDelete }: { state: AdminGameState; onDelete: () => void }) {
  const { token, call, fail } = useCaptain();
  const podium = state.podium;
  const top = podium?.top.slice(0, 3) ?? [];
  const medals: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const csv = (): void => {
    download(`/games/${state.id}/results.csv`, token, `anketovac-${state.code}.csv`).catch(fail);
  };
  const json = (): void => {
    call<unknown>(`/games/${state.id}/results`)
      .then((r) => saveBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), `anketovac-${state.code}.json`))
      .catch(fail);
  };
  return (
    <section className="card results-card" aria-label="Výsledky" data-testid="results">
      <h2 className="cap-h3">{state.status === 'finished' ? 'Výsledky plavby' : 'Stupně vítězů'}</h2>
      {top.length === 0 ? (
        <p className="muted">Nikdo nezískal žádné body.</p>
      ) : (
        <ol className="podium-list">
          {top.map((e) => (
            <li key={e.playerId} className="podium-row" data-rank={e.rank}>
              <span className="medal" aria-hidden>
                {medals[Math.min(3, Math.max(1, e.rank))]}
              </span>
              <span className="sr-only">{e.rank}. místo</span>
              <Avatar emoji={e.emoji} color={e.color} size={44} isBot={e.isBot} />
              <strong className="podium-name">{e.name}</strong>
              <span className="num podium-points">{formatPoints(e.points)} b.</span>
            </li>
          ))}
        </ol>
      )}
      {podium && podium.awards.length > 0 && (
        <ul className="awards">
          {groupAwards(podium.awards).map((group) => (
            <li key={group[0]?.type}>
              <span className="award-title">
                {AWARD_TITLES[group[0]?.type ?? 'perfect_game']}
                {AWARD_SUBTITLES[group[0]?.type ?? ''] && <small className="award-sub">{AWARD_SUBTITLES[group[0]?.type ?? '']}</small>}
              </span>
              <span className="award-who">
                {group.map((a) => (
                  <span key={a.playerId} className="award-person">
                    <Avatar emoji={a.emoji} color={a.color} size={26} /> {a.playerName}
                  </span>
                ))}
              </span>
              <span className="num muted">{group[0] ? awardValue(group[0]) : ''}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="row-actions">
        <Button small onClick={csv} testId="download-csv">
          <span className="btn-icon-text">
            Stáhnout CSV <IconDownload />
          </span>
        </Button>
        <Button small variant="outline" onClick={json}>
          Výsledky jako JSON
        </Button>
        <Button small variant="danger" arrow={false} onClick={onDelete}>
          <span className="btn-icon-text">
            <IconTrash /> Smazat hru
          </span>
        </Button>
      </div>
    </section>
  );
}
