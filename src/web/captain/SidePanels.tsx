// Boční panely řízení hry: pořadí, hlášení na plátno, boti.
import { useState } from 'react';
import { ANNOUNCE_STYLES, ANNOUNCE_TARGETS, LIMITS } from '../../shared/schemas.ts';
import type { AdminGameState } from '../../shared/types.ts';
import { Avatar, Flame } from '../components/avatar.tsx';
import { Button } from '../components/brand.tsx';
import { formatPoints } from '../lib/game.ts';
import { Chip, Field, Segmented, useCaptain } from './ui.tsx';

// --- Pořadí -------------------------------------------------------------------------

export function LeaderboardPanel({ state }: { state: AdminGameState }) {
  const [all, setAll] = useState(false);
  const board = state.leaderboard;
  if (!board || board.length === 0) {
    return (
      <div className="empty-mini">
        <p>Pořadí se objeví po první vyhodnocené otázce.</p>
      </div>
    );
  }
  const shown = all ? board : board.slice(0, 10);
  return (
    <>
      <ol className="board" data-testid="leaderboard">
        {shown.map((e) => (
          <li key={e.playerId} className="board-row">
            <span className="board-rank num">{e.rank}.</span>
            <Avatar emoji={e.emoji} color={e.color} size={36} isBot={e.isBot} />
            <span className="board-name">{e.name}</span>
            <span className="board-move num" aria-label={e.rankChange > 0 ? `o ${e.rankChange} nahoru` : e.rankChange < 0 ? `o ${-e.rankChange} dolů` : 'beze změny'}>
              {state.questionIndex > 0 && e.rankChange > 0 && <span className="up">▲{e.rankChange}</span>}
              {state.questionIndex > 0 && e.rankChange < 0 && <span className="down">▼{-e.rankChange}</span>}
            </span>
            {e.streak > 1 && <Flame streak={e.streak} size={14} label />}
            <span className="board-points">
              <strong className="num">{formatPoints(e.points)}</strong>
              {e.lastPoints > 0 && <span className="num plus">+{formatPoints(e.lastPoints)}</span>}
            </span>
          </li>
        ))}
      </ol>
      {board.length > 10 && (
        <Button small variant="ghost" arrow={false} onClick={() => setAll(!all)}>
          {all ? 'Jen prvních 10' : `Zobrazit všech ${board.length}`}
        </Button>
      )}
    </>
  );
}

// --- Hlášení ------------------------------------------------------------------------

const QUICK_PHRASES = ['Všichni na palubě?', 'Pozor, příští otázka bude zrádná!', 'Poslední otázka, vytáhni plachty!', 'Kdo dnes udrží Turkey?'];
const TARGET_LABELS = { screen: 'Plátno', players: 'Mobily', all: 'Všude' } as const;
const STYLE_LABELS = { info: 'Info', hype: 'Hype!' } as const;

export function AnnouncePanel({ state }: { state: AdminGameState }) {
  const { call, toast, fail } = useCaptain();
  const [text, setText] = useState('');
  const [duration, setDuration] = useState('6');
  const [target, setTarget] = useState<(typeof ANNOUNCE_TARGETS)[number]>('screen');
  const [style, setStyle] = useState<(typeof ANNOUNCE_STYLES)[number]>('info');
  const [busy, setBusy] = useState(false);

  const clearQueue = async (): Promise<void> => {
    try {
      await call(`/games/${state.id}/announce`, { method: 'DELETE' });
      toast('Fronta hlášení je prázdná.');
    } catch (e) {
      fail(e);
    }
  };

  const dur = Number(duration);
  const durBad = !Number.isFinite(dur) || dur < 1 || dur > 60;
  const send = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await call<{ position: number; queueLength: number }>(`/games/${state.id}/announce`, { method: 'POST', body: { text, durationSec: dur, target, style } });
      const blocked = state.status === 'question_intro' || state.status === 'answering';
      toast(res.position > 1 ? `Hlášení čeká ve frontě (${res.position}. v pořadí).` : blocked ? 'Hlášení se ukáže, až skončí otázka.' : 'Hlášení letí na palubu.');
      setText('');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="panel-form" noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {state.announcement && (
        <p className="now-announce">
          Právě se hlásí: <strong>{state.announcement.text}</strong>
        </p>
      )}
      <Field label="Text hlášení" count={{ value: text.length, max: LIMITS.announceText }}>
        <textarea className="textarea" rows={3} value={text} maxLength={LIMITS.announceText} onChange={(e) => setText(e.target.value)} data-testid="announce-text" placeholder="Např. Pavel má Turkey a nikdo ho nestíhá!" />
      </Field>
      <div className="chips-row" aria-label="Rychlé hlášky">
        {QUICK_PHRASES.map((p) => (
          <button key={p} type="button" className="btn-chip" onClick={() => setText(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="field">
        <span className="field-label">Kam</span>
        <Segmented label="Kam poslat hlášení" value={target} onChange={setTarget} options={ANNOUNCE_TARGETS.map((t) => ({ value: t, label: TARGET_LABELS[t] }))} />
      </div>
      <div className="field">
        <span className="field-label">Styl</span>
        <Segmented label="Styl hlášení" value={style} onChange={setStyle} options={ANNOUNCE_STYLES.map((s) => ({ value: s, label: STYLE_LABELS[s] }))} />
      </div>
      <Field label="Jak dlouho (s)" error={durBad ? 'Od 1 do 60 sekund.' : undefined}>
        <input className="input" type="number" min={1} max={60} value={duration} onChange={(e) => setDuration(e.target.value)} aria-invalid={durBad ? true : undefined} />
      </Field>
      <Button type="submit" disabled={busy || !text.trim() || durBad} testId="announce-send">
        Odeslat hlášení
      </Button>
      <Button variant="ghost" small arrow={false} onClick={() => void clearQueue()} testId="announce-clear">
        Vyčistit frontu hlášení
      </Button>
      <p className="muted tiny">Hlášení se nezobrazují během úvodu otázky a odpovídání. Počkají ve frontě (max 20).</p>
    </form>
  );
}

// --- Boti ---------------------------------------------------------------------------

export function BotsPanel({ state }: { state: AdminGameState }) {
  const { call, toast, fail, confirm } = useCaptain();
  const [count, setCount] = useState('10');
  const [accuracy, setAccuracy] = useState(70);
  const [minSec, setMinSec] = useState('1.5');
  const [maxSec, setMaxSec] = useState('12');
  const [busy, setBusy] = useState(false);

  const botCount = state.players.filter((p) => p.isBot).length;
  const n = Number(count);
  const mn = Number(minSec);
  const mx = Number(maxSec);
  const countBad = !Number.isInteger(n) || n < 1 || n > 200;
  const timeBad = !Number.isFinite(mn) || !Number.isFinite(mx) || mn < 0 || mx < mn || mx > 120;
  const limit = state.question?.timeLimitSec;

  const add = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await call<{ added: unknown[]; playerCount: number }>(`/games/${state.id}/bots`, {
        method: 'POST',
        body: { count: n, accuracy: accuracy / 100, reactionMinMs: Math.round(mn * 1000), reactionMaxMs: Math.round(mx * 1000) },
      });
      toast(`Na palubu naskočilo ${res.added.length} botů.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (all: boolean): Promise<void> => {
    if (all) {
      const ok = await confirm({ title: 'Odebrat všechny boty?', body: <p>Boti ({botCount}) opustí hru i s body.</p>, confirmLabel: 'Odebrat boty', danger: true });
      if (!ok) return;
    }
    try {
      const res = await call<{ removed: number }>(`/games/${state.id}/bots${all ? '' : `?count=${n}`}`, { method: 'DELETE' });
      toast(`Odebráno botů: ${res.removed}.`);
    } catch (e) {
      fail(e);
    }
  };

  return (
    <form
      className="panel-form" noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <p className="muted">
        Simulovaní hráči na serveru. Teď jich je <strong className="num">{botCount}</strong>.
      </p>
      <Field label="Kolik botů přidat" error={countBad ? 'Od 1 do 200.' : undefined}>
        <input className="input" type="number" min={1} max={200} value={count} onChange={(e) => setCount(e.target.value)} aria-invalid={countBad ? true : undefined} data-testid="bots-count" />
      </Field>
      <Field label={`Úspěšnost: ${accuracy} %`}>
        <input type="range" min={0} max={100} step={5} value={accuracy} onChange={(e) => setAccuracy(Number(e.target.value))} className="range" />
      </Field>
      <div className="grid-2">
        <Field label="Odpoví nejdřív za (s)">
          <input className="input" type="number" min={0} max={120} step="any" value={minSec} onChange={(e) => setMinSec(e.target.value)} aria-invalid={timeBad ? true : undefined} />
        </Field>
        <Field label="Odpoví nejpozději za (s)">
          <input className="input" type="number" min={0} max={120} step="any" value={maxSec} onChange={(e) => setMaxSec(e.target.value)} aria-invalid={timeBad ? true : undefined} />
        </Field>
      </div>
      {timeBad && <p className="field-error">Reakční doba: od 0 do 120 s a „nejdřív“ nesmí být větší než „nejpozději“.</p>}
      {!timeBad && limit !== undefined && mx > limit && <p className="muted tiny">Aktuální otázka má limit {limit} s. Boti s delší reakcí odpoví pozdě.</p>}
      <Button type="submit" disabled={busy || countBad || timeBad} testId="bots-add">
        Přidat boty
      </Button>
      {botCount > 0 && (
        <div className="row-actions">
          <Button small variant="ghost" arrow={false} disabled={countBad} onClick={() => void remove(false)}>
            Odebrat posledních {countBad ? '…' : Math.min(n, botCount)}
          </Button>
          <Button small variant="danger" arrow={false} onClick={() => void remove(true)}>
            Odebrat všechny
          </Button>
        </div>
      )}
      <Chip>Na plátně jsou boti nenápadně označení.</Chip>
    </form>
  );
}
