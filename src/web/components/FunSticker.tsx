// Vtipné nálepky jako „gify“: ilustrace z assets/fun (offline, součást buildu) s CSS animací
// (wobble, bounce, spin, slide, pop, float). Bez externích GIFů — žádný internet ani cizí autorská práva.
import { useMemo } from 'react';
import { funImage, pickFun } from '../lib/funAssets.ts';
import type { FunTag } from '../lib/funAssets.ts';
import './fun-sticker.css';

export type StickerAnim = 'wobble' | 'bounce' | 'spin' | 'slide' | 'pop' | 'float' | 'shake' | 'none';

export interface FunStickerProps {
  /** Konkrétní nálepka (id v assets/fun), nebo náhodná podle `tag`. */
  id?: string | undefined;
  tag?: FunTag | undefined;
  /** Klíč pro náhodný výběr: stejný klíč = stejná nálepka (jinak by se měnila při každém renderu). */
  seed?: string | number | undefined;
  anim?: StickerAnim;
  size?: number;
  className?: string;
  /** Zpoždění animace v sekundách. */
  delay?: number;
  /** Dekorace bez alt textu (vedle stejného textu). */
  decorative?: boolean;
  testId?: string;
}

export function FunSticker({ id, tag, seed, anim = 'pop', size = 120, className = '', delay = 0, decorative = false, testId }: FunStickerProps) {
  // Náhodná nálepka se vybírá jednou pro daný klíč.
  const img = useMemo(() => (id ? funImage(id) : tag ? pickFun(tag) : undefined), [id, tag, seed]);
  if (!img) return null;
  return (
    <span className={`fun-sticker fun-anim-${anim} ${className}`} style={{ width: size, height: size, animationDelay: `${delay}s` }} data-sticker={img.id} data-testid={testId}>
      <img src={img.url} alt={decorative ? '' : img.alt} draggable={false} style={{ animationDelay: `${delay}s` }} />
    </span>
  );
}
