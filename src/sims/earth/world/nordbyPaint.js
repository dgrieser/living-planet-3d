/** Nordby lanes and bays traced from the April orthophoto. Keep them as
 * vectors even at street level. A cell indexes only the strokes touching
 * its footprint, including a margin for antialiasing. */
import * as THREE from 'three/webgpu';
import { Loop, dot, float, int, ivec2, length, max, smoothstep, texture, vec2 } from 'three/tsl';

export const PAINT_AREAS = [[63, -5592, 180, 720], [-351, -4773, 96, 75]];
const CELL = 3, ROW = 256;

export function markings() {
  const segments = [];
  function line(points, width = 0.145, dash = []) {
    let phase = 0;
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1];
      const dx = points[i][0] - x, dz = points[i][1] - z;
      const len = Math.hypot(dx, dz);
      if (!len) continue;
      const on = dash[0] ?? len;
      const period = on + (dash[1] ?? 0);
      for (let start = -phase; start < len; start += period) {
        const a = Math.max(start, 0), b = Math.min(start + on, len);
        if (b <= a) continue;
        const t = (a + b) / (2 * len);
        segments.push([x + dx * t, z + dz * t, dx / len, dz / len, (b - a) / 2, width / 2]);
      }
      phase = dash.length ? (phase + len) % period : 0;
    }
  }
  function bays(x, z, angle, count, spacing, slant = 0) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const at = (u, v) => [x + c * u - s * v, z + s * u + c * v];
    line([at(0, 0), at(count * spacing, 0)]);
    for (let i = 0; i <= count; i++) line([at(i * spacing, 0), at(i * spacing + slant, 4.85)]);
  }
  function hatch(points, slope) {
    line([...points, points[0]]);
    // Intersect each diagonal with the refuge in its own local frame.
    const [x, z] = points[0];
    const m = slope * 0.8;
    for (let h = -10; h < 53; h += 0.96) {
      const hits = [];
      for (const [j, [a, b]] of points.entries()) {
        const [u, v] = points[(j + 1) % points.length];
        const from = b - z - m * (a - x), to = v - z - m * (u - x);
        if ((from < h) === (to < h)) continue;
        const t = (h - from) / (to - from);
        hits.push([a + (u - a) * t, b + (v - b) * t]);
      }
      if (hits.length === 2) line(hits, 0.37);
    }
  }

  // The holding lanes widen out past the refuge. The western two
  // continue round its nose. Fit the offsets to the changing road width
  // instead of sliding three identical lines across both kerbs.
  const queue = [
    // z, west divider, middle, east divider
    [-5415, 137.4, 140.9, 144.35], [-5425, 140.38, 143.9, 147.35], [-5435, 143, 146.35, 149.6],
    [-5450, 146.32, 149.5, 152.64], [-5465, 148.99, 152.25, 155.5], [-5480, 152.64, 156.25, 159.83],
    [-5490, 156.28, 159.78, 163.19], [-5495, 159.05, 161.98, 164.82], [-5500, 161.9, 164.88, 167.95],
    [-5510, 167.54, 170.54, 173.54], [-5520, 173.35, 176.35, 179.35], [-5530, 176.92, 179.92, 182.92],
  ];
  for (const i of [1, 2, 3]) line(queue.map((p) => [p[i], p[0]]));
  bays(151, -5561.1, 0.24, 4, 2.6);
  bays(163.9, -5557.7, 0.76, 4, 2.6);
  bays(138.9, -5464.5, 1.65, 10, 3.09, -3.1);
  line([[140.1, -5488.7], [145.2, -5498], [152.1, -5510], [161, -5523.5], [179.6, -5548.1], [195.7, -5562.6]], 0.14, [2.4, 4.2]);
  line([[135.7, -5472], [141.4, -5482.9], [146.6, -5490.2]], 0.23, [0.45, 0.49]);
  // The crossing turns through nearly a right angle. Shorten the
  // inside bars at the elbow so the two fans do not overlap.
  for (let i = 0; i < 4; i++) line([[127.52 + i * 0.74, -5475], [127 + i * 0.74, -5469.6]], 0.38);
  for (let i = 0; i < 21; i++) {
    const x = 129.98 + i * 0.394, z = -5471.1 - i * 0.804;
    line([[x, z], [x + 2.68, z + 1.31]], 0.43);
  }

  // Against the east kerb there are two through lanes at the fork.
  // The extra lane starts only beyond the tip of the paved island.
  const quay = [[140.9, -5415], [137.8, -5405], [135.94, -5398], [134.74, -5394], [133.04, -5390],
    [128.74, -5380], [125.46, -5370], [122.83, -5360], [120.54, -5350], [118.34, -5340],
    [114, -5320], [109.59, -5300], [105.19, -5280], [100.8, -5260], [96.55, -5240],
    [92.32, -5220], [88.31, -5200], [86.4, -5185], [85.73, -5170], [85.42, -5150],
    [86, -5118], [88.65, -5080], [92.2, -5047], [94.2, -5027]];
  line(quay);
  line(quay.map(([x, z]) => [x + 3.45, z]), 0.14, [3, 5]);
  line([[137.4, -5415], [134, -5405], [133.42, -5402]], 0.14, [3, 5]);
  line([[124.98, -5379], [122.05, -5370], [119.12, -5361]], 0.14, [3, 5]);
  // Long white lane numerals beside the black hut, read from the south.
  // Align them with the dividers on the narrower simulated carriageway.
  function number(x, z, angle, glyph) {
    const c = Math.cos(angle), s = Math.sin(angle);
    line(glyph.map(([u, v]) => [x + c * u - s * v, z + s * u + c * v]), 0.16);
  }
  number(135.1, -5391.24, 0.13, [[0.21, -0.61], [0.09, -0.75], [-0.1, -0.72], [-0.24, -0.4],
    [-0.24, 0.43], [-0.13, 0.72], [0.1, 0.72], [0.23, 0.5], [0.23, 0.14], [0.1, -0.04], [-0.08, -0.04], [-0.24, 0.14]]);
  number(139.76, -5405.89, 0.32, [[-0.23, -0.43], [-0.12, -0.72], [0.1, -0.72], [0.23, -0.49],
    [0.22, -0.24], [-0.23, 0.55], [-0.23, 0.72], [0.29, 0.72]]);
  number(138.43, -5412.82, 0.33, [[-0.21, -0.53], [-0.1, -0.72], [0.11, -0.72], [0.22, -0.52],
    [0.2, -0.2], [0, -0.02], [0.22, 0.15], [0.22, 0.52], [0.1, 0.72], [-0.11, 0.72], [-0.24, 0.52]]);
  // The crossing at Svenskeren splits around a central island.
  hatch([[94.8, -5027], [97.8, -5000], [100.7, -5002], [97.1, -5020]], -1);
  hatch([[103, -5027], [100.9, -5018], [104.6, -4999], [105.2, -5002]], 1);
  hatch([[98, -4983], [100.7, -4984.5], [99.2, -4970], [96.4, -4956]], -1);
  hatch([[104.5, -4984], [104.9, -4967], [101.4, -4945], [99.2, -4946]], 1);
  for (const x of [94.86, 101.05]) for (let i = 0; i < 5; i++) line([[x + i * 0.84, -4992], [x + i * 0.84, -4988.9]], 0.43);
  line([[98, -4960], [95.1, -4942], [91, -4923], [85.2, -4902], [77.1, -4880]], 0.15, [2, 3]);
  bays(125.7, -4962.3, 0.69, 13, 2.63);
  bays(154.2, -4938.8, 0.67, 13, 2.63);
  bays(121.5, -4940.8, 0.23, 17, 2.63);
  bays(166.2, -4924.4, Math.PI + 0.23, 17, 2.63);

  // Three banks around SuperBrugsen. Leave the cross aisle and
  // loading apron outside the store clear.
  bays(-325, -4762.7, 0.318, 21, 2.64);
  bays(-274, -4730.6, Math.PI + 0.318, 21, 2.64);
  bays(-329, -4746.8, 1.914, 15, 2.6);
  return segments;
}

export function nordbyPaint() {
  const bins = [];
  const strokes = markings();
  for (const [x0, z0, w, h] of PAINT_AREAS) {
    const start = bins.length;
    const cols = w / CELL;
    for (let i = 0; i < cols * h / CELL; i++) bins.push([]);
    for (const segment of strokes) {
      const [x, z, dx, dz, half] = segment;
      const rx = Math.abs(dx) * half + 1.5, rz = Math.abs(dz) * half + 1.5;
      const first = Math.max(0, Math.floor((z - z0 - rz) / CELL));
      const left = Math.max(0, Math.floor((x - x0 - rx) / CELL));
      for (let j = first; j < h / CELL && j <= (z - z0 + rz) / CELL; j++) {
        for (let i = left; i < cols && i <= (x - x0 + rx) / CELL; i++) {
          const side = (x0 + (i + 0.5) * CELL - x) * dz - (z0 + (j + 0.5) * CELL - z) * dx;
          if (Math.abs(side) <= 1.5 + CELL * Math.SQRT1_2) bins[start + j * cols + i].push(segment);
        }
      }
    }
  }
  // Header per cell, then two RGBA texels per entry.
  const rows = Math.ceil(bins.reduce((n, bin) => n + 2 * bin.length, bins.length) / ROW);
  const data = new Float32Array(ROW * rows * 4);
  let next = bins.length;
  bins.forEach((bin, i) => {
    data[i * 4] = next;
    data[i * 4 + 1] = bin.length;
    for (const s of bin) {
      data.set(s, next * 4);
      next += 2;
    }
  });
  const map = new THREE.DataTexture(data, ROW, rows, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  return map;
}

export function paintAt(map, area, dx, dy, footprint, line) {
  const [[x, z, w, h], [u, v, width]] = PAINT_AREAS;
  const store = area.x.lessThan(0);
  const cell = ivec2(area.sub(store.select(vec2(u, v), vec2(x, z))).div(CELL));
  const stride = store.select(int(width / CELL), int(w / CELL));
  const offset = store.select(int(w * h / (CELL * CELL)), int(0));
  const read = (i) => texture(map).load(ivec2(i.mod(ROW), i.div(ROW))).toVar();
  const header = read(offset.add(cell.y.mul(stride)).add(cell.x));
  const coverage = float(0).toVar();
  Loop({ start: int(0), end: int(header.y), type: 'int' }, ({ i }) => {
    const at = int(header.x).add(i.mul(2));
    const s = read(at), half = read(at.add(1));
    const p = area.sub(s.xy);
    const span = (axis, r) => line(dot(p, axis), r, max(length(vec2(dot(dx, axis), dot(dy, axis))), 0.002));
    coverage.assign(max(coverage, span(s.zw, half.x).mul(span(vec2(s.w.negate(), s.z), half.y))));
  });
  return coverage.mul(smoothstep(0.9, 2.4, footprint).oneMinus());
}
