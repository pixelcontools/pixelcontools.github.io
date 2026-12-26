import React, { useCallback, useEffect, useRef, useState } from 'react';
import DraggableModal from './DraggableModal';
import GeoPixelsPaletteModal from './GeoPixelsPaletteModal';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';
import { encodePngExact, hexToWord, loadLayerPixels } from '../../utils/drawPixels';
import { withoutPreviewLayers } from '../../utils/previewLayers';
import { CUSTOM_PALETTE_KEY, GEOPIXELS_PALETTE, parsePaletteText } from '../../utils/palettes';
import { CompositionInfo, DrawHandle, mountDraw } from './drawView';

interface DrawModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

/** GeoPixels base colors plus the Pixelator's saved custom palette. */
function ownedWords(): number[] {
  let custom: string[] = [];
  try { custom = parsePaletteText(localStorage.getItem(CUSTOM_PALETTE_KEY)); } catch { /* private mode */ }
  const seen = new Set<number>();
  for (const hex of [...GEOPIXELS_PALETTE, ...custom]) {
    const word = hexToWord(hex);
    if (word !== null) seen.add(word);
  }
  return Array.from(seen);
}

/**
 * Draw: edit a working copy of one layer at native resolution, with its own
 * layers, selection and undo. The project is untouched until Apply, which
 * writes only the layer's imageData once as a single undo step.
 */
const DrawModal: React.FC<DrawModalProps> = ({ isOpen, onClose, layer }) => {
  const updateLayer = useCompositorStore((s) => s.updateLayer);
  const pushHistory = useCompositorStore((s) => s.pushHistory);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<DrawHandle | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [isGeoPixelsOpen, setIsGeoPixelsOpen] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const sourceData = layer.imageData;
    const layerSnapshot = layer;
    setStatus('loading');
    setMessage('');
    (async () => {
      try {
        const pixels = await loadLayerPixels(sourceData, layerSnapshot.width, layerSnapshot.height);
        if (cancelled || !hostRef.current) return;
        editorRef.current = mountDraw(hostRef.current, {
          layer: layerSnapshot,
          pixels,
          owned: ownedWords,
          fetchOwned: () => setIsGeoPixelsOpen(true),
          composition: (): CompositionInfo => {
            const { project } = useCompositorStore.getState();
            return {
              width: project.canvas.width,
              height: project.canvas.height,
              background: project.canvas.backgroundColor,
              layers: withoutPreviewLayers(project.layers),
            };
          },
          apply: async (rgba) => {
            const current = useCompositorStore.getState().project.layers.find((l) => l.id === layerSnapshot.id);
            if (!current) throw new Error('This layer no longer exists.');
            if (current.imageData !== sourceData) throw new Error('The layer changed while editing. Cancel and reopen Draw.');
            const imageData = await encodePngExact(rgba, layerSnapshot.width, layerSnapshot.height);
            // Same pattern as stopDraggingLayer: record the pre-apply project,
            // then change it in the same tick so useAutoHistory skips its own
            // push. One undo restores the original layer; redo re-applies.
            pushHistory();
            updateLayer(layerSnapshot.id, { imageData });
            onCloseRef.current();
          },
          close: () => onCloseRef.current(),
        });
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to open Draw:', err);
        setMessage((err as Error)?.message || 'Could not read this layer.');
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      editorRef.current?.destroy();
      editorRef.current = null;
    };
    // Reopen only for a new session; the draft owns the pixels while open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, layer.id]);

  // An unapplied drawing is not part of the project yet, so the app's own
  // unsaved-changes warning does not know about it.
  useEffect(() => {
    if (!isOpen) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!editorRef.current?.hasUnsaved()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isOpen]);

  // The modal's close button and mobile backdrop go through the same
  // unsaved-changes guard as Cancel and Escape.
  const requestClose = useCallback(() => {
    if (editorRef.current) editorRef.current.requestClose();
    else onCloseRef.current();
  }, []);

  const addOwnedColors = useCallback((colors: string[]) => {
    if (!colors.length) return;
    try {
      const existing = localStorage.getItem(CUSTOM_PALETTE_KEY)?.trim() ?? '';
      const known = new Set(parsePaletteText(existing));
      const fresh = colors.map((c) => c.toUpperCase()).filter((c) => !known.has(c));
      if (fresh.length) localStorage.setItem(CUSTOM_PALETTE_KEY, existing ? `${existing}, ${fresh.join(', ')}` : fresh.join(', '));
    } catch { /* private mode */ }
    editorRef.current?.refreshOwned();
  }, []);

  return (
    <>
      <DraggableModal
        isOpen={isOpen}
        onClose={requestClose}
        title={`Draw — ${layer.name}`}
        noPadding={true}
        modalId="modal-draw"
        fillViewport
      >
        <div className="relative w-full h-full">
          <div ref={hostRef} className="absolute inset-0" />
          {status !== 'ready' && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400">
              {status === 'loading' ? 'Loading layer pixels…' : `Could not open Draw: ${message}`}
            </div>
          )}
        </div>
      </DraggableModal>
      {isOpen && (
        <GeoPixelsPaletteModal
          isOpen={isGeoPixelsOpen}
          onClose={() => setIsGeoPixelsOpen(false)}
          onAddColors={addOwnedColors}
        />
      )}
    </>
  );
};

export default DrawModal;
