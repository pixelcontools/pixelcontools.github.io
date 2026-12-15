/** GeoPixels' free base palette (every player owns these colors). */
export const GEOPIXELS_PALETTE = [
  "#FFFFFF", "#F4F59F", "#FFCA3A", "#FF9F1C", "#FF595E", "#E71D36", "#F3BBC2", "#FF85A1", "#BD637D", "#CDB4DB", "#6A4C93", "#4D194D", "#A8D0DC", "#2EC4B6", "#1A535C", "#6D9DCD", "#1982C4", "#A1C181", "#8AC926", "#A0A0A0", "#6B4226", "#505050", "#CFD078", "#145A7A", "#8B1D24", "#C07F7A", "#C49A6C", "#5B7B1C", "#000000"
];

/** Custom palette saved by the Pixelator (hex or decimal, comma/space separated). */
export const CUSTOM_PALETTE_KEY = 'pixelator_custom_palette';

/** Parse the Pixelator's custom palette text into #RRGGBB strings. */
export function parsePaletteText(raw: string | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const token = part.trim();
    if (/^\d+$/.test(token)) {
      const n = parseInt(token, 10);
      if (n >= 0 && n <= 0xffffff) out.push('#' + n.toString(16).padStart(6, '0').toUpperCase());
    } else if (/^#?[0-9a-f]{6}$/i.test(token)) {
      out.push((token.startsWith('#') ? token : '#' + token).toUpperCase());
    }
  }
  return out;
}
