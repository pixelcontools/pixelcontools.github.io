/**
 * Custom hook for automatic history tracking
 * Debounces and tracks significant state changes
 * EXCLUDES viewport changes (pan/zoom) as those are UI navigation state, not project state
 */

import { useEffect, useRef } from 'react';
import useCompositorStore from '../store/compositorStore';
import { ProjectData } from '../types/compositor.types';
import { withoutPreviewLayers } from '../utils/previewLayers';

/**
 * The part of the project undo cares about: no viewport (navigation), no
 * timestamp, and no temporary editor previews
 */
function undoableState(project: ProjectData): string {
  return JSON.stringify({
    ...project,
    viewport: undefined,
    modified: undefined,
    layers: withoutPreviewLayers(project.layers),
  });
}

export function useAutoHistory() {
  const project = useCompositorStore((state) => state.project);
  const pushHistory = useCompositorStore((state) => state.pushHistory);
  const lastHistoryPushAt = useCompositorStore((state) => state._lastHistoryPushAt);
  const lastProjectRef = useRef(project);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    // Clear any pending debounce
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const projectChanged = undoableState(project) !== undoableState(lastProjectRef.current);

    if (projectChanged) {
      // Skip if history was just manually pushed (e.g., stopDraggingLayer)
      // Give it 100ms window to avoid double-pushing
      if (lastHistoryPushAt && Date.now() - lastHistoryPushAt < 100) {
        lastProjectRef.current = project;
        return;
      }

      // Debounce history push by 500ms
      debounceTimerRef.current = setTimeout(() => {
        pushHistory();
        lastProjectRef.current = project;
      }, 500);
    }

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [project, pushHistory, lastHistoryPushAt]);
}

export default useAutoHistory;
