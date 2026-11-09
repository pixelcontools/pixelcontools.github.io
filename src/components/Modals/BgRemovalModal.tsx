import React, { useEffect, useRef, useState, useCallback } from 'react';
import DraggableModal from './DraggableModal';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';
import { useIsMobile } from '../../hooks/useIsMobile';
import { GesturePoint, usePointerGestures } from '../../hooks/usePointerGestures';
import {
  Rect,
  alphaOf,
  combineAiAlpha,
  compositePreview,
  floodFill,
  fullRect,
  masksEqual,
  nextPaint,
  polygonCoverage,
  readRegion,
  regionEquals,
  unionRect,
  writeRegion,
} from '../../utils/alphaMask';

type Mode = 'ai' | 'click' | 'brush' | 'lasso';

/** Desktop tab order and labels. */
const DESKTOP_MODES: { key: Mode; label: string }[] = [
  { key: 'click', label: 'Click Remove' },
  { key: 'lasso', label: 'Lasso' },
  { key: 'brush', label: 'Brush Refine' },
  { key: 'ai', label: 'AI Auto' },
];

/** Phone segment order and labels. */
const MOBILE_MODES: { key: Mode; label: string }[] = [
  { key: 'ai', label: 'AI' },
  { key: 'click', label: 'Tap' },
  { key: 'lasso', label: 'Lasso' },
  { key: 'brush', label: 'Brush' },
];

interface BgRemovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

/** Undo steps kept while the modal is open. */
const MAX_UNDO_STEPS = 30;
/** Byte budget for undo snapshots, so a large photo can't exhaust a phone's memory. */
const MAX_UNDO_BYTES = 160 * 1024 * 1024;

/** Preview zoom range (1 = actual size). */
const PREVIEW_MIN_ZOOM = 0.02;
const PREVIEW_MAX_ZOOM = 40;
const clampPreviewZoom = (z: number) => Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, z));

/**
 * One undo step: what an edit overwrote. Applying a step restores it and
 * returns the inverse step (used for redo).
 */
interface HistoryEntry {
  /** Region of the alpha mask and its bytes before the edit. */
  rect?: Rect;
  mask?: Uint8Array;
  /** Whole RGBA color buffer before the edit (only the corner-fill heatmap recolors pixels). */
  pixels?: Uint8ClampedArray;
}

const entryBytes = (e: HistoryEntry) => (e.mask?.byteLength ?? 0) + (e.pixels?.byteLength ?? 0);

/** What the pointer currently on the preview is doing. */
type PreviewGesture =
  | { kind: 'pan'; last: GesturePoint }
  | { kind: 'brush'; last: { x: number; y: number } }
  | { kind: 'lasso' }
  | { kind: 'tap'; last: GesturePoint; moved: boolean };

/** Load an HTMLImageElement from a data-url */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

// ─── Component ──────────────────────────────────────────────────────────────

const BgRemovalModal: React.FC<BgRemovalModalProps> = ({ isOpen, onClose, layer }) => {
  const updateLayer = useCompositorStore((state) => state.updateLayer);
  const layers = useCompositorStore((state) => state.project.layers);
  const cropCanvasToLayers = useCompositorStore((state) => state.cropCanvasToLayers);
  const isMobile = useIsMobile();

  // Mode & processing state
  const [mode, setMode] = useState<Mode>('click');
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  // Decoded image. Large buffers live in refs so edits don't re-render React.
  // Colors are decoded once; every tool edits only the alpha mask.
  const origPixelsRef = useRef<Uint8ClampedArray | null>(null); // RGBA as decoded on open
  const pixelsRef = useRef<Uint8ClampedArray | null>(null); // working colors (=== orig unless the heatmap recolored)
  const origAlphaRef = useRef<Uint8Array | null>(null);
  const maskRef = useRef<Uint8Array | null>(null);
  const previewRef = useRef<ImageData | null>(null); // composite over the checkerboard
  const [imgDim, setImgDim] = useState<{ w: number; h: number } | null>(null);

  // Undo / redo history (capped)
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  // AI: the last matte is kept so the edge threshold can be re-applied without re-running the model
  const [crispEdges, setCrispEdges] = useState(true);
  const [edgeThreshold, setEdgeThreshold] = useState(128);
  const crispRef = useRef(crispEdges);
  const thresholdRef = useRef(edgeThreshold);
  const lastAiRef = useRef<{ ai: Uint8Array; base: Uint8Array; entry: HistoryEntry } | null>(null);

  // Click-to-remove tolerance
  const [tolerance, setTolerance] = useState(30);
  // Legacy corner-flood heatmap
  const [makeHeatmap, setMakeHeatmap] = useState(false);

  // Brush settings
  const [brushSize, setBrushSize] = useState(16);
  const [brushMode, setBrushMode] = useState<'erase' | 'restore'>('erase');
  const strokeRef = useRef<{ snapshot: Uint8Array; dirty: Rect | null } | null>(null);

  // Pan & zoom. viewRef mirrors the state so gesture frames between renders see the latest values.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  const [isPanning, setIsPanning] = useState(false);
  const gestureRef = useRef<PreviewGesture | null>(null);

  // Refs
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const hasInitialFitRef = useRef(false);
  const brushCursorRef = useRef<HTMLDivElement>(null);

  // Lasso state
  const lassoPointsRef = useRef<{ x: number; y: number }[]>([]);
  const [lassoMode, setLassoMode] = useState<'erase' | 'restore'>('erase');

  const setView = useCallback((nextZoom: number, nextPan: { x: number; y: number }) => {
    viewRef.current = { zoom: nextZoom, pan: nextPan };
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  // ─── Decode the layer when the modal opens ────────────────────────────
  useEffect(() => {
    if (!isOpen || !layer?.imageData) return;
    let cancelled = false;
    setErrorText(null);
    setStatusText(null);
    setDownloadProgress(null);
    setMakeHeatmap(false);
    setView(viewRef.current.zoom, { x: 0, y: 0 });
    undoRef.current = [];
    redoRef.current = [];
    lastAiRef.current = null;
    strokeRef.current = null;
    gestureRef.current = null;
    setCanUndo(false);
    setCanRedo(false);
    setHasChanges(false);
    hasInitialFitRef.current = false;
    setImgDim(null);

    (async () => {
      try {
        const img = await loadImage(layer.imageData);
        if (cancelled) return;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const cvs = document.createElement('canvas');
        cvs.width = w;
        cvs.height = h;
        const ctx = cvs.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D is unavailable');
        ctx.drawImage(img, 0, 0);
        const pixels = ctx.getImageData(0, 0, w, h).data;
        origPixelsRef.current = pixels;
        pixelsRef.current = pixels;
        origAlphaRef.current = alphaOf(pixels, w * h);
        maskRef.current = origAlphaRef.current.slice();
        previewRef.current = new ImageData(w, h);
        setImgDim({ w, h });
      } catch (err) {
        if (!cancelled) setErrorText(`Could not read this layer's image: ${errorMessage(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, layer?.imageData, setView]);

  // Release the buffers when the modal closes
  useEffect(() => {
    if (isOpen) return;
    origPixelsRef.current = null;
    pixelsRef.current = null;
    origAlphaRef.current = null;
    maskRef.current = null;
    previewRef.current = null;
    undoRef.current = [];
    redoRef.current = [];
    lastAiRef.current = null;
  }, [isOpen]);

  // ─── Preview rendering ────────────────────────────────────────────────
  /** Re-composite a region (default: everything) and push it to the preview canvas. */
  const renderPreview = useCallback((rect?: Rect) => {
    const cvs = canvasRef.current;
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    const preview = previewRef.current;
    if (!cvs || !pixels || !mask || !preview) return;
    const r = rect ?? fullRect(preview.width, preview.height);
    compositePreview(pixels, mask, preview.data, preview.width, r);
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(preview, 0, 0, r.x, r.y, r.w, r.h);
  }, []);

  useEffect(() => {
    const cvs = canvasRef.current;
    if (!imgDim || !cvs) return;
    cvs.width = imgDim.w;
    cvs.height = imgDim.h;
    renderPreview();
  }, [imgDim, renderPreview, isMobile]);

  /** Apply/Reset are enabled when the mask or the colors differ from the original. */
  const refreshChanged = useCallback(() => {
    const mask = maskRef.current;
    const orig = origAlphaRef.current;
    setHasChanges(!!mask && !!orig && (pixelsRef.current !== origPixelsRef.current || !masksEqual(mask, orig)));
  }, []);

  // ─── History ──────────────────────────────────────────────────────────
  const pushHistory = useCallback((entry: HistoryEntry) => {
    const undo = undoRef.current;
    undo.push(entry);
    let bytes = undo.reduce((sum, e) => sum + entryBytes(e), 0);
    while (undo.length > MAX_UNDO_STEPS || (bytes > MAX_UNDO_BYTES && undo.length > 1)) {
      bytes -= entryBytes(undo.shift()!);
    }
    redoRef.current = [];
    setCanUndo(true);
    setCanRedo(false);
  }, []);

  /** Restore what `entry` saved and return the step that undoes the restore. */
  const swapEntry = useCallback((entry: HistoryEntry): HistoryEntry => {
    const mask = maskRef.current;
    const preview = previewRef.current;
    const inverse: HistoryEntry = {};
    if (!mask || !preview) return inverse;
    let dirty: Rect | null = null;
    if (entry.rect && entry.mask) {
      inverse.rect = entry.rect;
      inverse.mask = readRegion(mask, preview.width, entry.rect);
      writeRegion(mask, preview.width, entry.rect, entry.mask);
      dirty = entry.rect;
    }
    if (entry.pixels && pixelsRef.current) {
      inverse.pixels = pixelsRef.current;
      pixelsRef.current = entry.pixels;
      dirty = fullRect(preview.width, preview.height);
    }
    if (dirty) renderPreview(dirty);
    return inverse;
  }, [renderPreview]);

  const handleUndo = useCallback(() => {
    if (isProcessing) return;
    const entry = undoRef.current.pop();
    if (!entry) return;
    redoRef.current.push(swapEntry(entry));
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(true);
    refreshChanged();
  }, [isProcessing, swapEntry, refreshChanged]);

  const handleRedo = useCallback(() => {
    if (isProcessing) return;
    const entry = redoRef.current.pop();
    if (!entry) return;
    undoRef.current.push(swapEntry(entry));
    setCanRedo(redoRef.current.length > 0);
    setCanUndo(true);
    refreshChanged();
  }, [isProcessing, swapEntry, refreshChanged]);

  // ─── Keyboard shortcuts (scoped to modal) ─────────────────────────────
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === 'z' && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          handleUndo();
        } else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') {
          e.preventDefault();
          e.stopPropagation();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', handler, true); // capture phase
    return () => window.removeEventListener('keydown', handler, true);
  }, [isOpen, handleUndo, handleRedo]);

  // ─── View (pan & zoom) ────────────────────────────────────────────────
  const fitPreviewToScreen = useCallback(() => {
    const container = containerRef.current;
    if (!imgDim || !container) return;
    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;
    if (containerWidth <= 0 || containerHeight <= 0) return;
    const fit = clampPreviewZoom(Math.min(containerWidth / imgDim.w, containerHeight / imgDim.h) * 0.9);
    setView(fit, {
      x: (containerWidth - imgDim.w * fit) / 2,
      y: (containerHeight - imgDim.h * fit) / 2,
    });
  }, [imgDim, setView]);

  // Fit zoom only on initial open (not on every edit)
  useEffect(() => {
    if (imgDim && containerRef.current && !hasInitialFitRef.current) {
      if (containerRef.current.clientWidth > 0 && containerRef.current.clientHeight > 0) {
        fitPreviewToScreen();
        hasInitialFitRef.current = true;
      }
    }
  }, [imgDim, fitPreviewToScreen]);

  const resetPreviewZoom = useCallback(() => {
    setView(1, { x: 0, y: 0 });
  }, [setView]);

  /** Zoom by `factor`, keeping the container point (cx, cy) fixed (default: the view center). */
  const zoomAround = useCallback((factor: number, cx?: number, cy?: number) => {
    const container = containerRef.current;
    if (!container) return;
    const { zoom: z0, pan: p0 } = viewRef.current;
    const z1 = clampPreviewZoom(z0 * factor);
    const ax = cx ?? container.clientWidth / 2;
    const ay = cy ?? container.clientHeight / 2;
    setView(z1, { x: ax - (ax - p0.x) * (z1 / z0), y: ay - (ay - p0.y) * (z1 / z0) });
  }, [setView]);

  const panBy = (dx: number, dy: number) => {
    const { zoom: z, pan: p } = viewRef.current;
    setView(z, { x: p.x + dx, y: p.y + dy });
  };

  const handleWheel = (e: React.WheelEvent) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    // Zoom around the point under the cursor
    zoomAround(e.deltaY > 0 ? 1 / 1.12 : 1.12, e.clientX - rect.left, e.clientY - rect.top);
  };

  /** Image-space point under a client point. */
  const toImage = (p: GesturePoint): { x: number; y: number } | null => {
    const container = containerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    const { zoom: z, pan: off } = viewRef.current;
    return { x: (p.x - rect.left - off.x) / z, y: (p.y - rect.top - off.y) / z };
  };

  // ─── AI Auto-Remove ───────────────────────────────────────────────────
  const handleAiRemove = async () => {
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    if (!pixels || !mask || !imgDim) return;
    const { w, h } = imgDim;
    setIsProcessing(true);
    setErrorText(null);
    setStatusText('Loading AI model (first run downloads ~40 MB)...');
    setDownloadProgress(0);

    try {
      const { removeBackground: aiRemoveBackground } = await import('@imgly/background-removal');

      setStatusText('Processing image...');

      // Hand the model raw RGBA and ask for raw RGBA back. That skips the
      // library's PNG decode and encode: colors never round-trip, and it never
      // calls OffscreenCanvas.convertToBlob, which older Safari doesn't have.
      const input = new Uint8ClampedArray(pixels);
      for (let i = 0; i < w * h; i++) input[i * 4 + 3] = mask[i];
      const resultBlob: Blob = await aiRemoveBackground(
        new Blob([input], { type: `image/x-rgba8;width=${w};height=${h}` }),
        {
          model: 'isnet_quint8',
          output: { format: 'image/x-rgba8' },
          progress: (key: string, current: number, total: number) => {
            if (total > 0) {
              const pct = Math.round((current / total) * 100);
              setDownloadProgress(pct);
              if (key.includes('onnx') || key.includes('model')) {
                setStatusText(`Downloading model... ${pct}%`);
              } else {
                setStatusText(`Processing... ${pct}%`);
              }
            }
          },
        },
      );
      const out = new Uint8Array(await resultBlob.arrayBuffer());
      if (out.length !== w * h * 4) throw new Error(`Unexpected AI result size (${out.length} bytes)`);
      const liveMask = maskRef.current;
      if (!liveMask) return; // modal closed while the model ran

      const ai = new Uint8Array(w * h);
      for (let i = 0; i < ai.length; i++) ai[i] = out[i * 4 + 3];
      const base = liveMask.slice();
      // Undo is pushed only now that a result exists, so a failed run leaves no step behind.
      const entry: HistoryEntry = { rect: fullRect(w, h), mask: base };
      combineAiAlpha(base, ai, liveMask, crispRef.current, thresholdRef.current);
      pushHistory(entry);
      lastAiRef.current = { ai, base, entry };
      renderPreview();
      refreshChanged();
    } catch (err) {
      console.error('AI BG removal failed:', err);
      setErrorText(`AI background removal failed to load: ${errorMessage(err)}. Try the Click or Brush tools instead.`);
    } finally {
      setStatusText(null);
      setDownloadProgress(null);
      setIsProcessing(false);
    }
  };

  // Re-apply the last AI matte when Crisp edges or the threshold changes,
  // as long as nothing else was done after the AI run.
  useEffect(() => {
    crispRef.current = crispEdges;
    thresholdRef.current = edgeThreshold;
    const last = lastAiRef.current;
    const mask = maskRef.current;
    if (!last || !mask) return;
    if (undoRef.current[undoRef.current.length - 1] !== last.entry) return;
    combineAiAlpha(last.base, last.ai, mask, crispEdges, edgeThreshold);
    renderPreview();
    refreshChanged();
  }, [crispEdges, edgeThreshold, renderPreview, refreshChanged]);

  // ─── Flood fills ──────────────────────────────────────────────────────
  /** Make every filled pixel transparent; returns the undo step, or null if nothing changed. */
  const clearFilled = (filled: Uint8Array, bounds: Rect): HistoryEntry | null => {
    const mask = maskRef.current;
    if (!mask || !imgDim) return null;
    const { w } = imgDim;
    const before = readRegion(mask, w, bounds);
    let changed = false;
    for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
      for (let x = bounds.x; x < bounds.x + bounds.w; x++) {
        const i = y * w + x;
        if (filled[i] && mask[i] !== 0) {
          mask[i] = 0;
          changed = true;
        }
      }
    }
    return changed ? { rect: bounds, mask: before } : null;
  };

  // ─── Legacy Corner Flood-Fill (kept as option under click mode) ───────
  const handleLegacyRemove = async () => {
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    if (!pixels || !mask || !imgDim) return;
    const { w, h } = imgDim;
    setIsProcessing(true);
    setErrorText(null);
    setStatusText('Processing...');
    await nextPaint();
    try {
      // Seeds: a 3x3 block in each corner, each with its own reference color
      const seeds: { x: number; y: number }[] = [];
      for (const [cx, cy] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
        for (let y = Math.max(0, cy - 1); y <= Math.min(h - 1, cy + 1); y++) {
          for (let x = Math.max(0, cx - 1); x <= Math.min(w - 1, cx + 1); x++) seeds.push({ x, y });
        }
      }
      const { filled, bounds } = floodFill(pixels, mask, w, h, seeds, tolerance);
      const entry: HistoryEntry = (bounds && clearFilled(filled, bounds)) || {};
      if (makeHeatmap) {
        // Heatmap: paint every kept pixel solid red
        const recolored = new Uint8ClampedArray(pixels);
        for (let i = 0; i < w * h; i++) {
          if (!filled[i] && mask[i] > 0) {
            recolored[i * 4] = 255;
            recolored[i * 4 + 1] = 0;
            recolored[i * 4 + 2] = 0;
          }
        }
        entry.pixels = pixels;
        pixelsRef.current = recolored;
      }
      if (entry.mask || entry.pixels) {
        pushHistory(entry);
        renderPreview();
        refreshChanged();
      }
    } catch (err) {
      setErrorText(`Corner flood-fill failed: ${errorMessage(err)}`);
    } finally {
      setIsProcessing(false);
      setStatusText(null);
    }
  };

  // ─── Click-to-Remove ──────────────────────────────────────────────────
  const removeRegionAt = async (pt: { x: number; y: number }) => {
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    if (isProcessing || !pixels || !mask || !imgDim) return;
    if (pt.x < 0 || pt.y < 0 || pt.x >= imgDim.w || pt.y >= imgDim.h) return;

    setIsProcessing(true);
    setStatusText('Removing region...');
    await nextPaint();
    try {
      const { filled, bounds } = floodFill(pixels, mask, imgDim.w, imgDim.h, [pt], tolerance);
      const entry = bounds ? clearFilled(filled, bounds) : null;
      if (entry && bounds) {
        pushHistory(entry);
        renderPreview(bounds);
        refreshChanged();
      }
    } catch (err) {
      setErrorText(`Click removal failed: ${errorMessage(err)}`);
    } finally {
      setIsProcessing(false);
      setStatusText(null);
    }
  };

  // ─── Brush ────────────────────────────────────────────────────────────
  /** Paint one brush dab onto the alpha mask; returns the touched rectangle. */
  const paintBrushMask = (x: number, y: number, mask: Uint8Array, w: number, h: number, erase: boolean): Rect | null => {
    const origAlpha = origAlphaRef.current;
    if (!origAlpha) return null;
    const radius = brushSize / 2;
    const rSq = radius * radius;
    const x0 = Math.max(0, Math.floor(x - radius));
    const y0 = Math.max(0, Math.floor(y - radius));
    const x1 = Math.min(w - 1, Math.ceil(x + radius));
    const y1 = Math.min(h - 1, Math.ceil(y + radius));
    if (x1 < x0 || y1 < y0) return null;

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px - x, dy = py - y;
        if (dx * dx + dy * dy <= rSq) {
          // Restore brings back the image's original alpha
          mask[py * w + px] = erase ? 0 : origAlpha[py * w + px];
        }
      }
    }
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  };

  /** Paint dabs from `from` to `to` (image space), then refresh the touched area. */
  const paintSegment = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const mask = maskRef.current;
    const stroke = strokeRef.current;
    if (!mask || !imgDim || !stroke) return;
    const { w, h } = imgDim;
    const erase = brushMode === 'erase';

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const step = Math.max(1, brushSize / 4);
    const steps = Math.ceil(dist / step);

    // Accumulate the dirty rect across all dabs, then composite once
    let dirty: Rect | null = null;
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      dirty = unionRect(dirty, paintBrushMask(from.x + dx * t, from.y + dy * t, mask, w, h, erase));
    }
    if (dirty) {
      stroke.dirty = unionRect(stroke.dirty, dirty);
      renderPreview(dirty);
    }
  };

  /** Finish a stroke: record one undo step covering everything it touched. */
  const commitBrushStroke = () => {
    const stroke = strokeRef.current;
    strokeRef.current = null;
    const mask = maskRef.current;
    if (!stroke || !stroke.dirty || !mask || !imgDim) return;
    const before = readRegion(stroke.snapshot, imgDim.w, stroke.dirty);
    if (regionEquals(mask, imgDim.w, stroke.dirty, before)) return; // stroke changed nothing
    pushHistory({ rect: stroke.dirty, mask: before });
    refreshChanged();
  };

  /** Drop a stroke that turned into a pinch. */
  const revertBrushStroke = () => {
    const stroke = strokeRef.current;
    strokeRef.current = null;
    const mask = maskRef.current;
    if (!stroke || !stroke.dirty || !mask || !imgDim) return;
    writeRegion(mask, imgDim.w, stroke.dirty, readRegion(stroke.snapshot, imgDim.w, stroke.dirty));
    renderPreview(stroke.dirty);
  };

  /** Show the brush-size ring centered on a client point. */
  const showBrushRing = (p: GesturePoint) => {
    const container = containerRef.current;
    const el = brushCursorRef.current;
    if (!container || !el) return;
    const rect = container.getBoundingClientRect();
    const size = brushSize * viewRef.current.zoom;
    el.style.left = `${p.x - rect.left - size / 2}px`;
    el.style.top = `${p.y - rect.top - size / 2}px`;
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.display = 'block';
  };

  const hideBrushRing = () => {
    if (brushCursorRef.current) brushCursorRef.current.style.display = 'none';
  };

  // Hide brush cursor when leaving brush mode
  useEffect(() => {
    if (mode !== 'brush') hideBrushRing();
  }, [mode]);

  // ─── Lasso ────────────────────────────────────────────────────────────
  const clearLassoOverlay = () => {
    const overlay = overlayCanvasRef.current;
    if (overlay) {
      const ctx = overlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
    }
  };

  const drawLassoOverlay = () => {
    const overlay = overlayCanvasRef.current;
    const cvs = canvasRef.current;
    if (!overlay || !cvs) return;
    overlay.width = cvs.width;
    overlay.height = cvs.height;
    const ctx = overlay.getContext('2d')!;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const pts = lassoPointsRef.current;
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    // Draw closing line back to start
    ctx.lineTo(pts[0].x, pts[0].y);
    // Fill with semi-transparent overlay
    ctx.fillStyle = lassoMode === 'erase' ? 'rgba(255, 0, 0, 0.15)' : 'rgba(0, 255, 0, 0.15)';
    ctx.fill();
    // Stroke the path; keep it about 2 screen pixels wide at any zoom
    ctx.strokeStyle = lassoMode === 'erase' ? 'rgba(255, 80, 80, 0.9)' : 'rgba(80, 255, 80, 0.9)';
    ctx.lineWidth = Math.max(1, 2 / viewRef.current.zoom);
    ctx.setLineDash([6 / viewRef.current.zoom, 4 / viewRef.current.zoom]);
    ctx.stroke();
  };

  const finishLasso = () => {
    const pts = lassoPointsRef.current;
    lassoPointsRef.current = [];
    clearLassoOverlay();
    const mask = maskRef.current;
    const origAlpha = origAlphaRef.current;
    if (pts.length < 3 || !imgDim || !mask || !origAlpha) return;

    const { w, h } = imgDim;
    const poly = polygonCoverage(pts, w, h);
    if (!poly) return;
    const { rect, coverage } = poly;
    const before = readRegion(mask, w, rect);
    let changed = false;
    for (let ry = 0; ry < rect.h; ry++) {
      for (let rx = 0; rx < rect.w; rx++) {
        if (coverage[ry * rect.w + rx] === 0) continue;
        const i = (rect.y + ry) * w + rect.x + rx;
        const value = lassoMode === 'erase' ? 0 : origAlpha[i];
        if (mask[i] !== value) {
          mask[i] = value;
          changed = true;
        }
      }
    }
    if (!changed) return;
    pushHistory({ rect, mask: before });
    renderPreview(rect);
    refreshChanged();
  };

  // ─── Pointer input on the preview ─────────────────────────────────────
  // Mouse, pen and one finger drive the active tool; middle/right mouse
  // drag pans; two fingers pinch-zoom and pan. In Tap and AI modes a
  // one-finger drag pans too.
  const previewGestures = usePointerGestures({
    onStart: (p, e) => {
      if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
        e.preventDefault();
        gestureRef.current = { kind: 'pan', last: p };
        setIsPanning(true);
        return;
      }
      if (e.button !== 0 || isProcessing || !imgDim) return false;
      const pt = toImage(p);
      if (!pt) return false;
      if (mode === 'brush') {
        const mask = maskRef.current;
        if (!mask) return false;
        e.preventDefault();
        strokeRef.current = { snapshot: mask.slice(), dirty: null };
        gestureRef.current = { kind: 'brush', last: pt };
        paintSegment(pt, pt);
        showBrushRing(p);
        return;
      }
      if (mode === 'lasso') {
        e.preventDefault();
        lassoPointsRef.current = [pt];
        gestureRef.current = { kind: 'lasso' };
        return;
      }
      gestureRef.current = { kind: 'tap', last: p, moved: false };
    },
    onMove: (p, e, dragging) => {
      const g = gestureRef.current;
      if (!g) return;
      if (g.kind === 'pan') {
        panBy(p.x - g.last.x, p.y - g.last.y);
        g.last = p;
      } else if (g.kind === 'brush') {
        const pt = toImage(p);
        if (pt) {
          paintSegment(g.last, pt);
          g.last = pt;
        }
        showBrushRing(p);
      } else if (g.kind === 'lasso') {
        const pt = toImage(p);
        if (pt) {
          lassoPointsRef.current.push(pt);
          drawLassoOverlay();
        }
      } else if (dragging) {
        g.moved = true;
        // Touch and pen drags pan; a mouse keeps left-drag inert as before
        if (e.pointerType !== 'mouse') panBy(p.x - g.last.x, p.y - g.last.y);
        g.last = p;
      }
    },
    onEnd: (p, e) => {
      const g = gestureRef.current;
      gestureRef.current = null;
      if (!g) return;
      if (g.kind === 'pan') {
        setIsPanning(false);
      } else if (g.kind === 'brush') {
        commitBrushStroke();
        if (e.pointerType !== 'mouse') hideBrushRing();
      } else if (g.kind === 'lasso') {
        finishLasso();
      } else if (!g.moved && mode === 'click') {
        const pt = toImage(p);
        if (pt) removeRegionAt(pt);
      }
    },
    onCancel: () => {
      const g = gestureRef.current;
      gestureRef.current = null;
      if (!g) return;
      if (g.kind === 'pan') setIsPanning(false);
      if (g.kind === 'brush') {
        revertBrushStroke();
        hideBrushRing();
      }
      if (g.kind === 'lasso') {
        lassoPointsRef.current = [];
        clearLassoOverlay();
      }
    },
    onHover: (p) => {
      if (mode === 'brush') showBrushRing(p);
    },
    onPinch: ({ center, prevCenter, scale }) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const { zoom: z0, pan: p0 } = viewRef.current;
      const z1 = clampPreviewZoom(z0 * scale);
      // Keep the image point under the previous midpoint under the current one
      const ix = (prevCenter.x - rect.left - p0.x) / z0;
      const iy = (prevCenter.y - rect.top - p0.y) / z0;
      setView(z1, { x: center.x - rect.left - ix * z1, y: center.y - rect.top - iy * z1 });
    },
  });

  // ─── Apply final result ───────────────────────────────────────────────
  const handleApply = () => {
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    if (!pixels || !mask || !imgDim || !hasChanges) return;
    // Encode once: original colors + edited alpha
    const out = new ImageData(imgDim.w, imgDim.h);
    out.data.set(pixels);
    for (let i = 0; i < mask.length; i++) out.data[i * 4 + 3] = mask[i];
    const cvs = document.createElement('canvas');
    cvs.width = imgDim.w;
    cvs.height = imgDim.h;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(out, 0, 0);
    updateLayer(layer.id, { imageData: cvs.toDataURL('image/png') });
    // Auto-crop canvas when there's only one layer
    if (layers.length === 1) {
      setTimeout(() => { cropCanvasToLayers(); window.fitCanvasToScreen?.(); }, 50);
    }
    onClose();
  };

  // ─── Reset to original ────────────────────────────────────────────────
  const handleReset = () => {
    const mask = maskRef.current;
    const origAlpha = origAlphaRef.current;
    if (!mask || !origAlpha || !imgDim || !hasChanges) return;
    const entry: HistoryEntry = { rect: fullRect(imgDim.w, imgDim.h), mask: mask.slice() };
    if (pixelsRef.current && pixelsRef.current !== origPixelsRef.current) {
      entry.pixels = pixelsRef.current;
      pixelsRef.current = origPixelsRef.current;
    }
    mask.set(origAlpha);
    pushHistory(entry);
    setErrorText(null);
    setStatusText(null);
    renderPreview();
    refreshChanged();
  };

  // ─── Cursor style ─────────────────────────────────────────────────────
  const getCursorClass = () => {
    if (isPanning) return 'cursor-grabbing';
    if (mode === 'click') return 'cursor-crosshair';
    if (mode === 'brush') return 'cursor-none';
    if (mode === 'lasso') return 'cursor-crosshair';
    return 'cursor-default';
  };

  // ─── Shared pieces ────────────────────────────────────────────────────
  const errorBanner = errorText && (
    <div data-bg-error className="px-4 py-2 bg-red-900/40 border-b border-red-700 text-xs text-red-300 flex items-start gap-2">
      <span className="font-bold text-red-400 mt-px">!</span>
      <span className="flex-1">{errorText}</span>
      <button onClick={() => setErrorText(null)} className="text-red-400 hover:text-red-200 shrink-0">✕</button>
    </div>
  );

  const previewArea = (
    <div className="flex-1 min-h-0 relative">
      {/* Status overlay */}
      {(isProcessing || statusText) && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 gap-3">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm font-medium text-white">{statusText || 'Processing...'}</span>
          </div>
          {downloadProgress !== null && downloadProgress < 100 && (
            <div className="w-48 h-2 bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-300"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Preview container with pan & zoom */}
      <div
        ref={containerRef}
        data-region="bg-preview"
        className={`w-full h-full overflow-hidden bg-gray-900 relative ${getCursorClass()}`}
        style={{ touchAction: 'none' }}
        {...previewGestures}
        onPointerLeave={(e) => { if (e.pointerType !== 'touch' && !gestureRef.current) hideBrushRing(); }}
        onWheel={handleWheel}
        onContextMenu={e => e.preventDefault()}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            display: 'inline-block',
            position: 'relative',
          }}
        >
          <canvas
            ref={canvasRef}
            style={{ display: 'block', imageRendering: zoom > 2 ? 'pixelated' : 'auto' }}
          />
          {/* Lasso overlay canvas — sits on top of main canvas */}
          <canvas
            ref={overlayCanvasRef}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              imageRendering: zoom > 2 ? 'pixelated' : 'auto',
            }}
          />
        </div>
        {/* Brush size ring — positioned via ref, no React re-renders */}
        <div
          ref={brushCursorRef}
          style={{
            position: 'absolute',
            display: 'none',
            border: '1.5px solid rgba(255, 255, 255, 0.8)',
            borderRadius: '50%',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.5)',
            willChange: 'left, top, width, height',
          }}
        />
        {isMobile && (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 text-[11px] text-gray-300 pointer-events-none">
            Pinch to zoom · two fingers to pan
          </span>
        )}
      </div>
    </div>
  );

  const eraseRestoreToggle = (value: 'erase' | 'restore', onChange: (v: 'erase' | 'restore') => void, size: 'sm' | 'lg') => (
    <div className="flex rounded overflow-hidden border border-gray-600 flex-shrink-0">
      {(['erase', 'restore'] as const).map((v) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`${size === 'lg' ? 'px-3 h-9 text-sm' : 'px-3 py-1.5 text-xs'} font-medium transition-colors ${
            value === v
              ? (v === 'erase' ? 'bg-red-600 text-white' : 'bg-green-600 text-white')
              : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
          }`}
        >
          {v === 'erase' ? 'Erase' : 'Restore'}
        </button>
      ))}
    </div>
  );

  // ─── Phone layout ─────────────────────────────────────────────────────
  if (isMobile) {
    const mobileSettings = (() => {
      switch (mode) {
        case 'ai':
          return (
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-sm text-gray-300 whitespace-nowrap">
                <input
                  id="input-bg-crisp-edges"
                  type="checkbox"
                  checked={crispEdges}
                  onChange={e => setCrispEdges(e.target.checked)}
                  className="w-4 h-4 rounded bg-gray-700 border-gray-600 accent-blue-500"
                />
                Crisp
              </label>
              <input
                id="input-bg-edge-threshold"
                type="range" min="1" max="254" value={edgeThreshold}
                disabled={!crispEdges}
                onChange={e => setEdgeThreshold(Number(e.target.value))}
                aria-label="Crisp edge threshold"
                className="flex-1 min-w-0 accent-blue-500 disabled:opacity-40"
              />
              <span className="text-xs text-gray-400 w-9 text-right">{Math.round((edgeThreshold / 255) * 100)}%</span>
              <button
                onClick={handleAiRemove}
                disabled={isProcessing || !imgDim}
                className="px-3 h-9 text-sm font-semibold text-white bg-blue-600 rounded-md disabled:opacity-50 flex-shrink-0"
              >
                Remove BG
              </button>
            </div>
          );
        case 'click':
          return (
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-400">Tolerance</span>
              <input
                type="range" min="1" max="255" value={tolerance}
                onChange={e => setTolerance(Number(e.target.value))}
                aria-label="Tolerance"
                className="flex-1 min-w-0 accent-blue-500"
              />
              <span className="text-xs text-gray-400 w-7 text-right">{tolerance}</span>
              <button
                onClick={handleLegacyRemove}
                disabled={isProcessing || !imgDim}
                className="px-3 h-9 text-sm text-gray-200 bg-gray-700 rounded-md disabled:opacity-50 flex-shrink-0"
                title="Auto-remove from corners"
              >
                Corners
              </button>
            </div>
          );
        case 'lasso':
          return (
            <div className="flex items-center gap-3">
              {eraseRestoreToggle(lassoMode, setLassoMode, 'lg')}
              <span className="text-xs text-gray-500">Draw around an area with one finger</span>
            </div>
          );
        case 'brush':
          return (
            <div className="flex items-center gap-2">
              {eraseRestoreToggle(brushMode, setBrushMode, 'lg')}
              <input
                type="range" min="1" max="100" value={brushSize}
                onChange={e => setBrushSize(Number(e.target.value))}
                aria-label="Brush size"
                className="flex-1 min-w-0 accent-blue-500"
              />
              <span className="text-xs text-gray-400 w-10 text-right">{brushSize}px</span>
            </div>
          );
      }
    })();

    const smallBtn = 'h-9 px-3 text-sm text-gray-200 bg-gray-700 rounded-md disabled:opacity-30';
    return (
      <DraggableModal
        isOpen={isOpen}
        title="Background Removal"
        onClose={onClose}
        modalId="modal-bg-removal"
        noPadding
        headerActions={
          <button
            id="btn-bg-apply"
            onClick={handleApply}
            disabled={isProcessing || !hasChanges}
            className="px-4 h-8 mr-1 text-sm font-semibold text-white bg-blue-600 rounded-md disabled:opacity-40"
          >
            Apply
          </button>
        }
      >
        <div className="flex flex-col h-full text-gray-200">
          {errorBanner}
          {previewArea}
          <div
            className="border-t border-gray-700 bg-panel-bg px-3 pt-2 space-y-2"
            style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
          >
            {/* Mode switch */}
            <div className="grid grid-cols-4 gap-1 p-1 bg-gray-900 rounded-lg" role="tablist">
              {MOBILE_MODES.map(({ key, label }) => (
                <button
                  key={key}
                  data-mode={key}
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => setMode(key)}
                  className={`h-9 rounded-md text-sm font-medium transition-colors ${
                    mode === key ? 'bg-blue-600 text-white' : 'text-gray-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {mobileSettings}
            {/* History and zoom */}
            <div className="flex items-center gap-1.5">
              <button onClick={handleUndo} disabled={isProcessing || !canUndo} className={smallBtn}>Undo</button>
              <button onClick={handleRedo} disabled={isProcessing || !canRedo} className={smallBtn}>Redo</button>
              <button onClick={handleReset} disabled={isProcessing || !hasChanges} className={smallBtn}>Reset</button>
              <div className="flex-1" />
              <button onClick={() => zoomAround(1 / 1.25)} className={`${smallBtn} px-0 w-9`} aria-label="Zoom out">−</button>
              <span className="text-xs text-gray-400 w-11 text-center">{Math.round(zoom * 100)}%</span>
              <button onClick={() => zoomAround(1.25)} className={`${smallBtn} px-0 w-9`} aria-label="Zoom in">+</button>
              <button onClick={fitPreviewToScreen} className={smallBtn}>Fit</button>
            </div>
          </div>
        </div>
      </DraggableModal>
    );
  }

  // ─── Desktop layout ───────────────────────────────────────────────────
  return (
    <DraggableModal isOpen={isOpen} title="Background Removal" onClose={onClose} modalId="modal-bg-removal">
      <div className="flex flex-col h-full text-gray-200">
        {/* Mode tabs */}
        <div className="flex border-b border-gray-700 bg-gray-800/50">
          {DESKTOP_MODES.map(({ key, label }) => (
            <button
              key={key}
              data-mode={key}
              onClick={() => setMode(key)}
              className={`flex-1 px-3 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                mode === key
                  ? 'border-blue-500 text-blue-400 bg-gray-700/50'
                  : 'border-transparent text-gray-400 hover:text-gray-200 hover:bg-gray-700/30'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {errorBanner}
        {previewArea}

        {/* Bottom controls */}
        <div className="border-t border-gray-700 px-4 py-3 space-y-3">
          {/* Zoom bar */}
          <div className="flex items-center gap-2 text-xs">
            <button onClick={() => zoomAround(1 / 1.25)} className="px-1.5 py-0.5 text-gray-400 hover:text-white bg-gray-700 rounded">−</button>
            <span className="text-gray-400 min-w-[40px] text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={() => zoomAround(1.25)} className="px-1.5 py-0.5 text-gray-400 hover:text-white bg-gray-700 rounded">+</button>
            <button
              onClick={fitPreviewToScreen}
              className="text-gray-400 hover:text-white bg-gray-700 rounded px-2 py-0.5"
              title="Fit to screen"
            >
              Fit
            </button>
            <button
              onClick={resetPreviewZoom}
              className="text-gray-400 hover:text-white bg-gray-700 rounded px-2 py-0.5"
              title="Reset zoom"
            >
              Reset
            </button>
            <span className="text-gray-500 ml-1">Middle-click to pan, scroll to zoom</span>
          </div>

          {/* Mode-specific controls */}
          {mode === 'ai' && (
            <div className="space-y-2">
              <p className="text-xs text-gray-400">
                Uses a neural network to automatically detect and remove the background. The model (~40 MB) downloads on first use and is cached by the browser.
              </p>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer whitespace-nowrap" title="Keep each pixel's exact color and make it either fully kept or fully removed. Best for pixel art.">
                  <input
                    id="input-bg-crisp-edges"
                    type="checkbox"
                    checked={crispEdges}
                    onChange={e => setCrispEdges(e.target.checked)}
                    className="w-3.5 h-3.5 rounded bg-gray-700 border-gray-600 accent-blue-500"
                  />
                  Crisp edges
                </label>
                <label htmlFor="input-bg-edge-threshold" className={`text-xs whitespace-nowrap ${crispEdges ? 'text-gray-400' : 'text-gray-600'}`}>
                  Threshold: {Math.round((edgeThreshold / 255) * 100)}%
                </label>
                <input
                  id="input-bg-edge-threshold"
                  type="range" min="1" max="254" value={edgeThreshold}
                  disabled={!crispEdges}
                  onChange={e => setEdgeThreshold(Number(e.target.value))}
                  className="flex-1 h-1.5 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="How sure the model must be before a pixel is kept. Lower keeps more of the soft edge."
                />
              </div>
              <button
                onClick={handleAiRemove}
                disabled={isProcessing || !imgDim}
                className="w-full px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {isProcessing ? 'Processing...' : 'Remove Background (AI)'}
              </button>
            </div>
          )}

          {mode === 'click' && (
            <div className="space-y-2">
              <p className="text-xs text-gray-400">
                Click on any region to flood-fill remove it. Adjust tolerance to control how aggressively similar colors are erased.
              </p>
              <div className="flex items-center gap-3">
                <label className="text-xs text-gray-400 whitespace-nowrap">Tolerance: {tolerance}</label>
                <input
                  type="range" min="1" max="255" value={tolerance}
                  onChange={e => setTolerance(Number(e.target.value))}
                  className="flex-1 h-1.5 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={handleLegacyRemove}
                  disabled={isProcessing || !imgDim}
                  className="px-3 py-1.5 text-xs font-medium text-gray-300 bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50 transition-colors"
                >
                  Auto-Remove from Corners
                </button>
                <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer">
                  <input
                    type="checkbox" checked={makeHeatmap}
                    onChange={e => setMakeHeatmap(e.target.checked)}
                    className="w-3.5 h-3.5 rounded bg-gray-700 border-gray-600 accent-blue-500"
                  />
                  Heatmap
                </label>
              </div>
            </div>
          )}

          {mode === 'lasso' && (
            <div className="space-y-2">
              <p className="text-xs text-gray-400">
                Draw a freehand selection around an area to erase or restore it. The region fills when you release the mouse.
              </p>
              <div className="flex items-center gap-3">
                {eraseRestoreToggle(lassoMode, setLassoMode, 'sm')}
                <span className="text-xs text-gray-500">Draw around an area, then release to apply</span>
              </div>
            </div>
          )}

          {mode === 'brush' && (
            <div className="space-y-2">
              <p className="text-xs text-gray-400">
                Paint over areas to erase or restore them. Use after AI or Click removal to refine edges.
              </p>
              <div className="flex items-center gap-3">
                {eraseRestoreToggle(brushMode, setBrushMode, 'sm')}
                <label className="text-xs text-gray-400 whitespace-nowrap">Size: {brushSize}px</label>
                <input
                  type="range" min="1" max="100" value={brushSize}
                  onChange={e => setBrushSize(Number(e.target.value))}
                  className="flex-1 h-1.5 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2">
              <button
                onClick={handleReset}
                disabled={isProcessing || !hasChanges}
                className="px-3 py-1.5 text-xs font-medium text-gray-300 bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-30 transition-colors"
              >
                Reset
              </button>
              <button
                onClick={handleUndo}
                disabled={isProcessing || !canUndo}
                className="px-2.5 py-1.5 text-xs font-medium text-gray-300 bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-30 transition-colors"
                title="Undo (Ctrl+Z)"
              >
                Undo
              </button>
              <button
                onClick={handleRedo}
                disabled={isProcessing || !canRedo}
                className="px-2.5 py-1.5 text-xs font-medium text-gray-300 bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-30 transition-colors"
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
              >
                Redo
              </button>
            </div>
            <div className="flex gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-gray-300 bg-gray-700 rounded hover:bg-gray-600 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleApply}
                disabled={isProcessing || !hasChanges}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};

export default BgRemovalModal;
