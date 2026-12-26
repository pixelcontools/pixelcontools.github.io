import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DraggableModal from './DraggableModal';
import CanvasPreview from './CanvasPreview';
import useCompositorStore from '../../store/compositorStore';
import { useStackedLayout } from '../../hooks/useIsMobile';
import { useCanvasCovered } from '../../hooks/useCanvasCovered';
import { Layer } from '../../types/compositor.types';
import { rotateAndFlipImage } from '../../utils/imageProcessing';
import type { ResampleMethod } from '../../utils/rotatePixels';

interface FlipRotateModalProps {
  onClose: () => void;
  layer: Layer;
}

const PRESET_ANGLES = [0, 15, 30, 45, 90, 135, 180, 225, 270, 315];
const RING_RADIUS = 44; // % of the preview

/** Any angle, wrapped into [0, 360). */
const normalizeAngle = (v: number): number => ((v % 360) + 360) % 360;
const formatAngle = (v: number): string => String(Math.round(v * 100) / 100);

/**
 * Where a resized layer goes so it stays centred. Odd differences can't be
 * centred exactly; truncating makes turning back land on the original spot.
 */
const centreOffset = (before: number, after: number): number => Math.trunc((before - after) / 2);

/** Mount only while open. */
const FlipRotateModal: React.FC<FlipRotateModalProps> = ({ onClose, layer }) => {
  const updateLayer = useCompositorStore((s) => s.updateLayer);
  const setLayerPreview = useCompositorStore((s) => s.setLayerPreview);
  const layerCount = useCompositorStore((s) => s.project.layers.length);
  const cropCanvasToLayers = useCompositorStore((s) => s.cropCanvasToLayers);
  const isStacked = useStackedLayout();
  const isCanvasCovered = useCanvasCovered();

  const [rotation, setRotation] = useState<number>(0);
  const [angleText, setAngleText] = useState<string>('0');
  const [flipH, setFlipH] = useState<boolean>(false);
  const [flipV, setFlipV] = useState<boolean>(false);
  const [resample, setResample] = useState<ResampleMethod>('nearest');
  const [previewOnCanvas, setPreviewOnCanvas] = useState<boolean>(!isCanvasCovered);
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const dragRef = useRef<{ pointerId: number; centerX: number; centerY: number; startPointerDeg: number; startRotation: number } | null>(null);
  const [isDraggingRotate, setIsDraggingRotate] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const isIdentity = rotation === 0 && !flipH && !flipV;
  const options = useMemo(() => ({ degrees: rotation, flipH, flipV, resample }), [rotation, flipH, flipV, resample]);

  const rotateTo = useCallback((angle: number) => {
    const next = normalizeAngle(angle);
    setRotation(next);
    setAngleText(formatAngle(next));
  }, []);

  // Show the result on the canvas. The preview is drawn in the layer's place
  // and never touches the project, so saves and undo only see the real layer.
  useEffect(() => {
    if (!previewOnCanvas || isIdentity) {
      setLayerPreview(null);
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { dataUrl, width, height } = await rotateAndFlipImage(layer.imageData, options, abort.signal);
        if (abort.signal.aborted) return;
        setLayerPreview({
          layerId: layer.id,
          imageData: dataUrl,
          width,
          height,
          dx: centreOffset(layer.width, width),
          dy: centreOffset(layer.height, height),
        });
      } catch (err) {
        if (!abort.signal.aborted) console.error('Failed to preview flip/rotate:', err);
      }
    }, 80);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [previewOnCanvas, isIdentity, options, layer.id, layer.imageData, layer.width, layer.height, setLayerPreview]);

  useEffect(() => () => setLayerPreview(null), [setLayerPreview]);

  const handleReset = () => {
    rotateTo(0);
    setFlipH(false);
    setFlipV(false);
  };

  const handleApply = async () => {
    if (isIdentity) {
      onClose();
      return;
    }
    setIsApplying(true);
    try {
      const { dataUrl, width, height } = await rotateAndFlipImage(layer.imageData, options);
      updateLayer(layer.id, {
        imageData: dataUrl,
        width,
        height,
        x: layer.x + centreOffset(layer.width, width),
        y: layer.y + centreOffset(layer.height, height),
      });
      // Like the other Modify tools: refit the canvas when this is the only layer
      if (layerCount === 1) {
        cropCanvasToLayers();
        setTimeout(() => window.fitCanvasToScreen?.(), 50);
      }
      onClose();
    } catch (err) {
      console.error('Failed to apply flip/rotate:', err);
      alert('Failed to apply transform. Please try again.');
      setIsApplying(false);
    }
  };

  // --- Drag-to-rotate on the preview -----------------------------------------
  const pointerDeg = (e: React.PointerEvent, centerX: number, centerY: number) =>
    (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;

  const handleRotateStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || !overlayRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = overlayRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    dragRef.current = { pointerId: e.pointerId, centerX, centerY, startPointerDeg: pointerDeg(e, centerX, centerY), startRotation: rotation };
    setIsDraggingRotate(true);
  };

  const handleRotateMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return; // a second finger doesn't turn it
    const next = d.startRotation + pointerDeg(e, d.centerX, d.centerY) - d.startPointerDeg;
    // Whole degrees, or 15° steps with Shift
    rotateTo(e.shiftKey ? Math.round(next / 15) * 15 : Math.round(next));
  };

  const handleRotateEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== dragRef.current?.pointerId) return;
    dragRef.current = null;
    setIsDraggingRotate(false);
  };

  // Rotation knob on the guide ring (0° = top)
  const knobRad = ((rotation - 90) * Math.PI) / 180;
  const heading = 'text-xs font-semibold text-gray-400 uppercase';
  const checkboxRow = 'flex items-center gap-2 text-xs text-gray-300 cursor-pointer hover:text-white select-none';

  return (
    <DraggableModal isOpen onClose={onClose} title="Flip / Rotate" noPadding={true} modalId="modal-flip-rotate">
      <div className={`${isStacked ? 'flex flex-col-reverse' : 'flex'} text-gray-200 h-full w-full overflow-hidden`}>
        {/* Controls */}
        <div className={`${isStacked ? 'border-t max-h-[55%]' : 'w-80 border-r'} border-gray-700 flex-shrink-0 flex flex-col overflow-hidden bg-gray-800`}>
          <div className="overflow-y-auto flex-1 p-4 space-y-4">
            <div className="space-y-2">
              <label htmlFor="flip-rotate-degrees" className={heading}>Rotation</label>
              <div className="flex items-center gap-2">
                <input
                  id="flip-rotate-slider"
                  type="range"
                  min="0"
                  max="359"
                  step="1"
                  value={rotation}
                  onChange={(e) => rotateTo(Number(e.target.value))}
                  className="flex-1 min-w-0 h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  aria-label="Rotation angle"
                />
                <input
                  id="flip-rotate-degrees"
                  type="number"
                  step="any"
                  value={angleText}
                  onChange={(e) => {
                    setAngleText(e.target.value);
                    const n = parseFloat(e.target.value);
                    if (!Number.isNaN(n)) setRotation(normalizeAngle(n));
                  }}
                  onBlur={() => setAngleText(formatAngle(rotation))}
                  className="w-20 px-2 py-1 bg-gray-900 border border-gray-600 rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400"
                  aria-label="Exact rotation in degrees"
                />
                <span className="text-xs text-gray-500">°</span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {PRESET_ANGLES.map((a) => (
                  <button
                    key={a}
                    onClick={() => rotateTo(a)}
                    className={`px-1 py-1 rounded text-[10px] border transition-colors ${
                      rotation === a
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-gray-700 border-gray-600 text-gray-300 hover:bg-gray-600'
                    }`}
                  >
                    {a}°
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-gray-700 pt-3">
              <div className={heading}>Flip</div>
              <div className="flex gap-6">
                <label className={checkboxRow}>
                  <input id="flip-horizontal" type="checkbox" checked={flipH} onChange={(e) => setFlipH(e.target.checked)} />
                  Horizontal
                </label>
                <label className={checkboxRow}>
                  <input id="flip-vertical" type="checkbox" checked={flipV} onChange={(e) => setFlipV(e.target.checked)} />
                  Vertical
                </label>
              </div>
            </div>

            <div className="space-y-2 border-t border-gray-700 pt-3">
              <label htmlFor="flip-rotate-resample" className={heading}>Resampling</label>
              <select
                id="flip-rotate-resample"
                value={resample}
                onChange={(e) => setResample(e.target.value as ResampleMethod)}
                className="w-full px-2 py-1 bg-gray-900 border border-gray-600 rounded text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer"
              >
                <option value="nearest">Nearest Neighbor (Sharp)</option>
                <option value="bilinear">Bilinear (Smooth)</option>
                <option value="bicubic">Bicubic (Smoother)</option>
                <option value="lanczos">Lanczos (High Quality)</option>
              </select>
              <p className="text-[10px] text-gray-500 leading-snug">Only Nearest keeps the original colors. 90° turns and flips are always exact.</p>
            </div>

            <div className="border-t border-gray-700 pt-3">
              <label className={checkboxRow}>
                <input type="checkbox" checked={previewOnCanvas} onChange={(e) => setPreviewOnCanvas(e.target.checked)} />
                Preview on canvas
              </label>
            </div>
          </div>

          <div className="border-t border-gray-700 p-3 flex gap-2">
            <button
              id="btn-flip-rotate-reset"
              onClick={handleReset}
              disabled={isIdentity}
              className="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs font-semibold rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Reset
            </button>
            <button
              id="btn-flip-rotate-cancel"
              onClick={onClose}
              className="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs font-semibold rounded transition-colors"
            >
              Cancel
            </button>
            <button
              id="btn-flip-rotate-apply"
              onClick={handleApply}
              disabled={isApplying}
              className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isApplying ? 'Applying…' : 'Apply'}
            </button>
          </div>
        </div>

        {/* Preview — the checkerboard shows transparency */}
        <div
          className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex items-center justify-center"
          style={{
            backgroundColor: '#1a1a24',
            backgroundImage:
              'linear-gradient(45deg, #2a2a38 25%, transparent 25%), linear-gradient(-45deg, #2a2a38 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2a2a38 75%), linear-gradient(-45deg, transparent 75%, #2a2a38 75%)',
            backgroundSize: '16px 16px',
            backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
          }}
        >
          {previewOnCanvas && isCanvasCovered ? (
            <div className="absolute inset-0 p-2 pointer-events-none">
              <CanvasPreview />
            </div>
          ) : (
            /* A live CSS transform, so it follows the pointer instantly */
            <div className="absolute inset-0 flex items-center justify-center p-8 pointer-events-none">
              <img
                src={layer.imageData}
                alt="Flip / rotate preview"
                draggable={false}
                className="select-none"
                style={{
                  width: layer.width >= layer.height ? '60%' : 'auto',
                  height: layer.width >= layer.height ? 'auto' : '60%',
                  maxWidth: '60%',
                  maxHeight: '60%',
                  objectFit: 'contain',
                  transform: `rotate(${rotation}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`,
                  imageRendering: resample === 'nearest' ? 'pixelated' : 'auto',
                }}
              />
            </div>
          )}

          <div
            ref={overlayRef}
            onPointerDown={handleRotateStart}
            onPointerMove={handleRotateMove}
            onPointerUp={handleRotateEnd}
            onPointerCancel={handleRotateEnd}
            className={`absolute inset-0 touch-none ${isDraggingRotate ? 'cursor-grabbing' : 'cursor-grab'}`}
            title="Drag to rotate — hold Shift to snap to 15°"
          >
            <div
              className="absolute rounded-full border border-dashed border-cyan-400/30 pointer-events-none"
              style={{ inset: `${50 - RING_RADIUS}%` }}
            />
            <div
              className="absolute w-3.5 h-3.5 rounded-full bg-cyan-300 border border-cyan-700 shadow pointer-events-none"
              style={{
                left: `${50 + RING_RADIUS * Math.cos(knobRad)}%`,
                top: `${50 + RING_RADIUS * Math.sin(knobRad)}%`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};

export default FlipRotateModal;
