# Changelog

## [Unreleased]

### Added
- **Phone layout**: on screens under 900 px wide (or a phone held sideways), a slim top bar (project name, undo/redo, and a ⋯ menu with New, Save, Open, Export PNG, Pixel grid and Help), a bottom tab bar (Layers, Edit, Add, Tools, Fit) and bottom sheets replace the toolbar and side drawers. Tool screens open full-screen with Apply in the header, clear of the browser bars and the home indicator.
- **Touch gestures on the canvas**: one finger drags a selected, unlocked layer or pans; pinch to zoom around your fingers; two-finger pan; tap to select; double-tap to fit.
- **Background Removal by touch**: brush, lasso and tap removal work with a finger, the preview pinch-zooms and pans, and phones get a compact layout.
- **Background Removal pen tool**: place nodes to draw closed bezier paths. Each path keeps or erases its inside and has its own trash button. Select one node or several (Shift-click or drag a box) and move them together; drag a segment to bend it and fine-tune its two handles; double-click or double-tap a segment to straighten it. Global toggles hide all nodes or all lines (1 px) so the image can be checked precisely. Anti-alias is off by default for hard pixel-art edges.
- **Crisp edges** for AI background removal (on by default, adjustable threshold): every pixel keeps its exact color and is either fully kept or fully removed.
- Crop handles, Flip / Rotate drag-to-spin and the Pixelator before/after slider work by touch.
- **Flip / Rotate** layer modifier (Modify menu). Rotate a layer to an exact angle via slider or number input, pick from preset angles (0–315° in 15/45/90° steps), flip horizontally and/or vertically, and drag directly on the preview to spin the image (hold Shift to snap to 15°). Includes a Reset button and a "Preview on Canvas" toggle (on by default) that shows the result in place, keeping the layer centred on its original centre point.
- Configurable export border width (1–100px) with slider and number input in Canvas Settings. Previously hardcoded to 1px.

### Changed
- **Crop, Transparency Mask and Background Removal** now use the same layout as Pixelator, Text and Shape: controls in a left sidebar with Apply and Cancel pinned under them, and the preview (with its zoom buttons) on the right. On a portrait phone the controls sit below the preview.

### Fixed
- The Background Removal lasso outline stays 1 px wide at any zoom.
- Pixelator preview controls wrap on narrow screens so the buttons stay reachable.
- AI background removal works again: the production bundle shipped an unresolvable `import("onnxruntime-web")`, and Safari builds without `OffscreenCanvas.convertToBlob` failed at the last step.
- Fit to screen and zooming out (buttons, wheel, keys, pinch) can go below 25%, so large images open whole instead of cropped.
- Background Removal: a failed AI run no longer leaves an undo step; Click Remove started on transparent pixels no longer spreads into opaque pixels of the same hidden color; Restore brings back the original alpha; the −/+ buttons zoom around the view center.
- PNG export now excludes temporary on-canvas preview layers (text/shape/flip-rotate editors), so an open editor preview can no longer leak into the exported image.

### Improved
- New pen paths default to Erase. The pen toolbar uses labeled SVG controls for drawing, editing, and managing paths.
- Background Removal keeps one decoded copy of the image and stores undo steps as mask snapshots (capped at 30) instead of a full PNG per step; Click Remove is about twice as fast.
- The first-visit demo image is 1024×700 instead of 4096×2799.
- `npm run lint` passes.
- Agent workflow documentation: added pre/post-edit checklist to `copilot-instructions.md`
- Expanded `applyTo` coverage in instruction files (`projectSerializer.ts`, `PropertyPanel/**`)
- Corrected store-patterns docs to reflect `useAutoHistory` auto-push behavior

### Fixed
- Pixelator: images with a removed/transparent background no longer get dark, speckled edges when resized with Bilinear or Lanczos. Resampling now weights color by alpha (premultiplied), so the hidden color under transparent pixels can't bleed into the outline — this also removes the stray dark palette pixels those edges used to snap to.
- Transparency Mask preview zoom can now be preserved while adjusting the threshold by disabling Pin Fit, matching Pixelator preview behavior.
- Crop, Transparency Mask, and Background Removal preview zoom controls are more consistent: Fit and Reset are distinct, scroll zoom/middle-drag panning are available where applicable, and Background Removal Fit recenters the image.
