# Changelog

## [Unreleased]

### Added
- **Ownership** (Modify menu): tick GeoPixels players to see which pixels of a layer each can place, what the group is missing, and what only one of them can cover. Hover a player to highlight their pixels. Exports one PNG per player with their total, unique or shared pixels.
- **My Colors player search**: find GeoPixels players by name, ID, Discord, X or Reddit (fuzzy), pin the ones you use often, and tick several to combine the colors any or all of them own. The player list comes from the stats site; colors are still fetched live.
- **Flip / Rotate** layer modifier (Modify menu). Rotate a layer to an exact angle via slider or number input, pick from preset angles (0–315° in 15/45/90° steps), flip horizontally and/or vertically, and drag directly on the preview to spin the image (hold Shift to snap to 15°). Includes a Reset button and a "Preview on Canvas" toggle (on by default) that shows the result in place, keeping the layer centred on its original centre point.
- Configurable export border width (1–100px) with slider and number input in Canvas Settings. Previously hardcoded to 1px.

### Fixed
- PNG export now excludes temporary on-canvas preview layers (text/shape/flip-rotate editors), so an open editor preview can no longer leak into the exported image.

### Improved
- Agent workflow documentation: added pre/post-edit checklist to `copilot-instructions.md`
- Expanded `applyTo` coverage in instruction files (`projectSerializer.ts`, `PropertyPanel/**`)
- Corrected store-patterns docs to reflect `useAutoHistory` auto-push behavior

### Fixed
- Pixelator: images with a removed/transparent background no longer get dark, speckled edges when resized with Bilinear or Lanczos. Resampling now weights color by alpha (premultiplied), so the hidden color under transparent pixels can't bleed into the outline — this also removes the stray dark palette pixels those edges used to snap to.
- Transparency Mask preview zoom can now be preserved while adjusting the threshold by disabling Pin Fit, matching Pixelator preview behavior.
- Crop, Transparency Mask, and Background Removal preview zoom controls are more consistent: Fit and Reset are distinct, scroll zoom/middle-drag panning are available where applicable, and Background Removal Fit recenters the image.
