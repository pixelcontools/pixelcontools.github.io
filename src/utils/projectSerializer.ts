/**
 * Project serialization and deserialization utilities
 * Handles save/load operations for .pixcomp files
 */

import { Layer, ProjectData } from '../types/compositor.types';
import { withoutPreviewLayers } from './previewLayers';

const CURRENT_VERSION = '1.0.0';
const MIN_SUPPORTED_VERSION = '1.0.0';

/**
 * Serialize project to JSON string
 */
export function serializeProject(project: ProjectData): string {
  // Filter out temporary canvas preview layers before serializing
  const filteredLayers = withoutPreviewLayers(project.layers);

  const serialized: ProjectData = {
    ...project,
    layers: filteredLayers,
    modified: new Date().toISOString(),
  };

  return JSON.stringify(serialized, null, 2);
}

/**
 * Deserialize project from JSON string
 * Validates version and required fields
 */
export async function deserializeProject(jsonString: string): Promise<ProjectData> {
  try {
    // console.log('[DEBUG] Parsing project JSON...');
    const data = JSON.parse(jsonString);

    // Validate version exists
    if (!data.version) {
      throw new Error('Invalid project file: missing version field');
    }

    // console.log(`[DEBUG] Project version: ${data.version}`);

    // Check version compatibility
    if (!isVersionCompatible(data.version)) {
      throw new Error(
        `Project version ${data.version} is not supported. ` +
        `Current version: ${CURRENT_VERSION}, ` +
        `minimum supported: ${MIN_SUPPORTED_VERSION}`
      );
    }

    // Filter out temporary canvas preview layers
    if (data.layers) {
      data.layers = withoutPreviewLayers(data.layers);
    }

    // Validate required fields
    validateProjectData(data);

    // console.log('[DEBUG] Project validation passed');

    // Validate and load all images
    // console.log(`[DEBUG] Validating ${data.layers.length} image(s)...`);
    await validateLayerImages(data.layers);

    // console.log('[DEBUG] All images validated successfully');
    return data as ProjectData;
  } catch (error) {
    console.error('[DEBUG] Project deserialization failed:', error);
    throw error;
  }
}

/**
 * Check if project version is compatible with current version
 */
function isVersionCompatible(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  const [minMajor, minMinor] = MIN_SUPPORTED_VERSION.split('.').map(Number);

  // Allow same or newer version up to next major version
  if (major > minMajor) {
    return false; // Too new
  }

  if (major < minMajor) {
    return false; // Too old
  }

  // Same major version, check minor
  return minor >= minMinor;
}

/**
 * Validate project data structure
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON of unknown shape, checked field by field below
function validateProjectData(data: any): void {
  const requiredFields = ['version', 'canvas', 'layers', 'viewport', 'grid', 'rulers'];

  for (const field of requiredFields) {
    if (!(field in data)) {
      throw new Error(`Invalid project file: missing required field '${field}'`);
    }
  }

  // Validate canvas config
  if (typeof data.canvas.width !== 'number' || data.canvas.width <= 0) {
    throw new Error('Invalid project file: canvas width must be a positive number');
  }

  if (typeof data.canvas.height !== 'number' || data.canvas.height <= 0) {
    throw new Error('Invalid project file: canvas height must be a positive number');
  }

  // Validate layers array
  if (!Array.isArray(data.layers)) {
    throw new Error('Invalid project file: layers must be an array');
  }

  // Validate each layer
  for (let i = 0; i < data.layers.length; i++) {
    const layer = data.layers[i];

    const requiredLayerFields = ['id', 'name', 'imageData', 'x', 'y', 'zIndex', 'visible', 'locked', 'width', 'height'];

    for (const field of requiredLayerFields) {
      if (!(field in layer)) {
        throw new Error(`Invalid layer ${i}: missing required field '${field}'`);
      }
    }

    if (typeof layer.x !== 'number' || typeof layer.y !== 'number') {
      throw new Error(`Invalid layer ${i}: x and y must be numbers`);
    }

    if (!layer.imageData.startsWith('data:image/')) {
      throw new Error(`Invalid layer ${i}: imageData must be a valid data URL`);
    }
  }
}

/**
 * Validate that all layer images can be loaded
 */
async function validateLayerImages(layers: { name: string; imageData: string }[]): Promise<void> {
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];

    try {
      await loadImage(layer.imageData);
      // console.log(`[DEBUG] Layer ${i} image validated: ${layer.name}`);
    } catch (error) {
      throw new Error(`Failed to load image for layer ${i} (${layer.name}): ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

/**
 * Load image from data URL
 */
function loadImage(dataUrl: string, timeoutMs = 5000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timeout = setTimeout(() => {
      reject(new Error('Image load timeout'));
    }, timeoutMs);

    img.onload = () => {
      clearTimeout(timeout);
      resolve(img);
    };

    img.onerror = () => {
      clearTimeout(timeout);
      reject(new Error('Failed to load image'));
    };

    img.src = dataUrl;
  });
}

/** The browser cannot make a canvas or PNG this large. `fits` is the largest smaller scale that works, or 0. */
export class ExportTooLargeError extends Error {
  constructor(width: number, height: number, scale: number, fits: number) {
    super(
      `${scale}x would be ${width} × ${height} pixels, which is too large for this browser. ` +
      (fits ? `Try ${fits}x, or` : 'Please') + ' use "Crop Canvas to Layers" first.'
    );
    this.name = 'ExportTooLargeError';
  }
}

/** Too-large canvases may fail quietly: drawing works, but nothing is stored. */
function canStorePixels(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    ctx.fillStyle = '#000000';
    ctx.fillRect(width - 1, height - 1, 1, 1);
    // Only the alpha: browsers that block tracking may change the color slightly
    const alpha = ctx.getImageData(width - 1, height - 1, 1, 1).data[3];
    ctx.clearRect(width - 1, height - 1, 1, 1);
    return alpha > 0;
  } catch {
    return false;
  }
}

/** A PNG of the canvas, or null when the browser cannot make one. */
function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/** Safari keeps canvas memory until the canvas is emptied, so a second export could fail. */
function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
}

/** The largest offered scale below this one that the browser can really export, or 0. */
async function largestScaleThatFits(width: number, height: number, below: number): Promise<number> {
  for (const scale of [4, 2, 1]) {
    if (scale >= below) continue;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    const works = ctx !== null && canStorePixels(ctx, canvas.width, canvas.height) && (await canvasToPng(canvas)) !== null;
    freeCanvas(canvas);
    if (works) return scale;
  }
  return 0;
}

/**
 * Export canvas to PNG blob at specified scale. The result is complete, or this
 * throws an error whose message can be shown to the user.
 */
export async function exportCanvasToPNG(
  layers: Layer[],
  width: number,
  height: number,
  scale: number = 1,
  backgroundColor: string | null = null,
  canvasConfig?: { exportBorderEnabled?: boolean; exportBorderColor?: string; exportBorderWidth?: number }
): Promise<Blob> {
  // Render visible layers sorted by z-index
  const sortedLayers = [...layers]
    .filter((layer) => layer.visible)
    .sort((a, b) => a.zIndex - b.zIndex);

  // Load them all before making the large canvas. A missing layer stops the export.
  const images = await Promise.all(sortedLayers.map(async (layer) => {
    try {
      return await loadImage(layer.imageData, 30_000);
    } catch {
      throw new Error(`"${layer.name}" could not be read, so nothing was exported.`);
    }
  }));

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width * scale;
  exportCanvas.height = height * scale;
  const tooLarge = async () => {
    freeCanvas(exportCanvas);
    return new ExportTooLargeError(width * scale, height * scale, scale, await largestScaleThatFits(width, height, scale));
  };

  const ctx = exportCanvas.getContext('2d');
  if (!ctx || !canStorePixels(ctx, exportCanvas.width, exportCanvas.height)) throw await tooLarge();

  // CRITICAL: Disable image smoothing
  ctx.imageSmoothingEnabled = false;
  const legacyCtx = ctx as CanvasRenderingContext2D & { webkitImageSmoothingEnabled?: boolean; mozImageSmoothingEnabled?: boolean };
  legacyCtx.webkitImageSmoothingEnabled = false;
  legacyCtx.mozImageSmoothingEnabled = false;

  // Scale context
  ctx.scale(scale, scale);

  // Fill background if set
  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }

  sortedLayers.forEach((layer, i) => {
    ctx.globalAlpha = layer.opacity ?? 1;
    ctx.drawImage(images[i], layer.x, layer.y);
    ctx.globalAlpha = 1;
  });

  // Draw export border if enabled (drawn last, on top of all layers)
  if (canvasConfig?.exportBorderEnabled) {
    const bw = (canvasConfig.exportBorderWidth ?? 1) / scale; // consistent physical pixels regardless of scale
    ctx.globalAlpha = 1;
    ctx.strokeStyle = canvasConfig.exportBorderColor ?? '#FF0000';
    ctx.lineWidth = bw;
    const half = bw / 2;
    ctx.strokeRect(half, half, width - bw, height - bw);
  }

  const blob = await canvasToPng(exportCanvas);
  if (!blob) throw await tooLarge();
  freeCanvas(exportCanvas);
  return blob;
}
