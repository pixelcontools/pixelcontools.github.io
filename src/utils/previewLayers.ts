import { Layer } from '../types/compositor.types';

/**
 * The text and shape editors put a temporary layer on the canvas while they are
 * open, and hide the layer being edited so it isn't drawn twice. Neither the
 * temporary layer nor the hiding may reach saves, exports or undo history.
 */
const PREVIEW_LAYER_IDS = ['__text_canvas_preview__', '__shape_canvas_preview__'];

export const withoutPreviewLayers = (layers: Layer[]): Layer[] => {
  const previews = layers.filter((l) => PREVIEW_LAYER_IDS.includes(l.id));
  if (previews.length === 0) return layers;
  const hidden = new Set(previews.map((p) => p.previewOf));
  return layers
    .filter((l) => !PREVIEW_LAYER_IDS.includes(l.id))
    .map((l) => (hidden.has(l.id) ? { ...l, visible: true } : l));
};
