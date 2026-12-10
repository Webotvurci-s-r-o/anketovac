// Editor kvízu: název, popis, výchozí nastavení, otázky (choice / truefalse). Ukládá přes PUT/POST kvízu,
// přeřazení otázek jde přes endpoint `reorder`. Chyby validace se zobrazují přímo u polí.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_GAME_CONFIG } from '../../shared/config.ts';
import { LIMITS } from '../../shared/schemas.ts';
import type { QuizInput } from '../../shared/schemas.ts';
import type { Quiz } from '../../shared/types.ts';
import { ApiError, saveBlob } from '../lib/api.ts';
import { plural } from '../lib/game.ts';
import { AnswerIcon, Button, answerColor } from '../components/brand.tsx';
import type { View } from './CaptainApp.tsx';
import { IconBack, IconClose, IconCopy, IconDown, IconImage, IconLock, IconPlus, IconUp } from './icons.tsx';
import { changeType, emptyDraft, emptyQuestion, errorMap, fromQuiz, imageToDataUrl, newKey, toInput, TYPE_LABELS } from './quizDraft.ts';
import type { Draft, QDraft, QType } from './quizDraft.ts';
import { Chip, Field, Segmented, useCaptain } from './ui.tsx';

export function QuizEditor({ quizId, go }: { quizId: string | null; go: (v: View) => void }) {
  const { call, toast, fail, confirm } = useCaptain();
  const [loading, setLoading] = useState(quizId !== null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft());
  const [base, setBase] = useState<QuizInput | null>(() => null);
  const [meta, setMeta] = useState<{ id: string; source: 'api' | 'file'; fileName?: string } | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(() => null);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Map<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const readonly = meta?.source === 'file';

  const applyQuiz = useCallback((quiz: Quiz) => {
    const d = fromQuiz(quiz);
    setDraft(d);
    setBase(toInput(d));
    setMeta({ id: quiz.id, source: quiz.source, ...(quiz.fileName ? { fileName: quiz.fileName } : {}) });
  }, []);

  useEffect(() => {
    if (quizId === null) {
      const d = emptyDraft();
      setDraft(d);
      setBase(toInput(emptyDraft()));
      setOpenKey(d.questions[0]?.key ?? null);
      return;
    }
    let alive = true;
    call<Quiz>(`/quizzes/${quizId}`)
      .then((q) => {
        if (!alive) return;
        applyQuiz(q);
        setOpenKey(q.questions.length === 1 ? (q.questions[0]?.id ?? null) : null);
      })
      .catch((e) => alive && setLoadError(e instanceof Error ? e.message : 'Kvíz se nepovedlo načíst.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [quizId, call, applyQuiz]);

  const input = useMemo(() => toInput(draft), [draft]);
  const dirty = base !== null && JSON.stringify(input) !== JSON.stringify(base);
  const localErrors = useMemo(() => errorMap(draft), [draft]);
  const errors = useMemo(() => {
    const m = new Map(localErrors);
    for (const [k, v] of serverErrors) if (!m.has(k)) m.set(k, v);
    return m;
  }, [localErrors, serverErrors]);
  const errorPaths = [...errors.keys()];

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const patch = (p: Partial<Draft>): void => {
    setDraft((d) => ({ ...d, ...p }));
    setServerErrors(new Map());
  };
  const patchQuestion = (key: string, p: Partial<QDraft> | ((q: QDraft) => QDraft)): void => {
    setDraft((d) => ({ ...d, questions: d.questions.map((q) => (q.key === key ? (typeof p === 'function' ? p(q) : { ...q, ...p }) : q)) }));
    setServerErrors(new Map());
  };

  const leave = async (): Promise<void> => {
    if (dirty) {
      const ok = await confirm({ title: 'Zahodit změny?', body: <p>V kvízu máš neuložené změny. Když odejdeš, zmizí.</p>, confirmLabel: 'Zahodit a odejít', danger: true });
      if (!ok) return;
    }
    go({ name: 'home' });
  };

  const addQuestion = (type: QType): void => {
    const q = emptyQuestion(type);
    setDraft((d) => ({ ...d, questions: [...d.questions, q] }));
    setOpenKey(q.key);
    window.setTimeout(() => document.getElementById(`q-${q.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const duplicateQuestion = (i: number): void => {
    const src = draft.questions[i];
    if (!src) return;
    const copy: QDraft = { ...src, key: newKey(), answers: src.answers.map((a) => ({ ...a })), items: src.items.map((it) => ({ ...it })) };
    delete copy.id;
    setDraft((d) => ({ ...d, questions: [...d.questions.slice(0, i + 1), copy, ...d.questions.slice(i + 1)] }));
    setOpenKey(copy.key);
  };

  const deleteQuestion = async (i: number): Promise<void> => {
    const q = draft.questions[i];
    if (!q) return;
    const ok = await confirm({
      title: 'Smazat otázku?',
      body: <p>Otázka {i + 1}{q.text ? <> („{q.text.slice(0, 80)}“)</> : null} zmizí z kvízu po uložení.</p>,
      confirmLabel: 'Smazat otázku',
      danger: true,
    });
    if (!ok) return;
    setDraft((d) => ({ ...d, questions: d.questions.filter((x) => x.key !== q.key) }));
    if (openKey === q.key) setOpenKey(null);
  };

  const moveQuestion = (i: number, dir: -1 | 1): void => {
    const j = i + dir;
    if (j < 0 || j >= draft.questions.length) return;
    const list = [...draft.questions];
    const [moved] = list.splice(i, 1);
    list.splice(j, 0, moved as QDraft);
    setDraft((d) => ({ ...d, questions: list }));
    // Uložený kvíz bez nových (zatím neuložených) otázek přeřadíme rovnou přes endpoint reorder.
    if (meta && list.every((q) => q.id)) {
      const order = list.map((q) => q.id as string);
      call<Quiz>(`/quizzes/${meta.id}/questions/reorder`, { method: 'POST', body: { order } })
        .then(() => setBase((b) => (b ? { ...b, questions: order.map((id) => b.questions.find((q) => q.id === id)).filter((q): q is NonNullable<typeof q> => !!q) } : b)))
        .catch(fail);
    }
  };

  const save = async (): Promise<void> => {
    setSubmitted(true);
    if (localErrors.size > 0) {
      const first = [...localErrors.keys()][0] as string;
      const m = /^questions\[(\d+)\]/.exec(first);
      if (m) setOpenKey(draft.questions[Number(m[1])]?.key ?? null);
      toast(`V kvízu ${localErrors.size === 1 ? 'je 1 chyba' : `jsou ${localErrors.size} ${plural(localErrors.size, 'chyba', 'chyby', 'chyb')}`}. Oprav ${localErrors.size === 1 ? 'ji' : 'je'} u červených polí.`, 'error');
      window.setTimeout(() => {
        const el = rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
      }, 80);
      return;
    }
    setSaving(true);
    const sent = draft;
    try {
      if (meta) {
        const quiz = await call<Quiz>(`/quizzes/${meta.id}`, { method: 'PUT', body: input });
        if (draftRef.current === sent) {
          applyQuiz(quiz);
          // Zachovat otevřenou otázku podle pozice (po uložení mají otázky nová ID).
          const idx = sent.questions.findIndex((q) => q.key === openKey);
          setOpenKey(idx >= 0 ? (quiz.questions[idx]?.id ?? null) : null);
          setSubmitted(false);
          toast('Kvíz je uložený.');
        } else {
          // Během ukládání se koncept změnil: odpověď ho nesmí přepsat. Aktualizujeme jen „uloženou“ základnu
          // a ID otázek, rozdíl proti ní zůstane jako neuložená změna.
          const saved = fromQuiz(quiz);
          setBase(toInput(saved));
          setMeta({ id: quiz.id, source: quiz.source, ...(quiz.fileName ? { fileName: quiz.fileName } : {}) });
          setDraft((d) => ({
            ...d,
            questions: d.questions.map((q, i) => {
              const { id: _old, ...rest } = q;
              const id = d.questions.length === quiz.questions.length ? quiz.questions[i]?.id : undefined;
              return id ? { ...rest, id } : rest;
            }),
          }));
          toast('Uloženo. Změny, které jsi mezitím napsal, zůstaly neuložené.');
        }
      } else {
        const quiz = await call<Quiz>('/quizzes', { method: 'POST', body: input });
        toast('Kvíz je uložený.');
        go({ name: 'editor', quizId: quiz.id });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        const details = (e.data.details ?? []) as Array<{ path: string; message: string }>;
        setServerErrors(new Map(details.map((d) => [d.path, d.message])));
      }
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const exportQuiz = async (): Promise<void> => {
    if (!meta) return;
    try {
      const data = await call<QuizInput>(`/quizzes/${meta.id}/export`);
      saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${draft.slug ?? 'kviz'}.json`);
    } catch (e) {
      fail(e);
    }
  };

  const duplicateQuiz = async (): Promise<void> => {
    if (!meta) return;
    try {
      const copy = await call<Quiz>(`/quizzes/${meta.id}/duplicate`, { method: 'POST', body: {} });
      toast('Kopie je hotová, můžeš ji upravit.');
      go({ name: 'editor', quizId: copy.id });
    } catch (e) {
      fail(e);
    }
  };

  if (loading) return <p className="muted cap-pad">Načítám kvíz…</p>;
  if (loadError)
    return (
      <div className="cap-pad">
        <p className="error-text">{loadError}</p>
        <Button variant="outline" onClick={() => go({ name: 'home' })}>
          Zpět na přehled
        </Button>
      </div>
    );

  const questionErrorCount = (i: number): number => errorPaths.filter((p) => p.startsWith(`questions[${i}]`)).length;
  const e = (path: string): string | undefined => (submitted || serverErrors.size > 0 ? errors.get(path) : undefined);

  return (
    <main className="editor" ref={rootRef}>
      <div className="editor-bar">
        <button type="button" className="back-btn" onClick={() => void leave()}>
          <IconBack /> <span>Kvízy</span>
        </button>
        <h1 className="editor-title">{draft.title.trim() || 'Nový kvíz'}</h1>
        <div className="editor-bar-actions">
          {readonly ? (
            <Chip>
              <IconLock /> jen ke čtení
            </Chip>
          ) : (
            <>
              <span className={`save-state ${dirty ? 'save-state--dirty' : ''}`} aria-live="polite">
                {dirty ? 'Neuloženo' : meta ? 'Uloženo' : ''}
              </span>
              <Button small onClick={() => void save()} disabled={saving || (!dirty && meta !== null)} testId="save-quiz">
                {saving ? 'Ukládám…' : 'Uložit'}
              </Button>
            </>
          )}
        </div>
      </div>

      {readonly && (
        <div className="notice" role="note">
          <div>
            <strong>Tenhle kvíz je ze souboru {meta?.fileName ? <code>{meta.fileName}</code> : 've složce quizzes/'}.</strong>
            <p>Soubor je zdroj pravdy, takže ho tady nejde přepsat (API vrací 409 QUIZ_READONLY). Udělej si kopii a uprav tu.</p>
          </div>
          <Button small onClick={() => void duplicateQuiz()}>
            Duplikovat a upravit
          </Button>
        </div>
      )}

      <fieldset className="editor-fields" disabled={readonly}>
        <section className="card editor-basics" aria-label="Základ kvízu">
          <Field label="Název kvízu" error={e('title')} count={{ value: draft.title.length, max: LIMITS.title }}>
            <input className="input" value={draft.title} maxLength={LIMITS.title} onChange={(ev) => patch({ title: ev.target.value })} aria-invalid={e('title') ? true : undefined} data-testid="quiz-title" placeholder="Třeba Námořnická zkouška" />
          </Field>
          <Field label="Popis (nepovinný)" error={e('description')} count={{ value: draft.description.length, max: LIMITS.description }}>
            <textarea className="textarea" rows={2} value={draft.description} maxLength={LIMITS.description} onChange={(ev) => patch({ description: ev.target.value })} />
          </Field>
          <div className="defaults-row">
            <Field label="Výchozí čas na otázku (s)" error={e('defaults.timeLimitSec')} hint={`${LIMITS.minTimeLimitSec}–${LIMITS.maxTimeLimitSec} s`}>
              <input className="input" type="number" inputMode="numeric" min={LIMITS.minTimeLimitSec} max={LIMITS.maxTimeLimitSec} value={draft.defaultTime} onChange={(ev) => patch({ defaultTime: ev.target.value })} aria-invalid={e('defaults.timeLimitSec') ? true : undefined} />
            </Field>
            <div className="field">
              <span className="field-label" id="dm-label">
                Výchozí násobič bodů
              </span>
              <Segmented label="Výchozí násobič bodů" value={draft.defaultMultiplier} onChange={(v) => patch({ defaultMultiplier: v })} options={[{ value: '0', label: '×0' }, { value: '1', label: '×1' }, { value: '2', label: '×2' }]} />
              <span className="field-hint">×0 dává jen bonus za sérii, ×2 zdvojnásobí body za rychlost.</span>
            </div>
          </div>
        </section>

        <div className="section-head questions-head">
          <h2 className="cap-h2">
            Otázky <span className="num muted">({draft.questions.length})</span>
          </h2>
        </div>
        {e('questions') && (
          <p className="field-error" role="alert">
            {e('questions')}
          </p>
        )}

        <ol className="question-list">
          {draft.questions.map((q, i) => (
            <QuestionCard
              key={q.key}
              q={q}
              index={i}
              total={draft.questions.length}
              open={openKey === q.key}
              errorCount={submitted || serverErrors.size > 0 ? questionErrorCount(i) : 0}
              err={(suffix) => e(`questions[${i}]${suffix}`)}
              defaults={{ time: draft.defaultTime, multiplier: draft.defaultMultiplier }}
              readonly={readonly}
              onToggle={() => setOpenKey(openKey === q.key ? null : q.key)}
              onChange={(p) => patchQuestion(q.key, p)}
              onMove={(dir) => moveQuestion(i, dir)}
              onDuplicate={() => duplicateQuestion(i)}
              onDelete={() => void deleteQuestion(i)}
            />
          ))}
        </ol>

        {!readonly && (
          <div className="add-question">
            <span className="muted">Přidat otázku:</span>
            <div className="row-actions">
              {(['choice', 'truefalse', 'order'] as QType[]).map((t) => (
                <button key={t} type="button" className="btn-chip" onClick={() => addQuestion(t)} data-testid={`add-${t}`} disabled={draft.questions.length >= LIMITS.maxQuestions}>
                  <IconPlus /> {TYPE_LABELS[t]}
                </button>
              ))}
            </div>
          </div>
        )}
      </fieldset>

      <div className="editor-foot">
        {meta && (
          <>
            <Button variant="outline" small onClick={() => void exportQuiz()}>
              Export JSON
            </Button>
            <Button small disabled={dirty || draft.questions.length === 0} title={dirty ? 'Nejdřív ulož změny' : undefined} onClick={() => go({ name: 'newgame', quizId: meta.id })} testId="editor-start">
              Spustit hru
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

// --- Karta otázky -------------------------------------------------------------------

interface CardProps {
  q: QDraft;
  index: number;
  total: number;
  open: boolean;
  errorCount: number;
  err: (suffix: string) => string | undefined;
  defaults: { time: string; multiplier: string };
  readonly: boolean;
  onToggle: () => void;
  onChange: (p: Partial<QDraft> | ((q: QDraft) => QDraft)) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function QuestionCard({ q, index, total, open, errorCount, err, defaults, readonly, onToggle, onChange, onMove, onDuplicate, onDelete }: CardProps) {
  const { fail } = useCaptain();
  const fileRef = useRef<HTMLInputElement>(null);
  const isData = q.image.startsWith('data:');
  const time = q.timeLimitSec.trim() !== '' ? q.timeLimitSec : q.type === 'order' ? String(DEFAULT_GAME_CONFIG.orderDefaultTimeSec) : defaults.time;
  const mult = q.pointsMultiplier !== '' ? q.pointsMultiplier : defaults.multiplier;
  const bodyId = `q-body-${q.key}`;

  const setAnswer = (i: number, p: Partial<{ text: string; correct: boolean }>): void =>
    onChange((cur) => ({ ...cur, answers: cur.answers.map((a, k) => (k === i ? { ...a, ...p } : p.correct ? { ...a, correct: false } : a)) }));
  const removeAnswer = (i: number): void =>
    onChange((cur) => {
      const answers = cur.answers.filter((_, k) => k !== i);
      if (cur.type === 'choice' && !answers.some((a) => a.correct) && answers.length) answers[0] = { ...(answers[0] as { text: string }), correct: true };
      return { ...cur, answers };
    });

  const setItem = (i: number, text: string): void => onChange((cur) => ({ ...cur, items: cur.items.map((it, k) => (k === i ? { text } : it)) }));
  const moveItem = (i: number, dir: -1 | 1): void =>
    onChange((cur) => {
      const items = [...cur.items];
      const j = i + dir;
      if (j < 0 || j >= items.length) return cur;
      [items[i], items[j]] = [items[j] as { text: string }, items[i] as { text: string }];
      return { ...cur, items };
    });
  const removeItem = (i: number): void => onChange((cur) => ({ ...cur, items: cur.items.filter((_, k) => k !== i) }));

  const pickImage = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      onChange({ image: await imageToDataUrl(file) });
    } catch (ex) {
      fail(ex);
    }
  };

  const answersError = err('.answers');
  return (
    <li className={`qcard card ${open ? 'qcard--open' : ''} ${errorCount ? 'qcard--error' : ''}`} id={`q-${q.key}`} data-testid="question-card">
      <div className="qcard-head">
        <button type="button" className="qcard-toggle" onClick={onToggle} aria-expanded={open} aria-controls={bodyId}>
          <span className="qcard-num num">{index + 1}</span>
          <span className="qcard-main">
            <span className="qcard-text">{q.text.trim() || <em className="muted">Otázka bez textu</em>}</span>
            <span className="qcard-meta">
              <span className="chip">{TYPE_LABELS[q.type]}</span>
              <span className="num">{time || '–'} s</span>
              <span>×{mult}</span>
              {errorCount > 0 && <span className="chip chip--bad">{errorCount} {plural(errorCount, 'chyba', 'chyby', 'chyb')}</span>}
            </span>
          </span>
        </button>
        {!readonly && (
          <div className="qcard-tools">
            <button type="button" className="icon-btn" aria-label={`Posunout otázku ${index + 1} nahoru`} title="Nahoru" disabled={index === 0} onClick={() => onMove(-1)}>
              <IconUp />
            </button>
            <button type="button" className="icon-btn" aria-label={`Posunout otázku ${index + 1} dolů`} title="Dolů" disabled={index === total - 1} onClick={() => onMove(1)}>
              <IconDown />
            </button>
            <button type="button" className="icon-btn" aria-label={`Duplikovat otázku ${index + 1}`} title="Duplikovat" onClick={onDuplicate}>
              <IconCopy />
            </button>
            <button type="button" className="icon-btn icon-btn--danger" aria-label={`Smazat otázku ${index + 1}`} title="Smazat" onClick={onDelete}>
              <IconClose />
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="qcard-body" id={bodyId}>
          <div className="field">
            <span className="field-label">Typ otázky</span>
            <Segmented label="Typ otázky" value={q.type} onChange={(t) => onChange((cur) => changeType(cur, t))} options={(['choice', 'truefalse', 'order'] as QType[]).map((t) => ({ value: t, label: TYPE_LABELS[t] }))} />
          </div>

          <Field label="Text otázky" error={err('.text')} count={{ value: q.text.length, max: LIMITS.questionText }}>
            <textarea className="textarea" rows={2} value={q.text} maxLength={LIMITS.questionText} onChange={(ev) => onChange({ text: ev.target.value })} aria-invalid={err('.text') ? true : undefined} data-testid="q-text" />
          </Field>

          {q.type === 'truefalse' ? (
            <div className="field">
              <span className="field-label">Správná odpověď</span>
              <div className="tf-pick" role="radiogroup" aria-label="Správná odpověď">
                {[true, false].map((val) => (
                  <button key={String(val)} type="button" role="radio" aria-checked={q.tfCorrect === val} className={`tf-option ${q.tfCorrect === val ? 'is-on' : ''}`} style={{ '--c': answerColor(val ? 0 : 1) } as React.CSSProperties} onClick={() => onChange({ tfCorrect: val })}>
                    <AnswerIcon index={val ? 0 : 1} className="tf-icon" />
                    <span>{val ? 'Pravda' : 'Nepravda'}</span>
                    {q.tfCorrect === val && <span className="tf-ok">správně</span>}
                  </button>
                ))}
              </div>
            </div>
          ) : q.type === 'order' ? (
            <div className="field">
              <span className="field-label">
                Položky ve správném pořadí (hráči je uvidí zamíchané) <span className="muted">({q.items.length}/{LIMITS.maxOrderItems}, prázdné položky na konci se při uložení vynechají)</span>
              </span>
              <ol className="answer-edit order-edit">
                {q.items.map((it, i) => {
                  const ierr = err(`.items[${i}].text`);
                  return (
                    <li key={i} className="answer-row">
                      <span className="order-pos num" aria-hidden>
                        {i + 1}.
                      </span>
                      <div className="answer-field">
                        <input className="input" value={it.text} maxLength={LIMITS.orderItemText} onChange={(ev) => setItem(i, ev.target.value)} aria-label={`Položka ${i + 1}`} aria-invalid={ierr ? true : undefined} placeholder={`Položka ${i + 1}`} />
                        {ierr && (
                          <span className="field-error" role="alert">
                            {ierr}
                          </span>
                        )}
                      </div>
                      <button type="button" className="icon-btn" aria-label={`Posunout položku ${i + 1} nahoru`} title="Nahoru" disabled={i === 0} onClick={() => moveItem(i, -1)}>
                        <IconUp />
                      </button>
                      <button type="button" className="icon-btn" aria-label={`Posunout položku ${i + 1} dolů`} title="Dolů" disabled={i === q.items.length - 1} onClick={() => moveItem(i, 1)}>
                        <IconDown />
                      </button>
                      <button type="button" className="icon-btn" aria-label={`Odebrat položku ${i + 1}`} title="Odebrat položku" disabled={q.items.length <= LIMITS.minOrderItems} onClick={() => removeItem(i)}>
                        <IconClose />
                      </button>
                    </li>
                  );
                })}
              </ol>
              {err('.items') && (
                <span className="field-error" role="alert" aria-invalid="true" tabIndex={-1}>
                  {err('.items')}
                </span>
              )}
              <div>
                <button type="button" className="btn-chip" disabled={q.items.length >= LIMITS.maxOrderItems} onClick={() => onChange((cur) => ({ ...cur, items: [...cur.items, { text: '' }] }))}>
                  <IconPlus /> Přidat položku
                </button>
              </div>
              <div className="q-grid">
                <Field label="Popisek začátku (např. Nejstarší)" error={err('.orderLabels.first')} count={{ value: q.labelFirst.length, max: LIMITS.orderLabel }}>
                  <input className="input" value={q.labelFirst} maxLength={LIMITS.orderLabel} onChange={(ev) => onChange({ labelFirst: ev.target.value })} aria-invalid={err('.orderLabels.first') ? true : undefined} />
                </Field>
                <Field label="Popisek konce (např. Nejmladší)" error={err('.orderLabels.last')} count={{ value: q.labelLast.length, max: LIMITS.orderLabel }}>
                  <input className="input" value={q.labelLast} maxLength={LIMITS.orderLabel} onChange={(ev) => onChange({ labelLast: ev.target.value })} aria-invalid={err('.orderLabels.last') ? true : undefined} />
                </Field>
              </div>
            </div>
          ) : (
            <div className="field">
              <span className="field-label">
                Odpovědi (označ jednu správnou) <span className="muted">({q.answers.length}/{LIMITS.maxAnswers}, prázdné odpovědi na konci se při uložení vynechají)</span>
              </span>
              <ul className="answer-edit">
                {q.answers.map((a, i) => {
                  const aerr = err(`.answers[${i}].text`);
                  return (
                    <li key={i} className="answer-row" style={{ '--c': answerColor(i) } as React.CSSProperties}>
                      <span className="answer-sym">
                        <AnswerIcon index={i} />
                      </span>
                      <div className="answer-field">
                        <input className="input" value={a.text} maxLength={LIMITS.answerText} onChange={(ev) => setAnswer(i, { text: ev.target.value })} aria-label={`Odpověď ${i + 1}`} aria-invalid={aerr ? true : undefined} placeholder={`Odpověď ${i + 1}`} />
                        {a.text.length > 60 && <span className="counter num counter--inline">{a.text.length}/{LIMITS.answerText}</span>}
                        {aerr && (
                          <span className="field-error" role="alert">
                            {aerr}
                          </span>
                        )}
                      </div>
                      {q.type === 'choice' && (
                        <label className={`correct-pick ${a.correct ? 'is-on' : ''}`}>
                          <input type="radio" name={`correct-${q.key}`} checked={a.correct} onChange={() => setAnswer(i, { correct: true })} aria-label={`Odpověď ${i + 1} je správná`} />
                          <span>
                            <IconCheckMini on={a.correct} /> Správně
                          </span>
                        </label>
                      )}
                      <button type="button" className="icon-btn" aria-label={`Odebrat odpověď ${i + 1}`} title="Odebrat odpověď" disabled={q.answers.length <= LIMITS.minAnswers} onClick={() => removeAnswer(i)}>
                        <IconClose />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {answersError && (
                <span className="field-error" role="alert" aria-invalid="true" tabIndex={-1}>
                  {answersError}
                </span>
              )}
              <div>
                <button type="button" className="btn-chip" disabled={q.answers.length >= LIMITS.maxAnswers} onClick={() => onChange((cur) => ({ ...cur, answers: [...cur.answers, { text: '', correct: false }] }))}>
                  <IconPlus /> Přidat odpověď
                </button>
              </div>
            </div>
          )}

          <div className="q-grid">
            <Field label="Čas na odpověď (s)" error={err('.timeLimitSec')} hint={`prázdné = výchozí ${q.type === 'order' ? DEFAULT_GAME_CONFIG.orderDefaultTimeSec : defaults.time || LIMITS.defaultTimeLimitSec} s`}>
              <input className="input" type="number" inputMode="numeric" min={LIMITS.minTimeLimitSec} max={LIMITS.maxTimeLimitSec} value={q.timeLimitSec} placeholder={q.type === 'order' ? String(DEFAULT_GAME_CONFIG.orderDefaultTimeSec) : defaults.time} onChange={(ev) => onChange({ timeLimitSec: ev.target.value })} aria-invalid={err('.timeLimitSec') ? true : undefined} />
            </Field>
            <div className="field">
              <span className="field-label">Násobič bodů</span>
              <Segmented
                label="Násobič bodů"
                value={q.pointsMultiplier}
                onChange={(v) => onChange({ pointsMultiplier: v })}
                options={[{ value: '', label: `Výchozí ×${defaults.multiplier}` }, { value: '0', label: '×0' }, { value: '1', label: '×1' }, { value: '2', label: '×2' }]}
              />
            </div>
          </div>

          <Field label="Vysvětlení po vyhodnocení (nepovinné)" error={err('.explanation')} count={{ value: q.explanation.length, max: LIMITS.explanation }}>
            <textarea className="textarea" rows={2} value={q.explanation} maxLength={LIMITS.explanation} onChange={(ev) => onChange({ explanation: ev.target.value })} />
          </Field>

          <div className="field">
            <span className="field-label">Obrázek (nepovinný)</span>
            {isData ? (
              <div className="image-pick">
                <img src={q.image} alt="Náhled obrázku otázky" />
                <Button small variant="ghost" arrow={false} onClick={() => onChange({ image: '' })}>
                  Odebrat obrázek
                </Button>
              </div>
            ) : (
              <div className="image-pick">
                <input className="input" value={q.image} onChange={(ev) => onChange({ image: ev.target.value })} placeholder="https://… nebo /cesta/na/serveru.jpg" aria-label="Adresa obrázku" aria-invalid={err('.image') ? true : undefined} />
                <input ref={fileRef} type="file" accept="image/*" className="sr-only" aria-label="Nahrát obrázek" onChange={(ev) => void pickImage(ev.target.files?.[0])} />
                <Button small variant="outline" arrow={false} onClick={() => fileRef.current?.click()}>
                  <IconImage /> Nahrát
                </Button>
              </div>
            )}
            {err('.image') && (
              <span className="field-error" role="alert">
                {err('.image')}
              </span>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function IconCheckMini({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ opacity: on ? 1 : 0.35 }}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}
