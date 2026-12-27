# Changelog

## [Unreleased]

### Added
- **Projects take their picture's name.** The first image file loaded into an Untitled project names it (without the extension), so saved and exported files get that name too. A name you typed is never replaced, and pasted images don't rename.
- **Draw** (Modify menu): edit one layer's pixels by hand in a full-screen editor. Pencil, eraser, fill, gradient, eyedropper, line, six shapes, and custom brush tips; selections by rectangle, ellipse, lasso or color with adjustable tolerance; move, flip, rotate, cut, copy and paste; and its own layers with opacity, locking and merging. Gradients can be limited to the layer's or your owned palette. Nothing changes in the project until you apply, which is one undo step.
- **Ownership** (Modify menu): tick GeoPixels players to see which pixels of a layer each can place, what the group is missing, and what only one of them can cover. Hover a player to highlight their pixels. Exports one PNG per player with their total, unique or shared pixels.
- **My Colors player search**: find GeoPixels players by name, ID, Discord, X or Reddit (fuzzy), pin the ones you use often, and tick several to combine the colors any or all of them own. The player list comes from the stats site; colors are still fetched live.
- **Flip / Rotate** (Modify menu): turn a layer to any angle by dragging, slider, preset or exact number, and flip it horizontally or vertically. 90° turns and flips are pixel-exact; other angles use Nearest, Bilinear, Bicubic or Lanczos. The canvas preview never touches the project until you apply.
- **Phone layout**: on screens under 900 px wide (or a phone held sideways), a slim top bar (project name, undo/redo, and a ⋯ menu with New, Save, Open, Export PNG, Pixel grid and Help), a bottom tab bar (Layers, Edit, Add, Tools, Fit) and bottom sheets replace the toolbar and side drawers. Tool screens open full-screen with Apply in the header, clear of the browser bars and the home indicator.
- **Touch gestures on the canvas**: one finger drags a selected, unlocked layer or pans; pinch to zoom around your fingers; two-finger pan; tap to select; double-tap to fit.
- **Background Removal by touch**: brush, lasso and tap removal work with a finger, the preview pinch-zooms and pans, and phones get a compact layout.
- **Background Removal pen tool**: place nodes to draw closed bezier paths. Each path keeps or erases its inside and has its own trash button. Select one node or several (Shift-click or drag a box) and move them together; drag a segment to bend it and fine-tune its two handles; double-click or double-tap a segment to straighten it. Global toggles hide all nodes or all lines (1 px) so the image can be checked precisely. Anti-alias is off by default for hard pixel-art edges.
- **Crisp edges** for AI background removal (on by default, adjustable threshold): every pixel keeps its exact color and is either fully kept or fully removed.
- Crop handles, Flip / Rotate drag-to-spin and the Pixelator before/after slider work by touch.
- Configurable export border width (1–100px) with slider and number input in Canvas Settings. Previously hardcoded to 1px.

- **Draw: paint mask.** Right-click a palette color to paint only over pixels of that color. Masked colors have a moving light blue border.
- **Draw: Select colors.** Drag over palette colors to pick several, then replace them, mask them, or copy them to a new layer.
- **Draw:** right-click erases with the Pencil.
- **Draw: Skip empty.** With this ticked, the Select tool's lasso, rectangle and ellipse take only pixels painted on the current layer.
- **Draw: Highlight.** Colors the selected area so it is easier to see, in any color and opacity. It is only a view and never changes the pixels.
- **Draw: selection menu.** With Select, Select by color or Move, right-click the picture to fill the selection with a color, expand or contract it, or deselect. Dragging with the right button still pans.

### Changed
- **Draw** opens with an empty "Edits" layer on top of the original. Fill, Eyedropper, Select by color, Replace, Outline, Copy and Lock transparency follow the visible picture, so they work from that layer.
- **Pixelator palette options** are now Preset, Custom, Auto (from image) and Original colors. Auto is the old K-Means checkbox from "No Recoloring", and now works with dithering. Suggest Colors is now "Add colors from k-means". Custom's tools are grouped into "Add colors" and "Clean up". Old settings and profiles carry over.
- Pixelator profiles now remember the palette option.
- Pixelator no longer warns about semi-transparent pixels.
- **Crop, Transparency Mask and Background Removal** now use the same layout as Pixelator, Text and Shape: controls in a left sidebar with Apply and Cancel pinned under them, and the preview (with its zoom buttons) on the right. On a portrait phone the controls sit below the preview.
- **Pixelator: Cluster Cleanup** now joins small specks to their surroundings until none are left. It used to swap specks that touched each other, so many stayed. Profiles that use it will look cleaner.
- **Pixelator: Preserve Detail** now works. It had no effect before, so saved settings above 0 start to change the result.
- **Draw: Lock transparency** keeps soft pixels soft. On a layer above, it leaves partly transparent pixels alone and says why.

### Improved
- **Draw:** clicking the picture to close a menu no longer draws or drops the selection.
- New pen paths default to Erase. The pen toolbar uses labeled SVG controls for drawing, editing, and managing paths.
- Background Removal keeps one decoded copy of the image and stores undo steps as mask snapshots (capped at 30) instead of a full PNG per step; Click Remove is about twice as fast.
- The first-visit demo image is 1024×700 instead of 4096×2799.
- `npm run lint` passes.
- **Draw:** renaming or locking a layer is instant, and the opacity slider keeps up on large images.
- **Draw:** turning or pasting something too big for the image says how many pixels were cut off.
- **Export Image** shows the size of the picture in pixels.
- Agent workflow documentation: added pre/post-edit checklist to `copilot-instructions.md`
- Expanded `applyTo` coverage in instruction files (`projectSerializer.ts`, `PropertyPanel/**`)
- Corrected store-patterns docs to reflect `useAutoHistory` auto-push behavior

### Fixed
- The Background Removal lasso outline stays 1 px wide at any zoom.
- Pixelator preview controls wrap on narrow screens so the buttons stay reachable.
- Fit to screen and zooming out (buttons, wheel, keys, pinch) can go below 25%, so large images open whole instead of cropped.
- Background Removal: a failed AI run no longer leaves an undo step; Click Remove started on transparent pixels no longer spreads into opaque pixels of the same hidden color; Restore brings back the original alpha; the −/+ buttons zoom around the view center.
- PNG export now excludes temporary on-canvas preview layers (text/shape/flip-rotate editors), so an open editor preview can no longer leak into the exported image.
- **Undo** reaches the previous state in one press after using a tool, and can no longer be followed by a lost step when you undo and then make a new change.
- **Shift+Left / Shift+Right** nudge the selected layers 10 px at a time.
- **Draw** and **Ownership** open from the phone's Tools tab.
- Reloading the page or opening a project keeps the canvas size and the layer positions. The canvas was cropped to the layers, which also changed the size of the exported PNG. Undoing the deletion of every layer cropped it too.
- **Undo** no longer misses the first change after opening a project. It could when the same file was opened twice or the change came right away.
- **Undo** after dragging a layer no longer skips the drag. Undoing the next change took both back.
- **Background removal:** closing the tool while AI Auto is working drops that result and frees the tool right away. A late result could land on another layer.
- **Background removal:** Ctrl+Shift+Z redoes, and the undo keys work with Caps Lock on. They could change the project behind the tool instead.
- **Crop:** pinching no longer moves the crop box. In **Flip / Rotate**, a second finger no longer changes the angle.
- **Pixelator:** Apply could save one layer's picture onto another. Opening it for a different or changed layer now starts empty, and Apply waits for the new preview.
- **Draw:** nudging with the arrow keys no longer deletes older undo steps on large layers.
- **Draw:** Apply no longer changes the colors of partly transparent pixels you did not touch. Safari may still round them.
- **Draw:** closing or reloading the tab asks first when there is an unapplied drawing.
- **Draw:** Merge down onto a hidden or locked layer is refused with a reason. It used to hide the picture or change the locked layer.
- **Export Image:** an export that is too large for the browser, or has a layer that cannot be read, now says so. It used to do nothing or leave the layer out.
- **Pixelator:** smoothing and sharpening no longer darken or lighten the edges of pictures with a transparent background.
- **Pixelator:** Add colors from k-means looks at the whole picture and leaves out colors you already have.
- **Pixelator:** Nearest no longer picks the wrong pixel at some sizes, such as 49x.
- **Pixelator:** very thin images work, and a failure shows a message.
- Saved project thumbnails no longer depend on the browser remembering the images.
- **Background removal:** AI Auto works again on the live site. It stopped at once with "Failed to resolve module specifier 'onnxruntime-web'" because the published build left that module out. Older Safari versions also failed at the last step.
- **Draw:** the selection outline follows the pixels while you drag them. It used to stay behind until you let go.
- **Pixelator:** the Eyedropper and Gradient Picker always take colors from the original image. With "View current pixelation" on, they took them from the pixelated one. Turning it on or off also keeps the line you drew.
- **Flip / Rotate, Text and Shape on phones:** "Preview on canvas" now shows the canvas inside the dialog, which covers the real one. Text and Shape also show their preview again; it was cut off.
- **Draw:** the pixel grid now lines up with the pixels at every zoom level. It used to drift away from the top-left corner, most visibly on large images.
- A long layer name no longer pushes a dialog's close button off the screen.
- Pixelator: editing a K-Means color no longer empties the Custom palette, and removing one works. Prune and Remove also work on base colors. Replacing an existing Custom palette asks first.
- Pixelator: the same image and settings always give the same Auto colors.
- Pixelator: Add colors from k-means works with an empty palette, the swatch menu stays on screen, and resetting settings selects the default preset.
- Saving, exporting, reloading or undoing while a text or shape is being edited no longer hides that layer or leaves the temporary preview behind.
- Pixelator: images with a removed/transparent background no longer get dark, speckled edges when resized with Bilinear or Lanczos. Resampling now weights color by alpha (premultiplied), so the hidden color under transparent pixels can't bleed into the outline — this also removes the stray dark palette pixels those edges used to snap to.
- Transparency Mask preview zoom can now be preserved while adjusting the threshold by disabling Pin Fit, matching Pixelator preview behavior.
- Crop, Transparency Mask, and Background Removal preview zoom controls are more consistent: Fit and Reset are distinct, scroll zoom/middle-drag panning are available where applicable, and Background Removal Fit recenters the image.
