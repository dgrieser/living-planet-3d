/** The two chainsaw carvings at Fanø Skovlegeplads. Sculpt the cuts into
 * the timber so the grooves change shade with the sun. */

import { Vector3 } from 'three/webgpu';
import { KIND } from './kit.js';

const { PI, cos, sin } = Math;
const wood = (r, g, b) => ({ kind: KIND.carved, color: [r, g, b] });
const pale = wood(0.431, 0.411, 0.365);
const silver = wood(0.295, 0.282, 0.253);
const heart = wood(0.167, 0.126, 0.093);
const worn = wood(0.174, 0.157, 0.14);
const cut = wood(0.079, 0.061, 0.046);
const dark = { color: [0.026, 0.02, 0.017] };

// Sections along a standing trunk, or a log lying along X. Each station
// gives distance, two radii and optional offsets of the cross-section.
function log(m, rings, paint, sides = 10, horizontal = false) {
  const section = ([s, w, d, x = 0, z = 0]) => Array.from({ length: sides }, (_, i) => {
    const a = i * 2 * PI / sides;
    const u = x + sin(a) * w, v = z + cos(a) * d;
    return horizontal ? [s, v, u] : [u, s, v];
  });
  let prev = section(rings[0]);
  m.face(prev.slice().reverse(), paint);
  for (const ring of rings.slice(1)) {
    const next = section(ring);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      m.quad(prev[i], prev[j], next[j], next[i], paint);
    }
    prev = next;
  }
  m.face(prev, paint);
}

// Low relief with a ridge down the middle and a dark, bevelled underside.
function feather(m, x, y, z, w, h, depth, lean, paint) {
  const a = [x, y + h, z], b = [x + w, y, z], c = [x + lean, y - h, z + depth * 0.69], d = [x - w, y, z];
  const tip = [x + lean * 0.25, y, z + depth];
  m.face([d, tip, a], paint);
  m.face([tip, b, a], paint);
  m.face([c, tip, d], paint);
  m.face([c, b, tip], paint);
  const lip = [c[0], c[1] - h * 0.18, z - depth * 0.35];
  m.face([lip, c, d], cut);
  m.face([lip, b, c], cut);
}

function owlFace(m, small) {
  for (const s of [-1, 1]) {
    // Radial gouges surrounding a deep eye with a horizontal eyelid.
    m.at([s * 36, 0, 0], s * 0.18, () => {
      const n = small ? 12 : 22;
      const at = (i, r, depth) => [r * cos(PI * i / n), r * sin(PI * i / n) * 1.18, depth];
      for (let j = 0; j < n * 2; j++) {
        const a = j % 2, b = 1 - a;
        m.quad(at(j, 36, 0), at(j + 1, 36, 0), at(j + 1, 31, 8 + b * 4), at(j, 31, 8 + a * 4), silver);
        m.quad(at(j, 31, 8 + a * 4), at(j + 1, 31, 8 + b * 4), at(j + 1, 19, 9 + b * 8), at(j, 19, 9 + a * 8), a ? pale : worn);
        m.quad(at(j, 19, 9 + a * 8), at(j + 1, 19, 9 + b * 8), at(j + 1, 16, 5), at(j, 16, 5), cut);
        m.face([at(j, 16, 5), at(j + 1, 16, 5), [0, 0, 13]], silver);
      }
      m.tube([[-15, 0, 10], [0, -1, 15], [15, 0, 10]], 2.6, dark, 5);
      log(m, [[-7, 2, 2, 0, 14], [-1, 6, 4, 0, 14], [6, 2, 2, 0, 14]], dark, 7);
    });
    log(m, [[13, 5, 6, s * 7, 2], [34, 12, 14, s * 14, 4], [64, 21, 17, s * 30, -3],
      [83, 13, 11, s * 49, -6], [96 + s * 4, 4, 5, s * 66, -8]], silver, 8);
    m.tube([[s * 5, 16, 12], [s * 15, 49, 16], [s * 40, 78, 10], [s * 64, 95, -2]], 3, pale, 5);
  }
  log(m, [[-56, 1, 2, -3, 32], [-31, 12, 14, 0, 22], [-19, 13, 12, 0, 18], [-10, 7, 6, 0, 13]], worn, 6);
  m.tube([[-9, -23, 29], [0, -22, 32], [9, -23, 29]], 1.65, cut, 4);
}

function breast(m, count) {
  for (let i = 0; i < count; i++) {
    const r = 78 - 10 * (i / count) ** 2;
    for (let j = -2; j <= 2; j++) {
      const yaw = (j + (i % 2 ? 0 : 0.5)) * 0.43;
      if (yaw > 1) continue;
      m.at([r * sin(yaw), -62 - i * 22, r * cos(yaw) - 6], yaw, () =>
        feather(m, 0, 0, 0, 18, 19, 9, -3 + 2 * sin(i + j), (j + i) % 3 ? pale : silver));
    }
  }
}

function books(m) {
  // A cord runs down the pile. Several volumes face spine out, others
  // have incised page edges, and the open book supports both owlets.
  for (const [y, yaw, pages] of [[157, -0.11, false], [198, 0.18, true], [237, 0.52, true],
    [274, -0.16, false], [310, 0.24, true], [346, -0.14, false]]) {
    m.at([0, y, 0], yaw, () => {
      m.box([-61, 0, -52], [61, 34, 58], silver, '');
      for (const h of [0, 34]) m.box([-64, h - 2, -55], [64, h + 2, 61], worn, '');
      if (pages) {
        for (const h of [6, 12, 18, 24, 30]) m.beam([-60, h, 58], [60, h, 58], 2.7, 2, cut);
      } else {
        log(m, [[-62, 12, 16, 52, 17], [-55, 14, 18, 52, 17], [59, 14, 18, 52, 17]], silver, 10, true);
        for (const x of [-47, 42]) m.tube([[x, 1, 58], [x, 17, 67], [x, 33, 58]], 2.6, pale);
      }
    });
  }
  for (const d of [-1, 1]) {
    for (let j = 0; j < 5; j++) {
      const h = 376 + j * 7;
      m.beam([0, h, 0], [d * 68, h + 16, 0], 123, 6, j === 0 ? worn : pale);
    }
  }
  m.tube([[5, 193, 72], [3, 244, 83], [5, 304, 70], [2, 383, 69], [0, 412, 63]], 2.3, heart);
}

// Project grain once across the whole carving. Keep the two projections
// aligned with the trunk and the rotated bench, irrespective of face normals.
function grain(m, start, horizontal) {
  const local = m.stack.at(-1).clone().invert();
  const p = new Vector3();
  for (let i = start; i < m.position.length; i += 3) {
    const { x, y, z } = p.fromArray(m.position, i).applyMatrix4(local);
    m.uv[i] = horizontal ? y + z * 0.69 : x + z * 0.62;
    m.uv[i + 1] = horizontal ? x : y;
  }
}

export function owl(m) {
  const start = m.position.length;
  // Coordinates follow the silhouette of the reference, with a 2.9 m top.
  m.at([0, 0, 0], 0, () => {
    log(m, [[-66, 66, 62], [65, 69, 64], [150, 64, 61], [206, 57, 48], [344, 54, 46],
      [405, 63, 54], [488, 65, 46, 0, -13], [571, 74, 58], [643, 70, 56, 0, -4],
      [741, 81, 65], [855, 83, 62], [899, 77, 61], [929, 52, 43], [942, 22, 28]], silver, 16);
    for (let j = 0; j < 12; j++) m.at([0, 0, 0], j * PI / 6, () => {
      for (let i = 0; i < 4; i++) feather(m, 0, 24 + i * 34, 61, 19, 28, 12, j % 2 ? 8 : -8, silver);
    });
    books(m);
    for (const d of [-1, 1]) {
      m.at([d * 32, 469, 39], d * 0.21, () => {
        log(m, [[-60, 16, 17], [-38, 27, 24], [-8, 30, 28], [16, 27, 23], [25, 16, 15]], silver);
        m.at([0, 0, 24], 0, () => owlFace(m, true), 0.355);
        m.at([0, 0, 0], 0, () => breast(m, 4), 0.37);
        for (const x of [-10, 9]) m.tube([[x, -51, 10], [x, -60, 24]], 5, pale);
      });
      // Wings fold down each side. The toes hook over the branch.
      m.at([d * 59, 0, 0], d * 1.23, () => {
        log(m, [[541, 3, 5, -12], [618, 31, 18], [775, 53, 26], [851, 42, 23], [888, 14, 9]], worn);
        for (let j = -1; j <= 1; j++) {
          const x = j * 19;
          feather(m, x, 684 + 19 * j * d, 17, 15, 103, 13, -7, silver);
          for (let i = 0; i < 4; i++) feather(m, x, 771 + i * 23, 20, 13, 19, 10, -5, silver);
        }
      });
      for (const x of [13, 32, 51]) log(m, [[545, 2, 2, d * x, 67], [557, 9, 10, d * x, 63], [579, 9, 8, d * x, 44]], pale, 6);
      for (let i = 0; i < 3; i++) feather(m, d * (i * 19 + 10), 526, 53, 17, 27, 17, -19, silver);
    }
    m.at([0, 859, 0], 0, () => breast(m, 9));
    m.at([0, 859, 60], 0, () => owlFace(m, false));
  }, 0.003);
  grain(m, start, false);
}


function snout(m) {
  // The two forked lower timbers diverge towards the tip. Leave daylight
  // through the jaws, including between the teeth on the far side.
  for (const s of [-1, 1]) {
    const z = s * 0.156;
    log(m, [[-2.59, 0.04, 0.03, z * 0.82, 0.132], [-2.49, 0.109, 0.086, z, 0.18],
      [-2.23, 0.147, 0.105, z, 0.232], [-1.77, 0.163, 0.119, z, 0.28],
      [-1.08, 0.17, 0.134, z, 0.346], [-0.71, 0.157, 0.198, z, 0.409]], silver, 10, true);
    m.tube([[-2.52, 0.154, 1.52 * z], [-2.18, 0.245, 1.947 * z], [-1.57, 0.319, z * 2.02], [-0.94, 0.404, z * 2.03]], 0.012, cut);
    for (const [x, h, length, dx] of [[-2.27, 0.806, -0.438, -0.094], [-1.874, 0.37, 0.328, -0.027],
      [-1.52, 0.814, -0.277, 0.096], [-1.207, 0.425, 0.223, 0.019]]) {
      const r = length < 0 ? 0.115 : 0.084;
      const rings = [[h, r, r * 0.85, x, z * 1.21], [h + length * 0.35, r * 0.82, r * 0.73, x + dx * 0.25, z * 1.28],
        [h + length * 0.89, r * 0.31, r * 0.34, x + dx * 0.87, z * 1.39], [h + length, 0.016, 0.014, x + dx, z * 1.35]];
      log(m, length < 0 ? rings.reverse() : rings, pale, 8);
    }
  }
  log(m, [[-2.61, 0.123, 0.048, 0, 0.826], [-2.533, 0.211, 0.128, 0, 0.842],
    [-2.34, 0.306, 0.154, 0, 0.879], [-2.06, 0.307, 0.128, 0, 0.9],
    [-1.71, 0.326, 0.125, 0, 0.914], [-1.28, 0.344, 0.157, 0, 0.927],
    [-0.979, 0.373, 0.231, 0, 0.887], [-0.77, 0.288, 0.31, 0, 0.76]], worn, 12, true);
  log(m, [[0.878, 0.146, 0.109, -2.302], [1.052, 0.109, 0.085, -2.261],
    [1.178, 0.078, 0.05, -2.177], [1.199, 0.023, 0.02, -2.11]], silver);
  for (const s of [-1, 1]) {
    const rim = (x, y, z, width, height, size, paint) => {
      const path = Array.from({ length: 13 }, (_, j) => {
        const a = j * PI / 6;
        return [x + width * cos(a), y + height * sin(a) + 0.024 * cos(a), (z + 0.027 * sin(a)) * s];
      });
      m.face(path.slice(0, -1), cut, { flip: s < 0 });
      m.tube(path, size, paint);
    };
    rim(-2.342, 0.973, 0.267, 0.094, 0.068, 0.036, silver);
    rim(-1.131, 0.998, 0.331, 0.137, 0.052, 0.033, heart);
    m.tube([[-1.268, 0.989, 0.36 * s], [-1.152, 0.984, 0.383 * s], [-1.01, 1.039, 0.361 * s]], 0.021, pale);
    m.tube([[-2.54, 0.813, 0.213 * s], [-2.312, 0.825, 0.289 * s], [-1.748, 0.872, 0.319 * s],
      [-1.24, 0.846, 0.342 * s], [-1.017, 0.786, 0.359 * s], [-0.933, 0.619, 0.342 * s], [-1.036, 0.472, 0.305 * s]], 0.035, silver);
    for (let i = 0; i < 5; i++) {
      const x = -2.096 + 0.172 * i;
      log(m, [[0.938, 0.112, 0.095, x, s * 0.135], [1.019, 0.09, 0.085, x + 0.014, s * 0.14],
        [1.094 + i * 0.01, 0.018, 0.016, x + 0.063, s * 0.12]], i % 2 ? silver : worn, 6);
    }
  }
}

// A diamond lattice of individually bevelled scales wrapped around the back.
function scales(m) {
  const point = (x, angle, raised) => {
    const radius = 0.343 + 0.019 * cos(x * 2) + raised;
    return [x, 0.758 + radius * cos(angle) - 0.032 * x, -0.081 + radius * sin(angle)];
  };
  for (let row = -3; row <= 3; row++) {
    for (let j = 0; j < 11; j++) {
      const a = row * 0.524, x = -0.73 + j * 0.255 + (row % 2) * 0.127;
      const c = point(x + 0.023, a, 0.073 + 0.016 * sin(j * 3 + row));
      const rim = [point(x - 0.14, a, -0.014), point(x - 0.065, a + 0.536, 0.009),
        point(x + 0.167, a, 0.035), point(x + 0.068, a - 0.536, 0.009)];
      for (let i = 0; i < 4; i++) {
        const shade = i === 1 || i === 2 ? worn : j % 3 ? silver : pale;
        m.face([rim[i], rim[(i + 1) % 4], c], shade);
      }
    }
  }
}

function tail(m) {
  // The tail curls back over the seat. Overlapping ridges follow its bend.
  const path = [[1.82, 0.68, -0.125, 0.314], [2.056, 0.655, -0.106, 0.271],
    [2.229, 0.639, -0.031, 0.238], [2.351, 0.625, 0.111, 0.196],
    [2.391, 0.592, 0.303, 0.17], [2.334, 0.569, 0.494, 0.142], [2.206, 0.56, 0.611, 0.112],
    [2.038, 0.54, 0.635, 0.093], [1.877, 0.556, 0.555, 0.079], [1.834, 0.602, 0.458, 0.027]];
  for (let j = 1; j < path.length; j++) {
    const [x, y, z, r] = path[j - 1], [u, v, w, end] = path[j];
    const l = Math.hypot(u - x, w - z);
    m.at([x, y, z], Math.atan2(z - w, u - x), () => log(m,
      [[-0.045, r, r], [l * 0.3, r * 1.085, r * 1.085], [l * 0.61, end, end, 0, v - y],
        [l, end * 1.064, end * 1.064, 0, v - y], [l + 0.034, end * 0.92, end * 0.92, 0, v - y]], j % 2 ? worn : silver, 9, true));
  }
}

export function crocodile(m) {
  const start = m.position.length;
  // Solid timber seat, worn flat in front of the carved spine.
  log(m, [[-0.98, 0.31, 0.245, 0, 0.58], [-0.735, 0.354, 0.31, -0.071, 0.618],
    [0.358, 0.361, 0.323, -0.07, 0.604], [1.55, 0.331, 0.324, -0.068, 0.537],
    [2.03, 0.345, 0.203, -0.03, 0.509]], worn, 12, true);
  m.slab([[-0.953, 0.515, 0.12], [-0.93, 0.515, 0.592], [-0.731, 0.515, 0.739],
    [1.694, 0.515, 0.708], [2.163, 0.515, 0.551], [2.225, 0.515, 0.097]], heart, 0.152, worn);
  snout(m);
  scales(m);
  tail(m);
  for (const s of [-1, 1]) {
    for (const x of [-0.625, 1.591]) {
      const fore = x < 0, h = fore ? 0.02 : 0.086;
      m.at([x, h, 0], fore ? -0.14 * s : 0.12 * s, () => {
        m.box([-0.153, -0.25, 0.57 * s - 0.14], [0.153, 0.138, 0.57 * s + 0.14], worn);
        m.tube([[0, 0.403, 0.126 * s], [0, 0.189, 0.502 * s], [-0.021, 0.133, 0.64 * s]], 0.163, heart, 9);
        log(m, [[0.056, 0.275, 0.175, 0, 0.633 * s], [0.161, 0.295, 0.211, 0, 0.615 * s],
          [0.242, 0.22, 0.16, 0, 0.578 * s], [0.301, 0.12, 0.093, 0, 0.52 * s]], worn);
        for (const t of [-1, 0, 1]) {
          log(m, [[0.044, 0.063, 0.086, 0.162 * t, 0.804 * s], [0.133, 0.084, 0.103, 0.149 * t, 0.775 * s],
            [0.202, 0.055, 0.063, 0.133 * t, 0.699 * s]], silver, 7);
        }
      });
    }
  }
  grain(m, start, true);
}
