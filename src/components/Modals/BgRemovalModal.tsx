import React, { useEffect, useRef, useState, useCallback } from 'react';
import DraggableModal from './DraggableModal';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';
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

interface BgRemovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

/** Undo steps kept while the modal is open. */
const MAX_UNDO_STEPS = 30;
/** Byte budget for undo snapshots, so a large photo can't exhaust a phone's memory. */
const MAX_UNDO_BYTES = 160 * 1024 * 1024;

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
  const [isBrushing, setIsBrushing] = useState(false);
  const strokeRef = useRef<{ snapshot: Uint8Array; dirty: Rect | null } | null>(null);

  // Pan & zoom
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  // Refs
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const lastBrushPosRef = useRef<{ x: number; y: number } | null>(null);
  const hasInitialFitRef = useRef(false);
  const brushCursorRef = useRef<HTMLDivElement>(null);

  // Lasso state
  const [isLassoing, setIsLassoing] = useState(false);
  const lassoPointsRef = useRef<{ x: number; y: number }[]>([]);
  const [lassoMode, setLassoMode] = useState<'erase' | 'restore'>('erase');

  // ─── Decode the layer when the modal opens ────────────────────────────
  useEffect(() => {
    if (!isOpen || !layer?.imageData) return;
    let cancelled = false;
    setErrorText(null);
    setStatusText(null);
    setDownloadProgress(null);
    setMakeHeatmap(false);
    setPan({ x: 0, y: 0 });
    undoRef.current = [];
    redoRef.current = [];
    lastAiRef.current = null;
    strokeRef.current = null;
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
  }, [isOpen, layer?.imageData]);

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
  }, [imgDim, renderPreview]);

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

  // Hide brush cursor when leaving brush mode
  useEffect(() => {
    if (mode !== 'brush' && brushCursorRef.current) {
      brushCursorRef.current.style.display = 'none';
    }
  }, [mode]);

  // Fit zoom only on initial open (not on every edit)
  useEffect(() => {
    if (imgDim && containerRef.current && !hasInitialFitRef.current) {
      const cw = containerRef.current.clientWidth;
      const ch = containerRef.current.clientHeight;
      if (cw > 0 && ch > 0) {
        const fit = Math.max(0.05, Math.min(cw / imgDim.w, ch / imgDim.h) * 0.9);
        setZoom(fit);
        // Center the image in the container
        setPan({
          x: (cw - imgDim.w * fit) / 2,
          y: (ch - imgDim.h * fit) / 2,
        });
        hasInitialFitRef.current = true;
      }
    }
  }, [imgDim]);

  const fitPreviewToScreen = useCallback(() => {
    const container = containerRef.current;
    if (!imgDim || !container) return;
    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;
    if (containerWidth <= 0 || containerHeight <= 0) return;
    const fit = Math.max(0.05, Math.min(containerWidth / imgDim.w, containerHeight / imgDim.h) * 0.9);
    setZoom(fit);
    setPan({
      x: (containerWidth - imgDim.w * fit) / 2,
      y: (containerHeight - imgDim.h * fit) / 2,
    });
  }, [imgDim]);

  const resetPreviewZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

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

  // ─── Click-to-Remove handler ──────────────────────────────────────────
  const handleCanvasClick = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pixels = pixelsRef.current;
    const mask = maskRef.current;
    if (mode !== 'click' || isProcessing || !pixels || !mask || !imgDim || !canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const scaleX = canvasRef.current.width / rect.width;
    const scaleY = canvasRef.current.height / rect.height;
    const cx = (e.clientX - rect.left) * scaleX;
    const cy = (e.clientY - rect.top) * scaleY;

    setIsProcessing(true);
    setStatusText('Removing region...');
    await nextPaint();
    try {
      const { filled, bounds } = floodFill(pixels, mask, imgDim.w, imgDim.h, [{ x: cx, y: cy }], tolerance);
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

  // ─── Brush handlers ───────────────────────────────────────────────────
  const getImageCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cvs = canvasRef.current;
    if (!cvs) return null;
    const rect = cvs.getBoundingClientRect();
    const scaleX = cvs.width / rect.width;
    const scaleY = cvs.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  /** Paint one brush dab onto the alpha mask; returns the touched rectangle. */
  const paintBrushMask = (x: number, y: number, mask: Uint8Array, w: number, h: number, value: number): Rect | null => {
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
          mask[py * w + px] = value === 0 ? 0 : origAlphaRef.current![py * w + px];
        }
      }
    }
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  };

  /** Paint dabs from `from` to `to`, then refresh the touched area. */
  const paintSegment = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const mask = maskRef.current;
    const stroke = strokeRef.current;
    if (!mask || !imgDim || !stroke) return;
    const { w, h } = imgDim;
    const value = brushMode === 'erase' ? 0 : 255;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const step = Math.max(1, brushSize / 4);
    const steps = Math.ceil(dist / step);

    // Accumulate the dirty rect across all dabs, then composite once
    let dirty: Rect | null = null;
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      dirty = unionRect(dirty, paintBrushMask(from.x + dx * t, from.y + dy * t, mask, w, h, value));
    }
    if (dirty) {
      stroke.dirty = unionRect(stroke.dirty, dirty);
      renderPreview(dirty);
    }
  };

  const handleBrushDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (mode !== 'brush' || isProcessing || !maskRef.current) return;
    if (e.button !== 0) return; // left-click only
    e.preventDefault();
    const pos = getImageCoords(e);
    if (!pos) return;
    setIsBrushing(true);
    strokeRef.current = { snapshot: maskRef.current.slice(), dirty: null };
    lastBrushPosRef.current = pos;
    paintSegment(pos, pos);
  };

  const handleBrushMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isBrushing || mode !== 'brush') return;
    const pos = getImageCoords(e);
    if (!pos) return;
    if (lastBrushPosRef.current) {
      paintSegment(lastBrushPosRef.current, pos);
    }
    lastBrushPosRef.current = pos;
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

  const handleBrushUp = () => {
    if (isBrushing && mode === 'brush') {
      commitBrushStroke();
    }
    setIsBrushing(false);
    lastBrushPosRef.current = null;
  };

  // ─── Lasso handlers ───────────────────────────────────────────────────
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
    // Stroke the path
    ctx.strokeStyle = lassoMode === 'erase' ? 'rgba(255, 80, 80, 0.9)' : 'rgba(80, 255, 80, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
  };

  const handleLassoDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (mode !== 'lasso' || isProcessing) return;
    if (e.button !== 0) return;
    e.preventDefault();
    const pos = getImageCoords(e);
    if (!pos) return;
    setIsLassoing(true);
    lassoPointsRef.current = [pos];
  };

  const handleLassoMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isLassoing || mode !== 'lasso') return;
    const pos = getImageCoords(e);
    if (!pos) return;
    lassoPointsRef.current.push(pos);
    drawLassoOverlay();
  };

  const handleLassoUp = () => {
    if (!isLassoing || mode !== 'lasso') return;
    setIsLassoing(false);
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

  // ─── Pan handlers (middle-click or right-click) ───────────────────────
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    // Mouse position relative to container
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY > 0 ? 1 / 1.12 : 1.12;
    setZoom(prevZoom => {
      const newZoom = Math.max(0.05, Math.min(10, prevZoom * factor));
      const scale = newZoom / prevZoom;
      // Adjust pan so the point under the cursor stays fixed
      setPan(prev => ({
        x: mx - scale * (mx - prev.x),
        y: my - scale * (my - prev.y),
      }));
      return newZoom;
    });
  };

  const handlePanStart = (e: React.MouseEvent) => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    }
  };

  const handlePanMove = (e: React.MouseEvent) => {
    if (!isPanning) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
  };

  const handlePanEnd = () => {
    setIsPanning(false);
  };

  // ─── Mouse handlers dispatch ──────────────────────────────────────────
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || e.button === 2) {
      handlePanStart(e);
      return;
    }
    if (mode === 'brush') {
      handleBrushDown(e);
    }
    if (mode === 'lasso') {
      handleLassoDown(e);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isPanning) {
      handlePanMove(e);
      return;
    }
    if (mode === 'brush' && isBrushing) {
      handleBrushMove(e);
    }
    if (mode === 'lasso' && isLassoing) {
      handleLassoMove(e);
    }
  };

  const handleCanvasMouseUp = () => {
    if (isPanning) {
      handlePanEnd();
      return;
    }
    if (mode === 'brush') {
      handleBrushUp();
    }
    if (mode === 'lasso') {
      handleLassoUp();
    }
  };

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

  // ─── Render ───────────────────────────────────────────────────────────
  return (
    <DraggableModal isOpen={isOpen} title="Background Removal" onClose={onClose} modalId="modal-bg-removal">
      <div className="flex flex-col h-full text-gray-200">
        {/* Mode tabs */}
        <div className="flex border-b border-gray-700 bg-gray-800/50">
          {([
            { key: 'click' as Mode, label: 'Click Remove' },
            { key: 'lasso' as Mode, label: 'Lasso' },
            { key: 'brush' as Mode, label: 'Brush Refine' },
            { key: 'ai' as Mode, label: 'AI Auto' },
          ]).map(({ key, label }) => (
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

        {/* Error banner */}
        {errorText && (
          <div data-bg-error className="px-4 py-2 bg-red-900/40 border-b border-red-700 text-xs text-red-300 flex items-start gap-2">
            <span className="font-bold text-red-400 mt-px">!</span>
            <span className="flex-1">{errorText}</span>
            <button onClick={() => setErrorText(null)} className="text-red-400 hover:text-red-200 shrink-0">✕</button>
          </div>
        )}

        {/* Preview area */}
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
            className="w-full h-full overflow-hidden bg-gray-900 relative"
            onWheel={handleWheel}
            onMouseDown={handlePanStart}
            onMouseMove={(e) => {
              handlePanMove(e);
              // Update brush cursor via direct DOM manipulation (no React re-render)
              if (mode === 'brush' && containerRef.current && brushCursorRef.current) {
                const rect = containerRef.current.getBoundingClientRect();
                const cx = e.clientX - rect.left;
                const cy = e.clientY - rect.top;
                const size = brushSize * zoom;
                const el = brushCursorRef.current;
                el.style.left = `${cx - size / 2}px`;
                el.style.top = `${cy - size / 2}px`;
                el.style.width = `${size}px`;
                el.style.height = `${size}px`;
                el.style.display = 'block';
              }
            }}
            onMouseUp={handlePanEnd}
            onMouseLeave={() => {
              handlePanEnd();
              if (brushCursorRef.current) brushCursorRef.current.style.display = 'none';
            }}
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
                className={getCursorClass()}
                onClick={(mode === 'click' && !isProcessing) ? handleCanvasClick : undefined}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={handleCanvasMouseUp}
                onMouseLeave={handleCanvasMouseUp}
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
            {/* Brush size cursor overlay — positioned via ref, no React re-renders */}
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
          </div>
        </div>

        {/* Bottom controls */}
        <div className="border-t border-gray-700 px-4 py-3 space-y-3">
          {/* Zoom bar */}
          <div className="flex items-center gap-2 text-xs">
            <button onClick={() => setZoom(z => Math.max(0.05, z - 0.25))} className="px-1.5 py-0.5 text-gray-400 hover:text-white bg-gray-700 rounded">−</button>
            <span className="text-gray-400 min-w-[40px] text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom(z => Math.min(10, z + 0.25))} className="px-1.5 py-0.5 text-gray-400 hover:text-white bg-gray-700 rounded">+</button>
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
                <div className="flex rounded overflow-hidden border border-gray-600">
                  <button
                    onClick={() => setLassoMode('erase')}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                      lassoMode === 'erase' ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    Erase
                  </button>
                  <button
                    onClick={() => setLassoMode('restore')}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                      lassoMode === 'restore' ? 'bg-green-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    Restore
                  </button>
                </div>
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
                <div className="flex rounded overflow-hidden border border-gray-600">
                  <button
                    onClick={() => setBrushMode('erase')}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                      brushMode === 'erase' ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    Erase
                  </button>
                  <button
                    onClick={() => setBrushMode('restore')}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                      brushMode === 'restore' ? 'bg-green-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    Restore
                  </button>
                </div>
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
