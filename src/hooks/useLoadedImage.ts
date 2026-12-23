import { useEffect, useState } from 'react';

/** The image at `url` once it has loaded, or null when there is no url. */
export function useLoadedImage(url: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) {
      setImage(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => { if (!cancelled) setImage(img); };
    img.src = url;
    return () => { cancelled = true; };
  }, [url]);
  return image;
}
