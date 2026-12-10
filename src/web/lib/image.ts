// Bezpečné URL obrázku otázky: jen http(s) a raster data URL (png, jpeg, gif, webp). Nikdy SVG ani javascript:.

const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp)(;[a-z0-9=._+-]+)*[;,]/i;

export function safeImageSrc(src: string | undefined | null): string | null {
  if (!src) return null;
  const value = src.trim();
  if (DATA_IMAGE.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
