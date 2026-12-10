// Cloudflare tunel: spustí a hlídá proces `cloudflared` (restart s backoffem, ukončení se serverem).
// - quick: `cloudflared tunnel --url http://127.0.0.1:PORT` → veřejná adresa *.trycloudflare.com z výstupu procesu.
// - named: `cloudflared tunnel run` s tokenem v env TUNNEL_TOKEN (ne v argumentech → není vidět v `ps`).
// Token nikdy nejde do logu ani do stavu (`status()`); řádky výstupu cloudflared se navíc maskují.
import { spawn as nodeSpawn } from 'node:child_process';
import type { TunnelMode } from './serverConfig.ts';

export type TunnelState = 'off' | 'starting' | 'connected' | 'restarting' | 'unavailable' | 'stopped';

export interface TunnelStatus {
  mode: TunnelMode;
  state: TunnelState;
  /** Veřejná adresa tunelu (quick: z výstupu cloudflared; named: PUBLIC_URL). */
  url: string | null;
  /** Počet navázaných spojení na okraj Cloudflare (cloudflared jich drží až 4). */
  connections: number;
  restarts: number;
  /** Poslední chyba/hláška pro člověka (česky). */
  message: string | null;
  since: number | null;
  pid: number | null;
}

/** Minimum toho, co z child procesu potřebujeme (v testech ho nahradí falešný proces). */
export interface TunnelProcess {
  pid?: number | undefined;
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  on(event: 'error', listener: (err: NodeJS.ErrnoException) => void): this;
}

export type SpawnFn = (command: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => TunnelProcess;

export interface TunnelOptions {
  mode: TunnelMode;
  port: number;
  token?: string | undefined;
  /** PUBLIC_URL (pro named tunel). */
  publicUrl?: string | undefined;
  binary?: string;
  spawn?: SpawnFn;
  log?: (level: 'info' | 'warn' | 'error' | 'debug', message: string) => void;
  /** Změna veřejné adresy (quick tunel dostane po každém restartu novou). */
  onUrl?: (url: string | null) => void;
  /** Backoff: první čekání a strop (ms). */
  backoffMs?: number;
  maxBackoffMs?: number;
  /** Jak dlouho musí tunel běžet, aby se backoff vynuloval (ms). */
  stableMs?: number;
  /** Kolik ms čekat po SIGTERM, než přijde SIGKILL. */
  killTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const CONNECTED = /Registered tunnel connection|Connection [0-9a-f-]+ registered/i;
const DISCONNECTED = /(Unregistered tunnel connection|Lost connection with the edge|Connection terminated)/i;

/** Vytáhne veřejnou adresu quick tunelu z řádku výstupu cloudflared, nebo null. */
export function parseQuickTunnelUrl(line: string): string | null {
  const m = QUICK_URL.exec(line);
  // api.trycloudflare.com je endpoint pro založení tunelu, ne adresa tunelu.
  if (!m || /^https:\/\/api\.trycloudflare\.com/i.test(m[0])) return null;
  return m[0].toLowerCase();
}

export const INSTALL_HELP = [
  'cloudflared není nainstalovaný (nebo není v PATH). Hra běží dál jen v místní síti.',
  'Instalace: macOS `brew install cloudflared` · Debian/Ubuntu `sudo apt install cloudflared` (repo pkg.cloudflare.com)',
  '· Windows `winget install --id Cloudflare.cloudflared` · nebo Docker: `docker compose --profile tunnel up` (viz README).',
  'Cestu k binárce jde zadat v CLOUDFLARED_BIN. Tunel vypneš TUNNEL=off.',
].join('\n  ');

export class CloudflareTunnel {
  private readonly opts: Required<Pick<TunnelOptions, 'backoffMs' | 'maxBackoffMs' | 'stableMs' | 'killTimeoutMs' | 'binary'>> & TunnelOptions;
  private child: TunnelProcess | null = null;
  private stopping = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private stableTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private readonly st: TunnelStatus;

  constructor(opts: TunnelOptions) {
    this.opts = { backoffMs: 1_000, maxBackoffMs: 60_000, stableMs: 60_000, killTimeoutMs: 5_000, binary: 'cloudflared', ...opts };
    this.st = {
      mode: opts.mode,
      state: opts.mode === 'off' ? 'off' : 'stopped',
      url: opts.mode === 'named' ? (opts.publicUrl ?? null) : null,
      connections: 0,
      restarts: 0,
      message: opts.mode === 'off' ? 'Tunel je vypnutý (TUNNEL=off), hra běží jen v místní síti.' : null,
      since: null,
      pid: null,
    };
  }

  status(): TunnelStatus {
    return { ...this.st };
  }

  /** Veřejná adresa, kterou má používat QR kód (jen když tunel opravdu běží). */
  activeUrl(): string | null {
    return this.st.state === 'connected' || this.st.state === 'starting' || this.st.state === 'restarting' ? this.st.url : null;
  }

  start(): void {
    if (this.opts.mode === 'off' || this.child) return;
    this.stopping = false;
    this.launch();
  }

  /** Vrátí promise, která se nesplní dřív než se objeví veřejná adresa (quick) / první spojení, nebo po timeoutu. */
  waitReady(timeoutMs: number): Promise<TunnelStatus> {
    return new Promise((resolveReady) => {
      const done = (): void => {
        clearInterval(timer);
        clearTimeout(timeout);
        resolveReady(this.status());
      };
      const ready = (): boolean => (this.st.mode === 'quick' ? this.st.url !== null : this.st.connections > 0) || this.st.state === 'unavailable' || this.st.state === 'off';
      if (ready()) return done();
      const timer = setInterval(() => ready() && done(), 100);
      const timeout = setTimeout(done, timeoutMs);
    });
  }

  private log(level: 'info' | 'warn' | 'error' | 'debug', message: string): void {
    this.opts.log?.(level, this.mask(message));
  }

  private mask(text: string): string {
    const token = this.opts.token;
    let out = token ? text.split(token).join('***') : text;
    // Tokeny tunelů jsou base64 JSON (eyJ…); kdyby je cloudflared někde vypsal, nepustíme je dál.
    out = out.replace(/eyJ[A-Za-z0-9_-]{20,}={0,2}/g, '***');
    return out;
  }

  private setUrl(url: string | null): void {
    if (this.st.url === url) return;
    this.st.url = url;
    this.opts.onUrl?.(url);
  }

  private launch(): void {
    const { mode, port, binary } = this.opts;
    const args =
      mode === 'quick'
        ? ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]
        : ['tunnel', '--no-autoupdate', 'run'];
    const env: NodeJS.ProcessEnv = { ...(this.opts.env ?? process.env) };
    delete env.TUNNEL_TOKEN;
    delete env.CLOUDFLARE_TUNNEL_TOKEN;
    if (mode === 'named' && this.opts.token) env.TUNNEL_TOKEN = this.opts.token;
    if (mode === 'quick') this.setUrl(null);

    this.st.state = this.st.restarts > 0 ? 'restarting' : 'starting';
    this.st.connections = 0;
    this.st.since = Date.now();
    const spawnFn: SpawnFn = this.opts.spawn ?? ((cmd, a, o) => nodeSpawn(cmd, a, { env: o.env, stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as TunnelProcess);

    let child: TunnelProcess;
    try {
      child = spawnFn(binary, args, { env });
    } catch (err) {
      this.onSpawnError(err as NodeJS.ErrnoException);
      return;
    }
    this.child = child;
    this.st.pid = child.pid ?? null;
    this.log('info', `Spouštím Cloudflare tunel (${mode})…`);

    const onLine = (line: string): void => {
      if (!line.trim()) return;
      this.log('debug', `cloudflared: ${line.trim()}`);
      if (mode === 'quick') {
        const url = parseQuickTunnelUrl(line);
        if (url) {
          this.setUrl(url);
          this.log('info', `Veřejná adresa tunelu: ${url}`);
        }
      }
      if (CONNECTED.test(line)) {
        this.st.connections = Math.min(this.st.connections + 1, 8);
        if (this.st.state !== 'connected') {
          this.st.state = 'connected';
          this.st.message = null;
          this.log('info', 'Tunel je připojený k Cloudflare.');
        }
        this.armStableTimer();
      } else if (DISCONNECTED.test(line)) {
        this.st.connections = Math.max(this.st.connections - 1, 0);
      } else if (/\b(ERR|error)\b/.test(line) && !/Cannot determine default configuration path/i.test(line)) {
        this.st.message = this.mask(line.replace(/^\S+\s+ERR\s+/, '').trim()).slice(0, 300);
      }
    };
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      let buf = '';
      stream.on('data', (chunk: Buffer | string) => {
        buf += chunk.toString();
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          onLine(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
        if (buf.length > 8192) buf = buf.slice(-4096);
      });
    }

    child.on('error', (err) => {
      if (this.child !== child) return;
      this.child = null;
      this.onSpawnError(err);
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.st.pid = null;
      this.st.connections = 0;
      this.clearStableTimer();
      // Adresa quick tunelu zanikla s procesem (další start dostane novou).
      if (this.opts.mode === 'quick') this.setUrl(null);
      if (this.stopping) {
        this.st.state = 'stopped';
        return;
      }
      const delay = Math.min(this.opts.backoffMs * 2 ** this.attempt, this.opts.maxBackoffMs);
      this.attempt++;
      this.st.restarts++;
      this.st.state = 'restarting';
      this.st.message = `cloudflared skončil (${signal ?? `kód ${code}`}), další pokus za ${Math.round(delay / 1000)} s.`;
      this.log('warn', this.st.message);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (!this.stopping) this.launch();
      }, delay);
      this.restartTimer.unref?.();
    });
  }

  private onSpawnError(err: NodeJS.ErrnoException): void {
    this.st.pid = null;
    this.st.connections = 0;
    if (this.opts.mode === 'quick') this.setUrl(null);
    if (err.code === 'ENOENT') {
      this.st.state = 'unavailable';
      this.st.message = 'cloudflared není nainstalovaný — hra běží jen v místní síti.';
      this.log('warn', INSTALL_HELP);
      return;
    }
    this.st.state = 'unavailable';
    this.st.message = `cloudflared nejde spustit: ${err.message}`;
    this.log('error', this.st.message);
  }

  private armStableTimer(): void {
    if (this.stableTimer) return;
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      this.attempt = 0;
    }, this.opts.stableMs);
    this.stableTimer.unref?.();
  }

  private clearStableTimer(): void {
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  /** Ukončí cloudflared (SIGTERM, po timeoutu SIGKILL). Další restart už neproběhne. */
  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.clearStableTimer();
    const child = this.child;
    if (!child) {
      if (this.st.state !== 'off' && this.st.state !== 'unavailable') this.st.state = 'stopped';
      return;
    }
    await new Promise<void>((done) => {
      const kill = setTimeout(() => {
        child.kill('SIGKILL');
        done();
      }, this.opts.killTimeoutMs);
      child.on('exit', () => {
        clearTimeout(kill);
        done();
      });
      child.kill('SIGTERM');
    });
    this.child = null;
    this.st.state = 'stopped';
    this.st.pid = null;
    this.st.connections = 0;
  }

  /** Synchronní nouzové zabití (process.on('exit')). */
  killNow(): void {
    this.stopping = true;
    this.child?.kill('SIGKILL');
  }
}
