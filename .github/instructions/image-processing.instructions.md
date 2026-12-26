---
description: "Use when working on image processing, color manipulation, transparency masking, background removal, pixelation, or PNG export. Covers color preservation pipeline and worker communication."
applyTo: "src/utils/imageProcessing.ts, src/utils/textRasterizer.ts, src/utils/shapeRasterizer.ts, src/utils/projectSerializer.ts, src/utils/alphaMask.ts, src/utils/penPath.ts, src/workers/**, src/components/Modals/PixelatorModal.tsx, src/utils/draw*.ts, src/components/Modals/draw*.ts, src/components/Modals/DrawModal.tsx, src/components/Modals/BgRemovalModal.tsx, src/components/Modals/TransparencyMaskModal.tsx"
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
- **Resample in premultiplied alpha.** `resampleBilinear` and `resampleLanczos` weight RGB by alpha and divide by summed alpha. Canvas `getImageData` returns RGB=0 under alpha=0, so a plain per-channel average darkens cutout edges to alpha/255 of their true brightness (dark, speckled outlines on background-removed images). Any new step that mixes neighboring pixels must do the same or skip transparent neighbors, as `applySharpening` and `applyBilateralFilter` do. `applyEdgeDetection` (on purpose, some like the outline) and `pixeloeOutlineExpansion` still read RGB from them.
- **Map output to source pixels as `Math.floor(x * srcW / dstW)`**, multiplying first. `x * (srcW / dstW)` can land just below a whole number.
- **One Pixelator per layer** (its key in `ToolModals` holds the layer id), and its result is cleared when it opens or the layer's picture changes. Only the current worker may set a result.

- **Auto palette**: `autoColors > 0` runs seeded k-means++ on the resized image and uses the result as the palette, so dithering and later steps treat it like any other. "Add colors from k-means" uses the same `kmeans()` on the source image.
- **Eyedropper and Gradient Picker** read colors, positions and zoom from the original image. "View current pixelation" only changes what is drawn; never point the pixel cache at the pixelated image.

## Rotation (`rotatePixels.ts`, `rotate.worker.ts`)

- Don't rotate with `ctx.rotate()` + `drawImage()`: it softens edges even with smoothing off, and `cos(90°)` not being exactly 0 adds a row. `rotateFlipPixels()` maps pixels directly.

## Draw (`drawDoc.ts`, `drawView.ts`, `drawPixels.ts`, `DrawModal.tsx`)

- `drawDoc.ts` is the document: layers, selection, tools and history, with no DOM except `render()`. `drawView.ts` is only the window around it. New tools go in the document first.
- Every change is `begin()` → draw → `finish()`. `begin()` returns why the layer can't be edited (locked, hidden) or `''`. `revert()` undoes everything since the last `finish()`; live previews call it before each redraw.
- Write pixels with `put()` (respects selection and lock) or `set()` (does not). Never write to a layer's array directly, or undo and the flattened picture miss it.
- Draw opens on an empty "Edits" layer, so a tool that reads only the active layer finds nothing. Read `flat` (the visible picture) and write to the active layer, or return `nothing(verb)` to say which layer has the pixels.
- The paint mask (`setPaintMask()`) is fixed when a color joins it and is not part of undo. `put()` enforces it.
- Loading goes through WebGL (`readExact()` in `drawPixels.ts`) when the picture has translucent pixels, because a 2D canvas rounds their colors. It is tested on known pixels first and falls back to the canvas.
- Pixels are RGBA words and are saved with `encodePngExact()`. Don't pass results through a canvas: that changes translucent colors.
- Draw anything that sits on top of the picture in the overlay SVG, in image pixels, like `drawGrid()`. Repeating CSS backgrounds are rounded per tile and drift; a separate canvas gets rounded on its own.

## Export Pipeline

0. Load every visible layer first. One that fails stops the export and is named; never hand over a partial file.
1. Create offscreen canvas at `canvasWidth × canvasHeight × scaleMultiplier`. A size the browser cannot store throws `ExportTooLargeError`, whose message goes to the user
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
- An AI run can outlive the opening it started in. Check `isStale()` after each `await` and before
  touching state. The library keeps the first run's `progress` callback for as long as the page is
  open, so progress goes through `onAiProgress`, which always points at the newest run.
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
