/// <reference lib="webworker" />
import { rotateFlipPixels, RotateFlipOptions } from '../utils/rotatePixels';

self.onmessage = (e: MessageEvent<{ image: ImageData; options: RotateFlipOptions }>) => {
  const { image, options } = e.data;
  const result = rotateFlipPixels(image.data, image.width, image.height, options);
  self.postMessage(result, { transfer: [result.data.buffer] });
};
