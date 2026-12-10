// Mobil — otázka „Seřaď odpovědi“ (order). Ťukací režim pro jeden palec: ťukáš položky v pořadí, očíslují se 1..n
// a vyjedou nahoru do „Tvého pořadí“; ťuknutím na očíslovanou ji vrátíš. Poslední položka se doplní sama.
// Server posílá položky už zamíchané (stejně pro všechny), hráč odešle `order` = indexy zobrazených položek.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import type { LastResult, PlayerGameState } from '../../shared/types.ts';
import { ApiError, api, errorMessage } from '../lib/api.ts';
import { useReducedMotion, vibrate } from '../lib/device.ts';
import { answerColor, Waves } from '../components/brand.tsx';
import { OrderBanner, FogCurtain } from './CrewUI.tsx';
import { SabotageOverlay, orderAnswers } from './SabotageEffects.tsx';
import type { Session } from './PlayerApp.tsx';
import './order.css';

export const orderLetter = (index: number): string => String.fromCharCode(65 + index);

function questionFontPx(text: string): number {
  const n = text.length;
  if (n <= 60) return 19;
  if (n <= 110) return 17;
  return 15;
}

export function OrderAnswer({
  state,
  session,
  offset,
  remaining,
  totalMs,
}: {
  state: PlayerGameState;
  session: Session;
  offset: number;
  remaining: number | null;
  totalMs: number;
}) {
  const q = state.question;
  const me = state.me;
  const reduced = useReducedMotion();
  // Klíč běhu otázky stabilní přes pauzu (resume posouvá phaseStartedAt), nový při opakování otázky po restartu.
  const runKey = `${state.id}:${state.questionIndex}:${state.questionRunId ?? ''}`;
  const [picks, setPicks] = useState<{ key: string; list: number[] }>({ key: runKey, list: [] });
  const [sent, setSent] = useState<{ key: string; list: number[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const list = picks.key === runKey ? picks.list : [];
  const submitted = me.answerOrder ?? (sent && sent.key === runKey ? sent.list : null);

  useEffect(() => {
    setPicks({ key: runKey, list: [] });
    setSent(null);
    setError(null);
  }, [runKey]);

  if (!q) return null;
  const n = q.answers.length;
  const byIndex = new Map(q.answers.map((a) => [a.index, a] as const));

  if (submitted) {
    return (
      <main className="pl-sent pl-order-sent" data-testid="answer-sent">
        <ol className="pl-order-sent-list" aria-label="Tvoje pořadí">
          {submitted.map((idx, pos) => (
            <li key={idx} style={{ background: answerColor(idx) }}>
              <span className="pl-order-num num">{pos + 1}</span>
              <span className="pl-order-text">{byIndex.get(idx)?.text ?? ''}</span>
            </li>
          ))}
        </ol>
        <h1>Pořadí je na palubě</h1>
        <p className="muted">
          Čekáme na ostatní, zatím odpovědělo <span className="num">{state.answeredCount}</span> z <span className="num">{state.playerCount}</span>.
        </p>
        <div className="pl-sent-sea" aria-hidden>
          <Waves scale={0.4} color="var(--line)" speed={10} />
        </div>
      </main>
    );
  }

  const toggle = (index: number): void => {
    if (sending || state.paused) return;
    setError(null);
    setPicks((cur) => {
      const base = cur.key === runKey ? cur.list : [];
      if (base.includes(index)) {
        vibrate(8);
        return { key: runKey, list: base.filter((i) => i !== index) };
      }
      vibrate(12);
      let next = [...base, index];
      // Zbývá poslední položka → doplní se sama (jinou pozici mít nemůže).
      if (next.length === n - 1) {
        const last = q.answers.find((a) => !next.includes(a.index));
        if (last) next = [...next, last.index];
      }
      return { key: runKey, list: next };
    });
  };

  const submit = async (): Promise<void> => {
    if (list.length !== n || sending || state.paused) return;
    setSending(true);
    setError(null);
    vibrate([15, 30, 15]);
    try {
      await api(`/games/${state.id}/answers`, { method: 'POST', token: session.token, body: { order: list, questionIndex: state.questionIndex } });
      setSent({ key: runKey, list });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_ANSWERED') return;
      if (err instanceof ApiError && err.code === 'QUESTION_MISMATCH') return;
      setError(err instanceof ApiError && err.code === 'QUESTION_CLOSED' ? 'Pozdě — čas už vypršel.' : errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const seconds = remaining === null ? null : Math.ceil(remaining / 1000);
  const frac = remaining === null ? 1 : Math.max(0, Math.min(1, remaining / totalMs));
  // Vybrané nahoře v pořadí výběru, zbytek pod nimi (při sabotáži „shuffle“ v prohozeném pořadí).
  const rest = orderAnswers(q.answers, me.sabotage.hit).filter((a) => !list.includes(a.index));
  const rows = [...list.map((i) => byIndex.get(i)).filter((a): a is { index: number; text: string } => a !== undefined), ...rest];
  const complete = list.length === n;

  return (
    <main className="pl-answer pl-order" data-testid="order-answer">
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
      <OrderBanner state={state} compact />
      {me.underdog && <p className="pl-answer-ud num">Underdog ×{String(me.underdog.multiplier).replace('.', ',')} — body navíc, teď nebo nikdy</p>}
      <p className="pl-order-hint">{complete ? 'Hotovo? Ťuknutím položku vrátíš.' : list.length === 0 ? 'Ťukej položky v pořadí — začni první.' : `Vyber ${list.length + 1}. položku`}</p>
      {error && (
        <p className="error-text pl-answer-error" role="alert">
          {error}
        </p>
      )}
      <SabotageOverlay hit={me.sabotage.hit} offset={offset} />
      <FogCurtain visibleAt={me.answersVisibleAt ?? null} offset={offset} />
      {q.orderLabels && <p className="pl-order-axis pl-order-axis--first">↑ {q.orderLabels.first}</p>}
      <LayoutGroup>
        <div className="pl-order-list" role="group" aria-label="Položky k seřazení">
          {rows.map((a) => {
            const pos = list.indexOf(a.index);
            const picked = pos >= 0;
            return (
              <motion.button
                layout={!reduced}
                transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                key={a.index}
                type="button"
                className={`pl-order-item ${picked ? 'is-picked' : ''}`}
                style={{ '--item-color': answerColor(a.index) } as CSSProperties}
                onClick={() => toggle(a.index)}
                disabled={state.paused || sending}
                aria-pressed={picked}
                aria-label={picked ? `${pos + 1}. ${a.text} — ťuknutím vrátíš` : `${a.text} — přidat jako ${list.length + 1}.`}
                data-testid={`order-item-${a.index}`}
              >
                <span className="pl-order-num num" aria-hidden>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span key={picked ? `p${pos}` : 'l'} initial={{ scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.3, opacity: 0 }}>
                      {picked ? pos + 1 : orderLetter(a.index)}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span className="pl-order-text">{a.text}</span>
              </motion.button>
            );
          })}
        </div>
      </LayoutGroup>
      {q.orderLabels && <p className="pl-order-axis pl-order-axis--last">↓ {q.orderLabels.last}</p>}
      <div className="pl-order-actions">
        <button type="button" className="pl-order-clear" onClick={() => setPicks({ key: runKey, list: [] })} disabled={list.length === 0 || sending} data-testid="order-clear">
          Znovu
        </button>
        <motion.button
          type="button"
          className="pl-order-submit"
          onClick={() => void submit()}
          disabled={!complete || sending || state.paused}
          animate={complete && !reduced ? { scale: [1, 1.04, 1] } : { scale: 1 }}
          transition={{ duration: 0.5 }}
          data-testid="order-submit"
        >
          {sending ? 'Odesílám…' : 'Odeslat pořadí'}
        </motion.button>
      </div>
    </main>
  );
}

/** Vyhodnocení u order otázky (mobil): kolik položek sedělo + správné pořadí. */
export function OrderResult({ state, r }: { state: PlayerGameState; r: LastResult }) {
  const q = state.question;
  const correct = state.reveal?.correctOrder;
  if (!q || q.type !== 'order' || !correct) return null;
  const byIndex = new Map(q.answers.map((a) => [a.index, a] as const));
  const mine = r.answerOrder ?? null;
  return (
    <div className="pl-order-result" data-testid="order-result">
      {mine && r.correctPositions !== undefined && r.correctPositions !== null && (
        <p className="pl-order-result-score">
          Na správném místě <strong className="num">{r.correctPositions}</strong> z <span className="num">{correct.length}</span>
          {r.partial && <> — částečné body</>}
        </p>
      )}
      <span className="field-label">Správné pořadí</span>
      <ol className="pl-order-result-list">
        {correct.map((idx, pos) => {
          const hit = mine?.[pos] === idx;
          return (
            <li key={idx} className={hit ? 'is-hit' : ''} style={{ '--item-color': answerColor(idx) } as CSSProperties}>
              <span className="pl-order-num num">{pos + 1}</span>
              <span className="pl-order-text">{byIndex.get(idx)?.text ?? ''}</span>
              {mine && <span className="pl-order-mark" aria-label={hit ? 'trefa' : 'vedle'}>{hit ? '✓' : '✗'}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
