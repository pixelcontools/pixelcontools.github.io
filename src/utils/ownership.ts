/**
 * Works out which players can place which pixels of an image, and splits the
 * image into one part per player. Colors are matched exactly, as 0xRRGGBB.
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
  /** Pixels nobody else in the group can place */
  exclusivePixels: number;
  /** Pixels in this player's part when shared colors are split */
  partPixels: number;
}

export interface Ownership {
  players: PlayerOwnership[];
  /** Player index each color is assigned to, or -1 if nobody owns it */
  assigned: Int32Array;
  /** Colors with several owners, most pixels first */
  shared: { color: number; owners: number[] }[];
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

/**
 * @param choices player ID picked by hand for a color value; ignored when that
 *   player is not in the group or does not own the color
 */
export function computeOwnership(
  image: ImageColors,
  group: OwnershipPlayer[],
  choices: ReadonlyMap<number, number>,
): Ownership {
  const players: PlayerOwnership[] = group.map(({ id, name }) => ({
    id, name, owns: new Uint8Array(image.colors.length),
    ownedColors: 0, ownedPixels: 0, exclusivePixels: 0, partPixels: 0,
  }));
  const assigned = new Int32Array(image.colors.length).fill(-1);
  const shared: Ownership['shared'] = [];
  const missing: number[] = [];
  let missingPixels = 0;

  const assign = (color: number, player: number) => {
    assigned[color] = player;
    players[player].partPixels += image.colors[color].count;
  };

  image.colors.forEach(({ value, count }, color) => {
    const owners: number[] = [];
    group.forEach((player, index) => {
      if (!player.colors.has(value)) return;
      owners.push(index);
      players[index].owns[color] = 1;
      players[index].ownedColors++;
      players[index].ownedPixels += count;
    });
    if (owners.length === 0) {
      missing.push(color);
      missingPixels += count;
    } else if (owners.length === 1) {
      players[owners[0]].exclusivePixels += count;
      assign(color, owners[0]);
    } else {
      shared.push({ color, owners });
    }
  });

  const byPixels = (a: number, b: number) => image.colors[b].count - image.colors[a].count;
  shared.sort((a, b) => byPixels(a.color, b.color));
  missing.sort(byPixels);

  // Colors picked by hand first, then each remaining one to whoever has the fewest pixels so far
  const open = shared.filter(({ color, owners }) => {
    const chosen = owners.find(index => players[index].id === choices.get(image.colors[color].value));
    if (chosen === undefined) return true;
    assign(color, chosen);
    return false;
  });
  for (const { color, owners } of open) {
    assign(color, owners.reduce((best, index) => (players[index].partPixels < players[best].partPixels ? index : best)));
  }
  return { players, assigned, shared, missing, missingPixels };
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

/** "<project>_<username#userid>_part.png", or "<project>_unowned_part.png" without a player */
export function partFileName(projectName: string, player?: { id: number; name: string }): string {
  const project = fileSafe(projectName) || 'untitled';
  return `${project}_${player ? `${fileSafe(player.name)}#${player.id}` : 'unowned'}_part.png`;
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
