import React, { useEffect, useRef } from 'react';
import useCompositorStore from '../../store/compositorStore';
import { usePreviewedProject } from '../../hooks/usePreviewedProject';

const MAX_SIDE = 1600; // enough for a dialog, and light on a phone's memory

const loadImage = (src: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** The whole canvas, drawn inside a dialog that covers the real one. */
const CanvasPreview: React.FC = () => {
  const { canvas, layers } = usePreviewedProject();
  const isPreviewing = useCompositorStore((s) => s.ui.layerPreview !== null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef(new Map<string, Promise<HTMLImageElement | null>>());

  // Applying a change to the only layer refits the canvas to it, so show that
  const only = isPreviewing && layers.length === 1 ? layers[0] : null;
  const left = only ? Math.floor(only.x) : 0;
  const top = only ? Math.floor(only.y) : 0;
  const width = only ? only.width : canvas.width;
  const height = only ? only.height : canvas.height;

  useEffect(() => {
    let stale = false;
    const shown = layers.filter((l) => l.visible).sort((a, b) => a.zIndex - b.zIndex);
    const known = imagesRef.current;
    imagesRef.current = new Map(shown.map((l) => [l.imageData, known.get(l.imageData) ?? loadImage(l.imageData)]));
    const loading = shown.map((l) => imagesRef.current.get(l.imageData)!);
    void Promise.all(loading).then((images) => {
      const el = canvasRef.current;
      const ctx = el?.getContext('2d');
      if (stale || !el || !ctx) return;
      const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
      el.width = Math.max(1, Math.round(width * scale));
      el.height = Math.max(1, Math.round(height * scale));
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
      if (canvas.backgroundColor) {
        ctx.fillStyle = canvas.backgroundColor;
        ctx.fillRect(left, top, width, height);
      }
      shown.forEach((layer, i) => {
        const img = images[i];
        if (!img) return;
        ctx.globalAlpha = layer.opacity ?? 1;
        ctx.drawImage(img, Math.floor(layer.x), Math.floor(layer.y));
      });
    });
    return () => { stale = true; };
  }, [canvas.backgroundColor, layers, left, top, width, height]);

  // Sized to the canvas's own shape, so the outline shows where it ends
  return (
    <div className="w-full h-full flex items-center justify-center" style={{ containerType: 'size' }}>
      <canvas
        ref={canvasRef}
        data-region="canvas-preview"
        role="img"
        aria-label="Canvas preview"
        className="block max-w-full max-h-full outline outline-1 outline-gray-500"
        style={{ imageRendering: 'pixelated', aspectRatio: `${width} / ${height}`, width: `min(100cqw, 100cqh * ${width / height})` }}
      />
    </div>
  );
};

export default CanvasPreview;
