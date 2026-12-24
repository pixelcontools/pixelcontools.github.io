import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useIsMobile } from '../../hooks/useIsMobile';

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

interface DraggableModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode | ((size: { width: number; height: number }) => React.ReactNode);
  initialPosition?: { x: number; y: number };
  fillViewport?: boolean;
  noPadding?: boolean;
  modalId?: string;
  /** Extra buttons shown in the header, left of the close button (e.g. Apply on phones). */
  headerActions?: React.ReactNode;
}

const DraggableModal: React.FC<DraggableModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  initialPosition = { x: 100, y: 100 },
  fillViewport = false,
  noPadding = false,
  modalId,
  headerActions,
}) => {
  const [position, setPosition] = useState(initialPosition);
  const [isDragging, setIsDragging] = useState(false);
  const [size, setSize] = useState({ width: 1100, height: 900 });
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const resizeStartRef = useRef<{
    x: number; y: number;
    startWidth: number; startHeight: number;
    startPosX: number; startPosY: number;
    direction: ResizeDirection;
  } | null>(null);

  // Reset position & size to center of screen whenever modal opens.
  // Uses percentage-based sizing so the modal scales naturally:
  //   - Small screens (e.g. 1366×768): ~90% of viewport → ~1229×691
  //   - Medium screens (1920×1080): caps at 1100×900 (the ideal max)
  //   - Large screens (2560+): stays at 1100×900, centered with plenty of room
  useEffect(() => {
    if (isOpen) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      // Try to restore saved size for this modal
      let w: number, h: number;
      if (modalId) {
        try {
          const saved = localStorage.getItem(`modal_size_${modalId}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            w = Math.min(Math.max(300, parsed.width), vw);
            h = Math.min(Math.max(200, parsed.height), vh);
          } else {
            w = Math.min(1100, Math.round(vw * 0.9));
            h = Math.min(900, Math.round(vh * 0.9));
          }
        } catch {
          w = Math.min(1100, Math.round(vw * 0.9));
          h = Math.min(900, Math.round(vh * 0.9));
        }
      } else {
        w = Math.min(1100, Math.round(vw * 0.9));
        h = Math.min(900, Math.round(vh * 0.9));
      }

      setSize({ width: w, height: h });
      setPosition({
        x: Math.max(0, Math.round((vw - w) / 2)),
        y: Math.max(0, Math.round((vh - h) / 2)),
      });
    }
  }, [isOpen, modalId]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging && dragStartRef.current) {
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        
        setPosition((prev) => {
          const newX = prev.x + dx;
          const newY = prev.y + dy;
          // Keep at least 100px of modal visible horizontally, and title bar on screen vertically
          const minX = -(size.width - 100);
          const maxX = window.innerWidth - 100;
          const minY = 0;
          const maxY = window.innerHeight - 40; // 40px ~ title bar height
          return {
            x: Math.max(minX, Math.min(maxX, newX)),
            y: Math.max(minY, Math.min(maxY, newY)),
          };
        });
        
        dragStartRef.current = { x: e.clientX, y: e.clientY };
      }
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      dragStartRef.current = null;
    };

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, size.width]);

  const handleResizeMouseDown = useCallback((direction: ResizeDirection) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    resizeStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startWidth: size.width,
      startHeight: size.height,
      startPosX: position.x,
      startPosY: position.y,
      direction,
    };
  }, [size, position]);

  useEffect(() => {
    const MIN_W = 400;
    const MIN_H = 300;

    const handleResizeMouseMove = (e: MouseEvent) => {
      if (isResizing && resizeStartRef.current) {
        const { x: sx, y: sy, startWidth, startHeight, startPosX, startPosY, direction } = resizeStartRef.current;
        const dx = e.clientX - sx;
        const dy = e.clientY - sy;

        let newW = startWidth;
        let newH = startHeight;
        let newX = startPosX;
        let newY = startPosY;

        // Horizontal component
        if (direction.includes('e')) {
          newW = Math.max(MIN_W, startWidth + dx);
        } else if (direction.includes('w')) {
          newW = Math.max(MIN_W, startWidth - dx);
          newX = startPosX + startWidth - newW;
        }

        // Vertical component
        if (direction.includes('s')) {
          newH = Math.max(MIN_H, startHeight + dy);
        } else if (direction.includes('n')) {
          newH = Math.max(MIN_H, startHeight - dy);
          newY = startPosY + startHeight - newH;
        }

        setSize({ width: newW, height: newH });
        setPosition({ x: newX, y: newY });
      }
    };

    const handleResizeMouseUp = () => {
      setIsResizing(false);
      resizeStartRef.current = null;
      // Persist modal size
      if (modalId) {
        setSize(currentSize => {
          localStorage.setItem(`modal_size_${modalId}`, JSON.stringify(currentSize));
          return currentSize;
        });
      }
    };

    if (isResizing) {
      window.addEventListener('mousemove', handleResizeMouseMove);
      window.addEventListener('mouseup', handleResizeMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleResizeMouseMove);
      window.removeEventListener('mouseup', handleResizeMouseUp);
    };
  }, [isResizing, modalId]);

  if (!isOpen) return null;

  return (
    <MobileOrDraggable
      fillViewport={fillViewport}
      modalId={modalId}
      title={title}
      onClose={onClose}
      position={position}
      setPosition={setPosition}
      size={size}
      setSize={setSize}
      noPadding={noPadding}
      isDragging={isDragging}
      setIsDragging={setIsDragging}
      dragStartRef={dragStartRef}
      isResizing={isResizing}
      handleResizeMouseDown={handleResizeMouseDown}
      headerActions={headerActions}
    >
      {typeof children === 'function' ? children(size) : children}
    </MobileOrDraggable>
  );
};

/**
 * Wrapper that renders as a fixed centered modal on portrait/mobile,
 * or the original draggable positioned modal on desktop/landscape.
 */
const MobileOrDraggable: React.FC<{
  fillViewport: boolean;
  modalId?: string;
  title: string;
  onClose: () => void;
  position: { x: number; y: number };
  setPosition: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>;
  size: { width: number; height: number };
  setSize: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
  noPadding: boolean;
  isDragging: boolean;
  setIsDragging: React.Dispatch<React.SetStateAction<boolean>>;
  dragStartRef: React.MutableRefObject<{ x: number; y: number } | null>;
  isResizing: boolean;
  handleResizeMouseDown: (direction: ResizeDirection) => (e: React.MouseEvent) => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}> = ({
  modalId, title, onClose, position, size, noPadding, fillViewport,
  setIsDragging, dragStartRef, handleResizeMouseDown, headerActions, children,
}) => {
  const isMobile = useIsMobile();

  if (isMobile || fillViewport) {
    // Phone: a full-screen tool screen. Close on the left, then the title and any
    // header actions (e.g. Apply), so the browser's own bars never hide them.
    // Draw also fills the screen on a desktop, with Close on the right as usual.
    return createPortal(
      <div
        id={modalId}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-region={modalId || 'modal'}
        className="fixed inset-0 z-[300] flex flex-col bg-panel-bg"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingLeft: 'env(safe-area-inset-left)',
          paddingRight: 'env(safe-area-inset-right)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className={`flex items-center ${isMobile ? 'gap-1 pl-1 pr-2 h-12' : 'gap-2 px-3 py-1'} bg-canvas-bg border-b border-border select-none flex-shrink-0`}>
          <button
            id={modalId ? `${modalId}-close` : undefined}
            onClick={onClose}
            className={`${isMobile ? 'w-10 h-10' : 'w-8 h-8 order-last'} flex-shrink-0 flex items-center justify-center rounded-lg text-gray-300 hover:text-white hover:bg-gray-700 focus:outline-none transition-colors`}
            aria-label={`Close ${title}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <h3 className="text-sm font-semibold text-gray-200 flex-1 min-w-0 truncate" title={title}>{title}</h3>
          {headerActions}
        </div>
        {/* Content */}
        <div className={`${noPadding ? '' : 'p-4'} text-gray-300 ${noPadding ? 'overflow-hidden' : 'overflow-auto'} flex-1 min-h-0`}>
          {children}
        </div>
      </div>,
      document.body
    );
  }

  // Desktop: original draggable behavior — portal to document.body so the modal
  // escapes any overflow-hidden ancestor and can be dragged freely off-screen.
  return createPortal((
    <div
      id={modalId}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-region={modalId || 'modal'}
      className="fixed flex flex-col bg-panel-bg border border-border rounded shadow-lg overflow-hidden"
      style={{
        left: position.x,
        top: position.y,
        zIndex: 50,
        width: `${size.width}px`,
        height: `${size.height}px`,
        position: 'absolute',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2 bg-canvas-bg border-b border-border cursor-move select-none"
        onMouseDown={(e) => {
          setIsDragging(true);
          dragStartRef.current = { x: e.clientX, y: e.clientY };
        }}
      >
        <h3 className="min-w-0 truncate text-sm font-semibold text-gray-200" title={title}>{title}</h3>
        {headerActions && (
          <div className="ml-auto mr-2 flex items-center gap-2" onMouseDown={(e) => e.stopPropagation()}>
            {headerActions}
          </div>
        )}
        <button
          id={modalId ? `${modalId}-close` : undefined}
          onClick={onClose}
          className="flex-shrink-0 text-gray-400 hover:text-white focus:outline-none p-1 rounded hover:bg-gray-700 transition-colors"
          aria-label={`Close ${title}`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-4 w-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div className={`${noPadding ? '' : 'p-4'} text-gray-300 ${noPadding ? 'overflow-hidden' : 'overflow-auto'} flex-1`}>
        {children}
      </div>

      {/* Resize handles — edges (invisible, 5px hit area) */}
      <div onMouseDown={handleResizeMouseDown('n')}  className="absolute top-0 left-3 right-3 h-[5px] cursor-ns-resize" />
      <div onMouseDown={handleResizeMouseDown('s')}  className="absolute bottom-0 left-3 right-3 h-[5px] cursor-ns-resize" />
      <div onMouseDown={handleResizeMouseDown('w')}  className="absolute left-0 top-3 bottom-3 w-[5px] cursor-ew-resize" />
      <div onMouseDown={handleResizeMouseDown('e')}  className="absolute right-0 top-3 bottom-3 w-[5px] cursor-ew-resize" />

      {/* Resize handles — corners (invisible, 8×8 hit area) */}
      <div onMouseDown={handleResizeMouseDown('nw')} className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize z-10" />
      <div onMouseDown={handleResizeMouseDown('ne')} className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize z-10" />
      <div onMouseDown={handleResizeMouseDown('sw')} className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-10" />
      <div onMouseDown={handleResizeMouseDown('se')} className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize z-10" />

      {/* Visual indicator — bottom-right triangle */}
      <div
        onMouseDown={handleResizeMouseDown('se')}
        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize bg-gray-600 hover:bg-gray-500 transition-colors z-10"
        aria-label="Resize modal"
        role="separator"
        style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
      />
    </div>
  ), document.body);
};

export default DraggableModal;
