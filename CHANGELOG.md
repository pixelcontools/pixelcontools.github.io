# Changelog

## [Unreleased]

### Added
- Click the Paint swatch in Edit pixels to pick a color visually, enter hex or RGBA values, or choose a Windows 95 preset.
- The picker opens on the left without dimming the canvas. Grid and zoom sit at the bottom right, and the Pencil preview follows zoom under a stationary cursor.
- Edit pixels opens in Pan mode. Hover over a palette color to find its pixels, or hover with Pencil to preview a custom brush. Wide windows show controls on the left.
- **Edit pixels** layer modifier (Modify menu, below Pixelator / Resize). Paint, erase, fill, pick, draw lines and rectangles on the selected layer at native resolution, with custom brushes, undo/redo, pixel grid, fine zoom, right-drag pan, and pinch / two-finger pan on touch. A compact sortable palette (layer, owned and new/edited colors) supports hex search, and an Original / Edits / Mask view shows exactly what changed. "Preview in composition" shows the draft among the other layers (temporary moves are never saved), and Apply shows a per-color before/after review, then updates only that layer's pixels in one undoable step, preserving every untouched pixel's exact color and alpha.
- Configurable export border width (1–100px) with slider and number input in Canvas Settings. Previously hardcoded to 1px.

### Improved
- Agent workflow documentation: added pre/post-edit checklist to `copilot-instructions.md`
- Expanded `applyTo` coverage in instruction files (`projectSerializer.ts`, `PropertyPanel/**`)
- Corrected store-patterns docs to reflect `useAutoHistory` auto-push behavior

### Fixed
- Pixelator: images with a removed/transparent background no longer get dark, speckled edges when resized with Bilinear or Lanczos. Resampling now weights color by alpha (premultiplied), so the hidden color under transparent pixels can't bleed into the outline — this also removes the stray dark palette pixels those edges used to snap to.
- Transparency Mask preview zoom can now be preserved while adjusting the threshold by disabling Pin Fit, matching Pixelator preview behavior.
- Crop, Transparency Mask, and Background Removal preview zoom controls are more consistent: Fit and Reset are distinct, scroll zoom/middle-drag panning are available where applicable, and Background Removal Fit recenters the image.
