// Simulovaní hráči běžící na serveru (kap. 7.5). Odpovídají přes stejnou logiku jako lidé (`game.submitAnswer`).
import { randomName, randomProfile } from '../shared/avatars.ts';
import { suggestName, nameKey } from '../shared/profile.ts';
import { answerTexts, correctIndexes } from '../shared/quiz.ts';
import { correctDisplayOrder } from '../shared/order.ts';
import type { Clock } from './engine/clock.ts';
import type { Game, GamePlayer } from './engine/game.ts';

export interface BotSettings {
  /** Pravděpodobnost správné odpovědi (0–1). */
  accuracy: number;
  reactionMinMs: number;
  reactionMaxMs: number;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = { accuracy: 0.7, reactionMinMs: 1500, reactionMaxMs: 12000 };

interface PlannedAnswer {
  playerId: string;
  /** Index odpovědi, u order otázky pořadí zobrazených položek. */
  answerIndex: number | number[];
  /** Doba od otevření otázky (ms), kdy bot klikne. */
  dueMs: number;
}

export class BotController {
  private readonly game: Game;
  private readonly clock: Clock;
  private readonly rng: () => number;
  private plan: PlannedAnswer[] = [];
  private timer: unknown = null;
  private active = false;
  /** Plánované hlasy o trestu (ms od začátku hlasování). */
  private votePlan: Array<{ playerId: string; vote: 'yes' | 'no'; dueMs: number }> = [];
  private voteTimer: unknown = null;
  /** Bot lídr vybírá kapitánský rozkaz. */
  private orderTimer: unknown = null;

  constructor(game: Game, clock: Clock, rng: () => number) {
    this.game = game;
    this.clock = clock;
    this.rng = rng;
  }

  /** Přidá `count` botů do hry. Vrací jejich hráčské záznamy. */
  add(count: number, settings: Partial<BotSettings> = {}): GamePlayer[] {
    const merged: BotSettings = { ...DEFAULT_BOT_SETTINGS, ...stripUndefined(settings) };
    if (merged.reactionMaxMs < merged.reactionMinMs) merged.reactionMaxMs = merged.reactionMinMs;
    const added: GamePlayer[] = [];
    for (let i = 0; i < count; i++) {
      const taken = new Set([...this.game.players.values()].map((p) => nameKey(p.name)));
      let name = randomName(this.rng);
      if (taken.has(nameKey(name))) name = suggestName(name, taken);
      const { emoji, color } = randomProfile(this.rng);
      added.push(this.game.addPlayer({ name, emoji, color }, { isBot: true, bot: { ...merged }, force: true }));
    }
    return added;
  }

  // --- hooky z enginu ---

  /** Otázka se otevřela: naplánuj odpovědi všech botů. */
  onAnsweringStarted(): void {
    this.stop();
    this.active = true;
    for (const p of this.game.players.values()) if (p.isBot) this.planFor(p);
    this.schedule();
  }

  /** Bot přibyl během hry — pokud se právě odpovídá, přidej ho do plánu. */
  onBotAdded(player: GamePlayer): void {
    if (this.active && this.game.status === 'answering') {
      this.planFor(player);
      if (!this.game.paused) this.schedule();
    }
  }

  onPause(): void {
    this.clearTimer();
    this.clearVoteTimer();
    this.stopOrder();
  }

  onResume(): void {
    if (this.active) this.schedule();
    this.scheduleVotes();
    if (this.game.status === 'scoreboard' && this.game.order?.phase === 'choosing') this.onOrderChoosing();
  }

  /** Otázka skončila (nebo hra): zruš zbylé odpovědi i hlasy. */
  stop(): void {
    this.active = false;
    this.plan = [];
    this.clearTimer();
    this.stopVotes();
  }

  /** Úvod otázky: boti s nábojem vystřelí s pravděpodobností `sabotageBotFireChance` (na výchozí cíl). */
  onQuestionIntro(): void {
    const cfg = this.game.config;
    if (!cfg.sabotageEnabled) return;
    for (const p of [...this.game.players.values()]) {
      if (!p.isBot || this.game.chargesOf(p.id) <= 0) continue;
      if (this.rng() >= cfg.sabotageBotFireChance) continue;
      try {
        this.game.fireSabotage(p.id);
      } catch {
        // není na koho pálit / cíl už zasažený — bot náboj nechá na příště
      }
    }
  }

  /** Lídr, který vybírá rozkaz, je bot: vybere náhodně za 1,5–3 s (ať plátno stihne ukázat, kdo vybírá). */
  onOrderChoosing(): void {
    this.stopOrder();
    const o = this.game.order;
    if (!o || o.phase !== 'choosing' || !o.chooserId) return;
    const chooser = this.game.players.get(o.chooserId);
    if (!chooser?.isBot) return;
    const choice = o.options[Math.floor(this.rng() * o.options.length)];
    const delay = 1500 + Math.round(this.rng() * 1500);
    this.orderTimer = this.clock.setTimeout(() => {
      this.orderTimer = null;
      if (!choice || this.game.paused) return;
      try {
        this.game.chooseOrder(chooser.id, choice);
      } catch {
        // výběr mezitím skončil (Enter, čas)
      }
    }, delay);
  }

  stopOrder(): void {
    if (this.orderTimer !== null) this.clock.clearTimeout(this.orderTimer);
    this.orderTimer = null;
  }

  /** Začalo hlasování o trestu: každý bot (kromě potrestaného) zahlasuje v průběhu odpočtu. */
  onPunishmentVoting(): void {
    this.stopVotes();
    const run = this.game.punishment;
    if (!run || run.phase !== 'voting') return;
    const windowMs = Math.max(0, this.game.config.punishmentVoteSec * 1000 * 0.8);
    for (const p of this.game.players.values()) {
      if (!p.isBot || p.id === run.playerId) continue;
      const s = p.bot ?? DEFAULT_BOT_SETTINGS;
      const max = Math.min(windowMs, s.reactionMaxMs);
      const min = Math.min(s.reactionMinMs, max);
      const vote = this.rng() < this.game.config.punishmentBotYesChance ? 'yes' : 'no';
      this.votePlan.push({ playerId: p.id, vote, dueMs: Math.round(min + this.rng() * (max - min)) });
    }
    this.votePlan.sort((a, b) => a.dueMs - b.dueMs);
    this.scheduleVotes();
  }

  stopVotes(): void {
    this.votePlan = [];
    this.clearVoteTimer();
  }

  private clearVoteTimer(): void {
    if (this.voteTimer !== null) this.clock.clearTimeout(this.voteTimer);
    this.voteTimer = null;
  }

  private scheduleVotes(): void {
    this.clearVoteTimer();
    if (this.game.paused || this.votePlan.length === 0) return;
    const startedAt = this.game.phaseStartedAt ?? this.clock.now();
    const next = this.votePlan[0] as { dueMs: number };
    const delay = Math.max(0, startedAt + next.dueMs - this.clock.now());
    this.voteTimer = this.clock.setTimeout(() => {
      this.voteTimer = null;
      this.fireVotes();
    }, delay);
  }

  private fireVotes(): void {
    if (this.game.paused || this.game.status !== 'punishment' || this.game.punishment?.phase !== 'voting') return;
    const elapsed = this.clock.now() - (this.game.phaseStartedAt ?? this.clock.now());
    while (this.votePlan.length > 0 && (this.votePlan[0] as { dueMs: number }).dueMs <= elapsed) {
      const next = this.votePlan.shift() as { playerId: string; vote: 'yes' | 'no' };
      try {
        this.game.votePunishment(next.playerId, next.vote);
      } catch {
        // hlasování mezitím skončilo nebo bot odešel
      }
      if (this.game.punishment?.phase !== 'voting') return;
    }
    this.scheduleVotes();
  }

  // --- interní ---

  private planFor(player: GamePlayer): void {
    const q = this.game.currentQuestion();
    if (!q || this.game.pending.has(player.id)) return;
    const s = player.bot ?? DEFAULT_BOT_SETTINGS;
    const limitMs = this.game.timeLimitMs(q);
    const count = answerTexts(q).length;
    const correct = correctIndexes(q);

    let answerIndex: number | number[];
    if (q.type === 'order') {
      answerIndex = this.orderGuess(this.game.orderDisplay(q), s.accuracy);
    } else if (correct.length === 0) {
      answerIndex = Math.floor(this.rng() * count);
    } else if (this.rng() < s.accuracy) {
      answerIndex = correct[Math.floor(this.rng() * correct.length)] as number;
    } else {
      const wrong = Array.from({ length: count }, (_, i) => i).filter((i) => !correct.includes(i));
      answerIndex = wrong.length > 0 ? (wrong[Math.floor(this.rng() * wrong.length)] as number) : (correct[0] as number);
    }
    const span = Math.max(0, s.reactionMaxMs - s.reactionMinMs);
    // Kapitánský rozkaz: mlha posune nejdřívější odpověď, kraken zkrátí limit.
    const window = this.game.answerWindowFor(player.id);
    const dueMs = Math.max(window.fromMs + 50, Math.round(s.reactionMinMs + this.rng() * span));
    // Reakce delší než limit = bot otázku nestihne, stejně jako reálný hráč.
    if (dueMs >= Math.min(limitMs, window.limitMs)) return;
    this.plan.push({ playerId: player.id, answerIndex, dueMs });
    this.plan.sort((a, b) => a.dueMs - b.dueMs);
  }

  /**
   * Order otázka: s pravděpodobností `accuracy` přesné pořadí, jinak částečně správné
   * (1–2 prohození ve správném pořadí), občas úplně náhodné. Vrací indexy zobrazených položek.
   */
  private orderGuess(display: readonly number[], accuracy: number): number[] {
    const n = display.length;
    const right = correctDisplayOrder(display);
    if (this.rng() < accuracy) return right;
    const out = [...right];
    if (this.rng() < 0.3) {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [out[i], out[j]] = [out[j] as number, out[i] as number];
      }
      return out;
    }
    const swaps = 1 + Math.floor(this.rng() * 2);
    for (let k = 0; k < swaps; k++) {
      const i = Math.floor(this.rng() * n);
      const j = (i + 1 + Math.floor(this.rng() * (n - 1))) % n;
      [out[i], out[j]] = [out[j] as number, out[i] as number];
    }
    return out;
  }

  private clearTimer(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    if (!this.active || this.game.paused || this.plan.length === 0) return;
    const startedAt = this.game.phaseStartedAt ?? this.clock.now();
    const next = this.plan[0] as PlannedAnswer;
    const delay = Math.max(0, startedAt + next.dueMs - this.clock.now());
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.fire();
    }, delay);
  }

  private fire(): void {
    if (!this.active || this.game.paused || this.game.status !== 'answering') return;
    const startedAt = this.game.phaseStartedAt ?? this.clock.now();
    const elapsed = this.clock.now() - startedAt;
    while (this.plan.length > 0 && (this.plan[0] as PlannedAnswer).dueMs <= elapsed) {
      const next = this.plan.shift() as PlannedAnswer;
      try {
        this.game.submitAnswer(next.playerId, next.answerIndex, this.game.questionIndex);
      } catch {
        // hráč mezitím odešel nebo otázka skončila — boti se tím nezabývají
      }
      if (!this.active) return; // submitAnswer mohl otázku uzavřít (stop())
    }
    this.schedule();
  }
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
