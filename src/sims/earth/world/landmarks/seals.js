/** Harbour seals. One shared loft and coat map, one small skeleton per animal. */
import * as THREE from 'three/webgpu';
import { BANK, createColony } from '../../model/seals.js';

const { sin, cos, PI } = Math;
const { smoothstep, lerp } = THREE.MathUtils;
const coats = [0x939fa5, 0x72818c, 0x766f64, 0x9ca5a6, 0x797470, 0x88969c, 0x626f77];
const sizes = [1, 0.88, 1.07, 0.97, 0.79, 0.65, 0.72];

/** Mottling in cylindrical coordinates. Leave a white margin for the face. */
function pelage() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  g.fillStyle = 'white';
  g.fillRect(0, 0, 512, 512);
  let seed = 193;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 5400; i++) {
    const x = random() * 512;
    const y = random() * 512;
    const r = 0.6 + Math.pow(random(), 4) * 6;
    const spot = g.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, 'rgba(24,28,30,0.82)');
    spot.addColorStop(0.52, 'rgba(42,44,48,0.54)');
    spot.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = spot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.fillStyle = 'white';
  g.fillRect(0, 0, 512, 18);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const [BODY, NECK, HEAD, HIPS, TAIL, LEFT, RIGHT] = [0, 1, 2, 3, 4, 5, 6];
const pivots = [[0, 0, 0], [0, 0.21, 0.28], [0, 0.215, 0.56], [0, 0.19, -0.21],
  [0, 0.1, -0.61], [-0.16, 0.095, 0.27], [0.16, 0.095, 0.27]];

/** Rings along +Z from the hind flippers to the nose. Each section gives
 * z, centre height, half-width, half-height, bone, optional weight and x. */
function anatomy() {
  const positions = [], uv = [], colors = [], joints = [], weights = [], indices = [];
  function loft(sections, steps, shade = null) {
    for (const [j, [z, y, w, h, bone, weight = 1, x = 0]] of sections.entries()) {
      const first = positions.length / 3;
      for (let k = 0; k <= steps; k++) {
        const a = (k / steps - 0.5) * 2 * PI;
        const light = lerp(1.35, 0.64, smoothstep(cos(a), -0.68, 0.83));
        const py = y + h * cos(a);
        positions.push(x + w * sin(a), Math.max(-0.02, py), z);
        colors.push(...(shade ?? [light, light, light]));
        if (shade) uv.push(0.5, 0.012);
        else uv.push((z + 0.8) * 0.6, 0.05 + k / steps * 0.94);
        joints.push(bone, bone === HEAD ? NECK : BODY, 0, 0);
        weights.push(weight, 1 - weight, 0, 0);
        if (j && k < steps) {
          const b = first + k;
          const p = b - steps - 1;
          indices.push(p, b, p + 1, p + 1, b, b + 1);
        }
      }
    }
  }
  loft([
    [-0.74, 0.076, 0.002, 0.002, HIPS], [-0.69, 0.08, 0.067, 0.057, HIPS],
    [-0.59, 0.088, 0.103, 0.087, HIPS], [-0.45, 0.131, 0.151, 0.137, HIPS, 0.92],
    [-0.31, 0.163, 0.192, 0.177, HIPS, 0.69], [-0.14, 0.196, 0.23, 0.213, HIPS, 0.24],
    [0.03, 0.206, 0.246, 0.226, BODY], [0.19, 0.201, 0.238, 0.216, NECK, 0.06],
    [0.32, 0.189, 0.202, 0.193, NECK, 0.38], [0.43, 0.185, 0.16, 0.161, NECK, 0.81],
    [0.51, 0.191, 0.133, 0.132, NECK], [0.56, 0.197, 0.128, 0.129, HEAD, 0.5],
    [0.62, 0.2, 0.134, 0.133, HEAD], [0.68, 0.193, 0.126, 0.123, HEAD],
    [0.73, 0.176, 0.103, 0.096, HEAD], [0.77, 0.16, 0.078, 0.065, HEAD],
    [0.808, 0.16, 0.008, 0.008, HEAD],
  ], 28);
  function oval(x, y, z, w, h, d, rgb) {
    const rings = [];
    for (let j = 0; j <= 7; j++) {
      const a = PI * j / 7;
      rings.push([z - d * cos(a), y, w * sin(a), h * sin(a), HEAD, 1, x]);
    }
    loft(rings, 12, rgb);
  }
  const dark = [0.009, 0.011, 0.014];
  const slate = [0.43, 0.45, 0.48];
  for (const side of [-1, 1]) {
    loft([[-0.94, 0.037, 0.005, 0.004, TAIL, 1, side * 0.161],
      [-0.89, 0.044, 0.075, 0.019, TAIL, 1, side * 0.119],
      [-0.79, 0.054, 0.067, 0.028, TAIL, 1, side * 0.084],
      [-0.69, 0.075, 0.053, 0.042, TAIL, 1, side * 0.049],
      [-0.618, 0.084, 0.026, 0.032, TAIL, 1, side * 0.036]], 12, slate);
    const arm = side === -1 ? LEFT : RIGHT;
    loft([[-0.055, 0.024, 0.007, 0.005, arm, 1, side * 0.35],
      [-0.004, 0.027, 0.054, 0.021, arm, 1, side * 0.317],
      [0.114, 0.041, 0.049, 0.034, arm, 1, side * 0.282],
      [0.228, 0.091, 0.065, 0.052, arm, 1, side * 0.219],
      [0.302, 0.12, 0.044, 0.042, arm, 1, side * 0.15]], 14, [0.6, 0.63, 0.65]);
    oval(side * 0.087, 0.224, 0.735, 0.019, 0.02, 0.018, dark);
    oval(side * 0.09, 0.231, 0.75, 0.004, 0.004, 0.004, [2, 2, 2]);
    oval(side * 0.033, 0.16, 0.773, 0.049, 0.041, 0.042, [1.32, 1.31, 1.23]);
    oval(side * 0.012, 0.19, 0.811, 0.007, 0.012, 0.006, dark);
    for (let j = 0; j < 5; j++) {
      loft([[0.789, 0.15, 0.0016, 0.0016, HEAD, 1, side * 0.042],
        [0.824, 0.15 + j * 0.007, 0.001, 0.001, HEAD, 1, side * 0.09],
        [0.826 + j * 0.008, 0.11 + j * 0.018, 0.0002, 0.0002, HEAD, 1, side * 0.154]], 4, [1.8, 1.8, 1.7]);
    }
  }
  oval(0, 0.19, 0.797, 0.029, 0.019, 0.015, [0.085, 0.074, 0.069]);
  oval(0, 0.128, 0.787, 0.044, 0.005, 0.013, slate);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function animal(geometry, map, i) {
  const material = new THREE.MeshStandardNodeMaterial({ map, vertexColors: true });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'Harbour seal ' + (i + 1);
  const bones = pivots.map(() => new THREE.Bone());
  for (const [j, pivot] of pivots.entries()) {
    const parent = j === HEAD ? NECK : j === TAIL ? HIPS : BODY;
    bones[j].position.fromArray(pivot).sub(new THREE.Vector3(...pivots[parent]));
    if (j) bones[parent].add(bones[j]);
  }
  mesh.add(bones[BODY]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.25);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.scale.setScalar(sizes[i]);
  return mesh;
}

function pose(mesh, i, s, time, level, height) {
  const { x, z, yaw } = s;
  const scale = sizes[i];
  const ground = height(x, z);
  const wet = smoothstep(level - ground, 0, 0.32 * scale);
  const swim = wet * (1 - s.dive);
  const t = time + i * 7.79;
  const stroke = 5 * time + i;
  const crawl = s.moving ? 1 - wet : 0;
  const breathe = sin(1.63 * t) * 0.014;
  const alert = smoothstep(sin(t * 0.39 + 0.8), 0.1, 0.86);
  const wave = smoothstep(cos(t * 0.29 - 1.1), 0.76, 0.98) * (1 - wet);
  const bones = mesh.skeleton.bones;
  bones[BODY].scale.y = 1 + breathe + crawl * 0.084 * cos(stroke);
  bones[HIPS].rotation.set(wave * 0.2 + crawl * 0.12 * sin(stroke), swim * 0.37 * sin(stroke), 0);
  bones[TAIL].rotation.set(wave * (0.53 + 0.4 * sin(t * 4)) - 0.22 * swim, swim * 0.44 * sin(stroke - 1), wave * 0.32 * cos(t * 4));
  bones[LEFT].rotation.y = crawl * 0.35 * cos(stroke) + swim * (0.12 + 0.26 * cos(stroke));
  bones[RIGHT].rotation.y = -bones[LEFT].rotation.y;
  const lift = lerp(0.06 + alert * 0.52 + crawl * 0.13 * cos(stroke), 0.47, wet);
  const look = (sin(0.73 * t) * 0.49 + 0.26 * cos(0.37 * t)) * (1 - wet) * (s.moving ? 0.21 : 1);
  bones[NECK].rotation.set(-lift + breathe, look * 0.48, 0);
  bones[HEAD].rotation.set(lift * 0.45 + 0.085 * sin(1.13 * t), look * 0.68, 0.105 * cos(0.68 * t));
  const front = height(x + 0.58 * sin(yaw), z + 0.58 * cos(yaw));
  const slope = Math.atan((ground - front) / 0.58);
  const drop = (x * x + z * z) / (2 * 6371000);
  const surface = level - scale * (0.361 + 0.8 * s.dive) + sin(time * 2.43 + i) * 0.022;
  mesh.position.set(x, Math.max(ground, surface) - drop, z);
  mesh.rotation.set(lerp(slope, -0.07 + 0.35 * s.dive, wet), yaw, swim * 0.075 * cos(stroke), 'YXZ');
  mesh.material.color.setHex(coats[i]).multiplyScalar(1 - wet * 0.48);
  mesh.material.roughness = 0.78 - wet * 0.52;
  return swim;
}

export function createSeals(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const height = ctx.terrain.heightAt;
  let colony, geometry, map, last;
  return {
    group,
    update({ eye, time, date }) {
      const { swimmers, swimmerCount } = ctx.env;
      swimmerCount.value = 0;
      if (Math.hypot(eye.x - BANK.x, eye.y, eye.z - BANK.z) > 500) {
        group.visible = false;
        colony = null;
        return;
      }
      const level = ctx.env.seaLevel.value;
      // Wait until both the channel and bank have arrived in the terrain tiles.
      if (!colony) {
        if (height(149, BANK.z) > -1 || height(201, BANK.z) < 0.12) return;
        colony = createColony(height);
        last = time;
      }
      colony.update(Math.min(0.1, time - last), time, date.getUTCMonth(), level);
      last = time;
      group.visible = true;
      for (const [i, seal] of colony.seals.entries()) {
        if (seal.phase === 'away') {
          if (group.children[i]) group.children[i].visible = false;
          continue;
        }
        while (group.children.length <= i) group.add(animal(geometry ??= anatomy(), map ??= pelage(), group.children.length));
        const mesh = group.children[i];
        mesh.visible = true;
        const wake = pose(mesh, i, seal, time, level, height);
        if (seal.moving && wake > 0.02) {
          const { x, z, yaw } = seal;
          swimmers.array[swimmerCount.value++].set(x, z, sin(yaw) * wake, cos(yaw) * wake);
        }
      }
    },
    dispose() {
      group.removeFromParent();
      for (const mesh of group.children) {
        mesh.material.dispose();
        mesh.skeleton.dispose();
      }
      geometry?.dispose();
      map?.dispose();
    },
  };
}
