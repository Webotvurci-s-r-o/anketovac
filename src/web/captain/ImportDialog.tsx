// Import kvízu z JSON: soubor nebo vložený text, validace přes POST /quizzes/validate, chyby u polí.
import { useEffect, useRef, useState } from 'react';
import type { ValidationResult } from '../../shared/validate.ts';
import { Button } from '../components/brand.tsx';
import { plural } from '../lib/game.ts';
import { Dialog, Field, useCaptain } from './ui.tsx';

type Conflict = 'rename' | 'replace' | 'error';

export function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (quizId: string) => void }) {
  const { call, fail } = useCaptain();
  const [text, setText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [conflict, setConflict] = useState<Conflict>('rename');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setParseError(null);
      setResult(null);
    }
  }, [open]);

  // Průběžná validace (debounce), ať chyby vidíš dřív, než klikneš na Importovat.
  useEffect(() => {
    if (!text.trim()) {
      setParseError(null);
      setResult(null);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setParseError(`Tohle není platný JSON: ${(e as Error).message}`);
      setResult(null);
      return;
    }
    setParseError(null);
    const handle = window.setTimeout(() => {
      call<ValidationResult>('/quizzes/validate', { method: 'POST', body: parsed })
        .then(setResult)
        .catch(fail);
    }, 350);
    return () => window.clearTimeout(handle);
  }, [text, call, fail]);

  const onFile = (file: File | undefined): void => {
    if (!file) return;
    file.text().then(setText, () => setParseError('Soubor se nepovedlo přečíst.'));
  };

  const doImport = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await call<{ quiz: { id: string } }>(`/quizzes/import?onConflict=${conflict}`, { method: 'POST', body: JSON.parse(text) });
      onImported(res.quiz.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const valid = result?.valid === true && !parseError;

  return (
    <Dialog open={open} onClose={onClose} title="Importovat kvíz" wide>
      <div className="dialog-body import-body">
        <p className="muted">Vlož JSON ve formátu kvízu (viz ukázkový kvíz) nebo nahraj soubor.</p>
        <div className="row-actions">
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} data-testid="import-file" aria-label="Soubor s kvízem" />
          <Button small variant="outline" onClick={() => fileRef.current?.click()}>
            Vybrat soubor
          </Button>
        </div>
        <Field label="Nebo vlož text JSON" error={parseError ?? undefined}>
          <textarea className="textarea mono" rows={10} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder='{ "title": "…", "questions": [ … ] }' data-testid="import-text" aria-invalid={parseError ? true : undefined} />
        </Field>
        {result && !result.valid && (
          <div className="issues" role="alert">
            <strong>Kvíz má {result.errors.length} {plural(result.errors.length, 'chybu', 'chyby', 'chyb')}:</strong>
            <ul>
              {result.errors.map((e, i) => (
                <li key={i}>
                  <code>{e.path}</code> {e.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {result?.valid && (
          <div className="issues issues--ok">
            <strong>Kvíz je v pořádku.</strong>{' '}
            {result.summary && (
              <span>
                {result.summary.questionCount} otázek
              </span>
            )}
            {result.warnings.length > 0 && (
              <ul>
                {result.warnings.map((w, i) => (
                  <li key={i}>
                    <code>{w.path}</code> {w.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Field label="Když už kvíz se stejným slugem existuje">
          <select className="select" value={conflict} onChange={(e) => setConflict(e.target.value as Conflict)}>
            <option value="rename">Uložit jako nový (přidat příponu -2)</option>
            <option value="replace">Přepsat existující (kromě kvízů ze souboru)</option>
            <option value="error">Nic nedělat a ohlásit chybu</option>
          </select>
        </Field>
      </div>
      <div className="dialog-actions">
        <Button variant="ghost" arrow={false} onClick={onClose}>
          Zrušit
        </Button>
        <Button disabled={!valid || busy} onClick={() => void doImport()} testId="import-submit">
          Importovat
        </Button>
      </div>
    </Dialog>
  );
}
