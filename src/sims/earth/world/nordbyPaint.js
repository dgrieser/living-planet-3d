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

  // Bus loop, ferry holding lanes, zebra crossings and diagonal short stays.
  for (const s of [0, 3.17, 6.34]) {
    line([[138 + s, -5415], [144.3 + s, -5433], [148.6 + s, -5453], [152.6 + s, -5467], [158.1 + s, -5483],
      [162.3 + s, -5495], [168.5 + s, -5507], [176.1 + s, -5518], [185.8 + s, -5533], [191 + s, -5542]]);
  }
  bays(151, -5561.1, 0.24, 4, 2.6);
  bays(163.9, -5557.7, 0.76, 4, 2.6);
  bays(138.9, -5464.5, 1.65, 10, 3.09, -3.1);
  line([[133.7, -5485.1], [147.1, -5508.4], [160, -5526.7], [179.6, -5548.1], [195.7, -5562.6]], 0.14, [2.4, 4.2]);
  line([[136.3, -5472], [141.4, -5482.9], [146.6, -5490.2]], 0.23, [0.45, 0.49]);
  for (let i = 0; i < 6; i++) line([[124 + i * 0.77, -5475], [123.6 + i * 0.77, -5469.6]], 0.38);
  for (let i = 0; i < 21; i++) line([[127.9 + i * 0.42, -5471.3 - i * 0.79], [130.9 + i * 0.42, -5469.8 - i * 0.79]], 0.43);

  // Langelinie bends at the museum and becomes Postvejen.
  const quay = [[134.6, -5415], [125.2, -5390], [115.6, -5362], [109, -5332], [103.9, -5305], [98, -5278],
    [92.4, -5251], [86.4, -5220], [82.7, -5190], [81.9, -5150], [83.8, -5118], [88.1, -5080], [92.2, -5047], [94.2, -5027]];
  for (const dx of [0, 3.23, 6.46]) line(quay.map(([x, z]) => [x + dx, z]), 0.14, dx ? [3, 5] : []);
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
