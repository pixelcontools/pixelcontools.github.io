# 0002: Open layer tools through a separate tool store

**Date**: 2026-11-09
**Status**: Accepted

## Context

BG Removal, Crop, Flip/Rotate, Pixelator and Transparency were rendered
inside `PropertyPanel` and opened from its local `useState`. On a phone the
panel lives in a bottom sheet that unmounts when closed, which unmounted the
open tool. The phone Tools tab also needed to open tools without the panel.

## Decision

A small Zustand store, `src/store/toolStore.ts`, holds `activeTool` and the
layer each tool was last opened on (`toolLayerIds`), with `openTool(tool,
layerId)` and `closeTool()`. `src/components/Modals/ToolModals.tsx`, rendered
once in `App`, mounts each tool for its layer; a tool stays mounted after
closing (as Pixelator and Flip/Rotate already did) and closes if its layer is
deleted. `PropertyPanel` buttons and the phone Tools sheet call `openTool`.

It is a separate store rather than part of `compositorStore` because it is
pure UI routing: never saved, never in undo history, and unaffected by
`resetProject`/`loadProject`.

## Consequences

- Any control can open a tool, and tools survive selection changes and their
  opener unmounting.
- This is the app's second Zustand store; project data still lives only in
  `compositorStore`.
- Text and shape editors still open through `window.openTextLayerModal` /
  `window.openShapeModal` (now typed in `vite-env.d.ts`); moving them into
  the tool store would remove the last window globals.
