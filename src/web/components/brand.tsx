// Brandové prvky: logo, kocábka, vlnky, symboly odpovědí. SVG jsou součást buildu (žádné externí requesty).
import type { CSSProperties, ReactNode } from 'react';
import kocabkaSvg from '../../../assets/brand/kocabka.svg?raw';
import logoDarkSvg from '../../../assets/brand/logo-dark-bg.svg?raw';
import logoMonoSvg from '../../../assets/brand/logo-mono-dark.svg?raw';
import vlnkaUrl from '../../../assets/brand/vlnka.svg?url';
import helmSvg from '../../../assets/brand/icons/helm.svg?raw';
import compassSvg from '../../../assets/brand/icons/compass.svg?raw';
import anchorSvg from '../../../assets/brand/icons/anchor.svg?raw';
import sailboatSvg from '../../../assets/brand/icons/sailboat.svg?raw';
import lighthouseSvg from '../../../assets/brand/icons/lighthouse.svg?raw';
import palmSvg from '../../../assets/brand/icons/palm.svg?raw';
import { branding } from '../lib/branding.ts';

/** `<title>` z inline SVG pryč — dekorace nemají vyskakovat jako tooltip; přístupnost řeší obal. */
const strip = (svg: string): string => svg.replace(/<title>[^<]*<\/title>/g, '');

const ICONS = [helmSvg, compassSvg, anchorSvg, sailboatSvg, lighthouseSvg, palmSvg].map(strip);
export const ANSWER_SYMBOL_NAMES = ['kormidlo', 'kompas', 'kotva', 'plachetnice', 'maják', 'palma'] as const;
export const ANSWER_COLORS = ['#6AEACA', '#FF7A6B', '#FFD166', '#A99BFF', '#6CC4FF', '#FF9ED8'] as const;

export function answerColor(index: number): string {
  return ANSWER_COLORS[index % ANSWER_COLORS.length] as string;
}

interface SvgProps {
  className?: string;
  style?: CSSProperties;
}

function InlineSvg({ svg, className, style, label }: SvgProps & { svg: string; label?: string }) {
  return (
    <span
      className={`svg-inline ${className ?? ''}`}
      style={style}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function AnswerIcon({ index, className, style }: SvgProps & { index: number }) {
  return <InlineSvg svg={ICONS[index % ICONS.length] as string} className={className} style={style} />;
}

const LOGO_DARK = strip(logoDarkSvg);
const LOGO_MONO = strip(logoMonoSvg);
const KOCABKA = strip(kocabkaSvg);

/** Logo Webotvůrců (589 × 114). `variant="mono"` na Aquamarine. */
export function Logo({ className, style, variant = 'dark' }: SvgProps & { variant?: 'dark' | 'mono' }) {
  // Vlastní logo nasazení (BRAND_LOGO_URL / BRAND_LOGO_FILE) nahradí logo Webotvůrců.
  if (branding.logoUrl) {
    return <img src={branding.logoUrl} alt={branding.name} className={`svg-inline brand-logo-custom ${className ?? ''}`} style={{ objectFit: 'contain', objectPosition: 'left center', ...style }} />;
  }
  return <InlineSvg svg={variant === 'mono' ? LOGO_MONO : LOGO_DARK} className={className} style={{ aspectRatio: '589.215 / 113.754', ...style }} label="Webotvůrci" />;
}

/** Kocábka — maskot. Barva přes CSS `color` (currentColor). */
export function Kocabka({ className, style }: SvgProps) {
  return <InlineSvg svg={KOCABKA} className={className} style={{ aspectRatio: '395.711 / 249', ...style }} />;
}

/** Řada vlnek jako animovaný oddělovač. `scale` = násobek původní velikosti dlaždice (71 × 50 px). */
export function Waves({
  className,
  style,
  scale = 0.5,
  color,
  speed = 18,
  reverse = false,
}: SvgProps & { scale?: number; color?: string; speed?: number; reverse?: boolean }) {
  return (
    <div
      aria-hidden
      className={`waves ${reverse ? 'waves--reverse' : ''} ${className ?? ''}`}
      style={
        {
          '--wave-url': `url("${vlnkaUrl}")`,
          '--wave-scale': scale,
          '--wave-speed': `${speed}s`,
          ...(color ? { color } : {}),
          ...style,
        } as CSSProperties
      }
    />
  );
}

export function ArrowRight() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

interface ButtonProps {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'outline' | 'ghost' | 'danger';
  small?: boolean;
  block?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit';
  arrow?: boolean;
  className?: string;
  title?: string;
  testId?: string;
}

/** Tlačítko ve stylu brandkitu: verzálky, vpravo šipka v kroužku. */
export function Button({ children, onClick, variant = 'primary', small, block, disabled, type = 'button', arrow = true, className, title, testId }: ButtonProps) {
  const cls = ['btn', variant !== 'primary' ? `btn--${variant}` : '', small ? 'btn--small' : '', block ? 'btn--block' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <button type={type} className={cls} onClick={onClick} disabled={disabled} title={title} data-testid={testId}>
      <span>{children}</span>
      {arrow && (
        <span className="btn-arrow">
          <ArrowRight />
        </span>
      )}
    </button>
  );
}
