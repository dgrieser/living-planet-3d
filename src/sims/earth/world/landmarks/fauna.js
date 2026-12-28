/** Shared skins for the dune animals. Measurements in cm, nose along +Z.
 * A section belongs to a joint, with optional blending into its parent. */
import * as THREE from 'three/webgpu';

const { PI, sin, cos } = Math;
const black = 0x211c1a, ivory = 0xf3e7d0, brown = 0x5a382a;
const sides = [-1, 1];

class Skin {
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
  loft(vertical, joint, coat, rings, steps = 12) {
    const color = new THREE.Color();
    for (const [j, [axis, v, w, h, x = 0, bone = joint, weight = 1]] of rings.entries()) {
      const first = this.position.length / 3;
      for (let k = 0; k < steps; k++) {
        const a = k * 2 * PI / steps, u = sin(a), t = cos(a);
        const px = x + w * u, py = vertical ? axis : v + h * t, pz = vertical ? v + h * t : axis;
        this.position.push(px, py, pz);
        this.uv.push((px * 0.6 + py) / 18, (pz + py * 0.3) / 24);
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
    this.oval(head, 0x382116, d * x, y, z, r * 0.69, r * 0.93, r * 1.15);
    this.oval(head, 0x100e0d, d * (x + 0.32 * r), y, z + 0.22 * r, r * 0.51, 0.69 * r, r * 0.77);
    this.oval(head, 0xfff9e6, d * (x + r * 0.77), y + r * 0.26, z + r * 0.43, r * 0.115, r * 0.15, r * 0.148, 6);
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

function roeDeer(s) {
  const coat = 0x996543, tawny = 0xad7754, dusky = 0x735039;
  const neck = s.joint('neck', 0, 57, 25);
  const head = s.joint('head', 0, 102, 43, neck);
  const rack = s.joint('rack', 0, 109, 43, head);
  // Tucked waist, barrel chest, white rump patch and a darker saddle.
  s.loft(false, 0, (i, t) => i <= 1 && t > -0.75 ? ivory : t < -0.86 ? 0xead0a6 : t > 0.75 ? dusky : coat, [
    [-45, 63, 0, 0], [-43, 62, 7.6, 12], [-39, 62, 12.5, 16], [-31, 62, 15, 18],
    [-21, 64, 13.3, 15], [-10, 62, 14.8, 17], [5, 60, 16, 20], [19, 61, 15, 21],
    [28, 63, 13, 19], [34, 64, 10.1, 14], [39, 63, 6, 9], [41, 64, 0, 0],
  ], 20);
  s.loft(true, neck, (i, t) => t > 0.75 && i >= 4 ? 0xe9c69a : t < -0.8 ? dusky : coat, [
    [54, 25, 10, 13, 0, neck, 0.08], [64, 27, 12, 14, 0, neck, 0.32], [72, 29, 11, 14, 0, neck, 0.71],
    [80, 31, 9.6, 12], [89, 36, 8, 9.3], [97, 40, 7, 8.6], [104, 43, 6, 7, 0, head, 0.5], [108, 44, 0, 0, 0, head],
  ], 16);
  s.loft(false, head, (i, t) => t < -0.64 ? ivory : i > 5 && t > 0.54 ? dusky : tawny, [
    [33, 102, 0, 0], [35, 102, 6, 7.3], [41, 102, 8.2, 9.7], [47, 101, 8, 9.4],
    [51, 99.3, 7.4, 8.6], [55, 97.4, 6.1, 7.3], [59, 95.1, 4.65, 5.7], [63, 94, 4.1, 4.6], [65, 94, 0, 0],
  ], 18);
  s.oval(head, black, 0, 94.5, 63.5, 4.52, 3.5, 2.98, 12);
  for (const d of sides) {
    s.oval(head, ivory, d * 6.76, 100.3, 51.3, 1.54, 2.61, 3.1);
    s.eye(head, d, 7.85, 100.6, 51.6, 1.65);
    s.oval(head, 0x281e17, d * 3.68, 92.4, 60.8, 0.58, 0.32, 3.03);
    const ear = s.joint('ear' + d, 5 * d, 106, 40, head);
    s.loft(true, ear, (i, t) => t > 0.6 && i > 1 && i < 5 ? 0xd9b690 : i > 3 ? brown : dusky, [
      [104, 40, 2, 2, d * 5], [108, 40, 3, 2.2, d * 7], [112, 39, 4.8, 2.8, d * 10],
      [116, 37, 4.7, 2.3, d * 13.6], [120, 35, 2.7, 1.2, d * 17], [122, 34, 0, 0, d * 19],
    ]);
    // Small three-point antlers. Only some adult animals carry them.
    const tine = (rows) => s.loft(true, rack, (i) => i === rows.length - 1 ? ivory : 0x765239,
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
  const fur = 0x947963, flank = 0xb99d81, back = 0x79614f;
  const head = s.joint('head', 0, 17, 10);
  s.loft(false, 0, (i, t) => t < -0.65 ? ivory : t > 0.64 ? back : fur, [
    [-19, 12, 0, 0], [-17, 12, 6, 6.8], [-12, 13, 9.4, 10], [-6, 13.8, 10, 10.73],
    [2, 13, 8.75, 9.24], [8, 13.8, 7.43, 9.08], [12, 15, 6, 7.37, 0, head, 0.4], [16, 17, 0, 0, 0, head],
  ], 16);
  s.oval(0, ivory, 0, 12, -18.9, 3.96, 4.58, 3.8, 12);
  s.loft(false, head, (i, t) => t < -0.46 ? 0xe7d5bb : i > 4 ? flank : fur, [
    [7, 18, 0, 0], [10, 19, 5, 6], [14, 19.5, 6.48, 7.41], [18, 18.7, 6.76, 6.95],
    [21, 18, 5.75, 5.55], [25, 16.8, 3.6, 3.52], [27, 16.5, 0, 0],
  ], 16);
  for (const d of sides) {
    const ear = s.joint('ear' + d, d * 3, 24, 12, head);
    s.loft(true, ear, (i, t) => i >= 5 ? brown : t > 0.65 ? 0xc3897f : t > 0.1 ? flank : back, [
      [22, 12, 1.2, 0.94, d * 2], [26, 12, 1.78, 1.05, d * 3], [30, 11, 2.41, 1.27, d * 4],
      [33, 10, 2.52, 1.1, d * 4.9], [35, 9.7, 1.85, 0.76, d * 5.5], [36.5, 10, 0.95, 0.5, d * 5.8], [36.9, 10.5, 0, 0, d * 5.9],
    ]);
    s.oval(head, 0xd3b99a, d * 5.31, 20.48, 20.7, 1.12, 2.26, 2.02);
    s.eye(head, d, 5.97, 20.16, 20.82, 1.37);
    s.oval(head, 0xe6d4ba, 1.75 * d, 15.58, 24.79, 2.28, 2.05, 2.04);
    for (let i = 0; i < 4; i++) s.loft(false, head, 0xd3c5ac, [
      [24, 15.1 + i * 0.55, 0, 0, 10 * d], [25, 15.45 + i * 0.31, 0.048, 0.048, 6 * d], [25.9, 15.8, 0.055, 0.055, 3 * d],
    ], 4);
    const thigh = s.joint('hind' + d, d * 6, 13, -10);
    s.oval(thigh, fur, d * 6.26, 10.6, -9.72, 4.45, 8.92, 7.79, 12);
    s.oval(thigh, flank, d * 6.91, 2.14, -5.4, 2.42, 2.26, 7.31);
    const arm = s.joint('fore' + d, d * 4, 12, 8);
    s.loft(true, arm, flank, [[1.45, 10.5, 1.73, 1.55, d * 4], [7, 9, 1.98, 2.67, d * 4], [14, 9, 2.72, 3.56, d * 4]]);
    s.oval(arm, 0xd5b899, d * 4, 1.54, 12.2, 1.93, 1.56, 4.39);
  }
  s.oval(head, 0x684941, 0, 16.82, 26.55, 1.25, 0.85, 0.64);
}


function pheasant(s) {
  const copper = 0xb6612c, teal = 0x135147, gold = 0xd69b4c, slate = 0x3e3027;
  const neck = s.joint('neck', 0, 27, 12);
  const head = s.joint('head', 0, 44, 18, neck);
  const tail = s.joint('tail', 0, 26, -16);
  s.loft(false, 0, (i, t) => t > 0.6 ? 0x814829 : t < -0.75 ? 0x4b2b21 : copper, [
    [-25, 27, 0, 0], [-20, 26, 4.65, 5.2], [-13, 25.3, 7.44, 8.29], [-4, 24.9, 9.18, 10.02],
    [5, 25, 9.08, 10.58], [12, 26.4, 7.45, 10], [17, 28, 5.1, 7.04], [19, 30, 0, 0],
  ], 16);
  s.loft(true, neck, (i) => [copper, copper, 0x833e20, 0x172b32, ivory, ivory, teal, teal, teal][i], [
    [24, 11, 6, 6, 0, neck, 0.13], [30, 12, 7.15, 7.41, 0, neck, 0.48], [34, 13, 5.8, 6.46],
    [36, 14, 5.19, 5.41], [36.45, 14.35, 5.15, 5.37], [38, 15, 4.98, 5.21],
    [38.32, 15.2, 4.87, 5.19], [43, 17.45, 4.22, 4.87, 0, head, 0.5], [46, 18, 0, 0, 0, head],
  ], 16);
  s.oval(head, teal, 0, 44.68, 18.3, 4.96, 5.55, 6.21, 14);
  s.loft(false, head, 0xddb97b, [[22, 44, 2.45, 1.94], [25.1, 43.9, 2.02, 1.57], [28.74, 43.11, 0.64, 0.73], [29.6, 42.6, 0, 0]], 8);
  for (const d of sides) {
    s.oval(head, 0xd02918, d * 4.26, 44.58, 19.33, 1.41, 3.73, 4.29, 12);
    s.oval(head, gold, d * 5.56, 45.31, 20.48, 0.52, 1.13, 1.14);
    s.eye(head, d, 5.96, 45.31, 20.48, 0.62);
    s.loft(true, head, 0x102e28, [[47, 17, 1.19, 2, d * 2.5], [49, 14, 1.31, 2, d * 3.54], [51, 10, 0, 0, d * 4.62]], 7);
    // Warm buff edging along the folded flight feathers.
    s.loft(false, 0, (j, t) => t > 0.66 ? 0x909481 : j % 2 ? 0x975e39 : 0x75472f, [
      [-24, 24, 0, 0, d * 3.55], [-16, 25, 2.74, 3.47, d * 5.9], [-10, 25.8, 3, 5.62, d * 7.03],
      [-5, 26.7, 3.11, 6.74, d * 7.63], [1, 27, 3.08, 6.34, d * 7.68], [7, 27, 2.5, 4.7, d * 7.08], [10, 26, 0, 0, d * 6.15],
    ]);
    for (let i = 0; i < 7; i++) {
      const z = i * 2.64 - 14, x = (10.84 - 0.014 * (z + 2) ** 2) * d;
      s.loft(false, 0, (j) => j === 1 ? 0xecbe79 : slate, [[z - 1, 23.5, 0, 0, x * 0.92], [z, 25, 0.31, 1.5, x], [z + 1.3, 27.1, 0.35, 1.9, x], [z + 2.6, 30, 0, 0, x * 0.91]], 6);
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

// A repeatable, mipmapped layer of short strokes. UVs stay on the rest skin
// when a limb bends. Broad markings are interpolated vertex colours.
export function coatTexture() {
  const side = 256, data = new Uint8Array(side * side * 4);
  let seed = 127;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  data.fill(255);
  for (let i = 0; i < 24000; i++) {
    const x = Math.floor(rnd() * side), y = Math.floor(rnd() * side);
    const shade = 127 + 124 * rnd(), slope = rnd() * 0.6 - 0.3;
    for (let j = 0; j < 6; j++) {
      const p = ((y + j) % side * side + (x + side + Math.round(j * slope)) % side) * 4;
      data[p] = data[p + 1] = data[p + 2] = shade;
    }
  }
  const map = new THREE.DataTexture(data, side, side);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function anatomy(kind) {
  const skin = new Skin();
  skin.joint('body', 0, 0, 0);
  ({ deer: roeDeer, rabbit, pheasant })[kind](skin);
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
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), { deer: 158, rabbit: 47, pheasant: 81 }[kind]);
      mesh.castShadow = mesh.receiveShadow = true;
      return { mesh, rig };
    },
  };
}
