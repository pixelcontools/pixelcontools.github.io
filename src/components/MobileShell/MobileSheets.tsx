import { useRef } from 'react';
import useCompositorStore from '../../store/compositorStore';
import useToolStore, { ToolId } from '../../store/toolStore';
import { addImageFilesAsLayers } from '../../utils/imageImport';
import LayerPanel from '../LayerPanel/LayerPanel';
import PropertyPanel from '../PropertyPanel/PropertyPanel';
import BottomSheet from './BottomSheet';
import type { MobileSheet } from './MobileTabBar';

const tileClass =
  'flex flex-col items-start gap-0.5 p-3 min-h-[64px] rounded-xl bg-gray-800 border border-gray-700 text-left active:bg-gray-700 disabled:opacity-40';

/** Add sheet: image, text, shape, paste. */
function AddSheet({ onDone }: { onDone: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pasteFromClipboard = useCompositorStore((state) => state.pasteFromClipboard);
  const items: { id: string; label: string; detail: string; onClick: () => void }[] = [
    { id: 'btn-mobile-add-image', label: 'Image', detail: 'From your photos or files', onClick: () => inputRef.current?.click() },
    { id: 'btn-mobile-add-text', label: 'Text', detail: 'A text layer', onClick: () => { onDone(); window.openTextLayerModal?.(); } },
    { id: 'btn-mobile-add-shape', label: 'Shape', detail: 'Rectangle, circle, star…', onClick: () => { onDone(); window.openShapeModal?.(); } },
    { id: 'btn-mobile-add-paste', label: 'Paste', detail: 'Image or text from the clipboard', onClick: () => { onDone(); pasteFromClipboard(); } },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 p-3">
      {items.map((item) => (
        <button key={item.id} id={item.id} onClick={item.onClick} className={tileClass}>
          <span className="text-sm font-semibold text-gray-100">{item.label}</span>
          <span className="text-xs text-gray-400">{item.detail}</span>
        </button>
      ))}
      <input
        ref={inputRef}
        id="input-mobile-add-image"
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const input = e.currentTarget;
          const files = Array.from(input.files ?? []);
          input.value = '';
          if (files.length > 0) {
            await addImageFilesAsLayers(files);
            onDone();
          }
        }}
      />
    </div>
  );
}

const TOOLS: { id: ToolId; label: string; detail: string }[] = [
  { id: 'bg-removal', label: 'BG Removal', detail: 'AI, tap, lasso, pen or brush' },
  { id: 'crop', label: 'Crop', detail: 'Trim the layer' },
  { id: 'flip-rotate', label: 'Flip / Rotate', detail: 'Mirror or turn the layer' },
  { id: 'pixelator', label: 'Pixelator', detail: 'Resize or convert to pixel art' },
  { id: 'transparency', label: 'Transparency', detail: 'Make a color transparent' },
  { id: 'draw', label: 'Draw', detail: 'Paint and edit pixels by hand' },
  { id: 'ownership', label: 'Ownership', detail: 'Who can place which pixels' },
];

/** Tools sheet: opens a layer tool for the selected layer. */
function ToolsSheet({ onDone }: { onDone: () => void }) {
  const selectedLayerIds = useCompositorStore((state) => state.selectedLayerIds);
  const layers = useCompositorStore((state) => state.project.layers);
  const openTool = useToolStore((state) => state.openTool);
  const layer = selectedLayerIds.length === 1 ? layers.find((l) => l.id === selectedLayerIds[0]) : undefined;
  return (
    <div className="p-3 space-y-2">
      <p className="text-xs text-gray-400 px-1">
        {layer ? <>For <span className="text-gray-200">{layer.name}</span></> : 'Select one layer to use a tool.'}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {TOOLS.map((tool) => (
          <button
            key={tool.id}
            data-tool={tool.id}
            disabled={!layer}
            onClick={() => {
              if (!layer) return;
              onDone();
              openTool(tool.id, layer.id);
            }}
            className={tileClass}
          >
            <span className="text-sm font-semibold text-gray-100">{tool.label}</span>
            <span className="text-xs text-gray-400">{tool.detail}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The phone's bottom sheets, one at a time, above the tab bar. */
function MobileSheets({ sheet, onClose }: { sheet: MobileSheet | null; onClose: () => void }) {
  switch (sheet) {
    case 'layers':
      return (
        <BottomSheet id="mobile-sheet-layers" title="Layers" tall onClose={onClose}>
          <LayerPanel hideTitle compact />
        </BottomSheet>
      );
    case 'edit':
      return (
        <BottomSheet id="mobile-sheet-edit" title="Edit" tall onClose={onClose}>
          <PropertyPanel hideTitle hideTools />
        </BottomSheet>
      );
    case 'add':
      return (
        <BottomSheet id="mobile-sheet-add" title="Add" onClose={onClose}>
          <AddSheet onDone={onClose} />
        </BottomSheet>
      );
    case 'tools':
      return (
        <BottomSheet id="mobile-sheet-tools" title="Tools" onClose={onClose}>
          <ToolsSheet onDone={onClose} />
        </BottomSheet>
      );
    default:
      return null;
  }
}

export default MobileSheets;
