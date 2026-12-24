# 0003: Background removal edits an alpha mask; AI uses raw RGBA

**Date**: 2026-11-09
**Status**: Accepted

## Context

`BgRemovalModal` re-encoded the whole image to a PNG data URL on every click,
stroke and lasso and pushed the previous one onto an unbounded undo stack
(megabytes per step on large images). AI removal then failed on WebKit
without `OffscreenCanvas`: `@imgly/background-removal` falls back to a plain
canvas and calls `convertToBlob`, which plain canvases don't have. Its soft
1024 px matte also left half-transparent fringes on pixel art.

## Decision

- The modal decodes the layer once and edits only a `Uint8Array` alpha mask
  (pixel math in `src/utils/alphaMask.ts`). The PNG is encoded once, on Apply.
- Undo entries store the mask region an edit overwrote (plus pen state, or
  the full color buffer for the heatmap), capped at 30 steps and 160 MB, and
  are pushed only after an edit produces a result.
- AI removal passes raw RGBA in and asks for raw RGBA back
  (`image/x-rgba8;width=W;height=H`), skipping the library's PNG decode and
  encode. Only the returned alpha is used.
- **Crisp edges** (default on) keeps the original alpha where the AI alpha is
  at or above a threshold and removes the rest; colors are never touched.
  Changing the threshold re-applies the last matte without re-running the
  model.
- Flood fills compare R, G, B and alpha.
- **Pen paths** (`src/utils/penPath.ts`) are editable objects. While any
  exist, the mask is derived from the mask beneath them; leaving the pen
  tool bakes them in, and undo can bring them back.

## Consequences

- Memory per undo step is proportional to the edited area, and AI works on
  any browser with WebAssembly.
- Restore (brush, lasso) brings back the original alpha, not full opacity.
- The modal holds the decoded image (4 bytes/px) plus a preview buffer while
  open; it frees them on close.
