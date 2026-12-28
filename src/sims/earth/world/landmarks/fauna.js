/** Shared skins for the dune animals. Measurements in cm, nose along +Z.
 * A section belongs to a joint, with optional blending into its parent. */
import * as THREE from 'three/webgpu';

const { PI, sin, cos } = Math;
const black = 0x211c1a, ivory = 0xf3e7d0, brown = 0x5a382a;
const sides = [-1, 1];

class Skin {
  constructor(kind) {
    this.furScale = kind === 'deer' || kind === 'fawn' ? 1 : kind === 'rabbit' ? 2.95 : 1.65;
  }

  joints = [];
  position = [];
  colors = [];
  uv = [];
  bones = [];
  weights = [];
  indices = [];

  joint(name, x, y, z, parent = 0) {
    return this.joints.push({ name, point: new THREE.Vector3(x, y, z), parent }) - 1;
  }

  // A row gives axis coordinate, second coordinate, two radii, lateral
  // offset, joint and weight. Close each ring with shared normals at the seam.
  loft(vertical, joint, coat, rings, steps = 12, pattern = null) {
    const color = new THREE.Color();
    for (const [j, [axis, v, w, h, x = 0, bone = joint, weight = 1]] of rings.entries()) {
      const first = this.position.length / 3;
      for (let k = 0; k < steps; k++) {
        const a = k * 2 * PI / steps, u = sin(a), t = cos(a);
        const px = x + w * u, py = vertical ? axis : v + h * t, pz = vertical ? v + h * t : axis;
        this.position.push(px, py, pz);
        // Project both flanks on the sheet in cm before bending the skeleton.
        if (pattern === 'spots') this.uv.push((pz + 50) / 200, 0.5 + (py - 35) / 110);
        else if (pattern === 'breast') this.uv.push(0.5 + (pz + 28) / 100, 0.5 + (py - 12) / 112);
        else if (pattern === 'wing') this.uv.push(0.5 + (pz + 28) / 84, 0.75 + (py - 17) / 76);
        else this.uv.push(0.5 + (pz + 0.37 * px) * this.furScale / 224, 0.025 + (py + 0.21 * px) * this.furScale / 312);
        const tint = typeof coat === 'function' ? coat(j, t, u) : coat;
        color.setHex(tint).multiplyScalar(vertical ? 1 : 0.94 + t * 0.14);
        this.colors.push(color.r, color.g, color.b);
        this.bones.push(bone, this.joints[bone].parent, 0, 0);
        this.weights.push(weight, 1 - weight, 0, 0);
        if (!j) continue;
        const b = first + k, c = first + (k + 1) % steps;
        if (vertical) this.indices.push(b - steps, c - steps, b, b, c - steps, c);
        else this.indices.push(b - steps, b, c - steps, b, c, c - steps);
      }
    }
  }

  oval(joint, color, x, y, z, w, h, depth, n = 8) {
    const rows = [];
    for (let i = 0; i <= 6; i++) {
      const a = PI * i / 6;
      rows.push([z - depth * cos(a), y, w * sin(a), h * sin(a), x]);
    }
    this.loft(false, joint, color, rows, n);
  }

  eye(head, d, x, y, z, r) {
    this.oval(head, 0x382116, d * (x - 0.24 * r), y, z, r * 0.55, r * 0.82, r * 1.26);
    const eye = this.joint('eye' + d, d * x, y, z, head);
    this.oval(eye, 0x100e0d, d * (x + 0.32 * r), y, z + 0.22 * r, r * 0.51, 0.69 * r, r * 0.77);
    this.oval(eye, 0xfff9e6, d * (x + r * 0.77), y + r * 0.26, z + r * 0.43, r * 0.115, r * 0.15, r * 0.148, 6);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.bones, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}

function roeDeer(s, fawn) {
  const coat = fawn ? 0xb57847 : 0xa9774e, tawny = 0xb98961, dusky = 0x6d4e39;
  const neck = s.joint('neck', 0, 57, 25);
  const head = s.joint('head', 0, 102, 43, neck);
  const rack = fawn ? null : s.joint('rack', 0, 109, 43, head);
  // Tucked waist, barrel chest, white rump patch and a darker saddle.
  s.loft(false, 0, (i, t) => fawn ? 0xfffaf2 : i <= 2 && t > -0.73 && t < 0.85 ? ivory :
    t < -0.8 ? 0xe9c9a0 : t > 0.84 ? dusky : t > 0.57 ? 0x915c35 : coat, [
    [-45, 61, 0, 0], [-44, 61, 6, 10], [-41, 62, 10.6, 14.6], [-38, 63, 12.9, 16.4],
    [-30, 63, 15.1, 18.5], [-22, 65, 13.9, 15.6], [-13, 63.6, 13.7, 15.6],
    [-4, 61.2, 15.1, 17.1], [6, 60.7, 16.8, 18.9], [16, 61, 16.2, 20.7], [24, 62, 14, 21],
    [30, 64, 12, 17.8], [35, 63, 9, 12.1], [38, 63, 4.5, 6], [39, 64, 0, 0],
  ], 24, fawn ? 'spots' : null);
  s.loft(true, neck, (i, t) => t > 0.69 && i >= 5 ? 0xf1d6ae : t < -0.72 ? dusky : t > 0.64 ? 0x997150 : coat, [
    [49, 23, 8, 8, 0, neck, 0.03], [58, 24, 12, 13, 0, neck, 0.16], [68, 25, 12.9, 15, 0, neck, 0.46],
    [78, 28, 10.1, 14.5, 0, neck, 0.79], [85, 32, 8.7, 10.7], [91, 36, 7.6, 8.5],
    [98, 39, 6.74, 8.3], [104, 43, 6, 7, 0, head, 0.5], [108, 44, 0, 0, 0, head],
  ], 20);
  s.loft(false, head, (i, t) => t < -0.64 ? ivory : i > 5 && t > 0.54 ? dusky : tawny, [
    [33, 102, 0, 0], [35, 102, 6, 7.3], [41, 102, 8.2, 9.7], [47, 101, 8, 9.4],
    [51, 99.3, 7.4, 8.6], [55, 97.4, 6.1, 7.3], [59, 95.1, 4.65, 5.7], [63, 94, 4.1, 4.6], [65, 94, 0, 0],
  ], 18);
  s.oval(head, ivory, 0, 91.78, 61.7, 3.97, 2.13, 4.32, 12);
  s.loft(false, head, 0x312a25, [[60.3, 95, 2.4, 1.4], [63, 95.1, 4.19, 2.65],
    [65.6, 94.75, 4.04, 2.44], [66.9, 94.54, 2.71, 1.55], [67.2, 94.4, 0, 0]], 14);
  for (const d of sides) {
    s.oval(head, 0x130f0d, d * 2.27, 95.28, 66.33, 1.09, 0.63, 0.69);
    s.oval(head, 0xcda77f, d * 6.8, 100.5, 51.5, 1.41, 2.62, 3.55, 12);
    s.oval(head, 0x66442e, d * 7.01, 102.19, 51.32, 1.24, 1.08, 3.27);
    s.eye(head, d, 7.83, 100.45, 51.75, fawn ? 2.07 : 1.76);
    s.oval(head, 0x281e17, d * 3.68, 92.4, 60.8, 0.58, 0.32, 3.03);
    const ear = s.joint('ear' + d, 5 * d, 106, 40, head);
    s.loft(true, ear, (i, t) => t > 0.83 && i > 1 && i < 6 ? 0x92725e :
      t > 0.38 && i > 0 && i < 6 ? 0xe8cdaa : i > 4 ? brown : dusky, [
      [104, 40, 2, 2, d * 5], [108, 40, 3.4, 2.12, d * 7], [111, 39, 5.26, 2.5, d * 10],
      [114, 38, 5.9, 2.29, d * 13.1], [117, 36.5, 5.3, 1.79, d * 15.2], [120, 35, 3.41, 0.94, d * 17.7],
      [122, 34, 1.7, 0.52, d * 19.2], [123, 34, 0, 0, d * 20.4],
    ], 16);
    // Small three-point antlers. Only some adult animals carry them.
    const tine = (rows) => !fawn && s.loft(true, rack, (i) => i === rows.length - 1 ? ivory : 0x765239,
      rows.map(([x, y, z, r]) => [y, z, r, r, d * x]), 7);
    tine([[3, 107, 45, 2.2], [4, 114, 44, 1.63], [7, 121, 42, 1.22], [8, 127, 39, 0.94], [9, 134, 43, 0]]);
    tine([[6, 119, 43, 1.1], [6.8, 121, 47, 0.82], [7, 126, 51, 0]]);
    tine([[8, 126, 40, 0.89], [10, 127, 37, 0.66], [11, 130, 32, 0]]);
    for (const rear of [false, true]) {
      const x = d * 8.3, z = rear ? -28 : 23;
      const name = (rear ? 'hind' : 'fore') + d;
      const hip = s.joint(name, x, 58, z);
      const knee = s.joint('knee' + name, x, 28, z - (rear ? 6 : -1), hip);
      s.loft(true, hip, (i) => i < 3 ? 0x7f5235 : coat, [
        [4, z, 1.65, 1.86, x, knee], [10, z - 1, 1.5, 1.66, x, knee],
        [24, z - (rear ? 5 : -1), 1.56, 1.95, x, knee], [28, z - (rear ? 6 : -1), 2.3, 2.82, x, knee, 0.5],
        [34, z - (rear ? 3 : 0), 2.28, 3.1, x], [42, z - 1, 3.49, rear ? 6.23 : 4.8, x],
        [51, z + (rear ? 0 : -1), 5.75, rear ? 10 : 6, x, hip, 0.79], [61, z, 6.81, rear ? 11 : 8, x, hip, 0.28], [71, z, 0, 0, x, 0],
      ]);
      for (const k of sides) s.loft(true, knee, black, [[0, z + 1.57, 1.1, 3.48, x + k * 1.19],
        [2, z + 1.5, 1.28, 3.51, x + k * 1.09], [6, z, 1.15, 2, x + k * 0.85]], 7);
    }
  }
}

function rabbit(s) {
  const fur = 0x9b8166, flank = 0xbda387, back = 0x786654;
  const head = s.joint('head', 0, 17, 10);
  s.loft(false, 0, (i, t) => t < -0.69 ? ivory : t < -0.32 ? flank : t > 0.6 ? back : fur, [
    [-20, 10, 0, 0], [-18.5, 11, 6.1, 7.62], [-15, 12.62, 8.72, 10.23], [-10, 13.34, 10.4, 11.6],
    [-6, 13.45, 10.2, 11.56], [0, 12.7, 9.72, 10.32], [5, 12.18, 8.42, 9.7],
    [9, 13.2, 7.41, 9.02], [13, 14.9, 6, 7.96, 0, head, 0.4], [16, 17, 0, 0, 0, head],
  ], 24);
  const tail = s.joint('tail', 0, 11, -16);
  s.loft(false, tail, (i, t) => t > 0.5 ? back : ivory, [
    [-23.8, 11, 0, 0], [-22.3, 10.9, 2.98, 3.21], [-20, 11.24, 3.86, 4.06], [-16, 12, 2.79, 3.96],
  ]);
  s.loft(false, head, (i, t) => t < -0.46 ? 0xe7d5bb : i > 4 ? flank : fur, [
    [7, 18, 0, 0], [10, 19, 5.49, 6.45], [14, 19.5, 7.09, 7.71], [17, 18.6, 7.01, 7.62],
    [19, 18.2, 6.6, 6.92], [21, 17.73, 5.9, 5.76], [23, 16.88, 5.15, 4.65],
    [25, 16.7, 3.45, 3.54], [26.9, 16.45, 1.38, 1.63], [27.2, 16.4, 0, 0],
  ], 20);
  for (const d of sides) {
    const ear = s.joint('ear' + d, d * 3, 24, 12, head);
    s.loft(true, ear, (i, t) => i >= 5 ? brown : t > 0.65 ? 0xc3897f : t > 0.1 ? flank : back, [
      [22, 12, 1.2, 0.94, d * 2], [26, 12, 1.78, 1.05, d * 3], [30, 11, 2.41, 1.27, d * 4],
      [33, 10, 2.52, 1.1, d * 4.9], [35, 9.7, 1.85, 0.76, d * 5.5], [36.5, 10, 0.95, 0.5, d * 5.8], [36.9, 10.5, 0, 0, d * 5.9],
    ]);
    s.oval(head, 0xd6c0a5, d * 5.29, 20.07, 20.45, 1.25, 2.15, 2.72);
    s.eye(head, d, 5.98, 20.11, 20.77, 1.56);
    s.oval(head, 0x866b53, d * 5.11, 21.99, 20.14, 0.76, 0.48, 1.97);
    s.oval(head, 0xbba183, d * 4.64, 16.62, 20.18, 2.19, 3.62, 4.03, 12);
    s.oval(head, 0x695144, d * 0.69, 15.26, 26.48, 0.78, 0.14, 0.54);
    s.oval(head, 0xe6d4ba, 1.75 * d, 15.58, 24.79, 2.28, 2.05, 2.04);
    for (let i = 0; i < 4; i++) s.loft(false, head, 0xd3c5ac, [
      [24, 15.1 + i * 0.55, 0, 0, 10 * d], [25, 15.45 + i * 0.31, 0.048, 0.048, 6 * d], [25.9, 15.8, 0.055, 0.055, 3 * d],
    ], 4);
    const thigh = s.joint('hind' + d, d * 6, 13, -10);
    s.loft(true, thigh, (i, t) => i < 2 || t > 0.71 ? flank : i > 5 ? back : fur, [
      [1.71, -11.2, 2.04, 2.69, d * 6.6], [3, -11.16, 3.18, 5.16, d * 6.6],
      [5, -10.38, 4.03, 6.7, d * 6.42], [8, -9.7, 4.67, 8, d * 6.29],
      [12, -9.12, 4.85, 8.13, d * 5.88, thigh, 0.72], [16, -9.65, 4.69, 7.28, d * 5.54, thigh, 0.41],
      [19, -10.2, 3.84, 6, d * 5.12, thigh, 0.19], [22.9, -11.31, 0, 0, d * 4.1, thigh, 0],
    ], 22);
    s.oval(thigh, flank, d * 6.91, 2.14, -5.4, 2.42, 2.26, 7.31);
    const arm = s.joint('fore' + d, d * 4, 12, 8);
    s.loft(true, arm, flank, [[1.45, 10.5, 1.73, 1.55, d * 4], [7, 9, 1.98, 2.67, d * 4], [14, 9, 2.72, 3.56, d * 4]]);
    s.oval(arm, 0xd5b899, d * 4, 1.54, 12.2, 1.93, 1.56, 4.39);
  }
  const nose = s.joint('nose', 0, 16.8, 26.55, head);
  s.loft(true, nose, 0x775048, [[15.45, 26.74, 0.12, 0.16], [16.82, 26.68, 1.42, 0.69], [17.36, 26.48, 0.81, 0.54]], 10);
}

function pheasant(s) {
  const copper = 0xb6612c, teal = 0x135147, gold = 0xd69b4c, slate = 0x3e3027;
  const neck = s.joint('neck', 0, 27, 12);
  const head = s.joint('head', 0, 44, 18, neck);
  const tail = s.joint('tail', 0, 26, -16);
  s.loft(false, 0, (i, t) => t > 0.6 ? 0xd5c5b6 : t < -0.75 ? 0x867976 : 0xfffaff, [
    [-25, 27, 0, 0], [-20, 26, 4.65, 5.2], [-13, 25.3, 7.44, 8.29], [-4, 24.9, 9.18, 10.02],
    [5, 25, 9.08, 10.58], [12, 26.4, 7.45, 10], [17, 28, 5.1, 7.04], [19, 30, 0, 0],
  ], 20, 'breast');
  s.loft(true, neck, (i) => [copper, copper, 0x833e20, 0x172b32, ivory, ivory, teal, teal, teal][i], [
    [24, 11, 6, 6, 0, neck, 0.13], [30, 12, 7.15, 7.41, 0, neck, 0.48], [34, 13, 5.8, 6.46],
    [36, 14, 5.19, 5.41], [36.45, 14.35, 5.15, 5.37], [38, 15, 4.98, 5.21],
    [38.32, 15.2, 4.87, 5.19], [43, 17.45, 4.22, 4.87, 0, head, 0.5], [46, 18, 0, 0, 0, head],
  ], 16);
  s.loft(false, head, (i, t) => t < -0.3 ? 0x182233 : t > 0.72 ? 0x245e54 : teal, [
    [11, 44.4, 0, 0], [13, 44.9, 3.69, 4.55], [16, 44.91, 4.75, 5.29], [19, 44.95, 4.84, 5.02],
    [22, 44.66, 3.77, 4.12], [24.7, 44.2, 2.14, 2.23], [25.3, 44, 0, 0],
  ], 16);
  s.loft(false, head, 0x5d452e, [[23, 43.48, 2.65, 0.3], [26, 43.27, 1.86, 0.2], [29.5, 42.6, 0, 0]], 8);
  s.loft(false, head, 0xddb97b, [[22, 44, 2.45, 1.94], [25.1, 43.9, 2.02, 1.57], [28.74, 43.11, 0.64, 0.73], [29.6, 42.6, 0, 0]], 8);
  for (const d of sides) {
    s.loft(false, head, (i, t) => t < -0.5 ? 0x9a2012 : 0xd32b1b, [
      [13, 43.1, 0, 0, d * 3.26], [15.6, 43.6, 1.25, 2.87, d * 4.14],
      [18, 44.26, 1.39, 3.35, d * 4.42], [20.4, 44.8, 1.31, 2.81, d * 4.42],
      [22.8, 45.25, 1, 1.55, d * 3.95], [24.4, 44.86, 0, 0, d * 2.74],
    ]);
    s.oval(head, gold, d * 5.56, 45.31, 20.48, 0.52, 1.13, 1.14);
    s.eye(head, d, 5.96, 45.31, 20.48, 0.62);
    s.loft(true, head, 0x102e28, [[47, 17, 1.19, 2, d * 2.5], [49, 14, 1.31, 2, d * 3.54], [51, 10, 0, 0, d * 4.62]], 7);
    // Rounded shoulder into overlapping, tapered flight feathers.
    s.loft(false, 0, (j, t) => t < -0.6 ? 0xbb9a7e : 0xfffdfb, [
      [-24, 24, 0, 0, d * 3.55], [-16, 25, 2.74, 3.47, d * 5.9], [-10, 25.8, 3, 5.62, d * 7.03],
      [-5, 26.7, 3.11, 6.74, d * 7.63], [1, 27, 3.08, 6.34, d * 7.68], [7, 27, 2.5, 4.7, d * 7.08], [10, 26, 0, 0, d * 6.15],
    ], 18, 'wing');
    for (let i = 0; i < 6; i++) {
      const z = i * 1.45 - 24, y = 24.9 - i * 1.06, x = d * (4 + i * 0.69);
      s.loft(false, 0, (j, t) => t > 0.65 ? 0xd8b284 : j < 2 ? slate : 0x795742, [
        [z, y, 0, 0, x], [z + 1.2, y + 0.2, 0.43, 0.78, x + d * 0.62],
        [z + 6, y + 1.27, 0.68, 1.25, x + d * 2.12], [z + 14, y + 3.79, 0, 0, d * 9.49],
      ], 8);
    }
    const leg = s.joint('leg' + d, 3.19 * d, 18, 2);
    s.loft(true, leg, 0x9b805b, [[1, 2, 0.72, 0.86, 3.2 * d], [9, -1.6, 0.71, 0.84, 3.45 * d],
      [10, -1.8, 1, 1.18, 3.45 * d], [19, 2, 2.58, 3, 3.2 * d]], 7);
    for (const k of [-1, 0, 1]) s.loft(false, leg, 0xad946b, [
      [0.8, 1, 0.4, 0.57, d * 3.2], [2, 0.93, 0.63, 0.82, d * 3.2], [7 - k * k, 0.23, 0.12, 0.13, d * 3.2 + k * 2],
    ], 5);
  }
  for (let i = -2; i <= 2; i++) {
    const n = 30 - 6 * Math.abs(i);
    const plume = Array.from({ length: n + 1 }, (_, j) => {
      const t = 1 - j / n;
      return [-15 - n * 1.52 * t, 28 + 9 * t - i * i, 1.83 - 1.79 * t ** 4, 0.48 - t * 0.41, i * (1.14 + t * 1.28)];
    });
    s.loft(false, tail, (j) => j % 3 ? 0xbc844b : slate, plume, 6);
  }
}

/** Highland cattle. The long guard hair hangs below the belly, and
 * the horns sweep sideways before turning upwards at their dark tips. */
function highland(s, lying) {
  s.furScale = 0.6;
  const ginger = lying ? 0x924c2b : 0x6d301c, mane = lying ? 0xb57040 : 0x9a562f;
  const neck = s.joint('neck', 0, 98, 43);
  const head = s.joint('head', 0, 103, 99, neck);
  const jaw = s.joint('jaw', 0, 85, 111, head);
  const tail = s.joint('tail', 0, 111, -80);
  s.loft(false, 0, (i, t) => t > 0.8 ? mane : t < -0.5 ? 0x742f19 : ginger, [
    [-89, 84, 0, 0], [-83, 83, 24, 31], [-68, 80, 36, 42], [-48, 80, 39, 43],
    [-13, 77, 42, 44], [17, 78, 42, 44], [43, 82, 38, 45], [61, 83, 31, 40],
    [76, 84, 22, 30], [81, 84, 0, 0],
  ], 18);
  s.loft(false, neck, ginger, [[35, 91, 29, 34, 0, neck, 0], [60, 92, 33, 35, 0, neck, 0.44],
    [80, 95, 25, 30], [100, 103, 18, 19], [108, 104, 0, 0]]);
  s.loft(false, head, (i, t) => t > 0.6 ? mane : ginger, [[86, 103, 0, 0], [97, 103, 19, 23],
    [108, 100, 20, 23], [117, 93, 16, 20], [128, 83, 12, 14], [136, 78, 10, 9], [139, 77, 0, 0]]);
  s.oval(jaw, brown, 0, 71, 126, 10, 5, 14);
  s.oval(head, 0x6a483d, 0, 77, 136, 12, 7, 7);
  for (let i = -4; i <= 4; i++) {
    const x = i * 3.8;
    s.loft(true, head, i % 2 ? mane : 0x984620, [[95 + 6 * sin(i * 5), 121 - Math.abs(i), 0, 0, x - 3.1 * cos(i * 4)],
      [108, 119 - Math.abs(i), 3.7, 4, x + 1], [121, 112 - Math.abs(i), 5, 8, x], [128 - Math.abs(i), 104, 2, 4, x]], 6);
  }
  for (const d of sides) {
    s.eye(head, d, 17.45, 99, 113, 1.86);
    s.oval(head, black, d * 6.4, 78.4, 141.3, 2.45, 1.9, 1.32);
    const ear = s.joint('ear' + d, d * 14, 108, 97, head);
    s.oval(ear, ginger, d * 23, 106, 96, 12, 5.3, 4.5);
    s.oval(ear, 0x69331e, d * 25, 106, 99, 8, 3.3, 2);
    // Rings along the sweep, then a vertical taper.
    s.loft(true, head, (i) => i <= 1 ? 0xad8a62 : i < 6 ? ivory : 0x493a2d, [
      [111, 100, 6, 6, d * 12], [116, 100, 10, 5.3, d * 19], [119, 101, 10, 4.8, d * 31],
      [122, 103, 9, 4, d * 42], [126, 106, 5, 3.1, d * 50], [133, 111, 2.8, 2.6, d * 55],
      [141, 118, 1.6, 1.5, d * 57], [148, 125, 0, 0, d * 56],
    ], 10);
    for (let i = 0; i < 17; i++) {
      const z = i * 8.5 - 70, x = d * (36 - 0.00175 * z ** 2 + sin(i * 4.1));
      s.loft(true, 0, ginger, [[(lying ? 38 : 34) + 5 * sin(i * 7.7), z - 4, 0, 0, x * 0.77],
        [54, z + 2, 6, 11, x * 0.94], [75 + 7 * cos(i * 2), z, 4, 9, x], [95, z, 0, 0, x * 0.87]], 5);
    }
    for (const rear of [false, true]) {
      const z = rear ? -57 : 51, x = d * 23;
      if (lying) {
        s.oval(0, ginger, x, 47, z, 15, 15, 29);
        s.oval(0, brown, x, 38, z + 24, 6, 6, 11);
        continue;
      }
      const id = (rear ? 'hind' : 'fore') + d;
      const hip = s.joint(id, x, 75, z);
      const knee = s.joint('knee' + id, x, 33, z, hip);
      s.loft(true, hip, (i) => i < 3 ? brown : ginger, [[4, z, 5, 6, x, knee], [14, z - 2, 5, 6, x, knee],
        [32, z - (rear ? 6 : 0), 7, 8, x, knee, 0.5], [42, z, 10, 12, x], [63, z, 14, 20, x], [88, z, 10, 14, x, hip, 0]]);
      for (const k of sides) s.oval(knee, black, x + k * 3, 4, z + 2, 3.2, 4, 8);
    }
  }
  const end = lying ? 46 : 24;
  s.loft(true, tail, (i) => i < 3 ? brown : ginger, [[end, -95, 0, 0], [end + 10, -95, 5, 6],
    [end + 20, -94, 2, 3], [83, -90, 2.8, 3], [112, -77, 5, 5]], 7);
}

export function anatomy(kind) {
  const skin = new Skin(kind);
  skin.joint('body', 0, 0, 0);
  if (kind === 'deer' || kind === 'fawn') roeDeer(skin, kind === 'fawn');
  else if (kind === 'rabbit') rabbit(skin);
  else if (kind === 'cow' || kind === 'restingCow') highland(skin, kind === 'restingCow');
  else pheasant(skin);
  const g = skin.geometry();
  const joints = skin.joints;
  return {
    geometry: g,
    create(material) {
      const mesh = new THREE.SkinnedMesh(g, material);
      mesh.name = kind;
      const rig = {};
      const bones = joints.map(({ name }) => (rig[name] = new THREE.Bone()));
      joints.forEach(({ point, parent }, i) => {
        bones[i].position.copy(point).sub(joints[parent].point);
        if (i) bones[parent].add(bones[i]);
      });
      mesh.add(bones[0]);
      mesh.bind(new THREE.Skeleton(bones));
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), { deer: 167, fawn: 167, rabbit: 51, pheasant: 81, cow: 225, restingCow: 225 }[kind]);
      mesh.castShadow = mesh.receiveShadow = true;
      return { mesh, rig };
    },
  };
}
