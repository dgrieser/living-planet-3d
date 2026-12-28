/** Extract a scalar image into a single channel or one plane of a packed
 * map. Bound the scratch space even for 4K atlases. Takes ownership. */
export function readRed(image, width = image.width, height = image.height, out = new Uint8Array(width * height), channel = 0, stride = 1) {
  try {
    const g = new OffscreenCanvas(width, 128).getContext('2d', { willReadFrequently: true });
    g.globalCompositeOperation = 'copy';
    for (let y = 0; y < height; y += 128) {
      g.drawImage(image, 0, -y, width, height);
      const { data } = g.getImageData(0, 0, width, Math.min(128, height - y));
      for (let i = 0; i < data.length; i += 4, channel += stride) out[channel] = data[i];
    }
    return out;
  } finally {
    image.close();
  }
}
