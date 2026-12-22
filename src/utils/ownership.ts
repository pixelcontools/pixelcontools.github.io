/**
 * Works out which players can place which pixels of an image, and exports one
 * PNG per player. Colors are matched exactly, as 0xRRGGBB.
 */

export interface ImageColors {
  width: number;
  height: number;
  /** Original pixels, one RGBA value per pixel */
  pixels: Uint32Array;
  /** Index into `colors` for each pixel, or -1 where the pixel is fully transparent */
  colorIndex: Int32Array;
  colors: { value: number; count: number }[];
  totalPixels: number;
  /** Partly transparent pixels, which cannot be placed as they look */
  softPixels: number;
}

export interface OwnershipPlayer {
  id: number;
  name: string;
  colors: Set<number>;
}

export interface PlayerOwnership {
  id: number;
  name: string;
  /** 1 for each entry of `ImageColors.colors` the player owns */
  owns: Uint8Array;
  ownedColors: number;
  ownedPixels: number;
  /** Pixels nobody else in the group owns */
  uniquePixels: number;
}

/** Which of a player's pixels to show and export; unique + shared = total */
export type PixelSet = 'total' | 'unique' | 'shared';

export interface Ownership {
  players: PlayerOwnership[];
  /** How many players in the group own each color */
  ownerCount: Uint32Array;
  /** Colors nobody owns, most pixels first */
  missing: number[];
  missingPixels: number;
}

const OPAQUE_BLACK = 0xff000000; // canvas bytes are R,G,B,A, read here as a little-endian number

export const toHex = (value: number) => '#' + value.toString(16).padStart(6, '0').toUpperCase();

export async function readImageColors(dataUrl: string): Promise<ImageColors> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(image, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const colorIndex = new Int32Array(width * height).fill(-1);
  const indexByValue = new Int32Array(1 << 24); // 1-based, 0 = not seen
  const colors: ImageColors['colors'] = [];
  let totalPixels = 0;
  let softPixels = 0;
  for (let i = 0, p = 0; i < colorIndex.length; i++, p += 4) {
    const alpha = data[p + 3];
    if (alpha === 0) continue;
    if (alpha < 255) softPixels++;
    totalPixels++;
    const value = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
    let index = indexByValue[value] - 1;
    if (index === -1) {
      index = colors.push({ value, count: 0 }) - 1;
      indexByValue[value] = index + 1;
    }
    colors[index].count++;
    colorIndex[i] = index;
  }
  return { width, height, pixels: new Uint32Array(data.buffer), colorIndex, colors, totalPixels, softPixels };
}

export function computeOwnership(image: ImageColors, group: OwnershipPlayer[]): Ownership {
  const players: PlayerOwnership[] = group.map(({ id, name }) => ({
    id, name, owns: new Uint8Array(image.colors.length), ownedColors: 0, ownedPixels: 0, uniquePixels: 0,
  }));
  const ownerCount = new Uint32Array(image.colors.length);
  const missing: number[] = [];
  let missingPixels = 0;

  image.colors.forEach(({ value, count }, color) => {
    const owners = players.filter((_, index) => group[index].colors.has(value));
    ownerCount[color] = owners.length;
    for (const player of owners) {
      player.owns[color] = 1;
      player.ownedColors++;
      player.ownedPixels += count;
      if (owners.length === 1) player.uniquePixels += count;
    }
    if (owners.length === 0) {
      missing.push(color);
      missingPixels += count;
    }
  });
  missing.sort((a, b) => image.colors[b].count - image.colors[a].count);
  return { players, ownerCount, missing, missingPixels };
}

export function pixelsIn(player: PlayerOwnership, set: PixelSet): number {
  if (set === 'unique') return player.uniquePixels;
  if (set === 'shared') return player.ownedPixels - player.uniquePixels;
  return player.ownedPixels;
}

/** Whether a color belongs to the given set of the player's pixels */
export function isColorIn({ ownerCount }: Ownership, player: PlayerOwnership, set: PixelSet, color: number): boolean {
  if (player.owns[color] === 0) return false;
  return set === 'total' || (ownerCount[color] === 1) === (set === 'unique');
}

/**
 * Draws only the pixels whose color passes `isShown`. Hidden pixels become black,
 * or transparent for exports.
 */
export function drawPixels(
  canvas: HTMLCanvasElement,
  image: ImageColors,
  isShown: (color: number) => boolean,
  hidden: 'black' | 'transparent',
): void {
  if (canvas.width !== image.width) canvas.width = image.width;
  if (canvas.height !== image.height) canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  const shown = Uint8Array.from(image.colors, (_, color) => (isShown(color) ? 1 : 0));
  const output = ctx.createImageData(image.width, image.height);
  const target = new Uint32Array(output.data.buffer);
  const hiddenValue = hidden === 'black' ? OPAQUE_BLACK : 0;
  for (let i = 0; i < target.length; i++) {
    const color = image.colorIndex[i];
    if (color !== -1) target[i] = shown[color] ? image.pixels[i] : hiddenValue;
  }
  ctx.putImageData(output, 0, 0);
}

/** Removes characters that Windows, macOS or Linux do not allow in file names */
const fileSafe = (text: string) =>
  // eslint-disable-next-line no-control-regex
  text.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '-').trim().slice(0, 80);

/**
 * "<project>_<username#userid>_part.png", with "_unique" or "_shared" before "_part"
 * for those sets, or "<project>_unowned_part.png" without a player
 */
export function partFileName(projectName: string, player?: { id: number; name: string }, set: PixelSet = 'total'): string {
  const project = fileSafe(projectName) || 'untitled';
  const owner = player ? `${fileSafe(player.name)}#${player.id}` : 'unowned';
  return `${project}_${owner}${set === 'total' ? '' : `_${set}`}_part.png`;
}

export async function downloadPart(
  image: ImageColors,
  isShown: (color: number) => boolean,
  fileName: string,
): Promise<void> {
  const canvas = document.createElement('canvas');
  drawPixels(canvas, image, isShown, 'transparent');
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(`Could not create ${fileName}`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
