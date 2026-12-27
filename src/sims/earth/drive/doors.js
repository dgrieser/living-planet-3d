import * as THREE from 'three/webgpu';
import { outline } from './trim.js';

// The front door's local Z points into the cabin. Mirror the sweep of
// the panel for the other side without reversing faces or lettering.
export function frontDoor(p, side) {
  const { box, plate, pipe, disc, label, leather, rubber, black, piano, chrome, silver, liner } = p;
  const xy = (points) => points.map(([x, y]) => [x * side, y]);
  plate(leather, xy([[-507, -241], [-246, -216], [252, -176], [490, -158], [490, -1036], [-507, -1036]]), 28, 83, 123, 19);
  pipe(black, 9, [[-498 * side, -226, 27], [0, -184, 27], [493 * side, -149, 27]]);
  const pad = xy([[-355, -303], [-288, -268], [396, -232], [424, -523], [-283, -561]]);
  plate(black, pad, 53, 89, 15, 11);
  plate(leather, pad, 53, 104, 13, 9);
  plate(piano, xy([[-132, -262], [418, -232], [416, -294], [-60, -303]]), 20, 109, 16, 5);
  for (const dy of [0, 6]) {
    pipe(liner, 0.84, [[-309 * side, -389 + dy, 104], [-20 * side, -396 + dy, 104],
      [158 * side, -399 + dy, 104], [392 * side, -420 + dy, 104]]);
  }

  // Pull handle, high armrest and recessed window rockers.
  const handle = xy([[-287, -327], [-145, -327], [-117, -355], [-117, -411], [-263, -411]]);
  plate(piano, handle, 26, 114, 12, 4);
  plate(black, handle, 30, 116, 5);
  pipe(chrome, 8, [[-255 * side, -345, 115], [-235 * side, -373, 133], [-191 * side, -382, 137], [-138 * side, -372, 131]]);
  plate(rubber, xy([[-301, -498], [361, -457], [386, -612], [-206, -604]]), 55, 181, 85, 22);
  box(leather, 40 * side, -508, 158, 597, 74, 105, 33, 0, 0, 0.045 * side);
  const controls = p.at(-71 * side, -464, 158, -1.38);
  controls.box(piano, 0, 0, 0, 276, 61, 13, 6);
  controls.box(black, 51 * side, 0, 6, 117, 41, 5);
  for (const x of side < 0 ? [46, 93] : [-69]) {
    controls.box(rubber, x, 0, 9, 40, 31, 11, 4);
    controls.box(silver, x - 12 * side, 0, 15, 3, 21, 3);
  }
  plate(rubber, xy([[-445, -593], [-328, -582], [-118, -689], [379, -726], [379, -952], [-440, -950]]), 49, 122, 39, 15);
  box(black, 112 * side, -734, 126, 430, 49, 72, 18);
  box(leather, 112 * side, -836, 147, 452, 190, 53, 22);
  const speaker = -215 * side;
  disc(black, speaker, -757, 130, 113, 21);
  disc(p.grille, speaker, -757, 141, 98, 6);
  box(piano, speaker, -757, 146, 202, 17, 7);
  label('BOSE', speaker, -757, 151, 41, 11);
}

export function sideMirror(p, side, reflection, aspect) {
  const { plate, add, rubber, black } = p;
  const rim = [[-103, -56], [-103, 56], [-51, 72], [61, 53], [105, 23], [105, -55], [-63, -61]];
  const edge = (scale) => rim.map(([x, y]) => [x * side * scale, y * scale]);
  plate(rubber, edge(1), 32, 0, 36, 9);
  plate(black, edge(0.96), 30, 3, 7, 3);
  const geo = new THREE.ShapeGeometry(outline(edge(0.9), 28));
  const { position, uv } = geo.attributes;
  for (let i = 0; i < uv.count; i++) {
    // Both door mirrors share the same reversed rear panorama.
    uv.setXY(i, 0.5 + side * 0.34 - 0.296 * position.getX(i) / 190,
      0.5 - 0.296 * aspect * position.getY(i) / 190);
  }
  add(geo, reflection, 0, 0, 4);
}
