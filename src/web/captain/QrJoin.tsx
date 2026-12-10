// QR kód pro vstup hráčů: sdílený blok pro Přehled i lobby (data z GET /games/:id/join-info a GET /info).
import { useCallback, useEffect, useState } from 'react';
import type { JoinInfo } from '../../shared/types.ts';
import { Button } from '../components/brand.tsx';
import type { SystemInfo } from './NetworkPicker.tsx';
import { copyText, useCaptain } from './ui.tsx';

export function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** Načte join-info hry; `refresh` přenačte po změně adresy. */
export function useJoinInfo(gameId: string): { join: JoinInfo | null; refresh: () => void } {
  const { call } = useCaptain();
  const [join, setJoin] = useState<JoinInfo | null>(null);
  const refresh = useCallback(() => {
    call<JoinInfo>(`/games/${gameId}/join-info`).then(setJoin).catch(() => setJoin(null));
  }, [call, gameId]);
  useEffect(refresh, [refresh]);
  return { join, refresh };
}

/** Načte /info (LAN adresy) jednou. */
export function useSystemInfo(): [SystemInfo | null, (i: SystemInfo) => void] {
  const { call } = useCaptain();
  const [info, setInfo] = useState<SystemInfo | null>(null);
  useEffect(() => {
    call<SystemInfo>('/info').then(setInfo).catch(() => undefined);
  }, [call]);
  return [info, setInfo];
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const isLocal = (h: string): boolean => h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';

/** Upozornění: Kapitán běží na localhostu, ale QR vede na LAN adresu (nebo naopak vede na localhost). */
export function LanNotice({ join, info }: { join: JoinInfo | null; info: SystemInfo | null }) {
  if (!join || !info) return null;
  const qrHost = hostOf(join.url);
  if (isLocal(qrHost)) {
    return (
      <p className="qr-notice qr-notice--warn" role="status">
        QR kód vede na <strong>{qrHost}</strong>, to z mobilu nepůjde. Vyber v řízení hry, v části „Změnit adresu pro QR kód“, adresu své sítě.
      </p>
    );
  }
  if (isLocal(window.location.hostname) && info.addresses.length > 0) {
    return (
      <p className="qr-notice" role="status">
        Kapitán běží na <strong>localhost</strong>, ale QR kód vede na LAN adresu <strong className="num">{qrHost}</strong>, aby se mobily dostaly dovnitř. Když se
        po skenování nic nenačte, vyber jinou adresu (síťové rozhraní) v řízení hry, v části „Změnit adresu pro QR kód“.
      </p>
    );
  }
  return null;
}

/** Tmavý panel s QR na bílém podkladu (quiet zone) a velkým kódem hry. */
export function QrBlock({ join, size, onEnlarge, testId }: { join: JoinInfo | null; size: number; onEnlarge?: () => void; testId?: string }) {
  const { toast } = useCaptain();
  const copy = (text: string, what: string): void => {
    void copyText(text).then((ok) => toast(ok ? `${what} je ve schránce.` : 'Kopírování se nepovedlo.', ok ? 'ok' : 'error'));
  };
  const style = { '--qr': `${size}px` } as React.CSSProperties;
  return (
    <div className="qr-block" style={style} data-testid={testId}>
      <div className="qr-frame">
        {join ? <img className="qr-img" src={join.qrPng} alt={`QR kód pro připojení, odkaz ${join.url}`} /> : <div className="qr-skeleton" aria-busy="true" />}
      </div>
      {join && (
        <>
          <span className="qr-code num" aria-label={`Kód hry ${join.code}`}>
            {formatCode(join.code)}
          </span>
          <a className="url qr-url" href={join.url} target="_blank" rel="noreferrer">
            {join.url}
          </a>
          <div className="row-actions">
            {onEnlarge && (
              <Button small variant="outline" arrow={false} onClick={onEnlarge} testId="qr-enlarge">
                Zvětšit QR
              </Button>
            )}
            <Button small variant="ghost" arrow={false} onClick={() => copy(join.url, 'Odkaz')}>
              Zkopírovat odkaz
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** QR přes celou obrazovku (Esc nebo klik zavře). */
export function QrFullscreen({ join, onClose }: { join: JoinInfo; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="qr-full" role="dialog" aria-modal="true" aria-label="QR kód přes celou obrazovku" data-testid="qr-full" onClick={onClose}>
      <button type="button" className="qr-full-close btn btn--outline btn--small" onClick={onClose} autoFocus>
        <span>Zavřít</span>
      </button>
      <div className="qr-full-frame">
        <img src={join.qrPng} alt={`QR kód pro připojení, odkaz ${join.url}`} />
      </div>
      <span className="qr-code qr-code--xl num">{formatCode(join.code)}</span>
      <span className="url qr-full-url">{join.url}</span>
    </div>
  );
}
