# 0001: Phone layout and touch input

**Date**: 2026-11-09
**Status**: Accepted

## Context

PixelConnect was a desktop app squeezed into portrait. No code handled touch:
every interaction used `onMouseDown`/`onMouseMove`/`onWheel`, so dragging,
panning, pinching, brushing and lassoing did nothing on a phone, and a pinch
zoomed the whole page. Mobile mode was chosen by orientation
(`usePortraitMode`), so a landscape phone got the three-column desktop layout
and a portrait desktop window got the phone drawers. The side drawers covered
most of the canvas, and tools rendered inside `PropertyPanel` died when its
drawer closed.

## Decision

- **`useIsMobile`** (`src/hooks/useIsMobile.ts`) decides the layout:
  width < 900 px, or a coarse pointer with height < 600 px.
  `useStackedLayout` (phone + portrait) decides whether tool panes stack.
  `usePortraitMode` is gone.
- **Phone shell** (`src/components/MobileShell/`): slim top bar (name,
  undo/redo, ⋯ menu), bottom tab bar (Layers, Edit, Add, Tools, Fit) and
  bottom sheets that stop at ~55% of the screen. `100dvh`,
  `viewport-fit=cover` and safe-area padding keep controls clear of browser
  bars and the home indicator.
- **Pointer Events** for touch, through one hook,
  `src/hooks/usePointerGestures.ts`: one pointer drags or taps, two pointers
  pinch and pan, double-tap detection; after a pinch the leftover finger is
  ignored. Elements that take gestures set `touch-action: none` (and so must
  any scroll container in between, because touch-action only counts up to
  the nearest scroll container). The main canvas keeps its mouse handlers
  for desktop and handles only `pointerType === 'touch'`, ignoring the
  compatibility mouse events that follow a touch.
- **Tool screens are full-screen on phones** (`DraggableModal`), with close
  on the left and optional `headerActions` (e.g. Apply) on the right.

## Consequences

- Desktop keeps its layout and mouse behavior; the phone shell is a separate
  branch in `App.tsx`.
- New touch surfaces should use `usePointerGestures` (or plain pointer
  events) plus `touch-action`, not mouse or touch events.
- Simple drags in other modals (Crop handles, Flip/Rotate spin, Pixelator
  divider) were converted to pointer events directly; pinch-zoom exists only
  on the main canvas and the background removal preview so far.
- The layout switches at 900 px, so a narrow desktop window also gets the
  phone shell.
