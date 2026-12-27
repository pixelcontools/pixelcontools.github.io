import useCompositorStore from '../store/compositorStore';

/** Read a file as a data URL. */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target?.result as string);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Add image files as new layers (non-images are skipped) and select the
 * last one added. Used by canvas drag-and-drop and the phone Add sheet.
 */
export async function addImageFilesAsLayers(files: FileList | File[]): Promise<void> {
  for (const file of Array.from(files)) {
    if (!file.type.startsWith('image/')) continue;
    try {
      const dataUrl = await readAsDataUrl(file);
      const img = new Image();
      img.src = dataUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Failed to load image'));
      });
      const store = useCompositorStore.getState();
      store.addLayer({
        name: file.name,
        imageData: dataUrl,
        x: 0,
        y: 0,
        zIndex: store.project.layers.length,
        visible: true,
        locked: false,
        opacity: 1.0,
        width: img.naturalWidth,
        height: img.naturalHeight,
      }, { fileName: file.name });
      // Select the newly added layer
      const layers = useCompositorStore.getState().project.layers;
      if (layers.length > 0) {
        useCompositorStore.getState().selectLayer(layers[layers.length - 1].id, false);
      }
    } catch (err) {
      console.error(`Error loading image ${file.name}:`, err);
    }
  }
}
