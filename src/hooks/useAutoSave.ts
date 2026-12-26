import { useEffect, useRef } from 'react';
import useCompositorStore from '../store/compositorStore';
import { saveToCache, loadFromCache } from '../utils/autoSave';
import { withoutPreviewLayers } from '../utils/previewLayers';

const AUTO_SAVE_DELAY = 2000; // 2 seconds debounce

export function useAutoSave() {
  const project = useCompositorStore((state) => state.project);
  const loadProject = useCompositorStore((state) => state.loadProject);
  const markDirty = useCompositorStore((state) => state.markDirty);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const isLoadedRef = useRef(false);

  // Load from cache on mount
  useEffect(() => {
    const init = async () => {
      if (isLoadedRef.current) return;
      
      try {
        const cachedProject = await loadFromCache();
        if (cachedProject) {
          console.log('[AutoSave] Restoring cached project...');
          // Filter out preview layers before loading
          const filtered = {
            ...cachedProject,
            layers: withoutPreviewLayers(cachedProject.layers)
          };
          loadProject(filtered);
          // This may be the only copy, so "New project" must still ask before dropping it
          if (filtered.layers.length > 0) markDirty();
        }
      } catch (error) {
        console.error('[AutoSave] Failed to restore project:', error);
      } finally {
        isLoadedRef.current = true;
      }
    };
    
    init();
  }, [loadProject, markDirty]);

  // Save to cache when project changes
  useEffect(() => {
    if (!isLoadedRef.current) return; // Don't save before initial load attempt
    
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(() => {
      // Filter out preview layers before saving
      const projectToSave = {
        ...project,
        layers: withoutPreviewLayers(project.layers)
      };
      // console.log('[AutoSave] Saving project to cache...');
      saveToCache(projectToSave);
    }, AUTO_SAVE_DELAY);

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [project]);
}
