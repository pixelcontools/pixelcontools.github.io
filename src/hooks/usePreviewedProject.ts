import { useMemo } from 'react';
import useCompositorStore from '../store/compositorStore';
import { ProjectData } from '../types/compositor.types';

/** The project as the canvas shows it: an editor's preview stands in for its layer. */
export function usePreviewedProject(): ProjectData {
  const project = useCompositorStore((state) => state.project);
  const layerPreview = useCompositorStore((state) => state.ui.layerPreview);
  return useMemo(() => {
    if (!layerPreview) return project;
    const { layerId, dx, dy, ...image } = layerPreview;
    return {
      ...project,
      layers: project.layers.map((l) => (l.id === layerId ? { ...l, ...image, x: l.x + dx, y: l.y + dy } : l)),
    };
  }, [project, layerPreview]);
}
