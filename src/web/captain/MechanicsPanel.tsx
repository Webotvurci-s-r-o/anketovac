// Kapitán: přepínače mechanik (Základ / Zábava navíc), trest pro posledního, sabotáže, posádky, rozkazy, kolo a zvraty.
// Všechno přes REST: /games/:id/punishment/*, /games/:id/features, /games/:id/teams, /games/:id/sabotage/grant…
// Bloky vypnutých mechanik se neukazují (kromě právě běžící mezihry).
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { BASIC_MECHANICS, EXTRA_MECHANICS } from './mechanicList.ts';
import type { MechanicItem } from './mechanicList.ts';
import { ORDER_DEFS, POWERUP_DEFS } from '../../shared/crew.ts';
import type { OrderType } from '../../shared/schemas.ts';
import type { AdminGameState, PendingDecree } from '../../shared/types.ts';
import { Avatar } from '../components/avatar.tsx';
import { Button } from '../components/brand.tsx';
import { Chip, useCaptain } from './ui.tsx';
import './mechanics.css';

const EFFECT_CS = { fog: 'mlha', shuffle: 'zamíchání', ink: 'inkoust' } as const;

export function MechanicsPanel({ state }: { state: AdminGameState }) {
  const { call, fail, toast } = useCaptain();
  const [busy, setBusy] = useState(false);
  const [grantTo, setGrantTo] = useState('');

  const post = async (path: string, body?: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<boolean> => {
    setBusy(true);
    try {
      await call(`/games/${state.id}${path}`, { method, ...(body !== undefined ? { body } : {}) });
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const [decree, setDecree] = useState<PendingDecree | null>(null);
  const loadDecree = useCallback(async (): Promise<void> => {
    try {
      const r = await call<{ pending: PendingDecree | null }>('/king-decree');
      setDecree(r.pending);
    } catch {
      setDecree(null);
    }
  }, [call]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void loadDecree(), [state.status, state.king?.decree]);

  const clearDecree = async (): Promise<void> => {
    try {
      await call('/king-decree', { method: 'DELETE' });
      setDecree(null);
      toast('Výnos zahozen.');
    } catch (e) {
      fail(e);
    }
  };

  const [grantPu, setGrantPu] = useState('');
  const t = state.teams;
  const editableTeams = state.status === 'lobby' || state.status === 'rules';
  const o = state.captainOrder;
  const lastQuestion = state.questionIndex >= state.questionCount - 1;
  const secLeft = o?.endsAt ? Math.max(0, Math.ceil((o.endsAt - state.serverNow) / 1000)) : null;
  const orderTitle = (ty: OrderType): string => `${ORDER_DEFS[ty].icon} ${ORDER_DEFS[ty].title}`;

  const p = state.punishment;
  const charged = state.players.filter((pl) => pl.sabotageCharges > 0);
  const shots = state.sabotageShots;
  const canStartManual = state.config.punishmentEnabled && state.status === 'scoreboard' && !state.paused && !state.punishmentDue;
  const extrasOn = EXTRA_MECHANICS.some((m) => state.config[m.key]) || t.mode !== 'solo';
  const toggle = (m: MechanicItem, disabled = false): ReactNode => (
    <label key={m.key} className="mech-cap-toggle" title={m.hint}>
      <input type="checkbox" checked={state.config[m.key]} disabled={busy || disabled} onChange={(e) => void post('/features', { [m.key]: e.target.checked }, 'PATCH')} data-testid={m.testId} />
      {m.label}
    </label>
  );

  return (
    <section className="card mech-cap" aria-label="Mechaniky hry" data-testid="mechanics-panel">
      <div className="mech-cap-group">
        <h3 className="mech-cap-h">Základ</h3>
        <div className="chips-row">
          {BASIC_MECHANICS.map((m) => toggle(m))}
        </div>
      </div>
      <details className="mech-cap-group mech-cap-extra" open={extrasOn} data-testid="mechanics-extra">
        <summary className="mech-cap-h">Zábava navíc{extrasOn ? ' · zapnuto' : ''}</summary>
        <div className="chips-row">
          <label className="mech-cap-toggle">
            <input
              type="checkbox"
              checked={t.mode !== 'solo'}
              disabled={busy || !editableTeams}
              onChange={(e) => void post('/teams', { mode: e.target.checked ? 'vote' : 'solo' })}
              data-testid="toggle-teams"
            />
            Posádky ⚓
          </label>
          {EXTRA_MECHANICS.map((m) => toggle(m, m.key === 'powerupsEnabled' && !state.config.sabotageEnabled))}
        </div>
      </details>

      {state.status === 'scoreboard' && (state.config.casinoEnabled || state.config.twistsEnabled || state.casino || state.twist) && (
        <div className="mech-cap-block" data-testid="captain-dynamics">
          <h3>Kolo štěstí a zvraty 🎡🌩️</h3>
          {state.casino && (
            <p className="muted">
              Kolo: {state.casino.player.emoji} {state.casino.player.name} — {state.casino.phase === 'result' ? state.casino.text : 'čeká na roztočení'}
            </p>
          )}
          {state.twist?.phase === 'announce' && (
            <p className="muted">
              Zvrat: {state.twist.icon} {state.twist.title} (otázka {state.twist.forQuestionIndex + 1})
            </p>
          )}
          <div className="mech-cap-actions">
            {state.casino?.phase === 'waiting' ? (
              <Button small variant="outline" arrow={false} disabled={busy || state.paused} onClick={() => void post('/casino/admin-spin', {})} testId="casino-admin-spin">
                Roztočit za hráče
              </Button>
            ) : !state.config.casinoEnabled ? null : (
              <Button small variant="outline" arrow={false} disabled={busy || state.paused || lastQuestion} onClick={() => void post('/casino/start', {})} testId="casino-start">
                Kolo štěstí teď
              </Button>
            )}
            {state.casino && (
              <Button small variant="outline" arrow={false} disabled={busy} onClick={() => void post('/casino/cancel')} testId="casino-cancel">
                Schovat kolo
              </Button>
            )}
            {state.config.twistsEnabled && (
              <Button small variant="outline" arrow={false} disabled={busy || state.paused || state.questionIndex + 2 >= state.questionCount} onClick={() => void post('/twist', {})} testId="twist-trigger">
                Zvrat teď
              </Button>
            )}
            {state.twist && (
              <Button small variant="outline" arrow={false} disabled={busy} onClick={() => void post('/twist/cancel')} testId="twist-cancel">
                Zrušit zvrat
              </Button>
            )}
          </div>
        </div>
      )}

      {(t.mode !== 'solo' || t.resolved === 'teams') && (
        <div className="mech-cap-block" data-testid="captain-teams">
          <h3>Posádky ⚓</h3>
          <div className="mech-cap-actions">
            <select
              value={t.mode}
              disabled={busy || !editableTeams}
              onChange={(e) => void post('/teams', { mode: e.target.value })}
              aria-label="Režim posádek"
              data-testid="teams-mode"
            >
              <option value="vote">Hlasování</option>
              <option value="teams">Posádky</option>
              <option value="solo">Každý sám</option>
            </select>
            <select
              value={String(state.config.teamCount)}
              disabled={busy || !editableTeams}
              onChange={(e) => void post('/teams', { teamCount: Number(e.target.value) })}
              aria-label="Počet posádek"
              data-testid="teams-count"
            >
              <option value="0">Auto</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
            </select>
            {state.status === 'rules' && t.resolved === 'teams' && (
              <Button small variant="outline" arrow={false} disabled={busy} onClick={() => void post('/teams', { reshuffle: true })} testId="teams-reshuffle">
                Znovu rozdělit
              </Button>
            )}
            {!editableTeams && <span className="muted">Po pravidlech už nejde měnit.</span>}
          </div>
          {state.status === 'lobby' && t.mode === 'vote' && (
            <p data-testid="teams-vote">
              ⚓ {t.vote.teams} : {t.vote.solo} 🦜 (hlasovalo {t.vote.teams + t.vote.solo} z {t.vote.voters})
            </p>
          )}
          {t.note && <p className="muted">{t.note}</p>}
          {t.resolved === 'teams' && t.standings.length > 0 && (
            <ul className="mech-cap-crews">
              {t.standings.map((s) => (
                <li key={s.id} className="mech-cap-crew" style={{ ['--crew' as string]: s.color }} data-testid="captain-crew">
                  <strong>
                    {s.emoji} {s.name}
                  </strong>
                  <span className="num">⌀ {s.points} b.</span>
                  <small>{s.members.map((m) => m.name).join(', ')}</small>
                </li>
              ))}
            </ul>
          )}
          {t.resolved === 'solo' && <p className="muted">Hraje se každý sám.</p>}
        </div>
      )}

      {(o || (state.status === 'scoreboard' && state.config.ordersEnabled && !lastQuestion)) && (
        <div className="mech-cap-block" data-testid="captain-order">
          <h3>Kapitánský rozkaz 👑</h3>
          {o?.phase === 'choosing' && (
            <>
              <p>
                Vybírá <strong>{o.chooser.name}</strong>
                {secLeft !== null && <> · zbývá {secLeft} s</>}
              </p>
              <div className="mech-cap-actions">
                {o.options.map((ty) => (
                  <Button key={ty} small variant="outline" arrow={false} disabled={busy} onClick={() => void post('/orders/choose', { order: ty })} testId={`order-choose-${ty}`}>
                    {orderTitle(ty)}
                  </Button>
                ))}
                <Button small variant="outline" arrow={false} disabled={busy} onClick={() => void post('/orders/choose', {})} testId="order-random">
                  Vylosovat 🎲
                </Button>
                <Button small variant="danger" arrow={false} disabled={busy} onClick={() => void post('/orders/cancel')} testId="order-cancel">
                  Zrušit
                </Button>
              </div>
            </>
          )}
          {o?.phase === 'chosen' && o.choice && (
            <div className="mech-cap-actions">
              <span>
                Na otázku {o.forQuestionIndex + 1} platí: <strong>{orderTitle(o.choice)}</strong> ({o.chooser.name}
                {o.source === 'king' ? ', výnos Krále moří' : ''})
              </span>
              <Button small variant="danger" arrow={false} disabled={busy} onClick={() => void post('/orders/cancel')} testId="order-cancel">
                Zrušit
              </Button>
            </div>
          )}
          {!o && (
            <div className="mech-cap-actions">
              <Button small variant="outline" arrow={false} disabled={busy || state.paused || state.casino?.phase === 'waiting'} onClick={() => void post('/orders/offer')} testId="order-offer">
                Nabídnout rozkaz lídrovi
              </Button>
            </div>
          )}
        </div>
      )}

      {(state.king || decree) && (
        <div className="mech-cap-block" data-testid="captain-king">
          {state.king && (
            <p>
              👑 Král moří: <strong>{state.king.emoji} {state.king.name}</strong> — výnos: {state.king.decree ? orderTitle(state.king.decree) : 'čeká na výběr'}
            </p>
          )}
          {decree && (
            <div className="mech-cap-decree" data-testid="pending-decree">
              <span>
                📜 Pro příští hru: {orderTitle(decree.decree)} ({decree.emoji} {decree.kingName})
              </span>
              <Button small variant="outline" arrow={false} onClick={() => void clearDecree()} testId="decree-clear">
                Zahodit výnos
              </Button>
            </div>
          )}
        </div>
      )}

      {p && (
        <div className="mech-cap-pun" data-testid="captain-punishment">
          <div className="mech-cap-who">
            <Avatar emoji={p.player.emoji} color={p.player.color} size={36} />
            <strong>{p.player.name}</strong>
            <Chip tone={p.phase !== 'result' ? 'info'
 : p.passed ? 'ok' : 'bad'}>
              {p.phase === 'reading' ? 'čte se úkol' : p.phase === 'voting' ? `hlasuje se: ✅ ${p.yes} · ❌ ${p.no} z ${p.voterCount}` : p.passed ? `splnil, +${p.bonus} b.` : 'nesplnil'}
            </Chip>
          </div>
          <p className="mech-cap-task">{p.task}</p>
          <div className="mech-cap-actions">
            {p.phase === 'reading' && (
              <Button small variant="outline" arrow={false} disabled={busy || state.paused} onClick={() => void post('/punishment/start-vote')} testId="punishment-start-vote">
                Hlasovat hned
              </Button>
            )}
            {p.phase !== 'result' && (
              <>
                <Button small variant="outline" arrow={false} disabled={busy || state.paused} onClick={() => void post('/punishment/reroll')} testId="punishment-reroll">
                  Přelosovat úkol
                </Button>
              </>
            )}
            {p.phase === 'voting' && (
              <>
                <Button small variant="outline" arrow={false} disabled={busy || state.paused} onClick={() => void post('/punishment/end-vote')} testId="punishment-end-vote">
                  Ukončit hlasování
                </Button>
              </>
            )}
            <Button small variant="danger" arrow={false} disabled={busy || state.paused} onClick={() => void post('/punishment/skip')} testId="punishment-skip">
              Přeskočit trest
            </Button>
          </div>
        </div>
      )}

      {state.status === 'scoreboard' && state.punishmentDue && (
        <div className="mech-cap-actions">
          <span className="muted">Další krok je trest pro posledního.</span>
          <Button small variant="outline" arrow={false} disabled={busy || state.paused} onClick={() => void post('/punishment/skip')} testId="punishment-cancel">
            Tentokrát bez trestu
          </Button>
        </div>
      )}
      {canStartManual && (
        <div className="mech-cap-actions">
          <Button small variant="outline" arrow={false} disabled={busy || state.casino?.phase === 'waiting' || state.captainOrder?.phase === 'choosing'} onClick={() => void post('/punishment/start')} testId="punishment-start">
            Trest teď
          </Button>
        </div>
      )}

      {state.config.powerupsEnabled && state.players.length > 0 && (
        <div className="mech-cap-actions">
          <select value={grantPu} onChange={(e) => setGrantPu(e.target.value)} aria-label="Komu dát power-up" data-testid="powerup-select">
            <option value="">Dát power-up…</option>
            {state.players.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.emoji} {pl.name}
                {pl.powerup ? ` (${POWERUP_DEFS[pl.powerup].icon})` : ''}
              </option>
            ))}
          </select>
          {(['shield', 'mirror'] as const).map((ty) => (
            <Button
              key={ty}
              small
              variant="outline"
              arrow={false}
              disabled={busy || !grantPu}
              onClick={() => void post('/powerups/grant', { playerId: grantPu, type: ty }).then((ok) => ok && toast(`${POWERUP_DEFS[ty].title} předán.`))}
              testId={`grant-${ty}`}
            >
              {POWERUP_DEFS[ty].icon} {POWERUP_DEFS[ty].title}
            </Button>
          ))}
        </div>
      )}

      {state.config.sabotageEnabled && (
        <div className="mech-cap-sab">
          <p className="muted">
            Náboje:{' '}
            {charged.length === 0 ? 'zatím nikdo' : charged.map((pl) => `${pl.emoji} ${pl.name} ×${pl.sabotageCharges}`).join(', ')}
            {shots.length > 0 && <> · Výstřely: {shots.map((s) => `${s.shooter.name} → ${s.target.name} (${EFFECT_CS[s.effect]})`).join(', ')}</>}
          </p>
          {state.players.length > 0 && (
            <div className="mech-cap-actions">
              <select value={grantTo} onChange={(e) => setGrantTo(e.target.value)} aria-label="Komu přidat náboj" data-testid="grant-select">
                <option value="">Přidat náboj…</option>
                {state.players.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.emoji} {pl.name}
                  </option>
                ))}
              </select>
              <Button
                small
                variant="outline"
                arrow={false}
                disabled={busy || !grantTo}
                onClick={() => {
                  void post('/sabotage/grant', { playerId: grantTo }).then((ok) => ok && toast('Náboj přidán.'));
                  setGrantTo('');
                }}
                testId="grant-charge"
              >
                Přidat 💣
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
