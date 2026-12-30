import { highDetail } from '../../core/quality.js';
import { villageSigns } from './lettering.js';
import { pilotSheet } from './lodshuset.js';
import { shopSigns } from './shops.js';

// Draw at the original design coordinates, including the pilot hut's
// canvas-to-canvas copies, then reduce only the uploaded sheet.
function half(make) {
  return () => {
    const source = make();
    const out = document.createElement('canvas');
    out.width = source.width / 2;
    out.height = source.height / 2;
    const c = out.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(source, 0, 0, out.width, out.height);
    return out;
  };
}
export const CANVASES = { village: half(villageSigns), pilot: half(pilotSheet), shops: half(shopSigns) };

export const SHEETS = {
  coats: { size: [384, 384], blank: [194, 145, 105, 255] },
  ferry: { size: [2048, 1024], compressed: [3072, 1536], distant: [1024, 512], blank: [214, 214, 206, 0] },
  danibo: { size: [1024, 512], compressed: [1024, 512], blank: [190, 188, 180, 0] },
};

export function paintSize(name, quality, distant = false, compressed = true) {
  const spec = SHEETS[name];
  if (distant && spec.distant) return spec.distant;
  if (compressed && highDetail(quality) && spec.compressed) return spec.compressed;
  return spec.size;
}

// Both hulls share one sheet. Only change resolution well across the
// threshold, so bobbing on the tide doesn't start another decode.
export function distantFerry(pixels, distant) {
  return pixels < (distant ? 220 : 150);
}
