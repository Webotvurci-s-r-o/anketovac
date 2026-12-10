// Drobné sdílené prvky obrazovky Kapitána: dialog, potvrzení, toasty, pole formuláře, hook pro načítání.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, ApiError, errorMessage } from '../lib/api.ts';
import type { RequestOptions } from '../lib/api.ts';
import { Button } from '../components/brand.tsx';

// --- Kontext ---------------------------------------------------------------

export type ToastKind = 'ok' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface CaptainCtx {
  token: string;
  call: <T>(path: string, opts?: Omit<RequestOptions, 'token'>) => Promise<T>;
  toast: (text: string, kind?: ToastKind) => void;
  /** Ukáže chybu z API jako toast (401 → odhlášení). */
  fail: (err: unknown) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  logout: () => void;
}

const Ctx = createContext<CaptainCtx | null>(null);

export function useCaptain(): CaptainCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('CaptainProvider chybí');
  return v;
}

export function CaptainProvider({ token, onLogout, children }: { token: string; onLogout: () => void; children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const seq = useRef(0);

  const toast = useCallback((text: string, kind: ToastKind = 'ok') => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);

  const call = useCallback(
    async <T,>(path: string, opts: Omit<RequestOptions, 'token'> = {}): Promise<T> => {
      try {
        return await api<T>(path, { ...opts, token });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) onLogout();
        throw err;
      }
    },
    [token, onLogout],
  );

  const fail = useCallback(
    (err: unknown) => {
      if ((err as Error)?.name === 'AbortError') return;
      toast(errorMessage(err), 'error');
    },
    [toast],
  );

  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ ...opts, resolve })), []);

  const value = useMemo<CaptainCtx>(() => ({ token, call, toast, fail, confirm, logout: onLogout }), [token, call, toast, fail, confirm, onLogout]);

  const answer = (v: boolean): void => {
    confirmState?.resolve(v);
    setConfirmState(null);
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
      <Dialog open={confirmState !== null} onClose={() => answer(false)} title={confirmState?.title ?? ''} small>
        {confirmState?.body && <div className="dialog-body">{confirmState.body}</div>}
        <div className="dialog-actions">
          <Button variant="ghost" arrow={false} onClick={() => answer(false)}>
            {confirmState?.cancelLabel ?? 'Zrušit'}
          </Button>
          <Button variant={confirmState?.danger ? 'danger' : 'primary'} onClick={() => answer(true)} testId="confirm-ok">
            {confirmState?.confirmLabel ?? 'Potvrdit'}
          </Button>
        </div>
      </Dialog>
    </Ctx.Provider>
  );
}

// --- Dialog (nativní <dialog>: focus trap, Esc, backdrop) -------------------------

export function Dialog({ open, onClose, title, children, small, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; small?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dialog ${small ? 'dialog--small' : ''} ${wide ? 'dialog--wide' : ''}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="dialog-inner">
          <div className="dialog-head">
            <h2>{title}</h2>
            <button type="button" className="icon-btn" aria-label="Zavřít" onClick={onClose}>
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

// --- Formulářové pole -----------------------------------------------------------

export function Field({ label, error, hint, children, count, className }: { label: ReactNode; error?: string | undefined; hint?: ReactNode; children: ReactNode; count?: { value: number; max: number }; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span className="field-head">
        <span>{label}</span>
        {count && (
          <span className={`counter num ${count.value >= count.max ? 'counter--max' : ''}`} aria-live="off">
            {count.value}/{count.max}
          </span>
        )}
      </span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`switch ${disabled ? 'switch--disabled' : ''}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden>
        <span className="switch-thumb" />
      </span>
      <span className="switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

/** Přepínač několika možností (radio skupina vzhledem jako segmenty). */
export function Segmented<T extends string | number>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }>; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'is-on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// --- Načítání dat -------------------------------------------------------------------

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    loaderRef
      .current()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}

export function Chip({ children, tone }: { children: ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'info' }) {
  return <span className={`chip ${tone ? `chip--${tone}` : ''}`}>{children}</span>;
}

export function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  }
  // HTTP na LAN: Clipboard API není k dispozici, záloha přes textarea.
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return Promise.resolve(ok);
}
