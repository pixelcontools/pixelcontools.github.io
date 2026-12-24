import { ProjectData } from '../types/compositor.types';
import { withoutPreviewLayers } from './previewLayers';

/**
 * The part of the project undo cares about: no viewport (navigation), no
 * timestamp, and no temporary editor previews
 */
export function undoableState(project: ProjectData): string {
  return JSON.stringify({
    ...project,
    viewport: undefined,
    modified: undefined,
    layers: withoutPreviewLayers(project.layers),
  });
}
