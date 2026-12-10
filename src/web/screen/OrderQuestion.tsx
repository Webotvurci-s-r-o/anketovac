// Plátno — otázka „Seřaď odpovědi“ (order): během odpovídání zamíchané položky s písmenky,
// v reveal se animovaně přeskládají do správného pořadí + kolik hráčů mělo přesně / průměr správných míst.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import type { PublicQuestion, RevealInfo } from '../../shared/types.ts';
import { answerColor } from '../components/brand.tsx';
import { useReducedMotion } from '../lib/device.ts';
import './order.css';

const letter = (index: number): string => String.fromCharCode(65 + index);

function Axis({ q }: { q: PublicQuestion }) {
  if (!q.orderLabels) return <p className="scr-order-axis">Seřaď na mobilu od první po poslední</p>;
  return (
    <p className="scr-order-axis">
      <strong>{q.orderLabels.first}</strong> <span aria-hidden>→</span> <strong>{q.orderLabels.last}</strong>
    </p>
  );
}

/** Odpovídání: položky v zamíchaném pořadí (stejném, jaké vidí hráči). */
export function OrderTiles({ q }: { q: PublicQuestion }) {
  return (
    <div className={`scr-order scr-order--${q.answers.length}`} data-testid="screen-order">
      <Axis q={q} />
      <ol className="scr-order-list">
        {q.answers.map((a, i) => (
          <motion.li
            key={a.index}
            className="scr-order-item"
            style={{ '--item-color': answerColor(a.index) } as CSSProperties}
            initial={{ x: -40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            transition={{ delay: i * 0.07, type: 'spring', stiffness: 220, damping: 22 }}
          >
            <span className="scr-order-badge num">{letter(a.index)}</span>
            <span className="scr-order-text">{a.text}</span>
          </motion.li>
        ))}
      </ol>
    </div>
  );
}

/** Reveal: přeskládání do správného pořadí, u každé položky kolik hráčů ji dalo na správné místo. */
export function OrderReveal({ q, r, playerCount }: { q: PublicQuestion; r: RevealInfo; playerCount: number }) {
  const reduced = useReducedMotion();
  const [sorted, setSorted] = useState(reduced);
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setSorted(true), 900);
    return () => window.clearTimeout(t);
  }, [reduced]);
  const correct = r.correctOrder ?? [];
  const byIndex = new Map(q.answers.map((a) => [a.index, a] as const));
  const rows = sorted ? correct.map((i) => byIndex.get(i)).filter((a): a is { index: number; text: string } => a !== undefined) : q.answers;
  const stats = r.orderStats;
  return (
    <div className={`scr-order scr-order--reveal scr-order--${q.answers.length}`} data-testid="screen-order-reveal" data-sorted={sorted || undefined}>
      <Axis q={q} />
      <LayoutGroup>
        <ol className="scr-order-list">
          {rows.map((a) => {
            const pos = correct.indexOf(a.index);
            const hits = r.distribution[a.index] ?? 0;
            return (
              <motion.li
                layout={!reduced}
                transition={{ type: 'spring', stiffness: 140, damping: 18 }}
                key={a.index}
                className={`scr-order-item ${sorted ? 'is-sorted' : ''}`}
                style={{ '--item-color': answerColor(a.index) } as CSSProperties}
              >
                <span className="scr-order-badge num">{sorted ? pos + 1 : letter(a.index)}</span>
                <span className="scr-order-text">{a.text}</span>
                {sorted && (
                  <motion.span className="scr-order-hits num" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 + pos * 0.1 }}>
                    {letter(a.index)} · {hits}× na místě
                  </motion.span>
                )}
              </motion.li>
            );
          })}
        </ol>
      </LayoutGroup>
      {stats && (
        <motion.p className="scr-order-stats" initial={{ opacity: 0, y: 12 }} animate={{ opacity: sorted ? 1 : 0, y: sorted ? 0 : 12 }} transition={{ delay: 0.9 }} data-testid="screen-order-stats">
          Přesně seřadilo <strong className="num">{stats.exactCount}</strong> z <span className="num">{playerCount}</span>
          {stats.avgCorrectPositions !== null && (
            <>
              {' '}· průměrně <strong className="num">{String(stats.avgCorrectPositions).replace('.', ',')}</strong> z <span className="num">{stats.itemCount}</span> na správném místě
            </>
          )}
        </motion.p>
      )}
    </div>
  );
}
