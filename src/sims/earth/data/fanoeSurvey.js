/** Local corrections to Fanø's orthophoto and land cover, applied once
 * in the tile worker so the terrain, grass, sounds and physics agree. */
import { createFrame, tileToLonLat } from '../core/frame.js';
import areas from '../shared/areas.json';
import { beachPath } from './fanoePaths.js';

const { lat, lon } = areas.fanoe.origin;
const frame = createFrame(lat, lon);

// Parked cars and their shadows in the flight, in area metres. Include
// the ferry queue, short stays and the four cars by the southern cannon.
const cars = [
  [129.6, -4958, 2.7, 3.3], [136.7, -4950, 4.7, 5.2], [171, -4916.5, 3, 4.4],
  [121.4, -5411.4, 2, 3.6], [130.8, -5400.4, 2.5, 4.7],
  [133.8, -5461, 3, 3.1], [133.4, -5449, 3.7, 7.6], [132.2, -5435, 2.9, 5.9],
  [137, -5502, 2, 3.7], [142.3, -5539.5, 1.9, 3.5], [152.5, -5558, 2, 3.2],
  [158.2, -5557, 2.1, 3.3], [167.7, -5545, 3.6, 2.2], [165.1, -5522.4, 3, 3.6],
  [185.5, -5535.5, 2.3, 4], [184.7, -5527.4, 2.3, 3.4], [182.2, -5521.5, 3.3, 4.1],
  [178, -5513.6, 3.2, 4.3], [174, -5506.7, 3.2, 3.9],
];

// Small surfaces below custom models. Radii, class and optional local
// rotation. Overlapping worn patches break up the woodland clearings.
const clearings = [
  [-2505, -3736.6, 14.2, 4.5, 3, 2.38], [-1406, -2503.1, 10.1, 8.7, 3, 2.714],
  // Paved approach at the pilot hut and the two sandy stair runs.
  [-688, -5698.2, 5.5, 6.1, 3, 0, true],
  [344.7, 1356, 3.2, 3, 7, 0, true], [346.8, 1351.3, 1.14, 2.55, 7, 0, true],
  [344, 1345.3, 1.15, 5.1, 7, -0.61, true], [335.7, 1335.75, 1.05, 8, 7, -0.78, true],
  [348.1, 1360.25, 1.2, 2.5, 7, -0.77, true], [354.65, 1363.9, 5.8, 1.2, 7, 0.39, true],
  // Bare sand and needles under the low limbs, opening onto the path.
  [-651.4, -5668.1, 4.4, 3.8, 33], [-653.56, -5666.74, 4.5, 2.86, 43, 0.76],
  [-674.3, -5678.34, 1.91, 1.07, 7, -0.37],
  [-1762, -2254.5, 13, 5.3, 44, -0.666],
  // Temposkoven. Sand and bark chips stop at the gravel path.
  [-919, -4362, 6, 3.7, 7], [-932, -4363, 6.5, 5.7, 43],
  [-929.6, -4372, 9.2, 7.3, 33], [-929.2, -4372.1, 7.24, 5.77, 7],
  [-917.6, -4350.7, 4.12, 3.04, 7, -0.59], [-927.9, -4350.4, 3.4, 2.93, 7, -0.21],
  [1244.64, 2153.9, 1.05, 3.65, 7, -0.32],
  [1244, 2106, 9.5, 13.2, 33], [1284, 2118, 15, 11, 33],
  [1284, 2123, 9, 3.7, 7], [1296, 2107, 9.5, 7.4, 7],
  [1252, 2157, 12, 4.4, 33], [1266, 2144, 14.3, 5.3, 7, -0.98],
  [1275, 2130, 4.7, 10, 33], [1275, 2134, 2.4, 8.2, 7, 0.24], [1322, 2055, 5.1, 4.8, 43],
  [-789, -3386, 7.2, 5.7, 6, -0.4],
];

export function correctSurvey(bytes, size, zoom, tx, ty, photo) {
  const corner = (x, y) => frame.fromLonLat(...tileToLonLat(x, y, zoom));
  const [x0, , z0] = corner(tx, ty);
  const [x1, , z1] = corner(tx + 1, ty + 1);
  const port = x1 > 110 && x0 < 200 && z1 > -5570 && z0 < -4900;
  const south = !photo && x1 > 4005 && x0 < 4360 && z1 > 5755 && z0 < 6749;
  const patches = photo ? [] : clearings.filter(([x, z]) => x >= x0 - 20 && x <= x1 + 20 && z >= z0 - 20 && z <= z1 + 20);
  if (!port && !south && !patches.length) return;

  // Bilinear interpolation along the four tile edges includes the local
  // grid rotation, important for the metre-wide trail on the dike.
  const [x2, , z2] = corner(tx, ty + 1);
  const [x3, , z3] = corner(tx + 1, ty);
  const step = (x1 - x0) / size;
  function rows(x, z, rx, rz, visit) {
    const start = Math.max(0, Math.floor((z - rz - z0 - 4) / step));
    const end = Math.min(size, Math.ceil((z + rz - z0 + 4) / step));
    for (let j = start; j < end; j++) {
      const t = (j + 0.5) / size;
      const left = x0 + t * (x2 - x0), near = z0 + t * (z2 - z0);
      const dx = (x3 + t * (x1 - x3) - left) / size;
      const dz = (z3 + t * (z1 - z3) - near) / size;
      const first = Math.max(0, Math.floor((x - rx - left) / dx));
      const last = Math.min(size, Math.ceil((x + rx - left) / dx));
      for (let i = first; i < last; i++) visit((j * size + i) * 4, left + (i + 0.5) * dx, near + (i + 0.5) * dz);
    }
  }
  for (const [x, z, rx, rz, type, angle = 0, rectangle = false] of patches) {
    const r = Math.max(rx, rz) + 2;
    const c = Math.cos(angle), s = Math.sin(angle);
    rows(x, z, r, r, (i, u, v) => {
      const a = ((u - x) * c + (v - z) * s) / rx;
      const b = ((v - z) * c - (u - x) * s) / rz;
      const irregular = type === 3 ? 0 : 0.095 * Math.sin(2 * u + v) + 0.13 * Math.cos(v - 0.56 * u);
      const inside = rectangle ? Math.max(Math.abs(a), Math.abs(b)) < 1 : a * a + b * b < 1 + irregular;
      if (inside) bytes[i] = type;
    });
  }
  if (port) for (const [x, z, rx, rz] of cars) {
    const margin = 1.2 + step * 0.5;
    rows(x, z, rx + margin, rz + margin, (i, u, v) => {
      const edge = Math.max(Math.abs(x - u) - rx, Math.abs(z - v) - rz);
      if (edge >= margin) return;
      if (!photo) {
        bytes[i] = z < -5300 ? 1 : 6;
        return;
      }
      const blend = 1 - Math.max(edge, 0) / margin;
      const shade = (z < -5300 ? 113 : 119) + 2 * Math.sin(2 * u + v) + 1.5 * Math.cos(5 * v - u);
      for (let c = 0; c < 3; c++) bytes[i + c] += (shade - 3 * c - bytes[i + c]) * blend;
    });
  }
  if (south) rows(4180, 6252, 180, 497, (i, x, z) => {
    const p = beachPath(z);
    if (!p) return;
    const d = Math.abs(p.x - x + 0.11 * Math.sin(z * 1.35));
    if (d >= p.radius) return;
    bytes[i] = z < 6504 ? 6 : z > 6680 ? 43 : 7;
  });
}
