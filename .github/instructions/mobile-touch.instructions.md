---
description: "Use when editing the phone layout, touch or pointer input, gestures, bottom sheets, full-screen modals, safe areas, or anything that must work on a phone. Covers useIsMobile, usePointerGestures, touch-action and the phone shell."
applyTo: "src/App.tsx, src/components/MobileShell/**, src/hooks/useIsMobile.ts, src/hooks/usePointerGestures.ts, src/components/Modals/DraggableModal.tsx, src/components/Canvas/CanvasRenderer.tsx"
---

# Phone Layout & Touch Input

See `.github/decisions/0001-phone-layout-and-touch-input.md` for the why.

## Choosing the layout

- `useIsMobile()` (`hooks/useIsMobile.ts`): width < 900 px, or a coarse
  pointer with height < 600 px. Use it for shell and modal decisions.
- `useStackedLayout()`: phone **and** portrait. Use it to stack a modal's
  panes (preview on top, controls below). A landscape phone keeps panes
  side by side.
- Never decide by orientation alone (the old `usePortraitMode` is gone).

## Phone shell (`components/MobileShell/`)

- `MobileTopBar`: logo, project name (tap to rename), undo/redo, ⋯ menu.
  The menu stays mounted while hidden because `FileOperations variant="menu"`
  keeps its file input and saved-projects dialog inside it.
- `MobileTabBar`: Layers, Edit, Add, Tools (each opens a sheet), Fit.
- `MobileSheets` + `BottomSheet`: one sheet at a time, above the tab bar,
  stopping at ~55% of the screen (`.sheet-tall` / `.sheet-max` in
  `index.css`). The canvas above stays interactive.
- Tools open through the tool store (`openTool`), never panel-local state.
- Heights use `.app-shell` (`100dvh` with a `100vh` fallback). Bars pad with
  `env(safe-area-inset-*)`; `index.html` sets `viewport-fit=cover`.
- Touch targets are at least 40 px.

## Touch input

- Use Pointer Events. `usePointerGestures(options)` returns handlers to
  spread on an element: `onStart/onMove/onEnd(tap)/onCancel` for one
  pointer, `onPinchStart/onPinch/onPinchEnd` for two, `onDoubleTap`,
  `onHover`. `accept` filters pointer types.
- A second finger cancels the one-finger gesture (`onCancel`): revert
  whatever it started (layer drag, brush stroke, lasso, pen drag).
- Give gesture surfaces `touch-action: none`. It only counts up to the
  nearest scroll container, so set it on scroll containers in between too
  (the main canvas sets it on `#canvas-renderer` and its inner scroller).
  For a scrollable preview that should keep one-finger scrolling, use
  `touch-action: pan-x pan-y` so a pinch can't zoom the page.
- When touch and mouse handlers coexist (main canvas), handle only
  `pointerType === 'touch'` in the pointer handlers and ignore mouse
  events for ~800 ms after a touch: browsers send compatibility mouse
  events after a tap.
- For one-off drags (handles, sliders) switch `mousedown` +
  `window mousemove/mouseup` to `pointerdown` + `pointermove/pointerup/
  pointercancel`. Mouse behavior stays the same. Follow one pointer: skip
  `!e.isPrimary` on press and other `pointerId`s after it, or a second
  finger starts or steers the drag (see `CropModal`, `FlipRotateModal`).

## Modals on phones

- `DraggableModal` is full-screen on phones: close on the left, title,
  then `headerActions` (put Apply there so browser bars never hide it).
- Desktop modals are unchanged; pass `headerActions` only when `isMobile`
  if the desktop layout already has the button.
