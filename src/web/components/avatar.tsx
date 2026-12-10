// Avatar (emoji v barevném kruhu) a plamínek série.
import type { CSSProperties } from 'react';

interface AvatarProps {
  emoji: string;
  color: string;
  size?: number;
  isBot?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

export function Avatar({ emoji, color, size = 48, isBot, className, style, title }: AvatarProps) {
  return (
    <span
      className={`avatar ${isBot ? 'avatar--bot' : ''} ${className ?? ''}`}
      style={{ '--size': `${size}px`, '--avatar-color': color, ...style } as CSSProperties}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      <span className="avatar-emoji">{emoji}</span>
    </span>
  );
}

/** Plamínek s délkou série — roste se sérií. */
export function Flame({ streak, size = 20, label = true }: { streak: number; size?: number; label?: boolean }) {
  const grow = Math.min(1.6, 1 + Math.max(0, streak - 1) * 0.12);
  return (
    <span className={`flame ${streak > 0 ? '' : 'flame--off'}`} style={{ fontSize: size }} aria-label={`Série ${streak}`} title={`Série ${streak}`}>
      <span className="flame-icon" style={{ fontSize: size * grow }} aria-hidden>
        🔥
      </span>
      {label && <span>{streak}</span>}
    </span>
  );
}
