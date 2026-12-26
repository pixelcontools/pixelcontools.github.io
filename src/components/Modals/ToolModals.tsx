import { useEffect } from 'react';
import useCompositorStore from '../../store/compositorStore';
import useToolStore, { ToolId } from '../../store/toolStore';
import { Layer } from '../../types/compositor.types';
import BgRemovalModal from './BgRemovalModal';
import CropModal from './CropModal';
import DrawModal from './DrawModal';
import FlipRotateModal from './FlipRotateModal';
import OwnershipModal from './OwnershipModal';
import PixelatorModal from './PixelatorModal';
import TransparencyMaskModal from './TransparencyMaskModal';

type ToolModal = React.FC<{ isOpen: boolean; onClose: () => void; layer: Layer }>;

const TOOL_MODALS: [ToolId, ToolModal][] = [
  ['transparency', TransparencyMaskModal],
  ['bg-removal', BgRemovalModal],
  ['crop', CropModal],
  ['pixelator', PixelatorModal],
];

/** Tools that start afresh each time: mounted only while open. */
const FRESH_TOOL_MODALS: [ToolId, ToolModal][] = [
  ['draw', DrawModal],
  ['flip-rotate', FlipRotateModal],
  ['ownership', OwnershipModal],
];

/**
 * Renders every layer tool modal once, at the App level, driven by the tool
 * store. A tool in TOOL_MODALS stays mounted for the layer it was last opened on, so it
 * survives deselection and its opener (a panel or sheet) unmounting.
 */
function ToolModals() {
  const layers = useCompositorStore((state) => state.project.layers);
  const activeTool = useToolStore((state) => state.activeTool);
  const toolLayerIds = useToolStore((state) => state.toolLayerIds);
  const closeTool = useToolStore((state) => state.closeTool);

  // Close a tool whose layer was deleted
  const activeLayerId = activeTool ? toolLayerIds[activeTool] : undefined;
  const activeLayer = activeLayerId ? layers.find((l) => l.id === activeLayerId) : undefined;
  const activeLayerExists = !!activeLayer;
  useEffect(() => {
    if (activeTool && !activeLayerExists) closeTool();
  }, [activeTool, activeLayerExists, closeTool]);

  return (
    <>
      {TOOL_MODALS.map(([tool, Modal]) => {
        const layerId = toolLayerIds[tool];
        const layer = layerId ? layers.find((l) => l.id === layerId) : undefined;
        if (!layer) return null;
        // One Pixelator per layer, so a result can never be applied to another one
        const key = tool === 'pixelator' ? `${tool}-${layer.id}` : tool;
        return <Modal key={key} isOpen={activeTool === tool} onClose={closeTool} layer={layer} />;
      })}
      {activeLayer && FRESH_TOOL_MODALS.filter(([tool]) => tool === activeTool).map(([tool, Modal]) => (
        <Modal key={`${tool}-${activeLayer.id}`} isOpen onClose={closeTool} layer={activeLayer} />
      ))}
    </>
  );
}

export default ToolModals;
