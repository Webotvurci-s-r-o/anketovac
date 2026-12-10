// Plátno — přechod mezi velkými scénami: přes obraz se přežene vlna barevných pásů s kocábkou.
// Jen pro „velké“ přechody (nová otázka, regata, stupně vítězů); intro → odpovídání a reveal mají vlastní dramatiku.
import { useEffect, useRef, useState } from 'react';
import { Kocabka } from '../components/brand.tsx';
import { useReducedMotion } from '../lib/device.ts';

const WIPE_STATUSES = new Set(['question_intro', 'scoreboard', 'podium', 'lobby']);

export function SceneWipe({ status, sceneKey }: { status: string; sceneKey: string }) {
  const reduced = useReducedMotion();
  const [run, setRun] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduced || !WIPE_STATUSES.has(status)) return;
    setRun((r) => r + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey]);
  useEffect(() => {
    if (!run) return;
    const t = window.setTimeout(() => setRun(0), 1100);
    return () => window.clearTimeout(t);
  }, [run]);
  if (!run) return null;
  return (
    <div className="sw" key={run} aria-hidden>
      <div className="sw-band sw-band--3" />
      <div className="sw-band sw-band--2" />
      <div className="sw-band sw-band--1">
        <div className="sw-boat">
          <Kocabka className="sw-kocabka" />
        </div>
      </div>
    </div>
  );
}
