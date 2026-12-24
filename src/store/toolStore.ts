/**
 * Which layer tool (modal) is open. Kept apart from compositorStore because
 * it is pure UI routing: never saved, never part of undo history.
 *
 * Tools used to live in PropertyPanel's local state, so on a phone (where
 * that panel sits in a sheet that unmounts) closing the sheet killed the
 * tool. Any control can now open a tool, and App renders them all once
 * (see components/Modals/ToolModals.tsx).
 */
import { create } from 'zustand';

/** Layer tools that open in their own modal. */
export type ToolId = 'bg-removal' | 'crop' | 'draw' | 'flip-rotate' | 'ownership' | 'pixelator' | 'transparency';

interface ToolStore {
  /** The tool whose modal is open, if any. */
  activeTool: ToolId | null;
  /**
   * The layer each tool was last opened on. A tool's modal stays mounted for
   * that layer after it closes, so settings it keeps in component state
   * survive until it is opened again.
   */
  toolLayerIds: Partial<Record<ToolId, string>>;
  openTool: (tool: ToolId, layerId: string) => void;
  closeTool: () => void;
}

const useToolStore = create<ToolStore>()((set) => ({
  activeTool: null,
  toolLayerIds: {},
  openTool: (tool, layerId) =>
    set((state) => ({ activeTool: tool, toolLayerIds: { ...state.toolLayerIds, [tool]: layerId } })),
  closeTool: () => set({ activeTool: null }),
}));

export default useToolStore;
