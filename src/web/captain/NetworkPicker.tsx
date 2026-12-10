// Výběr adresy pro QR kód: LAN rozhraní z GET /info, přepis přes PUT /system/public-url.
import { useState } from 'react';
import { Button } from '../components/brand.tsx';
import { Chip, useCaptain } from './ui.tsx';

export interface LanAddress {
  name: string;
  address: string;
  private: boolean;
  url: string;
}

export interface TunnelStatus {
  mode: 'quick' | 'named' | 'off';
  state: 'off' | 'starting' | 'connected' | 'restarting' | 'unavailable' | 'stopped';
  url: string | null;
  connections: number;
  restarts: number;
  message: string | null;
}

export interface SystemInfo {
  version: string;
  port: number;
  publicUrl: string;
  publicUrlSource: 'admin' | 'tunnel' | 'env' | 'auto';
  addresses: LanAddress[];
  tunnel?: TunnelStatus;
}

const SOURCE_LABEL: Record<SystemInfo['publicUrlSource'], string> = { admin: 'zvolil jsi ručně', tunnel: 'Cloudflare tunel', env: 'z PUBLIC_URL', auto: 'automaticky' };

const TUNNEL_STATE: Record<TunnelStatus['state'], { label: string; tone: 'ok' | 'warn' | 'info' }> = {
  off: { label: 'vypnutý', tone: 'info' },
  starting: { label: 'startuje', tone: 'info' },
  connected: { label: 'připojený', tone: 'ok' },
  restarting: { label: 'obnovuje se', tone: 'warn' },
  unavailable: { label: 'nedostupný', tone: 'warn' },
  stopped: { label: 'zastavený', tone: 'warn' },
};

/** Stav Cloudflare tunelu (GET /system/tunnel je i v GET /info): veřejná adresa pro hráče mimo síť. */
function TunnelLine({ tunnel }: { tunnel: TunnelStatus }) {
  if (tunnel.mode === 'off') {
    return <p className="muted tunnel-line">Veřejný tunel je vypnutý — připojí se jen hráči ve stejné síti (zapneš ho TUNNEL=quick).</p>;
  }
  const st = TUNNEL_STATE[tunnel.state];
  return (
    <p className="muted tunnel-line">
      Veřejný tunel ({tunnel.mode === 'quick' ? 'rychlý, trycloudflare.com' : 'vlastní doména'}): <Chip tone={st.tone}>{st.label}</Chip>
      {tunnel.url && (
        <>
          {' '}
          <strong className="url">{tunnel.url}</strong>
        </>
      )}
      {tunnel.message && tunnel.state !== 'connected' && <span className="tunnel-msg"> {tunnel.message}</span>}
    </p>
  );
}

export function NetworkPicker({ info, onChange }: { info: SystemInfo; onChange: (info: SystemInfo) => void }) {
  const { call, fail, toast } = useCaptain();
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);

  const put = async (body: { address?: string; url?: string }): Promise<void> => {
    setBusy(true);
    try {
      const next = await call<SystemInfo>('/system/public-url', { method: 'PUT', body });
      onChange(next);
      toast(`QR kód teď vede na ${next.publicUrl}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="network">
      {info.tunnel && <TunnelLine tunnel={info.tunnel} />}
      <p className="muted">
        QR kód vede na <strong className="url">{info.publicUrl}</strong> <Chip>{SOURCE_LABEL[info.publicUrlSource]}</Chip>
      </p>
      {info.addresses.length === 0 ? (
        <p className="error-text">Server nenašel žádnou síťovou adresu. Připoj se k Wi-Fi, nebo zadej adresu ručně.</p>
      ) : (
        <ul className="addr-list" role="radiogroup" aria-label="Síťové rozhraní pro QR kód">
          {info.addresses.map((a, i) => {
            const selected = info.publicUrl === a.url;
            return (
              <li key={`${a.name}-${a.address}`}>
                <button type="button" role="radio" aria-checked={selected} className={`addr ${selected ? 'is-on' : ''}`} disabled={busy} onClick={() => void put({ address: a.address })}>
                  <span className="addr-main">
                    <strong className="num">{a.address}</strong>
                    <span className="muted">{a.name}</span>
                  </span>
                  <span className="addr-tags">
                    {i === 0 && <Chip tone="ok">doporučeno</Chip>}
                    {!a.private && <Chip tone="warn">veřejná?</Chip>}
                    {selected && <Chip tone="info">vybráno</Chip>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="custom-url"
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim()) void put({ url: custom.trim() });
        }}
      >
        <label className="field">
          <span>Jiná adresa (třeba doména)</span>
          <input className="input" type="url" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="http://192.168.1.20:3000" />
        </label>
        <Button small variant="outline" type="submit" disabled={!custom.trim() || busy}>
          Použít
        </Button>
      </form>
      {info.publicUrlSource === 'admin' && (
        <Button small variant="ghost" disabled={busy} onClick={() => void put({})}>
          Vrátit automatický výběr
        </Button>
      )}
    </div>
  );
}
