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
  // Pale halos around the larger rosettes, with finer salt-and-pepper
  // speckling over the shoulders and flanks. Keep the muzzle lighter.
  g.fillStyle = '#e1e2e3';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4600; i++) {
    const x = random() * 512;
    const y = random() * 512;
    const r = (0.65 + Math.pow(random(), 3) * 8.6) * (x > 405 ? 0.55 : 1);
    const spot = g.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, 'rgba(28,33,38,0.63)');
    spot.addColorStop(0.52, 'rgba(46,51,55,0.57)');
    spot.addColorStop(0.76, 'rgba(255,255,255,0.55)');
    spot.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = spot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 29000; i++) {
    g.fillStyle = i % 2 ? 'rgba(30,34,41,0.21)' : 'rgba(255,255,255,0.48)';
    g.fillRect(random() * 512, random() * 512, random() * 2.9 + 0.7, 0.92);
  }
  g.fillStyle = 'white';
  g.fillRect(0, 0, 512, 18);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const [BODY, NECK, HEAD, HIPS, TAIL, LEFT, RIGHT, EYES] = [0, 1, 2, 3, 4, 5, 6, 7];
const parentOf = (bone) => bone === HEAD ? NECK : bone === TAIL ? HIPS : bone === EYES ? HEAD : BODY;
const pivots = [[0, 0, 0], [0, 0.21, 0.28], [0, 0.215, 0.56], [0, 0.19, -0.21],
  [0, 0.1, -0.61], [-0.16, 0.095, 0.27], [0.16, 0.095, 0.27], [0, 0.229, 0.73]];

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
        joints.push(bone, parentOf(bone), 0, 0);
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
    [0.03, 0.206, 0.246, 0.226, BODY], [0.19, 0.195, 0.239, 0.214, NECK, 0.06],
    [0.32, 0.176, 0.206, 0.193, NECK, 0.38], [0.41, 0.162, 0.177, 0.173, NECK, 0.72],
    [0.48, 0.16, 0.157, 0.152, NECK, 0.92], [0.54, 0.172, 0.144, 0.145, HEAD, 0.31],
    [0.59, 0.194, 0.146, 0.148, HEAD, 0.8], [0.635, 0.2, 0.146, 0.146, HEAD],
    [0.68, 0.197, 0.139, 0.134, HEAD], [0.716, 0.186, 0.114, 0.11, HEAD],
    [0.743, 0.174, 0.094, 0.082, HEAD], [0.774, 0.159, 0.076, 0.059, HEAD],
    [0.808, 0.157, 0.013, 0.016, HEAD],
  ], 28);
  function oval(x, y, z, w, h, d, rgb, bone = HEAD) {
    const rings = [];
    for (let j = 0; j <= 7; j++) {
      const a = PI * j / 7;
      rings.push([z - d * cos(a), y, w * sin(a), h * sin(a), bone, 1, x]);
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
    // Webbing between the finger ridges and short curved claws.
    for (let j = -2; j <= 2; j++) {
      const dx = side * j * 0.018, tip = -0.07 + 0.013 * j * j;
      loft([[tip, 0.019, 0.002, 0.003, arm, 1, side * 0.354 + dx],
        [tip + 0.018, 0.029, 0.012, 0.011, arm, 1, side * 0.343 + dx],
        [0.014, 0.036, 0.013, 0.013, arm, 1, side * 0.316 + dx],
        [0.087, 0.058, 0.008, 0.011, arm, 1, side * 0.286 + dx * 0.71]], 7, slate);
      loft([[-0.933 + j * j * 0.006, 0.035, 0, 0, TAIL, 1, side * 0.159 + dx * 1.5],
        [-0.89, 0.052, 0.019, 0.009, TAIL, 1, side * 0.119 + dx * 1.36],
        [-0.78, 0.072, 0.009, 0.008, TAIL, 1, side * 0.084 + dx]], 7, slate);
    }
    oval(side * 0.084, 0.227, 0.726, 0.021, 0.025, 0.027, [0.38, 0.37, 0.34]);
    oval(side * 0.092, 0.229, 0.734, 0.017, 0.018, 0.021, dark, EYES);
    oval(side * 0.099, 0.235, 0.751, 0.003, 0.003, 0.003, [2, 2, 2], EYES);
    oval(side * 0.033, 0.16, 0.771, 0.054, 0.043, 0.048, [1.25, 1.17, 1.03]);
    oval(side * 0.012, 0.192, 0.816, 0.006, 0.011, 0.006, dark);
    for (let j = 0; j < 9; j++) {
      const y = 0.138 + j * 0.004, x = 0.041 + (j % 3) * 0.01;
      oval(side * x, y, 0.813 - (j % 3) * 0.003, 0.0026, 0.0026, 0.003, slate);
      loft([[0.804, y, 0.0014, 0.0014, HEAD, 1, side * x],
        [0.834, y, 0.0011, 0.0011, HEAD, 1, side * 0.086],
        [0.853 + j * 0.002, 0.119 + j * 0.009, 0.0008, 0.0008, HEAD, 1, side * 0.128],
        [0.86 + j * 0.004, 0.096 + j * 0.014, 0.0001, 0.0001, HEAD, 1, side * (0.168 + (j % 3) * 0.012)]], 5, [1.82, 1.71, 1.5]);
    }
  }
  oval(0, 0.19, 0.798, 0.032, 0.022, 0.019, [0.097, 0.084, 0.076]);
  oval(0, 0.127, 0.791, 0.046, 0.005, 0.017, dark);
  oval(0, 0.116, 0.765, 0.058, 0.015, 0.04, [1.16, 1.13, 1.08]);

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
    const parent = parentOf(j);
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
  const blink = Math.max(0, cos(t * 0.95 + 0.68 * sin(t * 0.46))) ** 260;
  bones[EYES].scale.y = 1 - 0.95 * blink;
  bones[BODY].scale.y = 1 + breathe + crawl * 0.084 * cos(stroke);
  bones[HIPS].rotation.set(wave * 0.2 + crawl * 0.12 * sin(stroke), swim * 0.37 * sin(stroke), 0);
  bones[TAIL].rotation.set(wave * (0.53 + 0.4 * sin(t * 4)) - 0.22 * swim, swim * 0.44 * sin(stroke - 1), wave * 0.32 * cos(t * 4));
  bones[LEFT].rotation.y = crawl * 0.35 * cos(stroke) + swim * (0.12 + 0.26 * cos(stroke));
  bones[RIGHT].rotation.y = -bones[LEFT].rotation.y;
  const lift = lerp(-0.1 + alert * 0.73 + crawl * 0.13 * cos(stroke), 0.47, wet);
  const look = (sin(0.73 * t) * 0.49 + 0.26 * cos(0.37 * t)) * (1 - wet) * (s.moving ? 0.21 : 1);
  bones[NECK].rotation.set(-lift + breathe, look * 0.48, 0);
  bones[HEAD].rotation.set(lift * 0.45 + 0.085 * sin(1.13 * t), look * 0.68, 0.105 * cos(0.68 * t));
  const front = height(x + 0.58 * sin(yaw), z + 0.58 * cos(yaw));
  const slope = Math.atan((ground - front) / 0.58);
  const drop = (x * x + z * z) / (2 * 6371000);
  const surface = level - scale * (0.361 + 0.8 * s.dive) + sin(time * 2.43 + i) * 0.022;
  mesh.position.set(x, Math.max(ground - 0.012 * scale, surface) - drop, z);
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
        const wake = pose(mesh, i, seal, time, level, ctx.terrain.meshHeightAt ?? height);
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
