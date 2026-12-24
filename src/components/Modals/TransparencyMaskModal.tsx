import React, { useState, useEffect, useRef, useCallback } from 'react';
import DraggableModal from './DraggableModal';
import ToolSidebarLayout, { SidebarSection, SidebarActions, PREVIEW_HEADER_BUTTON } from './ToolSidebarLayout';
import { applyTransparencyMask } from '../../utils/imageProcessing';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';

interface TransparencyMaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

const TransparencyMaskModal: React.FC<TransparencyMaskModalProps> = ({
  isOpen,
  onClose,
  layer,
}) => {
  const [threshold, setThreshold] = useState<number>(128);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(null);
  const [useTemplatePalette, setUseTemplatePalette] = useState<boolean>(true);
  const [hasInitialFit, setHasInitialFit] = useState<boolean>(false);
  const [pinFitToScreen, setPinFitToScreen] = useState<boolean>(true);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const previewPanRef = useRef<{ startX: number; startY: number; startScrollLeft: number; startScrollTop: number } | null>(null);
  const updateLayer = useCompositorStore((state) => state.updateLayer);
  const layers = useCompositorStore((state) => state.project.layers);
  const cropCanvasToLayers = useCompositorStore((state) => state.cropCanvasToLayers);

  const previewPadding = 20;
  const minZoom = 0.1;
  const maxZoom = 20;

  useEffect(() => {
    if (!isOpen || !layer.imageData) return;
    setPreviewImage(null);
    setImageDimensions(null);
    setZoom(1);
    setHasInitialFit(false);
  }, [isOpen, layer.id, layer.imageData]);

  useEffect(() => {
    if (!isOpen || !layer.imageData) return;

    const timer = setTimeout(async () => {
      setIsProcessing(true);
      try {
        const result = await applyTransparencyMask(layer.imageData, threshold, false);
        setPreviewImage(result);
      } catch (error) {
        console.error('Failed to apply transparency mask:', error);
      } finally {
        setIsProcessing(false);
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [threshold, layer.imageData, isOpen]);

  const handleApply = async () => {
    if (layer.imageData) {
      try {
        const result = await applyTransparencyMask(layer.imageData, threshold, useTemplatePalette);
        updateLayer(layer.id, { imageData: result });
        // Auto-crop canvas when there's only one layer
        if (layers.length === 1) {
          setTimeout(() => { cropCanvasToLayers(); window.fitCanvasToScreen?.(); }, 50);
        }
        onClose();
      } catch (error) {
        console.error('Failed to apply transparency mask with palette reduction:', error);
      }
    }
  };

  const calculateFitZoom = useCallback((width: number, height: number) => {
    if (!previewContainerRef.current) return 1;
    
    const containerWidth = previewContainerRef.current.clientWidth;
    const containerHeight = previewContainerRef.current.clientHeight;
    const availableWidth = containerWidth - previewPadding * 2;
    const availableHeight = containerHeight - previewPadding * 2;
    
    if (availableWidth <= 0 || availableHeight <= 0) return 1;

    const scaleX = availableWidth / width;
    const scaleY = availableHeight / height;
    
    const newZoom = Math.min(scaleX, scaleY);
    return Math.max(minZoom, newZoom);
  }, []);

  const zoomAtPoint = useCallback((updater: (previousZoom: number) => number, origin?: { x: number; y: number }) => {
    setZoom((previousZoom) => {
      const nextZoom = updater(previousZoom);
      const container = previewContainerRef.current;
      if (!container) return nextZoom;

      const viewportX = origin?.x ?? container.clientWidth / 2;
      const viewportY = origin?.y ?? container.clientHeight / 2;
      const imageX = (container.scrollLeft + viewportX - previewPadding) / previousZoom;
      const imageY = (container.scrollTop + viewportY - previewPadding) / previousZoom;

      requestAnimationFrame(() => {
        const currentContainer = previewContainerRef.current;
        if (!currentContainer) return;
        currentContainer.scrollLeft = imageX * nextZoom + previewPadding - viewportX;
        currentContainer.scrollTop = imageY * nextZoom + previewPadding - viewportY;
      });

      return nextZoom;
    });
  }, []);

  const handleZoomIn = () => {
    zoomAtPoint((previousZoom) => Math.min(previousZoom + 0.5, maxZoom));
  };

  const handleZoomOut = () => {
    zoomAtPoint((previousZoom) => Math.max(previousZoom - 0.5, minZoom));
  };

  const handleFitToScreen = useCallback(() => {
    if (imageDimensions) {
      setZoom(calculateFitZoom(imageDimensions.width, imageDimensions.height));
    }
  }, [imageDimensions, calculateFitZoom]);

  const handleResetZoom = () => {
    zoomAtPoint(() => 1);
  };

  const handlePreviewMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 1) return;
    const container = previewContainerRef.current;
    if (!container) return;
    e.preventDefault();
    previewPanRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: container.scrollLeft,
      startScrollTop: container.scrollTop,
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const panState = previewPanRef.current;
      const currentContainer = previewContainerRef.current;
      if (!panState || !currentContainer) return;
      currentContainer.scrollLeft = panState.startScrollLeft - (moveEvent.clientX - panState.startX);
      currentContainer.scrollTop = panState.startScrollTop - (moveEvent.clientY - panState.startY);
    };

    const handleMouseUp = () => {
      previewPanRef.current = null;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, []);

  const handlePreviewWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = previewContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    zoomAtPoint(
      (previousZoom) => Math.max(minZoom, Math.min(maxZoom, previousZoom * (e.deltaY < 0 ? 1.15 : 0.87))),
      { x: e.clientX - rect.left, y: e.clientY - rect.top }
    );
  }, [zoomAtPoint]);

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    setImageDimensions({
      width: img.naturalWidth,
      height: img.naturalHeight,
    });
  };

  useEffect(() => {
    if (imageDimensions && previewContainerRef.current && !hasInitialFit) {
      setTimeout(() => {
        const fitZoom = calculateFitZoom(imageDimensions.width, imageDimensions.height);
        setZoom(fitZoom);
        setHasInitialFit(true);
      }, 100);
    }
  }, [imageDimensions, hasInitialFit, calculateFitZoom]);

  useEffect(() => {
    if (pinFitToScreen && hasInitialFit) {
      handleFitToScreen();
    }
  }, [pinFitToScreen, imageDimensions, hasInitialFit, handleFitToScreen]);

  return (
    <DraggableModal isOpen={isOpen} title="Transparency Mask" onClose={onClose} noPadding={true} modalId="modal-transparency-mask">
      <ToolSidebarLayout
        controls={
          <>
            <SidebarSection
              label={<label htmlFor="input-tmask-threshold">Mask threshold</label>}
              aside={<span className="text-xs text-gray-500 tabular-nums">{threshold}</span>}
              divided={false}
            >
              <input
                id="input-tmask-threshold"
                type="range"
                min="0"
                max="255"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                aria-label="Mask threshold"
              />
              <div className="flex justify-between text-[11px] text-gray-500">
                <span>0 · opaque</span>
                <span>255 · transparent</span>
              </div>
            </SidebarSection>

            <SidebarSection label="Colors">
              <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer hover:text-white select-none">
                <input
                  id="input-tmask-template-colors"
                  type="checkbox"
                  checked={useTemplatePalette}
                  onChange={(e) => setUseTemplatePalette(e.target.checked)}
                  className="rounded cursor-pointer"
                  aria-label="Use template colors"
                />
                Use template colors
              </label>
            </SidebarSection>

            <SidebarSection label="Preview">
              <label
                className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer hover:text-white select-none"
                title="Always fit preview after the mask updates"
              >
                <input
                  type="checkbox"
                  checked={pinFitToScreen}
                  onChange={(e) => setPinFitToScreen(e.target.checked)}
                  className="rounded cursor-pointer"
                />
                Keep fitted to the window
              </label>
            </SidebarSection>
          </>
        }
        actions={
          <SidebarActions
            onApply={handleApply}
            onCancel={onClose}
            applyDisabled={!previewImage || isProcessing}
            applyId="btn-tmask-apply"
            cancelId="btn-tmask-cancel"
          />
        }
        previewHeader={
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500 hidden lg:inline">Scroll to zoom • Middle-drag to pan</span>
            <button
              id="btn-tmask-zoom-out"
              onClick={handleZoomOut}
              disabled={zoom <= minZoom}
              className={PREVIEW_HEADER_BUTTON}
              title="Zoom out"
              aria-label="Zoom out"
            >
              −
            </button>
            <span className="text-xs text-gray-400 min-w-[45px] text-center">{Math.round(zoom * 100)}%</span>
            <button
              id="btn-tmask-zoom-in"
              onClick={handleZoomIn}
              disabled={zoom >= maxZoom}
              className={PREVIEW_HEADER_BUTTON}
              title="Zoom in"
              aria-label="Zoom in"
            >
              +
            </button>
            <button
              id="btn-tmask-zoom-fit"
              onClick={handleFitToScreen}
              className={PREVIEW_HEADER_BUTTON}
              title="Fit to screen"
              aria-label="Fit preview to screen"
            >
              Fit
            </button>
            <button
              id="btn-tmask-zoom-reset"
              onClick={handleResetZoom}
              className={PREVIEW_HEADER_BUTTON}
              title="Reset zoom"
              aria-label="Reset zoom"
            >
              Reset
            </button>
          </div>
        }
      >
        <div
          ref={previewContainerRef}
          className="flex-1 min-h-0 relative w-full bg-gray-900 overflow-auto"
          onMouseDown={handlePreviewMouseDown}
          onAuxClick={(e) => { if (e.button === 1) e.preventDefault(); }}
          onWheel={handlePreviewWheel}
        >
          {isProcessing && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10">
              <span className="text-white font-medium">Processing...</span>
            </div>
          )}
          {previewImage ? (
            <div 
              style={{
                display: 'inline-block',
                padding: `${previewPadding}px`,
              }}
            >
              <img
                ref={imgRef}
                src={previewImage}
                alt="Preview"
                onLoad={handleImageLoad}
                style={{
                  width: imageDimensions ? `${imageDimensions.width * zoom}px` : 'auto',
                  height: imageDimensions ? `${imageDimensions.height * zoom}px` : 'auto',
                  maxWidth: 'none',
                  imageRendering: 'pixelated',
                }}
              />
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-gray-500">No preview available</div>
            </div>
          )}
        </div>
      </ToolSidebarLayout>
    </DraggableModal>
  );
};

export default TransparencyMaskModal;
