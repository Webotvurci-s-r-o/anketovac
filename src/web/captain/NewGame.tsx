// Nová hra z kvízu: autopilot a jeho časy, vypnutí streaku/underdogu, přepis konstant, výběr adresy pro QR.
import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_GAME_CONFIG, GAME_PRESETS, PRESET_KEYS, matchPreset, mergeConfig, presetConfig } from '../../shared/config.ts';
import { GAME_PRESET_IDS, GameConfigSchema } from '../../shared/schemas.ts';
import type { GameConfig, GamePresetId, StreakTier } from '../../shared/schemas.ts';
import { BASIC_MECHANICS, EXTRA_MECHANICS } from './mechanicList.ts';
import type { AdminGameState, Quiz } from '../../shared/types.ts';
import { Button } from '../components/brand.tsx';
import { plural } from '../lib/game.ts';
import type { View } from './CaptainApp.tsx';
import { IconBack, IconClose, IconPlus } from './icons.tsx';
import { NetworkPicker } from './NetworkPicker.tsx';
import type { SystemInfo } from './NetworkPicker.tsx';
import { Field, Segmented, Switch, useCaptain } from './ui.tsx';

function NumInput({ label, value, onChange, min, max, step = 1, hint, suffix }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number; hint?: string; suffix?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const n = Number(text);
  const bad = text.trim() === '' || !Number.isFinite(n) || n < min || n > max;
  return (
    <Field label={label} error={bad ? `Zadej číslo od ${min} do ${max}.` : undefined} hint={hint}>
      <span className="num-wrap">
        <input
          className="input"
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={text}
          aria-invalid={bad ? true : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== '' && Number.isFinite(v)) onChange(v);
          }}
        />
        {suffix && <span className="suffix">{suffix}</span>}
      </span>
    </Field>
  );
}

export function NewGame({ quizId, go }: { quizId: string; go: (v: View) => void }) {
  const { call, fail, toast } = useCaptain();
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cfg, setCfg] = useState<GameConfig>(DEFAULT_GAME_CONFIG);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([call<Quiz>(`/quizzes/${quizId}`), call<SystemInfo>('/info')])
      .then(([q, i]) => {
        if (!alive) return;
        setQuiz(q);
        setInfo(i);
        setCfg(mergeConfig(q.config));
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'Něco se pokazilo.'));
    return () => {
      alive = false;
    };
  }, [quizId, call]);

  const base = useMemo(() => mergeConfig(quiz?.config), [quiz]);
  const parsed = GameConfigSchema.safeParse(cfg);
  const set = <K extends keyof GameConfig>(key: K, value: GameConfig[K]): void => setCfg((c) => ({ ...c, [key]: value }));
  // Předvolba = jen přepínače mechanik; když sedí přesně na jednu, pošle se jako `preset`, zbytek jako `config`.
  const preset = matchPreset(cfg);
  const applyPreset = (id: GamePresetId): void => setCfg((c) => ({ ...c, ...GAME_PRESETS[id].config }));
  const extrasOn = EXTRA_MECHANICS.some((m) => cfg[m.key]) || cfg.teamMode !== 'solo';

  const diff = useMemo(() => {
    const ref = mergeConfig(quiz?.config, presetConfig(preset));
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(cfg) as Array<keyof GameConfig>) {
      if (JSON.stringify(cfg[key]) !== JSON.stringify(ref[key])) out[key] = cfg[key];
    }
    return out;
  }, [cfg, quiz, preset]);
  const changedCount = Object.keys(diff).filter(
    (k) => k !== 'autopilot' && k !== 'streakEnabled' && k !== 'underdogEnabled' && !['revealSec', 'scoreboardSec', 'introSec'].includes(k) && !(PRESET_KEYS as string[]).includes(k),
  ).length;

  const announceTier = cfg.streakTiers.find((t) => t.streak >= cfg.streakAnnounceFrom) ?? cfg.streakTiers[cfg.streakTiers.length - 1];
  const streakLabel = announceTier
    ? `Série správných odpovědí v řadě (od ${announceTier.streak}. v řadě ${announceTier.name}, bonus +${announceTier.bonus})`
    : 'Série správných odpovědí v řadě';

  const setTier = (i: number, p: Partial<StreakTier>): void => set('streakTiers', cfg.streakTiers.map((t, k) => (k === i ? { ...t, ...p } : t)));

  const create = async (): Promise<void> => {
    setBusy(true);
    try {
      const game = await call<AdminGameState>('/games', { method: 'POST', body: { quizId, ...(preset ? { preset } : {}), ...(Object.keys(diff).length ? { config: diff } : {}) } });
      toast(`Hra ${game.code} je založená. Pozvi posádku.`);
      go({ name: 'game', gameId: game.id });
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };

  if (error)
    return (
      <div className="cap-pad">
        <p className="error-text">{error}</p>
        <Button variant="outline" onClick={() => go({ name: 'home' })}>
          Zpět na přehled
        </Button>
      </div>
    );
  if (!quiz || !info) return <p className="muted cap-pad">Načítám…</p>;

  return (
    <main className="newgame">
      <div className="editor-bar">
        <button type="button" className="back-btn" onClick={() => go({ name: 'home' })}>
          <IconBack /> <span>Kvízy</span>
        </button>
        <h1 className="editor-title">Nová hra</h1>
      </div>

      <section className="card newgame-quiz">
        <p className="muted tiny">Kvíz</p>
        <h2>{quiz.title}</h2>
        <p className="muted">{quiz.questions.length} {plural(quiz.questions.length, 'otázka', 'otázky', 'otázek')}, hra poběží přesně podle pořadí v kvízu.</p>
      </section>

      <section className="card form-grid" aria-labelledby="ng-mode" data-testid="newgame-mechanics">
        <h2 id="ng-mode" className="cap-h3">
          Styl hry
        </h2>
        <div data-testid="preset-picker">
          <Segmented<GamePresetId | ''>
            label="Předvolba"
            value={preset ?? ''}
            onChange={(v) => v && applyPreset(v)}
            options={GAME_PRESET_IDS.map((id) => ({ value: id, label: GAME_PRESETS[id].label }))}
          />
        </div>
        <p className="muted tiny" data-testid="preset-desc">
          {preset ? GAME_PRESETS[preset].description : 'Vlastní výběr mechanik.'}
        </p>
        <h3 className="cap-h4">Základ</h3>
        {BASIC_MECHANICS.map((m) => (
          <Switch key={m.key} checked={cfg[m.key]} onChange={(v) => set(m.key, v)} label={m.label} hint={m.hint} />
        ))}
        <details className="advanced" open={extrasOn} data-testid="newgame-extra">
          <summary>Zábava navíc {extrasOn && <span className="chip chip--info">zapnuto</span>}</summary>
          <div className="form-grid">
            <Switch checked={cfg.teamMode !== 'solo'} onChange={(v) => set('teamMode', v ? 'vote' : 'solo')} label="Posádky ⚓" hint="Hráči v lobby hlasují, jestli hrát v týmech." />
            {EXTRA_MECHANICS.map((m) => (
              <Switch key={m.key} checked={cfg[m.key]} onChange={(v) => set(m.key, v)} label={m.label} hint={m.hint} disabled={m.key === 'powerupsEnabled' && !cfg.sabotageEnabled} />
            ))}
          </div>
        </details>
      </section>

      <section className="card form-grid" aria-labelledby="ng-flow">
        <h2 id="ng-flow" className="cap-h3">
          Průběh hry
        </h2>
        <Switch checked={cfg.autopilot} onChange={(v) => set('autopilot', v)} label="Autopilot" hint="Vyhodnocení a pořadí se samy přepnou dál. Bez něj čeká hra na tvoje „Další“." />
        {cfg.autopilot && (
          <div className="grid-2">
            <NumInput label="Vyhodnocení trvá" value={cfg.revealSec} onChange={(n) => set('revealSec', n)} min={0} max={300} suffix="s" />
            <NumInput label="Pořadí trvá" value={cfg.scoreboardSec} onChange={(n) => set('scoreboardSec', n)} min={0} max={300} suffix="s" />
          </div>
        )}
        <NumInput label="Úvod otázky (než naskočí odpovědi)" value={cfg.introSec} onChange={(n) => set('introSec', n)} min={0} max={60} suffix="s" />
      </section>

      <section className="card form-grid" aria-labelledby="ng-score">
        <h2 id="ng-score" className="cap-h3">
          Bodování
        </h2>
        <Switch checked={cfg.streakEnabled} onChange={(v) => set('streakEnabled', v)} label={streakLabel} hint="Strike, Double, Turkey… Bonus za správné odpovědi bez přerušení." />
        <Switch checked={cfg.underdogEnabled} onChange={(v) => set('underdogEnabled', v)} label="Pomoc slabším (underdog): hráči na chvostu dostanou za správnou odpověď násobek" hint="Hráč se na plátně i v mobilu označí jako underdog (outsider)." />
        <details className="advanced">
          <summary>
            Pokročilé konstanty {changedCount > 0 && <span className="chip chip--info">{changedCount} změněno</span>}
          </summary>
          <div className="grid-2">
            <NumInput label="Body za okamžitou odpověď" value={cfg.basePoints} onChange={(n) => set('basePoints', n)} min={1} max={100000} />
            <NumInput label="Penalizace za pomalost (0–1)" value={cfg.speedPenalty} onChange={(n) => set('speedPenalty', n)} min={0} max={1} step={0.05} hint="0,5 = v poslední vteřině půlka bodů" />
            <NumInput label="Underdog (pomoc slabším): poslední místo ×" value={cfg.underdogLastMultiplier} onChange={(n) => set('underdogLastMultiplier', n)} min={1} max={10} step={0.1} />
            <NumInput label="Underdog: spodní čtvrtina ×" value={cfg.underdogBottomMultiplier} onChange={(n) => set('underdogBottomMultiplier', n)} min={1} max={10} step={0.1} />
            <NumInput label="Velikost spodní části (0–1)" value={cfg.underdogBottomFraction} onChange={(n) => set('underdogBottomFraction', n)} min={0} max={1} step={0.05} />
            <NumInput label="Underdog platí od otázky" value={cfg.underdogFromQuestion} onChange={(n) => set('underdogFromQuestion', n)} min={1} max={1000} />
            <NumInput label="Underdog od počtu hráčů" value={cfg.underdogMinPlayers} onChange={(n) => set('underdogMinPlayers', n)} min={2} max={1000} />
            <NumInput label="Série se vyhlašuje od" value={cfg.streakAnnounceFrom} onChange={(n) => set('streakAnnounceFrom', n)} min={1} max={100} />
            <NumInput label="Nejvíc hráčů ve hře" value={cfg.maxPlayers} onChange={(n) => set('maxPlayers', n)} min={1} max={1000} />
          </div>
          <div className="field">
            <span className="field-label">Tabulka sérií</span>
            <ul className="tiers">
              {cfg.streakTiers.map((t, i) => (
                <li key={i} className="tier-row">
                  <input className="input" type="number" min={1} max={100} value={t.streak} aria-label={`Série ${i + 1}: od kolika správných`} onChange={(e) => setTier(i, { streak: Number(e.target.value) })} />
                  <input className="input" value={t.name} maxLength={40} aria-label={`Série ${i + 1}: název`} onChange={(e) => setTier(i, { name: e.target.value })} />
                  <input className="input" type="number" min={0} max={100000} step={50} value={t.bonus} aria-label={`Série ${i + 1}: bonus`} onChange={(e) => setTier(i, { bonus: Number(e.target.value) })} />
                  <button type="button" className="icon-btn" aria-label={`Odebrat sérii ${t.name}`} disabled={cfg.streakTiers.length <= 1} onClick={() => set('streakTiers', cfg.streakTiers.filter((_, k) => k !== i))}>
                    <IconClose />
                  </button>
                </li>
              ))}
            </ul>
            <p className="field-hint">Sloupce: od kolika správných v řadě, název, bonus k bodům (nenásobí se).</p>
            <div className="row-actions">
              <button type="button" className="btn-chip" disabled={cfg.streakTiers.length >= 20} onClick={() => set('streakTiers', [...cfg.streakTiers, { streak: Math.max(...cfg.streakTiers.map((t) => t.streak)) + 1, name: 'Nová série', bonus: 0 }])}>
                <IconPlus /> Přidat stupeň
              </button>
              <button type="button" className="btn-chip" onClick={() => setCfg(base)}>
                Vrátit výchozí hodnoty
              </button>
            </div>
          </div>
        </details>
      </section>

      <section className="card form-grid" aria-labelledby="ng-net">
        <h2 id="ng-net" className="cap-h3">
          Připojení posádky
        </h2>
        <NetworkPicker info={info} onChange={setInfo} />
        <p className="muted tiny">Volba platí pro celý server a pamatuje si ji i příští hra.</p>
      </section>

      {!parsed.success && (
        <p className="field-error" role="alert">
          Některé hodnoty nejsou v pořádku: {parsed.error.issues[0]?.path.join('.')} — {parsed.error.issues[0]?.message}
        </p>
      )}
      <div className="sticky-actions">
        <Button onClick={() => void create()} disabled={busy || !parsed.success} testId="create-game" block>
          Založit hru
        </Button>
      </div>
    </main>
  );
}
