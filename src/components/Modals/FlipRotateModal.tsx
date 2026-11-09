import React, { useState, useEffect, useRef, useCallback } from 'react';
import DraggableModal from './DraggableModal';
import { useStackedLayout } from '../../hooks/useIsMobile';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';
import { rotateAndFlipImage } from '../../utils/imageProcessing';

interface FlipRotateModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

const CANVAS_PREVIEW_LAYER_ID = '__modify_canvas_preview__';
const PRESET_ANGLES = [0, 15, 30, 45, 90, 135, 180, 225, 270, 315];

/** Normalise any angle into the [0, 360) range. */
const normalizeAngle = (v: number): number => ((v % 360) + 360) % 360;

const FlipRotateModal: React.FC<FlipRotateModalProps> = ({ isOpen, onClose, layer }) => {
  // On a portrait phone the preview goes on top and the controls scroll below it
  const isStacked = useStackedLayout();
  const addLayer = useCompositorStore((s) => s.addLayer);
  const updateLayer = useCompositorStore((s) => s.updateLayer);
  const removeLayer = useCompositorStore((s) => s.removeLayer);

  const [rotation, setRotation] = useState<number>(0);
  const [flipH, setFlipH] = useState<boolean>(false);
  const [flipV, setFlipV] = useState<boolean>(false);
  const [previewOnCanvas, setPreviewOnCanvas] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  // Baked (rasterised) result of the current transform — used for the on-canvas
  // preview layer and as a cache. The in-modal preview uses a live CSS transform
  // for instant feedback, so it does not depend on this.
  const bakedRef = useRef<{ dataUrl: string; width: number; height: number } | null>(null);
  const [bakedVersion, setBakedVersion] = useState(0); // bumps when bakedRef updates

  const previewUpdateTimeoutRef = useRef<number | null>(null);
  const originalVisibilityRef = useRef<boolean>(true);
  // Geometry of the target layer captured when the modal opens. Visibility is
  // toggled while previewing, but position/size stay fixed, so we can keep the
  // artwork centred on its original centre point.
  const originalGeoRef = useRef<{ x: number; y: number; width: number; height: number; opacity: number }>({
    x: 0, y: 0, width: 0, height: 0, opacity: 1,
  });

  // Rotation-by-drag bookkeeping (see handleRotateStart).
  const dragRef = useRef<{ centerX: number; centerY: number; startPointerDeg: number; startRotation: number } | null>(null);
  const [isDraggingRotate, setIsDraggingRotate] = useState(false);
  const rotationRef = useRef(rotation);
  useEffect(() => { rotationRef.current = rotation; }, [rotation]);

  const overlayRef = useRef<HTMLDivElement | null>(null);

  const isIdentity = rotation === 0 && !flipH && !flipV;

  // Initialise state each time the modal opens for a layer.
  useEffect(() => {
    if (!isOpen) return;
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setPreviewOnCanvas(true);
    bakedRef.current = null;
    setBakedVersion((v) => v + 1);
    originalVisibilityRef.current = layer.visible;
    originalGeoRef.current = {
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      opacity: layer.opacity ?? 1,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, layer.id]);

  // Debounced re-rasterisation of the transform whenever inputs change.
  useEffect(() => {
    if (!isOpen || !layer.imageData) return;

    let cancelled = false;
    const t = window.setTimeout(async () => {
      setIsProcessing(true);
      try {
        const result = await rotateAndFlipImage(layer.imageData, rotation, flipH, flipV);
        if (cancelled) return;
        bakedRef.current = result;
        setBakedVersion((v) => v + 1);
      } catch (err) {
        console.error('Failed to generate flip/rotate preview:', err);
      } finally {
        if (!cancelled) setIsProcessing(false);
      }
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, layer.imageData, rotation, flipH, flipV]);

  // Push / pull the on-canvas preview layer whenever the toggle or bake changes.
  useEffect(() => {
    if (previewOnCanvas && bakedRef.current) {
      // Hide the original so the preview isn't drawn twice.
      const currentLayers = useCompositorStore.getState().project.layers;
      const currentLayer = currentLayers.find((l) => l.id === layer.id);
      if (currentLayer && currentLayer.visible) {
        updateLayer(layer.id, { visible: false });
      }
      updateCanvasPreview();
    } else {
      removeCanvasPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewOnCanvas, bakedVersion]);

  // Clean up the preview layer (and restore visibility) when the modal closes.
  useEffect(() => {
    if (!isOpen) {
      removeCanvasPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const updateCanvasPreview = () => {
    const baked = bakedRef.current;
    if (!baked || !previewOnCanvas) return;

    if (previewUpdateTimeoutRef.current !== null) {
      clearTimeout(previewUpdateTimeoutRef.current);
    }

    previewUpdateTimeoutRef.current = window.setTimeout(() => {
      const geo = originalGeoRef.current;
      const cx = geo.x + geo.width / 2;
      const cy = geo.y + geo.height / 2;
      const px = Math.round(cx - baked.width / 2);
      const py = Math.round(cy - baked.height / 2);

      const latestLayers = useCompositorStore.getState().project.layers;
      const stillExists = latestLayers.find((l) => l.id === CANVAS_PREVIEW_LAYER_ID);

      if (stillExists) {
        updateLayer(CANVAS_PREVIEW_LAYER_ID, {
          imageData: baked.dataUrl,
          width: baked.width,
          height: baked.height,
          x: px,
          y: py,
          opacity: geo.opacity,
        });
      } else if (previewOnCanvas) {
        const previewLayer: Layer = {
          id: CANVAS_PREVIEW_LAYER_ID,
          name: '🔍 Canvas Preview (Temporary)',
          imageData: baked.dataUrl,
          x: px,
          y: py,
          zIndex: Date.now() + 1000000,
          visible: true,
          locked: true,
          opacity: geo.opacity,
          width: baked.width,
          height: baked.height,
        };
        addLayer(previewLayer);
      }
    }, 40);
  };

  const removeCanvasPreview = () => {
    if (previewUpdateTimeoutRef.current !== null) {
      clearTimeout(previewUpdateTimeoutRef.current);
      previewUpdateTimeoutRef.current = null;
    }

    const currentLayers = useCompositorStore.getState().project.layers;
    const preview = currentLayers.find((l) => l.id === CANVAS_PREVIEW_LAYER_ID);
    if (preview) {
      removeLayer(CANVAS_PREVIEW_LAYER_ID);
    }

    // Restore original layer visibility if we hid it for previewing.
    const currentLayer = useCompositorStore
      .getState()
      .project.layers.find((l) => l.id === layer.id);
    if (currentLayer && !currentLayer.visible) {
      updateLayer(layer.id, { visible: originalVisibilityRef.current });
    }
  };

  const handleReset = () => {
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
  };

  const applyModify = async () => {
    setIsProcessing(true);
    try {
      const result = await rotateAndFlipImage(layer.imageData, rotation, flipH, flipV);
      const geo = originalGeoRef.current;
      const cx = geo.x + geo.width / 2;
      const cy = geo.y + geo.height / 2;
      const newX = Math.round(cx - result.width / 2);
      const newY = Math.round(cy - result.height / 2);

      // Remove preview + restore visibility before writing the real change so
      // the applied layer keeps its original visibility.
      removeCanvasPreview();

      updateLayer(layer.id, {
        imageData: result.dataUrl,
        width: result.width,
        height: result.height,
        x: newX,
        y: newY,
      });
      onClose();
    } catch (err) {
      console.error('Failed to apply flip/rotate:', err);
      alert('Failed to apply transform. Please try again.');
    } finally {
      setIsProcessing(false);
    }
  };

  // --- Drag-to-rotate on the preview -----------------------------------------
  const handleRotateMove = useCallback((e: PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const pointerDeg = (Math.atan2(e.clientY - d.centerY, e.clientX - d.centerX) * 180) / Math.PI;
    let next = d.startRotation + (pointerDeg - d.startPointerDeg);
    // Hold Shift to snap to 15° increments.
    if (e.shiftKey) next = Math.round(next / 15) * 15;
    setRotation(normalizeAngle(next));
  }, []);

  const handleRotateEnd = useCallback(() => {
    dragRef.current = null;
    setIsDraggingRotate(false);
    window.removeEventListener('pointermove', handleRotateMove);
    window.removeEventListener('pointerup', handleRotateEnd);
    window.removeEventListener('pointercancel', handleRotateEnd);
  }, [handleRotateMove]);

  // Pointer Events, so a finger can spin the preview as well as a mouse
  const handleRotateStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = overlayRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const startPointerDeg = (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
    dragRef.current = { centerX, centerY, startPointerDeg, startRotation: rotationRef.current };
    setIsDraggingRotate(true);
    window.addEventListener('pointermove', handleRotateMove);
    window.addEventListener('pointerup', handleRotateEnd);
    window.addEventListener('pointercancel', handleRotateEnd);
  }, [handleRotateMove, handleRotateEnd]);

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', handleRotateMove);
      window.removeEventListener('pointerup', handleRotateEnd);
      window.removeEventListener('pointercancel', handleRotateEnd);
    };
  }, [handleRotateMove, handleRotateEnd]);

  // Position of the rotation-handle knob on the guide ring (0° = top / 12 o'clock).
  const knobRad = ((rotation - 90) * Math.PI) / 180;
  const RING = 44; // % radius of the guide ring within the overlay
  const knobLeft = 50 + RING * Math.cos(knobRad);
  const knobTop = 50 + RING * Math.sin(knobRad);

  const previewTransform = `rotate(${rotation}deg) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`;

  return (
    <DraggableModal
      isOpen={isOpen}
      onClose={onClose}
      title="Flip / Rotate"
      noPadding={true}
      modalId="modal-flip-rotate"
    >
      <div className={`${isStacked ? 'flex flex-col-reverse' : 'flex'} text-gray-200 h-full w-full overflow-hidden`}>
        {/* Left: Controls (below the preview on a portrait phone) */}
        <div className={`${isStacked ? 'border-t max-h-[55%]' : 'w-80 border-r'} border-gray-700 flex-shrink-0 flex flex-col overflow-hidden bg-gray-800`}>
          <div className="overflow-y-auto flex-1 p-4 space-y-4">

            {/* Rotation */}
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <label className="text-xs font-semibold text-gray-400 uppercase">Rotation</label>
                <span className="text-xs text-gray-500">{Math.round(rotation)}°</span>
              </div>
              <input
                id="flip-rotate-slider"
                type="range"
                min="0"
                max="360"
                step="1"
                value={rotation}
                onChange={(e) => setRotation(normalizeAngle(Number(e.target.value)))}
                className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                aria-label="Rotation angle"
              />
              <div className="flex items-center gap-2">
                <input
                  id="flip-rotate-degrees"
                  type="number"
                  step="1"
                  value={Math.round(rotation)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '' || raw === '-') return;
                    const n = parseFloat(raw);
                    if (!Number.isNaN(n)) setRotation(normalizeAngle(n));
                  }}
                  className="flex-1 px-2 py-1 bg-gray-900 border border-gray-600 rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400"
                  aria-label="Exact rotation in degrees"
                />
                <span className="text-xs text-gray-500">deg</span>
              </div>
            </div>

            {/* Preset angles */}
            <div className="space-y-2 border-t border-gray-700 pt-3">
              <label className="text-xs font-semibold text-gray-400 uppercase">Presets</label>
              <div className="grid grid-cols-5 gap-1">
                {PRESET_ANGLES.map((a) => (
                  <button
                    key={a}
                    onClick={() => setRotation(a)}
                    className={`px-1 py-1 rounded text-[10px] border transition-colors ${
                      Math.round(rotation) === a
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    {a}°
                  </button>
                ))}
              </div>
            </div>

            {/* Flip */}
            <div className="space-y-2 border-t border-gray-700 pt-3">
              <label className="text-xs font-semibold text-gray-400 uppercase">Flip</label>
              <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer hover:text-white select-none">
                <input
                  id="flip-horizontal"
                  type="checkbox"
                  checked={flipH}
                  onChange={(e) => setFlipH(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                Flip Horizontal
              </label>
              <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer hover:text-white select-none">
                <input
                  id="flip-vertical"
                  type="checkbox"
                  checked={flipV}
                  onChange={(e) => setFlipV(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                Flip Vertical
              </label>
            </div>

            {/* Canvas preview toggle */}
            <div className="space-y-2 border-t border-gray-700 pt-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase cursor-pointer">
                <input
                  type="checkbox"
                  checked={previewOnCanvas}
                  onChange={(e) => setPreviewOnCanvas(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                Preview on Canvas
              </label>
            </div>

            {/* Reset */}
            <div className="border-t border-gray-700 pt-3">
              <button
                id="btn-flip-rotate-reset"
                onClick={handleReset}
                disabled={isIdentity}
                className="w-full px-3 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-semibold rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed uppercase"
              >
                Reset
              </button>
            </div>
          </div>

          {/* Apply / Cancel */}
          <div className="border-t border-gray-700 p-3 space-y-2">
            <button
              id="btn-flip-rotate-apply"
              onClick={applyModify}
              disabled={isProcessing}
              className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed uppercase"
            >
              {isProcessing ? 'Processing...' : 'Apply'}
            </button>
            <button
              id="btn-flip-rotate-cancel"
              onClick={onClose}
              className="w-full px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs font-semibold rounded transition-colors uppercase"
            >
              Cancel
            </button>
          </div>
        </div>

        {/* Right: Preview */}
        <div className="flex-1 bg-gray-900 relative flex flex-col min-w-0">
          {/* Preview header */}
          <div className="h-10 border-b border-gray-700 flex items-center justify-between px-4 bg-gray-800/30 flex-shrink-0">
            <span className="text-xs font-semibold text-gray-400 uppercase">Preview</span>
            <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer hover:text-gray-200 select-none">
              <input
                type="checkbox"
                checked={previewOnCanvas}
                onChange={(e) => setPreviewOnCanvas(e.target.checked)}
                className="rounded bg-gray-700 border-gray-600 text-blue-600 focus:ring-offset-gray-800"
              />
              <span>Show on Canvas</span>
            </label>
          </div>

          {/* Preview stage — CSS checkerboard indicates transparency */}
          <div
            className="flex-1 relative overflow-hidden"
            style={{
              backgroundColor: '#1a1a24',
              backgroundImage:
                'linear-gradient(45deg, #2a2a38 25%, transparent 25%), linear-gradient(-45deg, #2a2a38 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2a2a38 75%), linear-gradient(-45deg, transparent 75%, #2a2a38 75%)',
              backgroundSize: '16px 16px',
              backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
            }}
          >
            {/* Rotating artwork (live CSS transform for instant feedback) */}
            <div className="absolute inset-0 flex items-center justify-center p-8 pointer-events-none">
              {layer.imageData ? (
                <img
                  src={layer.imageData}
                  alt="Flip / rotate preview"
                  draggable={false}
                  style={{
                    maxWidth: '68%',
                    maxHeight: '68%',
                    transform: previewTransform,
                    transformOrigin: 'center',
                    transition: isDraggingRotate ? 'none' : 'transform 0.05s linear',
                    imageRendering: 'pixelated',
                    userSelect: 'none',
                  }}
                />
              ) : (
                <div className="text-gray-600 text-sm italic">No preview available</div>
              )}
            </div>

            {/* Drag-to-rotate overlay + guide ring */}
            <div
              ref={overlayRef}
              onPointerDown={handleRotateStart}
              style={{ touchAction: 'none' }}
              className={`absolute inset-0 ${isDraggingRotate ? 'cursor-grabbing' : 'cursor-grab'}`}
              title="Drag to rotate — hold Shift to snap to 15°"
            >
              {/* Guide ring */}
              <div
                className="absolute rounded-full border border-dashed border-cyan-400/30 pointer-events-none"
                style={{ left: '6%', top: '6%', right: '6%', bottom: '6%' }}
              />
              {/* Handle knob */}
              <div
                className="absolute w-3.5 h-3.5 rounded-full bg-cyan-300 border border-cyan-700 shadow pointer-events-none"
                style={{ left: `${knobLeft}%`, top: `${knobTop}%`, transform: 'translate(-50%, -50%)' }}
              />
            </div>

            {/* Readout */}
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] text-gray-400 bg-gray-900/70 px-2 py-0.5 rounded pointer-events-none select-none">
              {Math.round(rotation)}°{flipH ? ' · Flip H' : ''}{flipV ? ' · Flip V' : ''} — drag to rotate
            </div>
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};

export default FlipRotateModal;
