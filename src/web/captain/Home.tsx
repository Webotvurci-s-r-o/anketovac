// Přehled: kvízy (správa, import, export, duplikace, smazání) a seznam her (návrat do hry po reloadu).
import { useEffect, useState } from 'react';
import type { AdminPlayer, GameSummary, QuizSummary } from '../../shared/types.ts';
import type { QuizInput } from '../../shared/schemas.ts';
import { saveBlob } from '../lib/api.ts';
import { STATUS_LABELS, plural } from '../lib/game.ts';
import { Button } from '../components/brand.tsx';
import { Avatar } from '../components/avatar.tsx';
import type { View } from './CaptainApp.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { IconCopy, IconDownload, IconEdit, IconExternal, IconLock, IconTrash } from './icons.tsx';
import { LanNotice, QrBlock, QrFullscreen, useJoinInfo, useSystemInfo } from './QrJoin.tsx';
import { Chip, useCaptain, useLoad } from './ui.tsx';

/** Živý seznam hráčů hry (GET /games/:id/players, obnova každé 2 s). */
function useGamePlayers(gameId: string): AdminPlayer[] | null {
  const { call } = useCaptain();
  const [players, setPlayers] = useState<AdminPlayer[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      call<{ players: AdminPlayer[] }>(`/games/${gameId}/players`)
        .then((r) => alive && setPlayers(r.players))
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [call, gameId]);
  return players;
}

/** Karta se QR kódem jedné hry. */
function HomeQrCard({ game, info }: { game: GameSummary; info: ReturnType<typeof useSystemInfo>[0] }) {
  const { join } = useJoinInfo(game.id);
  const [full, setFull] = useState(false);
  const players = useGamePlayers(game.id);
  return (
    <li className="card home-qr-card" data-testid={`home-qr-${game.code}`}>
      <h3>
        {game.quizTitle} <Chip tone={game.status === 'lobby' ? 'info' : 'ok'}>{STATUS_LABELS[game.status]}</Chip>
      </h3>
      <QrBlock join={join} size={300} onEnlarge={() => setFull(true)} />
      <p className="muted">
        {(players?.length ?? game.playerCount)} {plural(players?.length ?? game.playerCount, 'hráč', 'hráči', 'hráčů')} na palubě
      </p>
      {players && players.length > 0 && (
        <ul className="home-qr-players" aria-label="Připojení hráči" data-testid="home-qr-players">
          {players.map((p) => (
            <li key={p.id} className={p.connected ? undefined : 'is-offline'} title={p.connected ? p.name : `${p.name} (offline)`}>
              <Avatar emoji={p.emoji} color={p.color} size={32} isBot={p.isBot} />
              <span className="home-qr-player-name">{p.name}</span>
            </li>
          ))}
        </ul>
      )}
      <LanNotice join={join} info={info} />
      {full && join && <QrFullscreen join={join} onClose={() => setFull(false)} />}
    </li>
  );
}

export function Home({ go }: { go: (v: View) => void }) {
  const { call, toast, fail, confirm, token } = useCaptain();
  const quizzes = useLoad(() => call<{ quizzes: QuizSummary[] }>('/quizzes'), []);
  const games = useLoad(() => call<{ games: GameSummary[] }>('/games'), []);
  const [importOpen, setImportOpen] = useState(false);

  // Seznam her občas osvěžíme (počty hráčů, stav) — bez blikání.
  const reloadGames = games.reload;
  useEffect(() => {
    const id = window.setInterval(reloadGames, 5000);
    return () => window.clearInterval(id);
  }, [reloadGames]);

  const [info] = useSystemInfo();
  const [starting, setStarting] = useState(false);
  const gameList = games.data?.games ?? [];
  const running = gameList.filter((g) => g.status !== 'finished');
  const finished = gameList.filter((g) => g.status === 'finished');

  // Hry, kam se dá přistoupit QR kódem: lobby, nebo rozjeté a nezamčené.
  const joinable = running.filter((g) => g.status === 'lobby' || (!g.locked && g.status !== 'finished'));
  const sampleQuiz = quizzes.data?.quizzes.find((q) => q.questionCount > 0) ?? null;

  const quickStart = async (): Promise<void> => {
    if (!sampleQuiz) return;
    setStarting(true);
    try {
      await call('/games', { method: 'POST', body: { quizId: sampleQuiz.id } });
      reloadGames();
    } catch (e) {
      fail(e);
    } finally {
      setStarting(false);
    }
  };

  const duplicate = async (q: QuizSummary, thenEdit: boolean): Promise<void> => {
    try {
      const copy = await call<{ id: string }>(`/quizzes/${q.id}/duplicate`, { method: 'POST', body: {} });
      toast('Kopie je hotová.');
      if (thenEdit) go({ name: 'editor', quizId: copy.id });
      else quizzes.reload();
    } catch (e) {
      fail(e);
    }
  };

  const exportQuiz = async (q: QuizSummary): Promise<void> => {
    try {
      const data = await call<QuizInput>(`/quizzes/${q.id}/export`);
      saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${q.slug}.json`);
    } catch (e) {
      fail(e);
    }
  };

  const removeQuiz = async (q: QuizSummary): Promise<void> => {
    const ok = await confirm({
      title: 'Smazat kvíz?',
      body: (
        <p>
          Kvíz <strong>{q.title}</strong> ({q.questionCount} {plural(q.questionCount, 'otázka', 'otázky', 'otázek')}) zmizí. Hry, které už z něj běží, to nerozbije.
          {q.source === 'file' && ' Je ze souboru ve složce quizzes/, takže se po další změně souboru může objevit znovu.'}
        </p>
      ),
      confirmLabel: 'Smazat',
      danger: true,
    });
    if (!ok) return;
    try {
      await call(`/quizzes/${q.id}`, { method: 'DELETE' });
      toast('Kvíz je pryč.');
      quizzes.reload();
    } catch (e) {
      fail(e);
    }
  };

  const removeGame = async (g: GameSummary): Promise<void> => {
    const ok = await confirm({
      title: 'Smazat hru?',
      body: (
        <p>
          Hra <strong>{g.code}</strong> ({g.quizTitle}) se smaže i s výsledky. Hráči ji přestanou vidět. Chceš si výsledky nechat, nejdřív je stáhni jako CSV.
        </p>
      ),
      confirmLabel: 'Smazat hru',
      danger: true,
    });
    if (!ok) return;
    try {
      await call(`/games/${g.id}`, { method: 'DELETE' });
      toast('Hra je smazaná.');
      games.reload();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <main className="home">
      {games.data && (
        <section className="home-qr" aria-labelledby="qr-h">
          <h2 id="qr-h" className="cap-h2">
            Připoj se mobilem
          </h2>
          <p className="home-screen-link">
            <Button small variant="outline" onClick={() => window.open(`/screen#token=${encodeURIComponent(token)}`, '_blank', 'noopener')} testId="play-from-screen">
              <span className="btn-icon-text">
                Hrát z plátna <IconExternal />
              </span>
            </Button>
          </p>
          {joinable.length > 0 ? (
            <ul className="home-qr-list">
              {joinable.map((g) => (
                <HomeQrCard key={g.id} game={g} info={info} />
              ))}
            </ul>
          ) : (
            <div className="card home-qr-empty">
              <p className="muted">Žádná hra neběží. Založ ukázkovou hru jedním klikem a hned dostaneš QR kód pro hráče.</p>
              <Button disabled={!sampleQuiz || starting} onClick={() => void quickStart()} testId="quick-start">
                {starting ? 'Zakládám…' : 'Založit hru'}
              </Button>
              {sampleQuiz && <p className="muted tiny">Kvíz: {sampleQuiz.title}</p>}
            </div>
          )}
        </section>
      )}
      <section className="home-games" aria-labelledby="games-h" hidden={running.length === 0 && finished.length === 0}>
        <h2 id="games-h" className="cap-h2">
          Hry na palubě
        </h2>
        {running.length === 0 && <p className="muted">Žádná hra neběží. Vyber kvíz a vyplujte.</p>}
        <ul className="game-list">
          {running.map((g) => (
            <li key={g.id} className="game-row card">
              <div className="game-row-main">
                <span className="game-code num">{g.code}</span>
                <div>
                  <strong>{g.quizTitle}</strong>
                  <div className="game-row-meta">
                    <Chip tone={g.status === 'lobby' ? 'info' : 'ok'}>{STATUS_LABELS[g.status]}</Chip>
                    {g.paused && <Chip tone="warn">Pauza</Chip>}
                    {g.locked && <Chip>Zamčeno</Chip>}
                    <span className="muted">
                      {g.playerCount} {plural(g.playerCount, 'hráč', 'hráči', 'hráčů')}
                      {g.questionIndex >= 0 && ` · otázka ${g.questionIndex + 1}/${g.questionCount}`}
                    </span>
                  </div>
                </div>
              </div>
              <div className="row-actions">
                <Button small onClick={() => go({ name: 'game', gameId: g.id })} testId={`open-game-${g.code}`}>
                  Otevřít
                </Button>
                <button type="button" className="icon-btn icon-btn--danger" aria-label={`Smazat hru ${g.code}`} title="Smazat hru" onClick={() => void removeGame(g)}>
                  <IconTrash />
                </button>
              </div>
            </li>
          ))}
        </ul>
        {finished.length > 0 && (
          <details className="finished-games">
            <summary>Dokončené hry ({finished.length})</summary>
            <ul className="game-list">
              {finished.map((g) => (
                <li key={g.id} className="game-row card">
                  <div className="game-row-main">
                    <span className="game-code num game-code--old">{g.code}</span>
                    <div>
                      <strong>{g.quizTitle}</strong>
                      <div className="muted">
                        {g.playerCount} {plural(g.playerCount, 'hráč', 'hráči', 'hráčů')} · {new Date(g.createdAt).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' })}
                      </div>
                    </div>
                  </div>
                  <div className="row-actions">
                    <Button small variant="outline" onClick={() => go({ name: 'game', gameId: g.id })}>
                      Výsledky
                    </Button>
                    <button type="button" className="icon-btn icon-btn--danger" aria-label={`Smazat hru ${g.code}`} title="Smazat hru" onClick={() => void removeGame(g)}>
                      <IconTrash />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
        {games.error && <p className="error-text">{games.error}</p>}
      </section>

      <section className="home-quizzes" aria-labelledby="quizzes-h">
        <div className="section-head">
          <h2 id="quizzes-h" className="cap-h2">
            Kvízy
          </h2>
          <div className="row-actions">
            <Button small variant="outline" onClick={() => setImportOpen(true)} testId="import-open">
              Importovat JSON
            </Button>
            <Button small onClick={() => go({ name: 'editor', quizId: null })} testId="new-quiz">
              Nový kvíz
            </Button>
          </div>
        </div>
        {quizzes.error && <p className="error-text">{quizzes.error}</p>}
        {quizzes.loading && !quizzes.data && <p className="muted">Načítám kvízy…</p>}
        {quizzes.data && quizzes.data.quizzes.length === 0 && (
          <div className="card empty">
            <h3>Zatím tu žádný kvíz neplave</h3>
            <p className="muted">Napiš si vlastní, nebo importuj hotový JSON (třeba od agenta).</p>
          </div>
        )}
        <ul className="quiz-list">
          {quizzes.data?.quizzes.map((q) => (
            <li key={q.id} className="quiz-card card" data-testid="quiz-card">
              <div className="quiz-card-head">
                <h3>{q.title}</h3>
                {q.source === 'file' && (
                  <Chip>
                    <IconLock /> ze souboru
                  </Chip>
                )}
              </div>
              {q.description && <p className="muted quiz-desc">{q.description}</p>}
              <p className="quiz-meta">
                <span className="num">{q.questionCount}</span> {plural(q.questionCount, 'otázka', 'otázky', 'otázek')}
              </p>
              <div className="quiz-card-actions">
                <Button small disabled={q.questionCount === 0} title={q.questionCount === 0 ? 'Kvíz nemá žádné otázky' : undefined} onClick={() => go({ name: 'newgame', quizId: q.id })} testId={`start-${q.slug}`}>
                  Spustit hru
                </Button>
                {q.source === 'file' ? (
                  <Button small variant="outline" onClick={() => void duplicate(q, true)}>
                    Duplikovat a upravit
                  </Button>
                ) : (
                  <Button small variant="outline" onClick={() => go({ name: 'editor', quizId: q.id })} testId={`edit-${q.slug}`}>
                    Upravit
                  </Button>
                )}
                <div className="icon-group">
                  {q.source === 'file' && (
                    <button type="button" className="icon-btn" aria-label={`Zobrazit kvíz ${q.title}`} title="Zobrazit (jen ke čtení)" onClick={() => go({ name: 'editor', quizId: q.id })}>
                      <IconEdit />
                    </button>
                  )}
                  <button type="button" className="icon-btn" aria-label={`Exportovat ${q.title} jako JSON`} title="Export JSON" onClick={() => void exportQuiz(q)}>
                    <IconDownload />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Duplikovat ${q.title}`} title="Duplikovat" onClick={() => void duplicate(q, false)}>
                    <IconCopy />
                  </button>
                  <button type="button" className="icon-btn icon-btn--danger" aria-label={`Smazat ${q.title}`} title="Smazat" onClick={() => void removeQuiz(q)}>
                    <IconTrash />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <p className="muted tiny">Kvízy ze složky <code>quizzes/</code> jsou jen ke čtení. Chceš je upravit? Udělej kopii.</p>
      </section>

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setImportOpen(false);
          quizzes.reload();
          toast('Kvíz je naimportovaný.');
        }}
      />
    </main>
  );
}
