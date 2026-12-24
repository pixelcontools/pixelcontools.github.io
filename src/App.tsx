import { useEffect, useState, useCallback, useRef } from 'react';
import Canvas from './components/Canvas/Canvas';
import LayerPanel from './components/LayerPanel/LayerPanel';
import PropertyPanel from './components/PropertyPanel/PropertyPanel';
import Toolbar from './components/Toolbar/Toolbar';
import DebugHistoryModal from './components/DebugMenu/DebugHistoryModal';
import TextLayerModal from './components/Modals/TextLayerModal';
import ShapeModal from './components/Modals/ShapeModal';
import ToolModals from './components/Modals/ToolModals';
import MobileTopBar from './components/MobileShell/MobileTopBar';
import MobileTabBar, { MobileSheet } from './components/MobileShell/MobileTabBar';
import MobileSheets from './components/MobileShell/MobileSheets';
import useCompositorStore from './store/compositorStore';
import useKeyboardShortcuts from './hooks/useKeyboardShortcuts';
import useAutoHistory from './hooks/useAutoHistory';
import useDebugMenu from './hooks/useDebugMenu';
import { useAutoSave } from './hooks/useAutoSave';
import { useAutoResetZoom } from './hooks/useAutoResetZoom';
import { useInitializePreferences } from './hooks/useLocalStorage';
import { useIsMobile } from './hooks/useIsMobile';
import { Layer } from './types/compositor.types';
import { addImageFilesAsLayers } from './utils/imageImport';
import TutorialOverlay from './components/Tutorial/TutorialOverlay';
import { useTutorialFirstVisit } from './hooks/useTutorialFirstVisit';

/**
 * Main application component
 * Manages layout and global event handling
 */
function App() {
  const project = useCompositorStore((state) => state.project);
  const isDirty = useCompositorStore((state) => state.isDirty);

  // Text layer modal state
  const [isTextModalOpen, setIsTextModalOpen] = useState(false);
  const [editingTextLayer, setEditingTextLayer] = useState<Layer | undefined>(undefined);

  // Shape layer modal state
  const [isShapeModalOpen, setIsShapeModalOpen] = useState(false);
  const [editingShapeLayer, setEditingShapeLayer] = useState<Layer | undefined>(undefined);

  // Phone layout: top bar, bottom tab bar and bottom sheets instead of side panels
  const isMobile = useIsMobile();
  const { showTutorial, setShowTutorial, isFirstVisit } = useTutorialFirstVisit();
  const [mobileSheet, setMobileSheet] = useState<MobileSheet | null>(null);
  useEffect(() => {
    if (!isMobile) setMobileSheet(null);
  }, [isMobile]);

  // Initialize preferences from localStorage
  useInitializePreferences();

  // Initialize keyboard shortcuts
  useKeyboardShortcuts();

  // Initialize automatic history tracking
  useAutoHistory();

  // Initialize auto-save
  useAutoSave();

  // Load sample image on first visit
  const addLayer = useCompositorStore((state) => state.addLayer);
  const selectLayer = useCompositorStore((state) => state.selectLayer);
  useEffect(() => {
    if (!isFirstVisit) return;
    // Small delay to let auto-save attempt finish first
    const timer = setTimeout(async () => {
      // Only load if canvas is still empty (no auto-save restored)
      if (useCompositorStore.getState().project.layers.length > 0) return;
      try {
        const resp = await fetch('/kanoe.jpg');
        if (!resp.ok) return;
        const blob = await resp.blob();
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
        const img = new Image();
        img.src = dataUrl;
        await new Promise<void>((resolve) => { img.onload = () => resolve(); });
        addLayer({
          name: 'kanoe.jpg',
          imageData: dataUrl,
          x: 0,
          y: 0,
          zIndex: 0,
          visible: true,
          locked: false,
          opacity: 1.0,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
        // Select the layer so the properties panel shows Actions
        const layers = useCompositorStore.getState().project.layers;
        if (layers.length > 0) {
          selectLayer(layers[layers.length - 1].id, false);
        }
      } catch {
        // Silently fail — it's just a demo image
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [isFirstVisit, addLayer, selectLayer]);

  // Initialize auto-reset zoom when first layer is added
  useAutoResetZoom();

  // ─── Drag-and-drop for image files (canvas area only) ─────────────────
  const [isDroppingFile, setIsDroppingFile] = useState(false);
  const canvasDropRef = useRef<HTMLDivElement>(null);

  const handleDroppedFiles = useCallback((files: FileList) => {
    addImageFilesAsLayers(files);
  }, []);

  useEffect(() => {
    let counter = 0;

    // Show overlay when files are dragged anywhere over the window
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      counter++;
      if (e.dataTransfer?.types.includes('Files')) {
        setIsDroppingFile(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        // Show 'copy' cursor when over canvas area, 'none' elsewhere
        const el = canvasDropRef.current;
        if (el && el.contains(e.target as Node)) {
          e.dataTransfer.dropEffect = 'copy';
        } else {
          e.dataTransfer.dropEffect = 'none';
        }
      }
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      counter--;
      if (counter <= 0) {
        counter = 0;
        setIsDroppingFile(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      counter = 0;
      setIsDroppingFile(false);
      // Only accept drop if it landed on the canvas area
      const el = canvasDropRef.current;
      if (el && el.contains(e.target as Node) && e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        handleDroppedFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleDroppedFiles]);

  // Initialize debug menu
  const { isOpen: isDebugMenuOpen, setIsOpen: setIsDebugMenuOpen } = useDebugMenu();

  const handleCloseTextModal = () => {
    setIsTextModalOpen(false);
    setEditingTextLayer(undefined);
  };

  const handleCloseShapeModal = () => {
    setIsShapeModalOpen(false);
    setEditingShapeLayer(undefined);
  };

  // Expose the text and shape editors globally so the toolbar, layer rows,
  // canvas icons and the phone Add sheet can open them
  useEffect(() => {
    window.openTextLayerModal = (layer?: Layer) => {
      setEditingTextLayer(layer);
      setIsTextModalOpen(true);
    };
    window.openShapeModal = (layer?: Layer) => {
      setEditingShapeLayer(layer);
      setIsShapeModalOpen(true);
    };
    return () => {
      delete window.openTextLayerModal;
      delete window.openShapeModal;
    };
  }, []);

  // Handle unsaved changes warning
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
        console.warn('[DEBUG] Unsaved changes detected - warning user before closing');
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Update document title with project name and dirty indicator
  useEffect(() => {
    const title = isDirty
      ? `● ${project.projectName} - PixelConnect`
      : `${project.projectName} - PixelConnect`;
    document.title = title;
  }, [project.projectName, isDirty]);

  const dropOverlay = isDroppingFile && (
    <div className="absolute inset-0 z-[300] bg-black/60 flex items-center justify-center pointer-events-none rounded">
      <div className="border-4 border-dashed border-blue-400 rounded-2xl px-12 py-10 bg-gray-900/80 text-center">
        <div className="text-5xl mb-3">📂</div>
        <div className="text-xl font-semibold text-blue-300">Drop image(s) here</div>
        <div className="text-sm text-gray-400 mt-1">PNG, JPG, GIF, WebP, SVG</div>
      </div>
    </div>
  );

  return (
    <div className="app-shell flex flex-col bg-canvas-bg text-white overflow-hidden">
      {/* Top bar */}
      {isMobile ? (
        <MobileTopBar onHelpClick={() => setShowTutorial(true)} />
      ) : (
        <Toolbar onHelpClick={() => setShowTutorial(true)} />
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 gap-0 overflow-hidden relative">
        {isMobile ? (
          <>
            {/* Phone: the canvas fills the screen; panels open as bottom sheets over it */}
            <div ref={canvasDropRef} className="flex-1 overflow-hidden relative">
              <Canvas />
              {dropOverlay}
            </div>
            <MobileSheets sheet={mobileSheet} onClose={() => setMobileSheet(null)} />
          </>
        ) : (
          <>
            {/* Desktop: three columns */}
            <div className="w-64 border-r border-border overflow-hidden flex flex-col">
              <LayerPanel />
            </div>
            <div ref={canvasDropRef} className="flex-1 overflow-hidden relative">
              <Canvas />
              {dropOverlay}
            </div>
            <div className="w-64 border-l border-border overflow-hidden flex flex-col">
              <PropertyPanel />
            </div>
          </>
        )}
      </div>

      {isMobile && (
        <MobileTabBar
          active={mobileSheet}
          onSelect={(sheet) => setMobileSheet((current) => (current === sheet ? null : sheet))}
          onFit={() => window.fitCanvasToScreen?.()}
        />
      )}

      {/* Debug History Modal (Ctrl+Shift+D) */}
      <DebugHistoryModal
        isOpen={isDebugMenuOpen}
        onClose={() => setIsDebugMenuOpen(false)}
      />

      {/* Text Layer Modal */}
      <TextLayerModal
        isOpen={isTextModalOpen}
        onClose={handleCloseTextModal}
        existingLayer={editingTextLayer}
      />

      {/* Shape Layer Modal */}
      <ShapeModal
        isOpen={isShapeModalOpen}
        onClose={handleCloseShapeModal}
        existingLayer={editingShapeLayer}
      />

      {/* Layer tools (BG Removal, Crop, Draw, Flip/Rotate, Ownership, Pixelator, Transparency), opened through the tool store */}
      <ToolModals />

      {/* Tutorial Overlay */}
      <TutorialOverlay
        isOpen={showTutorial}
        onClose={() => setShowTutorial(false)}
      />

    </div>
  );
}

export default App;
