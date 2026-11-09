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
  diffBounds,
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
import {
  PenPath,
  PenPathMode,
  Vec,
  applyPathCoverage,
  deleteNodes,
  dragSegment,
  moveNodes,
  nearestOnSegment,
  pathToSvg,
  rasterizePaths,
  resetSegment,
  segmentCount,
  segmentEnd,
  segmentPoints,
} from '../../utils/penPath';

type Mode = 'ai' | 'click' | 'brush' | 'lasso' | 'pen';

const PEN_ICONS = {
  draw: 'm4 20 3-9 9-7 4 4-7 9-9 3Zm0 0 6-6m6-10 2-2 4 4-2 2m-8 4a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8Z',
  edit: 'M8 3h12v18H5V3h3ZM3 7h4m-4 5h4m-4 5h4m3-9h6m-6 4h6m-6 4h4',
  keep: 'M4 4h16v16H4z m4 8 3 3 5-6',
  erase: 'm4 14 9-10 7 6-9 10H9Zm5-5 7 6m-5 5h9',
  nodes: 'M8 16h8M8 8l8 8M4 4h4v4H4z M4 14h4v4H4z M16 14h4v4h-4z',
  lines: 'M4 18h4l4-12h4l4 12',
  close: 'M5 5h14v14H5z M9 12l2 2 4-4',
  delete: 'M4 7h16m-10 0V4h4v3m-8 0 1 13h10l1-13m-8 4v5m4-5v5',
};

const PenIcon = ({ name }: { name: keyof typeof PEN_ICONS }) => (
  <svg
    aria-hidden="true"
    className="h-4 w-4 shrink-0"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={PEN_ICONS[name]} />
  </svg>
);

/** Desktop tab order and labels. */
const DESKTOP_MODES: { key: Mode; label: string }[] = [
  { key: 'click', label: 'Click Remove' },
  { key: 'lasso', label: 'Lasso' },
  { key: 'pen', label: 'Pen' },
  { key: 'brush', label: 'Brush Refine' },
  { key: 'ai', label: 'AI Auto' },
];

/** Phone segment order and labels. */
const MOBILE_MODES: { key: Mode; label: string }[] = [
  { key: 'ai', label: 'AI' },
  { key: 'click', label: 'Tap' },
  { key: 'lasso', label: 'Lasso' },
  { key: 'pen', label: 'Pen' },
  { key: 'brush', label: 'Brush' },
];

/** Live pen previews re-rasterize on every drag frame only for images up to this size. */
const LIVE_PEN_PREVIEW_PIXELS = 2_500_000;

/** Remembers whether pen nodes and lines are shown (one setting for all paths). */
const PEN_VIEW_KEY = 'pixelconnect_pen_view';
function loadPenView(): { nodes: boolean; lines: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(PEN_VIEW_KEY) || '{}');
    return { nodes: saved.nodes !== false, lines: saved.lines !== false };
  } catch {
    return { nodes: true, lines: true };
  }
}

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
  /** Pen paths, and the mask they cut from, before the edit. */
  pen?: { paths: PenPath[]; base: Uint8Array | null };
}

const entryBytes = (e: HistoryEntry) =>
  (e.mask?.byteLength ?? 0) + (e.pixels?.byteLength ?? 0) + (e.pen?.base?.byteLength ?? 0);

/** What the pointer currently on the preview is doing. */
type PreviewGesture =
  | { kind: 'pan'; last: GesturePoint }
  | { kind: 'brush'; last: { x: number; y: number } }
  | { kind: 'lasso' }
  | { kind: 'tap'; last: GesturePoint; moved: boolean }
  // Pen tool
  | { kind: 'pen-add'; last: GesturePoint; moved: boolean }
  | { kind: 'pen-close'; pathId: string }
  | {
      kind: 'pen-nodes';
      nodeId: string;
      /** Nodes the drag moves: the selection, including the pressed node. */
      ids: ReadonlySet<string>;
      additive: boolean;
      wasSelected: boolean;
      startImg: Vec;
      startPaths: PenPath[];
      startMask: Uint8Array;
      moved: boolean;
    }
  | { kind: 'pen-handle'; nodeId: string; which: 'hin' | 'hout'; startPaths: PenPath[]; startMask: Uint8Array; moved: boolean }
  | { kind: 'pen-segment'; pathId: string; index: number; t: number; lastImg: Vec; startPaths: PenPath[]; startMask: Uint8Array; moved: boolean }
  | { kind: 'pen-marquee'; start: GesturePoint; additive: boolean; moved: boolean };

/** What sits under the pointer in the pen overlay. */
type PenHit =
  | { kind: 'handle'; nodeId: string; which: 'hin' | 'hout' }
  | { kind: 'node'; pathId: string; nodeId: string }
  | { kind: 'segment'; pathId: string; index: number; t: number }
  | { kind: 'none' };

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
  const lassoOutlineRef = useRef<SVGPathElement>(null);
  const hasInitialFitRef = useRef(false);
  const brushCursorRef = useRef<HTMLDivElement>(null);

  // Lasso state
  const lassoPointsRef = useRef<{ x: number; y: number }[]>([]);
  const [lassoMode, setLassoMode] = useState<'erase' | 'restore'>('erase');

  // Pen tool: editable bezier paths. While any exist, the mask is derived
  // from penBaseRef (the mask under the paths) cut by the closed paths.
  const [paths, setPathsState] = useState<PenPath[]>([]);
  const pathsRef = useRef<PenPath[]>([]);
  const penBaseRef = useRef<Uint8Array | null>(null);
  const [drawingPathId, setDrawingPathId] = useState<string | null>(null);
  const [selectedNodes, setSelectedNodes] = useState<ReadonlySet<string>>(() => new Set());
  const [activeSeg, setActiveSeg] = useState<{ pathId: string; index: number } | null>(null);
  // Segment being bent (by the segment itself or one of its handles), drawn in a highlight color
  const [draggingSeg, setDraggingSeg] = useState<{ pathId: string; index: number } | null>(null);
  const [penTool, setPenTool] = useState<'draw' | 'edit'>('draw');
  const [penMode, setPenMode] = useState<PenPathMode>('erase');
  const [penAntiAlias, setPenAntiAlias] = useState(false);
  const penAntiAliasRef = useRef(penAntiAlias);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [penHover, setPenHover] = useState<Vec | null>(null); // image point under the mouse, for the rubber band
  // Global visibility for every path's nodes and lines, so the image can be seen clearly.
  // Hidden pieces also stop catching taps.
  const [showPenNodes, setShowPenNodes] = useState(() => loadPenView().nodes);
  const [showPenLines, setShowPenLines] = useState(() => loadPenView().lines);
  useEffect(() => {
    try {
      localStorage.setItem(PEN_VIEW_KEY, JSON.stringify({ nodes: showPenNodes, lines: showPenLines }));
    } catch {
      // Storage may be unavailable (private mode); the setting just won't persist.
    }
  }, [showPenNodes, showPenLines]);
  const idCounterRef = useRef(0);
  const livePenFrameRef = useRef<number | null>(null);
  /** Pen-mode keys (Delete, Enter, Escape); replaced every render. Returns true when it handled the key. */
  const penKeysRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);

  const setPaths = useCallback((next: PenPath[]) => {
    pathsRef.current = next;
    setPathsState(next);
  }, []);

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
    setPaths([]);
    penBaseRef.current = null;
    setDrawingPathId(null);
    setSelectedNodes(new Set());
    setActiveSeg(null);
    setMarquee(null);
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
  }, [isOpen, layer?.imageData, setView, setPaths]);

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
    penBaseRef.current = null;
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
    if (entry.pen) {
      inverse.pen = { paths: pathsRef.current, base: penBaseRef.current };
      setPaths(entry.pen.paths);
      penBaseRef.current = entry.pen.base;
      // Paths only stay live in the pen tool, so bring it back with them
      if (entry.pen.paths.length > 0) setMode('pen');
    }
    if (dirty) renderPreview(dirty);
    return inverse;
  }, [renderPreview, setPaths]);

  /** Drop pen selection state that points at nodes or paths an undo removed. */
  const prunePenState = useCallback(() => {
    const list = pathsRef.current;
    const ids = new Set(list.flatMap((p) => p.nodes.map((n) => n.id)));
    setSelectedNodes((prev) => new Set([...prev].filter((id) => ids.has(id))));
    const open = [...list].reverse().find((p) => !p.closed);
    setDrawingPathId(open ? open.id : null);
    setActiveSeg((prev) => (prev && list.some((p) => p.id === prev.pathId && prev.index < segmentCount(p)) ? prev : null));
  }, []);

  const handleUndo = useCallback(() => {
    if (isProcessing) return;
    const entry = undoRef.current.pop();
    if (!entry) return;
    redoRef.current.push(swapEntry(entry));
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(true);
    prunePenState();
    refreshChanged();
  }, [isProcessing, swapEntry, prunePenState, refreshChanged]);

  const handleRedo = useCallback(() => {
    if (isProcessing) return;
    const entry = redoRef.current.pop();
    if (!entry) return;
    undoRef.current.push(swapEntry(entry));
    setCanRedo(redoRef.current.length > 0);
    setCanUndo(true);
    prunePenState();
    refreshChanged();
  }, [isProcessing, swapEntry, prunePenState, refreshChanged]);

  // ─── Keyboard shortcuts (scoped to modal) ─────────────────────────────
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (penKeysRef.current?.(e)) {
        // Also keeps Delete from reaching the global shortcut that deletes layers
        e.preventDefault();
        e.stopPropagation();
        return;
      }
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
  const clearLassoOverlay = () => lassoOutlineRef.current?.removeAttribute('d');

  const drawLassoOverlay = () => {
    const points = lassoPointsRef.current;
    if (points.length < 2) return;
    const coordinates = points.map(({ x, y }) => `${x},${y}`).join(' ');
    lassoOutlineRef.current?.setAttribute('d', `M ${coordinates} Z`);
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

  // ─── Pen tool ─────────────────────────────────────────────────────────
  const newId = (prefix: string) => `${prefix}${++idCounterRef.current}`;

  /** Re-derive the mask from the pen base and the given paths. */
  const recomputePenMask = (list: PenPath[]) => {
    const mask = maskRef.current;
    const base = penBaseRef.current;
    if (!mask || !base || !imgDim) return;
    const { w, h } = imgDim;
    const antiAlias = penAntiAliasRef.current;
    const keep = rasterizePaths(list.filter((p) => p.mode === 'keep'), w, h, antiAlias);
    const erase = rasterizePaths(list.filter((p) => p.mode === 'erase'), w, h, antiAlias);
    applyPathCoverage(base, keep, erase, mask);
  };

  const cancelLivePenPreview = () => {
    if (livePenFrameRef.current !== null) {
      cancelAnimationFrame(livePenFrameRef.current);
      livePenFrameRef.current = null;
    }
  };

  /** While dragging, re-derive the mask once per frame (small images only; big ones update on release). */
  const schedulePenPreview = () => {
    if (!imgDim || imgDim.w * imgDim.h > LIVE_PEN_PREVIEW_PIXELS || livePenFrameRef.current !== null) return;
    livePenFrameRef.current = requestAnimationFrame(() => {
      livePenFrameRef.current = null;
      recomputePenMask(pathsRef.current);
      renderPreview();
    });
  };

  /**
   * Record a pen edit as one undo step. `prev` is the path list before the
   * edit; `before` is the mask before it, when a live preview has already
   * changed the mask during the drag.
   */
  const commitPen = (next: PenPath[], prev: PenPath[], before?: Uint8Array) => {
    const mask = maskRef.current;
    if (!mask || !imgDim) return;
    cancelLivePenPreview();
    const { w, h } = imgDim;
    const prevBase = penBaseRef.current;
    const beforeMask = before ?? mask.slice();
    if (next.length === 0) {
      if (penBaseRef.current) mask.set(penBaseRef.current);
      penBaseRef.current = null;
    } else {
      if (!penBaseRef.current) penBaseRef.current = mask.slice();
      recomputePenMask(next);
    }
    const rect = diffBounds(beforeMask, mask, w, h);
    const entry: HistoryEntry = { pen: { paths: prev, base: prevBase } };
    if (rect) {
      entry.rect = rect;
      entry.mask = readRegion(beforeMask, w, rect);
    }
    pushHistory(entry);
    setPaths(next);
    if (before) renderPreview();
    else if (rect) renderPreview(rect);
    refreshChanged();
  };

  /** Make the paths' cut permanent and clear them (when leaving the pen tool). */
  const bakePaths = () => {
    if (pathsRef.current.length === 0) return;
    cancelLivePenPreview();
    pushHistory({ pen: { paths: pathsRef.current, base: penBaseRef.current } });
    setPaths([]);
    penBaseRef.current = null;
    setDrawingPathId(null);
    setSelectedNodes(new Set());
    setActiveSeg(null);
  };

  const changeMode = (next: Mode) => {
    if (next === mode) return;
    if (mode === 'pen') bakePaths();
    setPenHover(null);
    setMode(next);
  };

  /** Segments whose handles are shown: next to a selected node, or the last one touched. */
  const handleSegments = (list: PenPath[]): { path: PenPath; index: number }[] => {
    const out: { path: PenPath; index: number }[] = [];
    for (const path of list) {
      for (let i = 0; i < segmentCount(path); i++) {
        const a = path.nodes[i];
        const b = path.nodes[segmentEnd(path, i)];
        const isActive = !!activeSeg && activeSeg.pathId === path.id && activeSeg.index === i;
        if (isActive || selectedNodes.has(a.id) || selectedNodes.has(b.id)) out.push({ path, index: i });
      }
    }
    return out;
  };

  /** Image point to container pixels, from the latest view. */
  const toScreenLive = (v: Vec): Vec => ({
    x: viewRef.current.pan.x + v.x * viewRef.current.zoom,
    y: viewRef.current.pan.y + v.y * viewRef.current.zoom,
  });

  /**
   * What is under a client point: a handle, a node, a segment, or nothing.
   * Touch gets bigger targets. In Draw only the nodes of the path being drawn
   * count, so a tap next to another path still places a node.
   */
  const hitTestPen = (p: GesturePoint, pointerType: string): PenHit => {
    const container = containerRef.current;
    if (!container) return { kind: 'none' };
    const rect = container.getBoundingClientRect();
    const q = { x: p.x - rect.left, y: p.y - rect.top };
    const touch = pointerType !== 'mouse';
    // Nodes and handles win outright only when pressed squarely (core radius). Otherwise a
    // nearby segment wins, so bending an edge doesn't need pixel-perfect aim even on short
    // segments; a node is still picked up within its full radius when no segment is near.
    const nodeRadius = touch ? 22 : 9;
    const nodeCoreRadius = touch ? 12 : 6;
    const segmentRadius = touch ? 28 : 12;
    const best: { d: number; hit: PenHit } = { d: Infinity, hit: { kind: 'none' } };
    if (penTool === 'draw') {
      const drawing = pathsRef.current.find((path) => path.id === drawingPathId && !path.closed);
      for (const n of showPenNodes ? drawing?.nodes ?? [] : []) {
        const s = toScreenLive(n);
        const d = Math.hypot(s.x - q.x, s.y - q.y);
        if (d <= nodeRadius && d < best.d) {
          best.d = d;
          best.hit = { kind: 'node', pathId: drawing!.id, nodeId: n.id };
        }
      }
      return best.hit;
    }
    const list = pathsRef.current;
    // Every node/handle candidate with its distance, nearest first
    const points: { d: number; hit: PenHit }[] = [];
    for (const { path, index } of showPenNodes ? handleSegments(list) : []) {
      const a = path.nodes[index];
      const b = path.nodes[segmentEnd(path, index)];
      if (a.hout) {
        const s = toScreenLive({ x: a.x + a.hout.x, y: a.y + a.hout.y });
        points.push({ d: Math.hypot(s.x - q.x, s.y - q.y), hit: { kind: 'handle', nodeId: a.id, which: 'hout' } });
      }
      if (b.hin) {
        const s = toScreenLive({ x: b.x + b.hin.x, y: b.y + b.hin.y });
        points.push({ d: Math.hypot(s.x - q.x, s.y - q.y), hit: { kind: 'handle', nodeId: b.id, which: 'hin' } });
      }
    }
    for (const path of showPenNodes ? list : []) {
      for (const n of path.nodes) {
        const s = toScreenLive(n);
        points.push({ d: Math.hypot(s.x - q.x, s.y - q.y), hit: { kind: 'node', pathId: path.id, nodeId: n.id } });
      }
    }
    // Handles before nodes on ties (a handle can sit on its node)
    points.sort((a, b) => a.d - b.d || (a.hit.kind === 'handle' ? -1 : 1));
    const nearestPoint = points[0];
    if (nearestPoint && nearestPoint.d <= nodeCoreRadius) return nearestPoint.hit;
    for (const path of showPenLines ? list : []) {
      for (let i = 0; i < segmentCount(path); i++) {
        const near = nearestOnSegment(path, i, q, toScreenLive, 64);
        if (near.dist <= segmentRadius && near.dist < best.d) {
          best.d = near.dist;
          best.hit = { kind: 'segment', pathId: path.id, index: i, t: near.t };
        }
      }
    }
    if (best.hit.kind !== 'none') return best.hit;
    if (nearestPoint && nearestPoint.d <= nodeRadius) return nearestPoint.hit;
    return best.hit;
  };

  const drawingPath = paths.find((p) => p.id === drawingPathId && !p.closed) ?? null;

  /** Add a node to the path being drawn, or start a new path. */
  const addNodeAt = (pt: Vec, pointerType: string) => {
    const prev = pathsRef.current;
    const drawing = prev.find((p) => p.id === drawingPathId && !p.closed);
    if (drawing) {
      // The second tap of a double-tap shouldn't stack a node on the last one
      const last = drawing.nodes[drawing.nodes.length - 1];
      const z = viewRef.current.zoom;
      if (Math.hypot((last.x - pt.x) * z, (last.y - pt.y) * z) < (pointerType === 'mouse' ? 3 : 8)) return;
    }
    const node = { id: newId('n'), x: pt.x, y: pt.y };
    let next: PenPath[];
    if (drawing) {
      next = prev.map((p): PenPath => (p.id === drawing.id ? { ...p, nodes: [...p.nodes, node] } : p));
    } else {
      const path: PenPath = { id: newId('p'), nodes: [node], closed: false, mode: penMode };
      next = [...prev, path];
      setDrawingPathId(path.id);
    }
    setSelectedNodes(new Set());
    setActiveSeg(null);
    commitPen(next, prev);
  };

  const closePath = (pathId: string) => {
    const prev = pathsRef.current;
    const path = prev.find((p) => p.id === pathId);
    if (!path || path.closed || path.nodes.length < 3) return;
    commitPen(prev.map((p): PenPath => (p.id === pathId ? { ...p, closed: true } : p)), prev);
    setDrawingPathId(null);
    setSelectedNodes(new Set());
    setActiveSeg(null);
    setPenTool('edit');
  };

  const deleteSelectedNodes = () => {
    if (selectedNodes.size === 0) return;
    const prev = pathsRef.current;
    const next = deleteNodes(prev, selectedNodes);
    commitPen(next, prev);
    setSelectedNodes(new Set());
    setActiveSeg(null);
    if (drawingPathId && !next.some((p) => p.id === drawingPathId)) setDrawingPathId(null);
  };

  const deletePath = (pathId: string) => {
    const prev = pathsRef.current;
    const gone = new Set(prev.find((p) => p.id === pathId)?.nodes.map((n) => n.id));
    commitPen(prev.filter((p) => p.id !== pathId), prev);
    if (drawingPathId === pathId) setDrawingPathId(null);
    setSelectedNodes((s) => new Set([...s].filter((id) => !gone.has(id))));
    setActiveSeg((a) => (a && a.pathId === pathId ? null : a));
  };

  const togglePathMode = (pathId: string) => {
    const prev = pathsRef.current;
    commitPen(prev.map((p): PenPath => (p.id === pathId ? { ...p, mode: p.mode === 'keep' ? 'erase' : 'keep' } : p)), prev);
  };

  const changePenAntiAlias = (on: boolean) => {
    setPenAntiAlias(on);
    penAntiAliasRef.current = on;
    if (pathsRef.current.some((p) => p.closed)) commitPen(pathsRef.current, pathsRef.current);
  };

  const penStart = (p: GesturePoint, e: React.PointerEvent) => {
    const mask = maskRef.current;
    const startImg = toImage(p);
    if (!mask || !startImg) return;
    const hit = hitTestPen(p, e.pointerType);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (hit.kind === 'handle') {
      const owner = pathsRef.current.find((path) => path.nodes.some((n) => n.id === hit.nodeId));
      if (owner) {
        const i = owner.nodes.findIndex((n) => n.id === hit.nodeId);
        const index = hit.which === 'hout' ? i : (i - 1 + owner.nodes.length) % owner.nodes.length;
        if (index < segmentCount(owner)) setDraggingSeg({ pathId: owner.id, index });
      }
      gestureRef.current = { kind: 'pen-handle', nodeId: hit.nodeId, which: hit.which, startPaths: pathsRef.current, startMask: mask.slice(), moved: false };
      return;
    }
    if (hit.kind === 'node') {
      const drawing = pathsRef.current.find((path) => path.id === drawingPathId && !path.closed);
      if (penTool === 'draw' && drawing && drawing.id === hit.pathId && drawing.nodes.length >= 3 && drawing.nodes[0].id === hit.nodeId) {
        gestureRef.current = { kind: 'pen-close', pathId: drawing.id };
        return;
      }
      const wasSelected = selectedNodes.has(hit.nodeId);
      const ids: ReadonlySet<string> = wasSelected
        ? selectedNodes
        : additive ? new Set([...selectedNodes, hit.nodeId]) : new Set([hit.nodeId]);
      if (!wasSelected) setSelectedNodes(ids);
      gestureRef.current = {
        kind: 'pen-nodes', nodeId: hit.nodeId, ids, additive, wasSelected, startImg,
        startPaths: pathsRef.current, startMask: mask.slice(), moved: false,
      };
      return;
    }
    if (hit.kind === 'segment') {
      setActiveSeg({ pathId: hit.pathId, index: hit.index });
      setDraggingSeg({ pathId: hit.pathId, index: hit.index });
      gestureRef.current = {
        kind: 'pen-segment', pathId: hit.pathId, index: hit.index, t: hit.t, lastImg: startImg,
        startPaths: pathsRef.current, startMask: mask.slice(), moved: false,
      };
      return;
    }
    gestureRef.current = penTool === 'draw'
      ? { kind: 'pen-add', last: p, moved: false }
      : { kind: 'pen-marquee', start: p, additive, moved: false };
  };

  const penMove = (g: PreviewGesture, p: GesturePoint, e: React.PointerEvent, dragging: boolean) => {
    if (!dragging) return;
    const pt = toImage(p);
    if (!pt) return;
    switch (g.kind) {
      case 'pen-nodes':
        g.moved = true;
        setPaths(moveNodes(g.startPaths, g.ids, pt.x - g.startImg.x, pt.y - g.startImg.y));
        schedulePenPreview();
        break;
      case 'pen-handle': {
        g.moved = true;
        const which = g.which;
        setPaths(pathsRef.current.map((path): PenPath => ({
          ...path,
          nodes: path.nodes.map((n) => {
            if (n.id !== g.nodeId) return n;
            const handle = { x: pt.x - n.x, y: pt.y - n.y };
            return which === 'hin' ? { ...n, hin: handle } : { ...n, hout: handle };
          }),
        })));
        schedulePenPreview();
        break;
      }
      case 'pen-segment': {
        g.moved = true;
        const dx = pt.x - g.lastImg.x;
        const dy = pt.y - g.lastImg.y;
        g.lastImg = pt;
        setPaths(pathsRef.current.map((path) => (path.id === g.pathId ? dragSegment(path, g.index, g.t, dx, dy) : path)));
        schedulePenPreview();
        break;
      }
      case 'pen-marquee': {
        g.moved = true;
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) setMarquee({ x0: g.start.x - rect.left, y0: g.start.y - rect.top, x1: p.x - rect.left, y1: p.y - rect.top });
        break;
      }
      case 'pen-add':
        g.moved = true;
        // Touch and pen drags on empty space pan
        if (e.pointerType !== 'mouse') panBy(p.x - g.last.x, p.y - g.last.y);
        g.last = p;
        break;
    }
  };

  const penEnd = (g: PreviewGesture, p: GesturePoint, e: React.PointerEvent) => {
    switch (g.kind) {
      case 'pen-nodes':
        if (g.moved) {
          commitPen(pathsRef.current, g.startPaths, g.startMask);
        } else if (!g.additive) {
          setSelectedNodes(new Set([g.nodeId]));
        } else if (g.wasSelected) {
          setSelectedNodes((s) => new Set([...s].filter((id) => id !== g.nodeId)));
        }
        break;
      case 'pen-handle':
      case 'pen-segment':
        setDraggingSeg(null);
        if (g.moved) commitPen(pathsRef.current, g.startPaths, g.startMask);
        break;
      case 'pen-close':
        closePath(g.pathId);
        break;
      case 'pen-add':
        if (!g.moved) {
          const pt = toImage(p);
          if (pt) addNodeAt(pt, e.pointerType);
        }
        break;
      case 'pen-marquee': {
        setMarquee(null);
        if (!g.moved) {
          if (!g.additive) {
            setSelectedNodes(new Set());
            setActiveSeg(null);
          }
          break;
        }
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) break;
        const x0 = Math.min(g.start.x, p.x) - rect.left;
        const x1 = Math.max(g.start.x, p.x) - rect.left;
        const y0 = Math.min(g.start.y, p.y) - rect.top;
        const y1 = Math.max(g.start.y, p.y) - rect.top;
        const picked = new Set<string>(g.additive ? selectedNodes : []);
        for (const path of pathsRef.current) {
          for (const n of path.nodes) {
            const s = toScreenLive(n);
            if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) picked.add(n.id);
          }
        }
        setSelectedNodes(picked);
        break;
      }
    }
  };

  /** A second finger landed mid-drag: put the paths and mask back. */
  const penCancel = (g: PreviewGesture) => {
    setDraggingSeg(null);
    if ((g.kind === 'pen-nodes' || g.kind === 'pen-handle' || g.kind === 'pen-segment') && g.moved) {
      cancelLivePenPreview();
      setPaths(g.startPaths);
      maskRef.current?.set(g.startMask);
      renderPreview();
    } else if (g.kind === 'pen-marquee') {
      setMarquee(null);
    }
  };

  /** Double-click / double-tap on a curved segment straightens it. */
  const penDoubleTap = (p: GesturePoint, e: React.PointerEvent) => {
    const hit = hitTestPen(p, e.pointerType);
    if (hit.kind !== 'segment') return;
    const prev = pathsRef.current;
    const path = prev.find((pp) => pp.id === hit.pathId);
    if (!path || (!path.nodes[hit.index].hout && !path.nodes[segmentEnd(path, hit.index)].hin)) return;
    commitPen(prev.map((pp) => (pp.id === hit.pathId ? resetSegment(pp, hit.index) : pp)), prev);
  };

  penKeysRef.current = (e: KeyboardEvent) => {
    if (mode !== 'pen') return false;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      deleteSelectedNodes();
      return true;
    }
    if (e.key === 'Enter' && drawingPathId) {
      closePath(drawingPathId);
      return true;
    }
    if (e.key === 'Escape' && (selectedNodes.size > 0 || drawingPathId || activeSeg)) {
      setSelectedNodes(new Set());
      setDrawingPathId(null);
      setActiveSeg(null);
      return true;
    }
    return false;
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
      if (mode === 'pen') {
        e.preventDefault();
        penStart(p, e);
        return;
      }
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
        clearLassoOverlay();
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
      } else if (g.kind === 'tap') {
        if (!dragging) return;
        g.moved = true;
        // Touch and pen drags pan; a mouse keeps left-drag inert as before
        if (e.pointerType !== 'mouse') panBy(p.x - g.last.x, p.y - g.last.y);
        g.last = p;
      } else {
        penMove(g, p, e, dragging);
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
      } else if (g.kind === 'tap') {
        if (!g.moved && mode === 'click') {
          const pt = toImage(p);
          if (pt) removeRegionAt(pt);
        }
      } else {
        penEnd(g, p, e);
      }
    },
    onCancel: () => {
      const g = gestureRef.current;
      gestureRef.current = null;
      if (!g) return;
      if (g.kind === 'pan') setIsPanning(false);
      else if (g.kind === 'brush') {
        revertBrushStroke();
        hideBrushRing();
      } else if (g.kind === 'lasso') {
        lassoPointsRef.current = [];
        clearLassoOverlay();
      } else {
        penCancel(g);
      }
    },
    onDoubleTap: (p, e) => {
      if (mode === 'pen') penDoubleTap(p, e);
    },
    onHover: (p) => {
      if (mode === 'brush') showBrushRing(p);
      if (mode === 'pen' && penTool === 'draw' && drawingPathId) setPenHover(toImage(p));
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
    if (mode === 'pen') return penTool === 'draw' ? 'cursor-crosshair' : 'cursor-default';
    return 'cursor-default';
  };

  // ─── Pen overlay (screen space, so nodes keep their size at any zoom) ──
  const screenOf = (v: Vec): Vec => ({ x: pan.x + v.x * zoom, y: pan.y + v.y * zoom });
  const nodeHalf = isMobile ? 6 : 4;
  const handleRadius = isMobile ? 6 : 4;
  const penOverlay = mode === 'pen' ? (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" style={{ zIndex: 5 }} data-region="pen-overlay">
      {/* Lines are 1 screen px at any zoom: the overlay is drawn in screen space */}
      {showPenLines && paths.map((path) => {
        const d = pathToSvg(path, screenOf);
        const isSelected = path.nodes.some((n) => selectedNodes.has(n.id));
        const color = path.mode === 'keep' ? '#4ade80' : '#f87171';
        const fill = !path.closed ? 'none' : path.mode === 'keep' ? 'rgba(74, 222, 128, 0.10)' : 'rgba(248, 113, 113, 0.15)';
        return (
          <path
            key={path.id}
            data-path-id={path.id}
            d={d}
            fill={fill}
            stroke={isSelected ? '#60a5fa' : color}
            strokeWidth={1}
            strokeLinejoin="round"
            strokeDasharray={path.closed ? undefined : '6 4'}
          />
        );
      })}
      {showPenLines && draggingSeg && (() => {
        const path = paths.find((p) => p.id === draggingSeg.pathId);
        if (!path || draggingSeg.index >= segmentCount(path)) return null;
        const [p0, c1, c2, p3] = segmentPoints(path, draggingSeg.index).map(screenOf);
        return (
          <path
            data-dragging-segment
            d={`M${p0.x} ${p0.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p3.x} ${p3.y}`}
            fill="none"
            stroke="#fbbf24"
            strokeWidth={1}
          />
        );
      })()}
      {showPenLines && drawingPath && penHover && penTool === 'draw' && (() => {
        const a = screenOf(drawingPath.nodes[drawingPath.nodes.length - 1]);
        const b = screenOf(penHover);
        return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#e5e7eb" strokeWidth={1} strokeDasharray="4 3" />;
      })()}
      {handleSegments(paths).map(({ path, index }) => {
        const [p0, c1, c2, p3] = segmentPoints(path, index).map(screenOf);
        const a = path.nodes[index];
        const b = path.nodes[segmentEnd(path, index)];
        return (
          <g key={`${path.id}-h${index}`}>
            {a.hout && showPenLines && <line x1={p0.x} y1={p0.y} x2={c1.x} y2={c1.y} stroke="#93c5fd" strokeWidth={1} />}
            {a.hout && showPenNodes && (
              <circle cx={c1.x} cy={c1.y} r={handleRadius} fill="#1e3a8a" stroke="#ffffff" strokeWidth={1} data-handle={`${a.id}:hout`} />
            )}
            {b.hin && showPenLines && <line x1={p3.x} y1={p3.y} x2={c2.x} y2={c2.y} stroke="#93c5fd" strokeWidth={1} />}
            {b.hin && showPenNodes && (
              <circle cx={c2.x} cy={c2.y} r={handleRadius} fill="#1e3a8a" stroke="#ffffff" strokeWidth={1} data-handle={`${b.id}:hin`} />
            )}
          </g>
        );
      })}
      {showPenNodes && paths.map((path) =>
        path.nodes.map((n, i) => {
          const s = screenOf(n);
          const isSelected = selectedNodes.has(n.id);
          const closable = drawingPath?.id === path.id && i === 0 && path.nodes.length >= 3;
          return (
            <g key={n.id}>
              {closable && <circle cx={s.x} cy={s.y} r={nodeHalf + 6} fill="none" stroke="#facc15" strokeWidth={1} />}
              <rect
                x={s.x - nodeHalf}
                y={s.y - nodeHalf}
                width={nodeHalf * 2}
                height={nodeHalf * 2}
                fill={isSelected ? '#60a5fa' : '#111827'}
                stroke="#ffffff"
                strokeWidth={1}
                data-node-id={n.id}
                data-selected={isSelected || undefined}
              />
            </g>
          );
        }),
      )}
      {marquee && (
        <rect
          x={Math.min(marquee.x0, marquee.x1)}
          y={Math.min(marquee.y0, marquee.y1)}
          width={Math.abs(marquee.x1 - marquee.x0)}
          height={Math.abs(marquee.y1 - marquee.y0)}
          fill="rgba(96, 165, 250, 0.12)"
          stroke="#60a5fa"
          strokeDasharray="4 3"
        />
      )}
    </svg>
  ) : null;

  // ─── Pen controls ─────────────────────────────────────────────────────
  const canClosePath = !!drawingPath && drawingPath.nodes.length >= 3;
  const penControls = (size: 'sm' | 'lg') => {
    // Same visual language as the Text and Shape modals: captioned sections,
    // equal-width option grids, solid blue for the chosen option.
    const phone = size === 'lg';
    const caption = 'text-xs font-semibold text-gray-400 uppercase';
    const option = (selected: boolean) =>
      `flex items-center justify-center gap-1.5 rounded font-medium transition-colors ${
        phone ? 'h-9 text-sm' : 'py-1.5 text-xs'
      } ${selected ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`;
    const textAction = 'text-[11px] text-blue-400 hover:text-blue-300 disabled:text-gray-600 disabled:cursor-not-allowed';
    const section = (label: string, ariaLabel: string, children: React.ReactNode) => (
      <div className="space-y-1.5 min-w-0">
        <div className={caption}>{label}</div>
        <div className="grid grid-cols-2 gap-1" role="group" aria-label={ariaLabel}>{children}</div>
      </div>
    );
    const hint = penTool === 'draw'
      ? `${phone ? 'Tap' : 'Click'} to place nodes; ${phone ? 'tap' : 'click'} the first node to close the path.`
      : `Drag nodes or ${phone ? 'drag a box' : 'Shift-click / drag a box'} to select several. Drag a segment to bend it; ${phone ? 'double-tap' : 'double-click'} to straighten.`;
    return (
      <div className="space-y-3">
        <div className={`grid gap-x-4 gap-y-3 ${phone ? 'grid-cols-2' : 'grid-cols-4'}`}>
          {section('Tool', 'Pen tool', (['draw', 'edit'] as const).map((tool) => (
            <button
              key={tool}
              data-pen-tool={tool}
              onClick={() => setPenTool(tool)}
              aria-pressed={penTool === tool}
              className={option(penTool === tool)}
            >
              <PenIcon name={tool} />
              {tool === 'draw' ? 'Draw' : 'Edit'}
            </button>
          )))}
          {section('New paths', 'New paths', (['erase', 'keep'] as const).map((operation) => (
            <button
              key={operation}
              onClick={() => setPenMode(operation)}
              aria-pressed={penMode === operation}
              aria-label={operation === 'keep' ? 'Keep inside' : 'Erase inside'}
              title={operation === 'keep' ? 'New paths keep what is inside and remove the rest' : 'New paths erase what is inside'}
              className={option(penMode === operation)}
            >
              <PenIcon name={operation} />
              {operation === 'keep' ? 'Keep' : 'Erase'}
            </button>
          )))}
          {section('Show', 'Show on preview', (
            <>
              <button
                id="btn-pen-show-nodes"
                onClick={() => setShowPenNodes((v) => !v)}
                aria-pressed={showPenNodes}
                title="Show or hide every node and handle (hidden ones can't be grabbed)"
                className={option(showPenNodes)}
              >
                <PenIcon name="nodes" />
                Nodes
              </button>
              <button
                id="btn-pen-show-lines"
                onClick={() => setShowPenLines((v) => !v)}
                aria-pressed={showPenLines}
                title="Show or hide every path line and its tint (hidden ones can't be grabbed)"
                className={option(showPenLines)}
              >
                <PenIcon name="lines" />
                Lines
              </button>
            </>
          ))}
          {section('Edges', 'Path edges', (
            <>
              <button
                id="btn-pen-edges-crisp"
                onClick={() => penAntiAlias && changePenAntiAlias(false)}
                aria-pressed={!penAntiAlias}
                title="Every pixel is fully kept or fully removed (best for pixel art)"
                className={option(!penAntiAlias)}
              >
                Crisp
              </button>
              <button
                id="btn-pen-edges-smooth"
                onClick={() => !penAntiAlias && changePenAntiAlias(true)}
                aria-pressed={penAntiAlias}
                title="Anti-aliased edges"
                className={option(penAntiAlias)}
              >
                Smooth
              </button>
            </>
          ))}
        </div>

        <p className="text-[11px] text-gray-500">{hint}</p>

        {paths.length > 0 && (
          <div className="space-y-1.5 border-t border-gray-700 pt-3">
            <div className="flex items-center gap-3">
              <span className={`${caption} flex-1`}>Paths</span>
              <button onClick={() => drawingPath && closePath(drawingPath.id)} disabled={!canClosePath} className={textAction}>
                Close path
              </button>
              <button onClick={deleteSelectedNodes} disabled={selectedNodes.size === 0} className={textAction}>
                Delete {selectedNodes.size > 1 ? `${selectedNodes.size} nodes` : 'node'}
              </button>
            </div>
            <div className={`grid gap-1 ${phone ? 'grid-cols-1 max-h-[5.25rem] overflow-y-auto' : 'grid-cols-2 max-h-[4.25rem] overflow-y-auto'}`} data-region="pen-paths">
              {paths.map((path, i) => {
                const isSelected = path.nodes.some((n) => selectedNodes.has(n.id));
                return (
                  <div
                    key={path.id}
                    className={`flex items-center gap-2 rounded px-2 ${phone ? 'h-10' : 'h-8'} ${
                      isSelected ? 'bg-gray-700 ring-1 ring-blue-500' : 'bg-gray-800'
                    }`}
                  >
                    <button
                      onClick={() => setSelectedNodes(new Set(path.nodes.map((n) => n.id)))}
                      className="flex-1 min-w-0 text-left text-xs text-gray-200 truncate"
                      title="Select every node of this path"
                    >
                      Path {i + 1}
                      <span className="text-gray-500"> · {path.nodes.length} nodes{path.closed ? '' : ' · open'}</span>
                    </button>
                    <button
                      onClick={() => togglePathMode(path.id)}
                      className="flex items-center gap-1.5 rounded border border-gray-600 bg-gray-700 px-2 py-0.5 text-[11px] text-gray-200 hover:bg-gray-600"
                      title="Switch between keeping and erasing the inside"
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${path.mode === 'keep' ? 'bg-green-400' : 'bg-red-400'}`} />
                      {path.mode === 'keep' ? 'Keep' : 'Erase'}
                    </button>
                    <button
                      onClick={() => deletePath(path.id)}
                      className="text-gray-500 hover:text-red-400"
                      aria-label={`Delete path ${i + 1}`}
                      title="Delete path"
                    >
                      <PenIcon name="delete" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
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
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch' && !gestureRef.current) hideBrushRing();
          if (penHover) setPenHover(null);
        }}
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
        </div>
        {mode === 'lasso' && imgDim && (
          <svg
            aria-hidden="true"
            data-region="lasso-overlay"
            className="absolute pointer-events-none overflow-hidden"
            style={{ left: pan.x, top: pan.y }}
            width={imgDim.w * zoom}
            height={imgDim.h * zoom}
            viewBox={`0 0 ${imgDim.w} ${imgDim.h}`}
          >
            <path
              ref={lassoOutlineRef}
              fill={lassoMode === 'erase' ? 'rgba(255, 0, 0, 0.15)' : 'rgba(0, 255, 0, 0.15)'}
              stroke={lassoMode === 'erase' ? '#f87171' : '#4ade80'}
              strokeWidth={1}
              strokeDasharray="6 4"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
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
        {penOverlay}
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
        case 'pen':
          return penControls('lg');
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
            className="px-4 h-9 text-sm font-semibold text-white bg-blue-600 rounded-md disabled:opacity-40"
          >
            Apply
          </button>
        }
      >
        <div className="flex flex-col h-full text-gray-200">
          {errorBanner}
          {previewArea}
          <div className="border-t border-gray-700 bg-panel-bg px-3 py-2 space-y-2">
            {/* Mode switch */}
            <div className="grid grid-cols-5 gap-1 p-1 bg-gray-900 rounded-lg" role="tablist">
              {MOBILE_MODES.map(({ key, label }) => (
                <button
                  key={key}
                  data-mode={key}
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => changeMode(key)}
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
              onClick={() => changeMode(key)}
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

          {mode === 'pen' && (
            penControls('sm')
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
