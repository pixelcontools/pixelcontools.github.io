import React from 'react';
import { useStackedLayout } from '../../hooks/useIsMobile';

/** Caption style shared by every sidebar section (matches the Text, Shape and Pixelator modals). */
export const SIDEBAR_CAPTION = 'text-xs font-semibold text-gray-400 uppercase';

/** Small gray button used in preview headers (zoom, fit, reset). */
export const PREVIEW_HEADER_BUTTON =
  'text-xs px-2 py-1 text-gray-400 hover:text-white bg-gray-700 hover:bg-gray-600 rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed';

/** One captioned group of controls. Every section after the first gets a divider. */
export function SidebarSection({
  label,
  aside,
  divided = true,
  children,
}: {
  label?: React.ReactNode;
  /** Shown on the right of the caption (a value readout or a small action). */
  aside?: React.ReactNode;
  divided?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={`space-y-2 ${divided ? 'border-t border-gray-700 pt-3' : ''}`}>
      {(label || aside) && (
        <div className="flex items-center justify-between gap-2">
          <span className={SIDEBAR_CAPTION}>{label}</span>
          {aside}
        </div>
      )}
      {children}
    </div>
  );
}

/** Apply and Cancel, pinned under the controls. */
export function SidebarActions({
  onApply,
  onCancel,
  applyLabel = 'Apply',
  applyDisabled = false,
  applyId,
  cancelId,
}: {
  onApply: () => void;
  onCancel: () => void;
  applyLabel?: string;
  applyDisabled?: boolean;
  applyId?: string;
  cancelId?: string;
}) {
  const isStacked = useStackedLayout();
  return (
    <div className={`flex gap-2 ${isStacked ? 'flex-row-reverse' : 'flex-col'}`}>
      <button
        id={applyId}
        onClick={onApply}
        disabled={applyDisabled}
        className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed uppercase"
      >
        {applyLabel}
      </button>
      <button
        id={cancelId}
        onClick={onCancel}
        className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs font-semibold rounded transition-colors uppercase"
      >
        Cancel
      </button>
    </div>
  );
}

/**
 * The layout every layer tool shares: controls in a left sidebar with the
 * actions pinned under them, and the preview on the right. On a portrait
 * phone the sidebar moves below the preview instead.
 *
 * Use inside a `DraggableModal` with `noPadding`.
 */
function ToolSidebarLayout({
  controls,
  actions,
  previewHeader,
  banner,
  children,
}: {
  controls: React.ReactNode;
  actions?: React.ReactNode;
  /** Right-hand content of the preview's header row (zoom buttons and the like). */
  previewHeader?: React.ReactNode;
  /** Shown between the preview header and the preview (an error message, say). */
  banner?: React.ReactNode;
  /** The preview itself; it fills the remaining space. */
  children: React.ReactNode;
}) {
  const isStacked = useStackedLayout();
  return (
    <div className={`${isStacked ? 'flex flex-col-reverse' : 'flex'} text-gray-200 h-full w-full overflow-hidden`}>
      <div
        data-region="tool-sidebar"
        className={`${isStacked ? 'border-t max-h-[45%]' : 'w-80 border-r'} border-gray-700 flex-shrink-0 flex flex-col overflow-hidden bg-gray-800`}
      >
        <div className={`overflow-y-auto flex-1 ${isStacked ? 'p-3 space-y-3' : 'p-4 space-y-4'}`}>{controls}</div>
        {actions && <div className="border-t border-gray-700 p-3 flex-shrink-0">{actions}</div>}
      </div>

      <div className="flex-1 bg-gray-900 relative flex flex-col min-w-0 min-h-0">
        <div className="min-h-[2.5rem] border-b border-gray-700 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-1 bg-gray-800/30 flex-shrink-0">
          <span className={SIDEBAR_CAPTION}>Preview</span>
          {previewHeader}
        </div>
        {banner}
        {children}
      </div>
    </div>
  );
}

export default ToolSidebarLayout;
