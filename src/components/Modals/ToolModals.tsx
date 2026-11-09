import { useEffect } from 'react';
import useCompositorStore from '../../store/compositorStore';
import useToolStore, { ToolId } from '../../store/toolStore';
import { Layer } from '../../types/compositor.types';
import BgRemovalModal from './BgRemovalModal';
import CropModal from './CropModal';
import FlipRotateModal from './FlipRotateModal';
import PixelatorModal from './PixelatorModal';
import TransparencyMaskModal from './TransparencyMaskModal';

type ToolModal = React.FC<{ isOpen: boolean; onClose: () => void; layer: Layer }>;

const TOOL_MODALS: [ToolId, ToolModal][] = [
  ['transparency', TransparencyMaskModal],
  ['bg-removal', BgRemovalModal],
  ['crop', CropModal],
  ['flip-rotate', FlipRotateModal],
  ['pixelator', PixelatorModal],
];

/**
 * Renders every layer tool modal once, at the App level, driven by the tool
 * store. A tool stays mounted for the layer it was last opened on, so it
 * survives deselection and its opener (a panel or sheet) unmounting.
 */
function ToolModals() {
  const layers = useCompositorStore((state) => state.project.layers);
  const activeTool = useToolStore((state) => state.activeTool);
  const toolLayerIds = useToolStore((state) => state.toolLayerIds);
  const closeTool = useToolStore((state) => state.closeTool);

  // Close a tool whose layer was deleted
  const activeLayerId = activeTool ? toolLayerIds[activeTool] : undefined;
  const activeLayerExists = !!activeLayerId && layers.some((l) => l.id === activeLayerId);
  useEffect(() => {
    if (activeTool && !activeLayerExists) closeTool();
  }, [activeTool, activeLayerExists, closeTool]);

  return (
    <>
      {TOOL_MODALS.map(([tool, Modal]) => {
        const layerId = toolLayerIds[tool];
        const layer = layerId ? layers.find((l) => l.id === layerId) : undefined;
        if (!layer) return null;
        return <Modal key={tool} isOpen={activeTool === tool} onClose={closeTool} layer={layer} />;
      })}
    </>
  );
}

export default ToolModals;
