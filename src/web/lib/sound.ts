// Zvuky plátna: hotové samply z assets/audio (rozhodnutí č. 89, generuje je `npm run audio:generate`)
// a záložní syntéza přes Web Audio API (rozhodnutí č. 7), když sampl chybí nebo se nenačetl.
// Všechno je součást buildu, nic se nestahuje z internetu.
import { KEYS, load, save } from './storage.ts';
import type { CalloutId } from './callouts.ts';
import type { VoiceId } from './voices.ts';

type Ctx = AudioContext;

export type MusicTrack = 'lobby' | 'tension' | 'finale' | 'regata' | 'punishment';

/** Soubory z assets/audio zabalené Vitem do buildu (id = název souboru bez přípony). */
const SAMPLE_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob('../../../assets/audio/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>).map(
    ([path, url]) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.mp3$/, ''), url],
  ),
);

/** Hlasitost jednotlivých samplů vůči sobě (soubory jsou normalizované, tohle je jemné doladění). */
const SAMPLE_GAIN: Record<string, number> = {
  tick: 0.45,
  tick_urgent: 0.55,
  join: 0.8,
  reaction: 0.6,
  bell_reveal: 0.7,
  correct: 0.6,
  whoosh: 0.55,
  drumroll: 0.7,
  fanfare: 0.8,
  strike: 0.8,
  start_horn: 0.7,
  cannon: 0.85,
  fog_horn: 0.7,
  ink: 0.8,
  dun_dun: 0.85,
  vote_blip: 0.5,
  cheer: 0.8,
  boo: 0.8,
  sad_trombone: 0.75,
  final_tick: 0.7,
  me_correct: 0.5,
  me_wrong: 0.5,
  leader_fanfare: 0.75,
  ship_bell: 0.7,
  coins: 0.8,
};
/** Hlas hlasatele (soubory `voice_*`) je nejhlasitější vrstva. */
const VOICE_GAIN = 1;
/** Hudba se při hlášce ztiší na tento podíl. */
const DUCK_LEVEL = 0.3;
/** Pauza mezi dvěma hláškami za sebou (ms). */
const CALLOUT_GAP_MS = 350;
const CALLOUT_QUEUE_MAX = 3;

/** Hudba hraje výrazně tišeji než efekty. */
const MUSIC_GAIN: Record<MusicTrack, number> = { lobby: 0.16, tension: 0.14, finale: 0.2, regata: 0.18, punishment: 0.16 };
const MUSIC_FADE_SEC = 1.4;
const MASTER_GAIN = 0.5;

/** Efekt místo hlasu pro hlášky, ke kterým zatím není nahrávka hlasatele. */
const CALLOUT_FALLBACK: Partial<Record<CalloutId, (s: Synth) => void>> = {
  cannon_ready: (s) => {
    s.coins();
    window.setTimeout(() => s.strike(), 260);
  },
};

class Synth {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  /** Sběrnice hudby (kvůli ztlumení při hlášce hlasatele). */
  private musicBus: GainNode | null = null;
  private calloutQueue: (CalloutId | VoiceId)[] = [];
  private calloutBusy = false;
  /** Jemné zvuky na mobilu hráče: výchozí vypnuto (v jedné místnosti by vznikla kakofonie), zapíná se `?zvuk=1`. */
  playerSounds = false;
  muted: boolean = load<boolean>(KEYS.muted) ?? false;
  private listeners = new Set<() => void>();
  private buffers = new Map<string, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private music_: { track: MusicTrack; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private wantedMusic: MusicTrack | null = null;

  private ensure(): Ctx | null {
    if (this.ctx) return this.ctx;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_GAIN;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.connect(this.master);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  /** Prohlížeč pustí zvuk až po interakci uživatele — volat z kliknutí / klávesy. */
  unlock(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          this.notify();
          this.applyMusic();
        })
        .catch(() => {});
    }
    this.preload();
    this.notify();
  }

  /** Stáhne a dekóduje všechny samply (jednou, po odemknutí zvuku). */
  preload(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    this.loading ??= Promise.all(
      Object.entries(SAMPLE_URLS).map(async ([id, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          this.buffers.set(id, await ctx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          // Sampl se nenačetl: zahraje se záložní syntéza.
        }
      }),
    ).then(() => this.applyMusic());
    return this.loading;
  }

  /** Zahraje náhodnou variantu samplu (`name`, nebo `name_1`, `name_2`…). Vrací false, když žádný není. */
  private sample(name: string, opts: { gain?: number; offset?: number } = {}): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== 'running') return false;
    if (!this.hasVariants(name)) return false;
    if (this.muted) return true;
    return this.play(name, opts) !== null;
  }

  private hasVariants(name: string): boolean {
    const re = new RegExp(`^${name}(_\\d+)?$`);
    for (const k of this.buffers.keys()) if (re.test(k)) return true;
    return false;
  }

  /** Spustí náhodnou variantu a vrátí zdroj (kvůli `onended`) nebo null. */
  private play(name: string, opts: { gain?: number; offset?: number } = {}): AudioBufferSourceNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    const re = new RegExp(`^${name}(_\\d+)?$`);
    const variants = [...this.buffers.keys()].filter((k) => re.test(k));
    if (variants.length === 0) return null;
    const buf = this.buffers.get(variants[Math.floor(Math.random() * variants.length)]!)!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = (opts.gain ?? 1) * (name.startsWith('voice_') ? VOICE_GAIN : (SAMPLE_GAIN[name] ?? 0.7));
    src.connect(g).connect(this.master);
    src.start(0, Math.min(opts.offset ?? 0, Math.max(0, buf.duration - 0.05)));
    return src;
  }

  /**
   * Hláška hlasatele (společná smlouva `CalloutId` z lib/callouts.ts). Hlášky se řadí do fronty (max 3),
   * nepřekrývají se, mezi nimi je krátká pauza a hudba se po dobu hlášky ztiší (ducking).
   */
  callout(id: CalloutId | VoiceId): void {
    if (this.muted || !this.ready) return;
    if (this.calloutQueue.length >= CALLOUT_QUEUE_MAX || this.calloutQueue.includes(id)) return;
    this.calloutQueue.push(id);
    this.pumpCallouts();
  }

  /** Hláška hlasatele z lib/voices.ts (stejná fronta a ducking jako `callout`). */
  voice(id: VoiceId): void {
    this.callout(id);
  }

  private pumpCallouts(): void {
    if (this.calloutBusy) return;
    const id = this.calloutQueue.shift();
    if (!id) return;
    const src = this.play(`voice_${id}`);
    if (!src) {
      // Hláška bez nahrávky (nové CalloutId, samply se zatím negenerovaly): zazní aspoň efekt, pak další hláška.
      CALLOUT_FALLBACK[id as CalloutId]?.(this);
      this.pumpCallouts();
      return;
    }
    this.calloutBusy = true;
    this.duck(true);
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      window.setTimeout(() => {
        this.calloutBusy = false;
        if (this.calloutQueue.length === 0) this.duck(false);
        this.pumpCallouts();
      }, CALLOUT_GAP_MS);
    };
    src.onended = finish;
    window.setTimeout(finish, (src.buffer?.duration ?? 6) * 1000 + 800); // pojistka, kdyby onended nepřišlo
  }

  private duck(on: boolean): void {
    if (!this.ctx || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(t);
    this.musicBus.gain.setValueAtTime(this.musicBus.gain.value, t);
    this.musicBus.gain.linearRampToValueAtTime(on ? DUCK_LEVEL : 1, t + (on ? 0.15 : 0.6));
  }

  /** Hudba na pozadí se smyčkou a crossfadem; `null` ji uklidí. Hraje se až po odemknutí zvuku. */
  music(track: MusicTrack | null): void {
    this.wantedMusic = track;
    this.applyMusic();
  }

  private applyMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const want = this.wantedMusic;
    const cur = this.music_;
    if (cur && cur.track === want) return;
    const buf = want ? this.buffers.get(`music_${want}`) : undefined;
    if (want && !buf) return; // ještě se načítá, applyMusic se zavolá po načtení
    const t = ctx.currentTime;
    if (cur) {
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + MUSIC_FADE_SEC);
      cur.src.stop(t + MUSIC_FADE_SEC + 0.05);
      this.music_ = null;
    }
    if (want && buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(MUSIC_GAIN[want], t + MUSIC_FADE_SEC);
      src.connect(gain).connect(this.musicBus ?? this.master);
      src.start(t);
      this.music_ = { track: want, src, gain };
    }
  }

  get ready(): boolean {
    return this.ctx?.state === 'running';
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    save(KEYS.muted, muted);
    if (muted) this.calloutQueue = [];
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.02);
    this.notify();
  }

  toggleMute(): void {
    this.setMuted(!this.muted);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  private tone(freq: number, start: number, duration: number, opts: { type?: OscillatorType; gain?: number; endFreq?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, start);
    if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(opts.endFreq, start + duration);
    const peak = opts.gain ?? 0.3;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(g).connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  /** Tik odpočtu; `urgent` = vyšší a ostřejší (posledních pár vteřin). */
  tick(urgent = false, remainingMs?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (urgent && remainingMs !== undefined && remainingMs <= 3000 && this.sample('final_tick')) return; // posledních 3 s: napínavější tep
    if (this.sample(urgent ? 'tick_urgent' : 'tick')) return;
    const t = ctx.currentTime;
    this.tone(urgent ? 1560 : 1180, t, 0.05, { type: 'square', gain: urgent ? 0.09 : 0.05 });
  }

  /** Gong konce času: hluboký tón s alikvotami. */
  gong(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('bell_reveal')) return;
    const t = ctx.currentTime;
    for (const [f, g] of [
      [110, 0.35],
      [220, 0.18],
      [331, 0.12],
      [523, 0.05],
    ] as const) {
      this.tone(f, t, 2.4, { gain: g, endFreq: f * 0.98 });
    }
  }

  /** Fanfára vítěze. */
  fanfare(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('fanfare')) return;
    const t = ctx.currentTime;
    const notes: Array<[number, number, number]> = [
      [523.25, 0, 0.16],
      [659.25, 0.16, 0.16],
      [783.99, 0.32, 0.16],
      [1046.5, 0.48, 0.7],
    ];
    for (const [f, at, d] of notes) {
      this.tone(f, t + at, d + 0.1, { type: 'triangle', gain: 0.22 });
      this.tone(f / 2, t + at, d + 0.1, { type: 'sawtooth', gain: 0.05 });
    }
  }

  /** Napínavé víření před odhalením místa. */
  drumroll(seconds = 1.4): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // Sampl vrcholí cinknutím na konci, takže se pustí od místa, odkud do konce zbývá `seconds`.
    const full = this.buffers.get('drumroll')?.duration ?? 0;
    if (this.sample('drumroll', { offset: Math.max(0, full - seconds) })) return;
    const t = ctx.currentTime;
    for (let i = 0; i < seconds * 18; i++) this.tone(140 + (i % 2) * 8, t + i / 18, 0.06, { type: 'triangle', gain: 0.04 + (i / (seconds * 18)) * 0.08 });
  }

  /** Krátké „blup“ (příchod hráče, reakce). */
  pop(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('join')) return;
    this.tone(520, ctx.currentTime, 0.12, { endFreq: 900, gain: 0.12 });
  }

  /** Ding správné odpovědi. */
  ding(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('correct')) return;
    const t = ctx.currentTime;
    this.tone(880, t, 0.5, { type: 'triangle', gain: 0.18 });
    this.tone(1318.5, t + 0.08, 0.6, { type: 'triangle', gain: 0.14 });
  }

  /** Šumění vlny při přeskupení regaty. */
  whoosh(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('whoosh')) return;
    this.tone(300, ctx.currentTime, 0.6, { type: 'sine', endFreq: 120, gain: 0.08 });
  }

  /** Reakce hráče (létající emoji). */
  reaction(): void {
    if (this.sample('reaction')) return;
    this.pop();
  }

  /** Bowlingová série (Strike, Double, Turkey…): kuželky a „arrr“. */
  strike(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('strike')) return;
    this.ding();
  }

  /** Lodní roh při startu hry („Vyplout!“). */
  horn(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sample('start_horn')) return;
    this.tone(98, ctx.currentTime, 1.6, { type: 'sawtooth', gain: 0.12, endFreq: 92 });
  }

  // --- Sabotáž, trest, verdikty a další efekty ---------------------------------

  /** Výstřel z děla a šplouchnutí (sabotáž zasáhla loď). */
  cannon(): void {
    if (this.sample('cannon')) return;
    this.tone(90, this.ctx?.currentTime ?? 0, 0.5, { type: 'sawtooth', gain: 0.2, endFreq: 40 });
  }

  /** Mlhový roh (sabotáž „mlha“). */
  fogHorn(): void {
    if (this.sample('fog_horn')) return;
    this.tone(82, this.ctx?.currentTime ?? 0, 1.8, { type: 'sawtooth', gain: 0.1, endFreq: 78 });
  }

  /** Chobotnice stříká inkoust („blbl“). */
  ink(): void {
    if (this.sample('ink')) return;
    this.pop();
  }

  /** Dramatické „dun dun duuun“ (nástup trestu, pozor, něco přijde). */
  dunDun(): void {
    const ctx = this.ctx;
    if (!ctx || this.sample('dun_dun')) return;
    const t = ctx.currentTime;
    this.tone(196, t, 0.4, { type: 'sawtooth', gain: 0.12 });
    this.tone(185, t + 0.5, 0.4, { type: 'sawtooth', gain: 0.12 });
    this.tone(147, t + 1, 1.4, { type: 'sawtooth', gain: 0.14 });
  }

  /** Pípnutí při hlasování o trestu. */
  voteBlip(): void {
    if (this.sample('vote_blip')) return;
    this.tone(1000, this.ctx?.currentTime ?? 0, 0.08, { gain: 0.08 });
  }

  /** Jásot (verdikt „splněno“). */
  cheer(): void {
    if (this.sample('cheer')) return;
    this.fanfare();
  }

  /** „Buuu“ (verdikt „nesplněno“). */
  boo(): void {
    const ctx = this.ctx;
    if (!ctx || this.sample('boo')) return;
    this.tone(180, ctx.currentTime, 1.2, { type: 'sawtooth', gain: 0.08, endFreq: 110 });
  }

  /** Smutný trombon (všichni špatně, trest nesplněn). */
  sadTrombone(): void {
    const ctx = this.ctx;
    if (!ctx || this.sample('sad_trombone')) return;
    const t = ctx.currentTime;
    [233, 220, 208, 196].forEach((f, i) => this.tone(f, t + i * 0.45, i === 3 ? 1.2 : 0.4, { type: 'sawtooth', gain: 0.1 }));
  }

  /** Cinkání mincí (rozhazování bodů v regatě). */
  coins(): void {
    const ctx = this.ctx;
    if (!ctx || this.sample('coins')) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 6; i++) this.tone(2400 + (i % 3) * 300, t + i * 0.07, 0.15, { gain: 0.05 });
  }

  /** Fanfárka nového lídra. */
  leaderFanfare(): void {
    if (this.sample('leader_fanfare')) return;
    this.fanfare();
  }

  /** Lodní zvon (start otázky). */
  shipBell(): void {
    if (this.sample('ship_bell')) return;
    this.gong();
  }

  /** Napínavý tep posledních 3 sekund odpočtu (místo běžného tiku). */
  countdownFinal(): void {
    if (this.sample('final_tick')) return;
    this.tick(true);
  }

  /** Jemný zvuk výsledku na mobilu hráče; hraje jen když si ho hráč zapnul (`?zvuk=1`). */
  playerResult(correct: boolean): void {
    if (!this.playerSounds) return;
    if (!this.ready) return;
    this.sample(correct ? 'me_correct' : 'me_wrong');
  }

  /** Zapne/vypne zvuky na mobilu hráče (uloží se). Na mobilu je potřeba první dotyk pro odemknutí zvuku. */
  setPlayerSounds(on: boolean): void {
    this.playerSounds = on;
    save(KEYS.playerSound, on);
    if (on) this.armUnlockOnTouch();
  }

  private armUnlockOnTouch(): void {
    const once = (): void => {
      window.removeEventListener('pointerdown', once);
      this.unlock();
    };
    window.addEventListener('pointerdown', once);
  }

  /** Přečte volbu hráče z `?zvuk=1|0` a z uložení. */
  initPlayerSounds(): void {
    try {
      const q = new URLSearchParams(window.location.search).get('zvuk');
      if (q === '1' || q === '0') this.setPlayerSounds(q === '1');
      else if (load<boolean>(KEYS.playerSound)) this.setPlayerSounds(true);
    } catch {
      // bez window / storage: zůstane vypnuto
    }
  }
}

export const sound = new Synth();
