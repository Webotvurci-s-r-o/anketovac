// Živý seznam hráčů: avatar, body, série, připojení; přejmenovat, vyhodit a odkaz pro návrat odpojeného hráče.
import { useEffect, useState } from 'react';
import { POWERUP_DEFS, teamDef } from '../../shared/crew.ts';
import { LIMITS } from '../../shared/schemas.ts';
import type { AdminGameState, AdminPlayer, RejoinLink } from '../../shared/types.ts';
import { Avatar, Flame } from '../components/avatar.tsx';
import { Button } from '../components/brand.tsx';
import { formatPoints } from '../lib/game.ts';
import { IconClose, IconEdit, IconLink } from './icons.tsx';
import { Chip, Dialog, Field, useCaptain } from './ui.tsx';

export function PlayersPanel({ state }: { state: AdminGameState }) {
  const { call, fail, toast, confirm } = useCaptain();
  const [renaming, setRenaming] = useState<AdminPlayer | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [rejoin, setRejoin] = useState<RejoinLink | null>(null);
  const now = useNow(5000);

  const started = state.status !== 'lobby';
  const underdogs = new Map(state.underdogs.map((u) => [u.playerId, u.multiplier]));
  const players = [...state.players].sort((a, b) => (started ? a.rank - b.rank || a.name.localeCompare(b.name, 'cs') : a.joinedAt - b.joinedAt));

  // Výběr držíme jen pro hráče, kteří ještě ve hře jsou (vyhozený zmizí ze seznamu).
  const ids = new Set(state.players.map((p) => p.id));
  const chosen = [...selected].filter((id) => ids.has(id));
  const allSelected = players.length > 0 && chosen.length === players.length;
  const toggle = (id: string): void =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const kickSelected = async (): Promise<void> => {
    if (chosen.length === 0) return;
    const names = players.filter((p) => selected.has(p.id)).map((p) => p.name);
    const ok = await confirm({
      title: `Vyhodit vybrané (${chosen.length})?`,
      body: (
        <>
          <p>
            {chosen.length === 1 ? 'Vybraný hráč přijde' : 'Vybraní hráči přijdou'} o místo na palubě{started ? ' i o všechny body' : ''}. Znovu se mohou připojit s kódem hry, pokud hru nezamkneš.
          </p>
          <p className="muted">{names.slice(0, 8).join(', ')}{names.length > 8 ? `, … a ${names.length - 8} dalších` : ''}</p>
        </>
      ),
      confirmLabel: `Vyhodit (${chosen.length})`,
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await call<{ removed: number }>(`/games/${state.id}/players`, { method: 'DELETE', body: { playerIds: chosen } });
      toast(`Přes palubu šlo hráčů: ${res.removed}.`);
      setSelected(new Set());
    } catch (e) {
      fail(e);
    }
  };

  const kick = async (p: AdminPlayer): Promise<void> => {
    const ok = await confirm({
      title: `Vyhodit ${p.name}?`,
      body: <p>{p.name} přijde o místo na palubě{started ? ' i o všechny body' : ''}. Znovu se může připojit s kódem hry, pokud hru nezamkneš.</p>,
      confirmLabel: 'Vyhodit',
      danger: true,
    });
    if (!ok) return;
    try {
      await call(`/games/${state.id}/players/${p.id}`, { method: 'DELETE' });
      toast(`${p.name} jde přes palubu.`);
    } catch (e) {
      fail(e);
    }
  };

  const rejoinLink = async (p: AdminPlayer): Promise<void> => {
    try {
      setRejoin(await call<RejoinLink>(`/games/${state.id}/players/${p.id}/rejoin-link`, { method: 'POST' }));
    } catch (e) {
      fail(e);
    }
  };

  const rename = async (): Promise<void> => {
    if (!renaming) return;
    setBusy(true);
    try {
      await call(`/games/${state.id}/players/${renaming.id}`, { method: 'PATCH', body: { name } });
      toast('Přejmenováno.');
      setRenaming(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  if (players.length === 0) {
    return (
      <div className="empty-mini">
        <p>Na palubě je zatím prázdno.</p>
        <p className="muted">Ukaž posádce QR kód na plátně, nebo přidej pár botů.</p>
      </div>
    );
  }

  const offline = players.filter((p) => !p.isBot && !p.connected).length;

  return (
    <>
      {offline > 0 && (
        <p className="players-offline-note" data-testid="players-offline">
          Bez spojení: <strong className="num">{offline}</strong>.{' '}
          {state.rejoinByName
            ? 'Vrátí se samy (stejný prohlížeč, nebo stejné jméno); jinak jim dej odkaz pro návrat'
            : 'Vrátí se samy ve stejném prohlížeči; jinak potřebují tvůj odkaz pro návrat (návrat podle jména je vypnutý)'}{' '}
          <span aria-hidden>🔗</span>.
        </p>
      )}
      <div className="players-bulk">
        <label className="check">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => setSelected(allSelected ? new Set() : new Set(players.map((p) => p.id)))}
            data-testid="players-select-all"
          />
          <span>Vybrat všechny</span>
        </label>
        <Button small variant="danger" arrow={false} disabled={chosen.length === 0} onClick={() => void kickSelected()} testId="kick-selected">
          Vyhodit vybrané{chosen.length > 0 ? ` (${chosen.length})` : ''}
        </Button>
      </div>
      <ul className="players" data-testid="players">
        {players.map((p) => {
          const mult = underdogs.get(p.id);
          return (
            <li key={p.id} className="player-row" data-testid="player-row">
              <input type="checkbox" className="player-check" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Vybrat ${p.name}`} data-testid="player-check" />
              <Avatar emoji={p.emoji} color={p.color} size={40} isBot={p.isBot} />
              <div className="player-main">
                <span className="player-name">
                  {started && <span className="player-rank num">{p.rank}.</span>}
                  {p.name}
                </span>
                <span className="player-meta">
                  {started && (
                    <span className="num">
                      {formatPoints(p.points)} b.
                    </span>
                  )}
                  {p.streak > 0 && <Flame streak={p.streak} size={14} />}
                  {p.teamId && (
                    <span className="player-crew" style={{ ['--crew' as string]: teamDef(p.teamId).color }} title={`Posádka ${teamDef(p.teamId).name}`} data-testid="player-crew">
                      {teamDef(p.teamId).emoji}
                    </span>
                  )}
                  {p.powerup && (
                    <span title={POWERUP_DEFS[p.powerup].title} data-testid="player-powerup">
                      {POWERUP_DEFS[p.powerup].icon}
                    </span>
                  )}
                  {p.isBot && <Chip>bot</Chip>}
                  {!p.isBot && !p.connected && (
                    <Chip tone="warn">
                      offline{p.offlineSince !== null && now - p.offlineSince >= 60_000 ? ` ${Math.floor((now - p.offlineSince) / 60_000)} min` : ''}
                    </Chip>
                  )}
                  {mult && <Chip tone="info">underdog ×{mult}</Chip>}
                  {state.status === 'answering' && p.answered && (
                    <Chip tone="ok">
                      <span aria-hidden>✓</span> odpověděl
                    </Chip>
                  )}
                </span>
              </div>
              <div className="player-tools">
                {!p.isBot && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Odkaz pro návrat: ${p.name}`}
                    title="Odkaz / QR pro návrat do hry"
                    onClick={() => void rejoinLink(p)}
                    data-testid="rejoin-link"
                  >
                    <IconLink />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Přejmenovat ${p.name}`}
                  title="Přejmenovat"
                  onClick={() => {
                    setRenaming(p);
                    setName(p.name);
                  }}
                >
                  <IconEdit />
                </button>
                <button type="button" className="icon-btn icon-btn--danger" aria-label={`Vyhodit ${p.name}`} title="Vyhodit" onClick={() => void kick(p)}>
                  <IconClose />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog open={rejoin !== null} onClose={() => setRejoin(null)} title={rejoin ? `Návrat do hry: ${rejoin.name}` : 'Návrat do hry'} small>
        {rejoin && (
          <div className="dialog-body rejoin-body" data-testid="rejoin-dialog">
            <p>
              Ať {rejoin.name} naskenuje QR nebo otevře odkaz na svém mobilu — vrátí se ke svým bodům. Odkaz platí jen jednou, do{' '}
              {new Date(rejoin.expiresAt).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}; staré připojení hráče přestane platit.
            </p>
            <img className="rejoin-qr" src={rejoin.qrPng} alt={`QR kód pro návrat hráče ${rejoin.name}`} />
            <input className="input rejoin-url" readOnly value={rejoin.url} onFocus={(e) => e.currentTarget.select()} data-testid="rejoin-url" />
          </div>
        )}
        <div className="dialog-actions">
          <Button
            variant="ghost"
            arrow={false}
            onClick={() => {
              if (rejoin) void navigator.clipboard?.writeText(rejoin.url).then(() => toast('Odkaz zkopírován.'), () => undefined);
            }}
          >
            Kopírovat odkaz
          </Button>
          <Button arrow={false} onClick={() => setRejoin(null)}>
            Hotovo
          </Button>
        </div>
      </Dialog>
      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} title="Přejmenovat hráče" small>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <div className="dialog-body">
            <Field label="Nové jméno" hint={`${LIMITS.nameMin}–${LIMITS.nameMax} znaků, v rámci hry unikátní`} count={{ value: name.length, max: LIMITS.nameMax }}>
              <input className="input" value={name} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} autoFocus data-testid="rename-input" />
            </Field>
          </div>
          <div className="dialog-actions">
            <Button variant="ghost" arrow={false} onClick={() => setRenaming(null)}>
              Zrušit
            </Button>
            <Button type="submit" disabled={busy || name.trim().length < LIMITS.nameMin}>
              Uložit
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/** Aktuální čas, překreslený každých `ms` (doba offline v seznamu). */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}
