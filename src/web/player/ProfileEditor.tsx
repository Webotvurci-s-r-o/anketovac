// Profil hráče: jméno, ikonka (~40 emoji), barva (12), „náhodně“. Výchozí profil je náhodný → vstup na dvě klepnutí.
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AVATAR_EMOJIS, PLAYER_COLORS, randomName, randomProfile } from '../../shared/avatars.ts';
import { LIMITS } from '../../shared/schemas.ts';
import { Avatar } from '../components/avatar.tsx';
import { Button } from '../components/brand.tsx';

export interface ProfileDraft {
  name: string;
  emoji: string;
  color: string;
}

export function randomDraft(): ProfileDraft {
  return { name: randomName(), ...randomProfile() };
}

interface Props {
  initial: ProfileDraft;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  suggestion?: string | null;
  onSubmit: (p: ProfileDraft) => void;
  onCancel?: () => void;
  header?: ReactNode;
  /** Obsah pod polem jména (např. nabídka „Vrátit se jako …“). */
  extra?: ReactNode;
}

export function ProfileEditor({ initial, submitLabel, busy, error, suggestion, onSubmit, onCancel, header, extra }: Props) {
  const [draft, setDraft] = useState<ProfileDraft>(initial);
  const length = [...draft.name.trim()].length;
  const nameValid = length >= LIMITS.nameMin && length <= LIMITS.nameMax;

  const submit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (!nameValid || busy) return;
    onSubmit({ ...draft, name: draft.name.trim() });
  };

  return (
    <form className="profile" onSubmit={submit} noValidate>
      {header}
      <div className="profile-preview">
        <Avatar emoji={draft.emoji} color={draft.color} size={84} />
        <div className="profile-preview-name">{draft.name.trim() || 'Bez jména'}</div>
        <button
          type="button"
          className="profile-dice"
          onClick={() => setDraft(randomDraft())}
          aria-label="Náhodný profil"
          data-testid="profile-random"
        >
          <span aria-hidden>🎲</span> Náhodně
        </button>
      </div>

      <label className="field">
        <span>Jméno ({LIMITS.nameMin}–{LIMITS.nameMax} znaků)</span>
        <input
          className="input"
          value={draft.name}
          maxLength={LIMITS.nameMax + 4}
          autoComplete="nickname"
          enterKeyHint="go"
          aria-invalid={!nameValid}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          data-testid="profile-name"
        />
      </label>
      {!nameValid && draft.name.length > 0 && <p className="error-text profile-hint">Jméno musí mít 2 až 16 znaků.</p>}
      {error && (
        <div className="profile-error" role="alert">
          <p className="error-text">{error}</p>
          {suggestion && (
            <button type="button" className="profile-suggestion" onClick={() => onSubmit({ ...draft, name: suggestion })} data-testid="profile-suggestion">
              Použít „{suggestion}“
            </button>
          )}
        </div>
      )}
      {extra}

      <fieldset className="profile-set">
        <legend className="field-label">Ikonka</legend>
        <div className="emoji-grid">
          {AVATAR_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className={`emoji-option ${draft.emoji === emoji ? 'is-selected' : ''}`}
              aria-pressed={draft.emoji === emoji}
              aria-label={`Ikonka ${emoji}`}
              onClick={() => setDraft({ ...draft, emoji })}
            >
              {emoji}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="profile-set">
        <legend className="field-label">Barva</legend>
        <div className="color-grid">
          {PLAYER_COLORS.map((color, i) => (
            <button
              key={color}
              type="button"
              className={`color-option ${draft.color === color ? 'is-selected' : ''}`}
              style={{ background: color }}
              aria-pressed={draft.color === color}
              aria-label={`Barva ${i + 1}`}
              onClick={() => setDraft({ ...draft, color })}
            />
          ))}
        </div>
      </fieldset>

      <div className="profile-actions">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel} arrow={false}>
            Zpět
          </Button>
        )}
        <Button type="submit" block disabled={!nameValid || busy} testId="profile-submit">
          {busy ? 'Moment…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
