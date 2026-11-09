---
description: "Use when working on image processing, color manipulation, transparency masking, background removal, pixelation, or PNG export. Covers color preservation pipeline and worker communication."
applyTo: "src/utils/imageProcessing.ts, src/utils/textRasterizer.ts, src/utils/shapeRasterizer.ts, src/utils/projectSerializer.ts, src/utils/alphaMask.ts, src/utils/penPath.ts, src/workers/**, src/components/Modals/PixelatorModal.tsx, src/components/Modals/BgRemovalModal.tsx, src/components/Modals/TransparencyMaskModal.tsx"
---

# Image Processing Rules

## Color Preservation Pipeline (Critical)

The app's core promise is zero color loss. Follow this exact pipeline:

1. **Load**: `new Image()` with `crossOrigin = 'anonymous'`
2. **Capture**: Draw to temp canvas → `getImageData()` to get raw RGBA pixels
3. **Store**: Convert to base64 data URI (`canvas.toDataURL('image/png')`) for the `Layer.imageData` field
4. **Render**: Load stored data URI back as `Image`, draw with `imageSmoothingEnabled = false`

**Never** resize images using CSS transforms for display. **Never** re-encode through JPEG or lossy formats. **Never** use `drawImage()` with scaling params for the stored image data.

## Text Rasterization (`textRasterizer.ts`)

- Renders at **4x DPI** then scales down for sharpness
- Supports Google Fonts (loaded dynamically) and system fonts
- Handles word wrapping, line height, letter spacing
- Returns a base64 data URI matching the text bounding box exactly
- `disableTransparency` option uses solid background instead of alpha

## Shape Rasterization (`shapeRasterizer.ts`)

- Supports: rectangle, circle, triangle, hexagon, octagon, star
- `shapeStretchX/Y` scales the shape on each axis (0.1–20.0)
- Returns a base64 data URI at the exact shape dimensions
- Fill only — no stroke support currently

## Pixelator Worker (`pixelator.worker.ts`)

Runs in a Web Worker for non-blocking processing:
- Receives `ImageData` + target dimensions + algorithm choice
- Color-matching algorithms: Euclidean, OKLab, CIEDE2000, Manhattan, Weighted Euclidean
- Posts back processed `ImageData`
- Communication via `postMessage()` / `onmessage`
- **Resample in premultiplied alpha.** `resampleBilinear` and `resampleLanczos` weight RGB by alpha and divide by summed alpha. Canvas `getImageData` returns RGB=0 under alpha=0, so a plain per-channel average darkens cutout edges to alpha/255 of their true brightness (dark, speckled outlines on background-removed images). Any new step that mixes neighboring pixels must do the same; `applySharpening`, `applyBilateralFilter` and `pixeloeOutlineExpansion` still read RGB from transparent neighbors.

## Export Pipeline

1. Create offscreen canvas at `canvasWidth × canvasHeight × scaleMultiplier`
2. Set `imageSmoothingEnabled = false`
3. Composite visible layers (sorted by zIndex, filter out preview layers)
4. Apply export border if `exportBorderEnabled` (width from `exportBorderWidth`, color from `exportBorderColor`)
5. `canvas.toBlob('image/png')` → download

## Background Removal

See `.github/decisions/0003-bg-removal-alpha-mask.md`.

- `BgRemovalModal` decodes the layer once into RGBA and edits only a `Uint8Array` alpha mask
  (`utils/alphaMask.ts`). Never re-encode per edit; the PNG is encoded once, on Apply.
- Undo entries hold the mask region an edit overwrote (plus pen state, or the whole color
  buffer for the corner-fill heatmap). Cap: 30 steps and 160 MB. Push an entry only when an edit
  actually produced a change.
- AI: `@imgly/background-removal` (ONNX; ~40 MB model from its CDN on first use). Pass raw RGBA
  in and ask for raw RGBA out (`image/x-rgba8;width=W;height=H`); this skips the library's
  `OffscreenCanvas.convertToBlob` path, which older Safari lacks. Use only the returned alpha.
  `vite.config.ts` aliases `onnxruntime-web` to the slim ORT builds; never mark it external.
- Crisp edges (default): keep the original alpha where AI alpha >= threshold, else 0. Colors are
  never modified. Soft mode: min(original, AI).
- Flood fills (`floodFill`) compare R, G, B **and** alpha.
- Restore (brush, lasso) restores the original alpha, not 255.
- The lasso preview uses an SVG with a non-scaling 1 px stroke. The selection stays in image coordinates for mask rasterization.
- Pen tool (`utils/penPath.ts`): closed bezier paths, each Keep-inside or Erase-inside. While
  paths exist the mask is derived from `penBaseRef` + paths; leaving the pen tool bakes them.
  Anti-alias off thresholds path coverage at 50%.

## Key Functions in `imageProcessing.ts`

- `blobToDataUrl()` / `dataUrlToBlob()` — Format conversion
- `compositeLayersToBlob()` — Full export pipeline
- `applyTransparencyMask()` — Applies mask to layer alpha channel
- `extractColorPalette()` — Gets unique colors from image data

`utils/alphaMask.ts`: `floodFill`, `combineAiAlpha`, `compositePreview`, `polygonCoverage`, region
read/write/diff helpers. `utils/penPath.ts`: segment math, `dragSegment` (Inkscape-style bend),
hit tests, `rasterizePaths`, `applyPathCoverage`.
