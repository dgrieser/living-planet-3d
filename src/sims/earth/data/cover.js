// Cover is nearest-sampled. Only 16 variants per field are ever used by
// the season and vegetation tables. Encode those in the unused class codes
// and keep the full 8-bit row heading for meadows and the eight crops.
export function packCover(rgba) {
  const packed = new Uint8Array(rgba.length / 2);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 2) {
    const cls = rgba[i];
    const variant = rgba[i + 1] & 15;
    if (cls === 11 || cls === 12 || (cls >= 20 && cls <= 27)) {
      packed[j] = ((cls < 20 ? cls - 5 : cls - 12) << 4) | variant;
      packed[j + 1] = rgba[i + 2];
    } else {
      packed[j] = cls;
      packed[j + 1] = variant;
    }
  }
  return packed;
}

export const coverClass = (code) => code < 96 ? code : (code >> 4) + (code < 128 ? 5 : 12);
