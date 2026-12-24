import { useRef } from 'react';

interface BottomSheetProps {
  id?: string;
  title: string;
  onClose: () => void;
  /** Fill the sheet's full height (for panels with their own scrolling list); otherwise fit the content. */
  tall?: boolean;
  children: React.ReactNode;
}

/**
 * A sheet that rises from the bottom of the canvas area, above the tab bar.
 * It stops at about 55% of the screen so the canvas stays visible (and
 * usable) above it. Close it with ✕, or by dragging the grab bar down.
 */
function BottomSheet({ id, title, onClose, tall = false, children }: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; dy: number } | null>(null);

  const onGrabDown = (e: React.PointerEvent) => {
    dragRef.current = { startY: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onGrabMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !sheetRef.current) return;
    drag.dy = Math.max(0, e.clientY - drag.startY);
    sheetRef.current.style.transform = `translateY(${drag.dy}px)`;
  };
  const onGrabEnd = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag && drag.dy > 80) {
      onClose();
    } else if (sheetRef.current) {
      sheetRef.current.style.transform = '';
    }
  };

  return (
    <div
      ref={sheetRef}
      id={id}
      role="dialog"
      aria-label={title}
      className={`absolute inset-x-0 bottom-0 z-[150] flex flex-col bg-panel-bg border-t border-border rounded-t-2xl shadow-[0_-8px_30px_rgba(0,0,0,0.45)] animate-sheet-up ${
        tall ? 'sheet-tall' : 'sheet-max'
      }`}
      style={{ paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
    >
      <div
        className="flex items-center px-2 pt-1.5 pb-1 flex-shrink-0 select-none"
        style={{ touchAction: 'none' }}
        onPointerDown={onGrabDown}
        onPointerMove={onGrabMove}
        onPointerUp={onGrabEnd}
        onPointerCancel={onGrabEnd}
      >
        <span className="w-10" />
        <div className="flex-1 flex flex-col items-center gap-1">
          <span className="w-10 h-1 rounded-full bg-gray-500" aria-hidden="true" />
          <span className="text-sm font-semibold text-gray-200">{title}</span>
        </div>
        <button
          onClick={onClose}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-10 h-10 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-gray-700"
          aria-label={`Close ${title}`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
    </div>
  );
}

export default BottomSheet;
