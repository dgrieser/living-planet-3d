import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { instruments } from './instruments.js';
import { mirrors } from './mirrors.js';
import { windshield } from './windshield.js';

/** Left-hand drive Scénic III. Local metres relative to the driver's eye,
 * with the centre line 36 cm to the right. Only the interior is drawn. */
export function createCabin(ctx, car) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 1, 0.035, 5);
  const panel = instruments(ctx, car);
  const rear = mirrors(ctx, car);
  const glass = windshield(scene, ctx.env);
  const ambient = new THREE.HemisphereLight(0xe4efff, 0xb0a899, 2.4);
  const sun = new THREE.DirectionalLight(0xffedd5, 1.7);
  scene.add(ambient, sun);
  const trim = (color, shine = 0x12141a, gloss = 21) => new THREE.MeshPhongMaterial({ color, specular: shine, shininess: gloss });
  // Subtle, mip-filtered grain on the soft-touch surfaces.
  const pixels = new Uint8Array(128 * 128);
  let seed = 193;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const grain = new THREE.DataTexture(pixels, 128, 128, THREE.RedFormat);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.repeat.set(3, 3);
  grain.generateMipmaps = true;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.needsUpdate = true;
  const shell = trim(0x393d43);
  const rubber = trim(0x191b21, 0x08090a);
  const black = trim(0x080a10, 0x010101);
  const leather = trim(0x25272d, 0x121315, 13);
  const cloth = trim(0x454954, 0x030405);
  for (const mat of [shell, leather, cloth]) {
    mat.bumpMap = grain;
    mat.bumpScale = mat === cloth ? 0.18 : 0.09;
  }
  const liner = trim(0x96948f, 0x070709);
  const silver = trim(0x858991, 0x838388, 46);
  const chrome = trim(0xd9dfe4, 0xbfbfbf, 65);
  const red = trim(0xab302a);
  const screen = new THREE.MeshBasicMaterial({ map: panel.texture });
  const reflection = new THREE.MeshBasicMaterial({ map: rear.texture });
  const dash = new THREE.Group();
  scene.add(dash);
  const wheel = new THREE.Group();
  scene.add(wheel);
  let group = dash;
  function part(geometry, material, x, y, z, rx = 0, ry = 0, rz = 0) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz, 'YXZ');
    group.add(mesh);
    return mesh;
  }
  function box(mat, x, y, z, w, h, d, r = 0.006, ...rot) {
    return part(r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), mat, x, y, z, ...rot);
  }
  function oval(mat, x, y, z, w, h, d) {
    const o = part(new THREE.SphereGeometry(1, 30, 18), mat, x, y, z);
    o.scale.set(w, h, d);
    return o;
  }
  function rod(mat, a, b, radius) {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const length = from.distanceTo(to);
    const m = part(new THREE.CylinderGeometry(radius, radius, length, 14), mat, ...from.lerp(to, 0.5).toArray());
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  }
  function mirror(x, y, z, w, h, angle, centre, span) {
    box(rubber, x, y, z, w, h, 0.045, 0.018, 0, angle);
    const width = w - 0.024;
    const height = h - 0.021;
    const geo = new THREE.PlaneGeometry(width, height);
    // PlaneGeometry vertices run top left to bottom right. Three's node
    // renderer samples render targets in screen coordinates (top row 0,
    // including the WebGL fallback). Reverse only the horizontal crop.
    const left = centre + span / 2;
    const right = centre - span / 2;
    const rows = span * rear.texture.image.width / rear.texture.image.height * height / width;
    const top = (1 - rows) / 2;
    const bottom = top + rows;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([left, top, right, top, left, bottom, right, bottom], 2));
    part(geo, reflection, x + Math.sin(angle) * 0.023, y, z + Math.cos(angle) * 0.023, 0, angle);
  }
  function vent(x, y, z, width) {
    box(silver, x, y, z, width, 0.086, 0.031, 0.014);
    box(black, x, y, z + 0.006, width - 0.008, 0.078, 0.027, 0.013);
    for (let i = -2; i <= 2; i++) box(shell, x, y + i * 0.013, z + 0.021, width - 0.023, 0.004, 0.01, 0.001);
    box(silver, x, y, z + 0.027, 0.033, 0.008, 0.008);
  }
  function knob(x, y, z, r) {
    part(new THREE.CylinderGeometry(r, r, 0.022, 27), silver, x, y, z, Math.PI / 2);
    part(new THREE.CylinderGeometry(r * 0.84, r * 0.84, 0.024, 27), rubber, x, y, z, Math.PI / 2);
    box(chrome, x, y + 0.62 * r, z + 0.013, 0.002, 0.004, 0.001);
  }

  // Swept fascia, instrument binnacle, radio and climate stack.
  box(black, 0.36, -0.65, -0.85, 1.65, 0.71, 0.48, 0.11);
  box(shell, 0.36, -0.466, -0.94, 1.69, 0.348, 0.767, 0.126);
  oval(shell, 0.36, -0.374, -0.951, 0.838, 0.099, 0.366);
  box(rubber, 0.36, -0.232, -0.989, 0.718, 0.135, 0.318, 0.056);
  box(black, 0.36, -0.237, -0.87, 0.655, 0.13, 0.106, 0.028);
  box(shell, 0.36, -0.163, -0.951, 0.753, 0.025, 0.352, 0.017, 0.018);
  part(new THREE.PlaneGeometry(0.564, 0.089), screen, 0.36, -0.234, -0.796, -0.19);
  for (const x of [-0.311, 1.031, 0.262, 0.458]) vent(x, -0.384, -0.552, 0.155);
  box(rubber, 0.36, -0.383, -0.534, 0.041, 0.077, 0.026);
  part(new THREE.CircleGeometry(0.011, 3), red, 0.36, -0.37, -0.52, Math.PI);
  box(rubber, 0.36, -0.551, -0.56, 0.369, 0.229, 0.098, 0.038, -0.14);
  for (const y of [-0.491, -0.59]) {
    const z = y > -0.5 ? -0.519 : -0.504;
    box(silver, 0.36, y, z, 0.302, 0.089, 0.036, 0.017);
    box(black, 0.36, y, z + 0.008, 0.289, 0.079, 0.028, 0.015);
    for (const dx of [-0.109, 0.109]) knob(0.36 + dx, y, z + 0.025, 0.025);
    for (let i = -3; i <= 3; i++) {
      box(shell, 0.36 + 0.022 * i, y - 0.016, z + 0.023, 0.02, 0.016, 0.006);
      box(liner, 0.36 + 0.022 * i, y - 0.016, z + 0.027, 0.006, 0.002, 0.001);
    }
    box(silver, 0.36, y + 0.011, z + 0.023, 0.154, 0.004, 0.002);
  }
  box(silver, 0.835, -0.481, -0.539, 0.55, 0.009, 0.022);
  box(leather, 0.36, -0.83, -0.479, 0.33, 0.34, 0.35, 0.054, -0.23);
  box(silver, 0.36, -0.677, -0.4, 0.203, 0.04, 0.209, 0.017, 0.19);
  box(black, 0.36, -0.665, -0.4, 0.18, 0.04, 0.191, 0.015, 0.19);
  rod(chrome, [0.35, -0.66, -0.43], [0.35, -0.565, -0.38], 0.012);
  oval(leather, 0.35, -0.56, -0.38, 0.038, 0.045, 0.043);
  oval(silver, 0.35, -0.537, -0.38, 0.035, 0.026, 0.04);
  box(leather, 0.36, -0.805, 0.18, 0.218, 0.38, 0.583, 0.043);

  // Column, stalks, steering wheel with thumb pads and chrome lozenge.
  oval(rubber, 0, -0.459, -0.538, 0.09, 0.084, 0.09);
  for (const side of [-1, 1]) {
    rod(rubber, [0, -0.43, -0.506], [side * 0.219, -0.394, -0.492], 0.012);
    rod(leather, [side * 0.168, -0.402, -0.495], [side * 0.221, -0.393, -0.492], 0.019);
  }
  group = wheel;
  part(new THREE.TorusGeometry(0.176, 0.018, 18, 86), leather, 0, 0, 0);
  part(new THREE.TorusGeometry(0.16, 0.001, 6, 86), shell, 0, 0, 0.008);
  for (const side of [-1, 1]) {
    box(leather, side * 0.122, 0.012, -0.005, 0.094, 0.053, 0.039, 0.018, 0, 0, side * 0.16);
    oval(leather, side * 0.158, 0.057, 0, 0.022, 0.045, 0.021);
    box(black, side * 0.115, 0.009, 0.012, 0.035, 0.042, 0.014);
    for (const y of [0, 0.016]) box(liner, side * 0.115, y, 0.019, 0.009, 0.002, 0.002);
    rod(silver, [0.021 * side, -0.161, 0], [0.054 * side, -0.045, 0.001], 0.011);
  }
  box(silver, 0, -0.156, 0, 0.058, 0.019, 0.015);
  oval(leather, 0, -0.004, 0, 0.104, 0.081, 0.034);
  const badge = new THREE.Shape();
  badge.moveTo(0, 0.026);
  for (const p of [[0.018, 0], [0, -0.026], [-0.018, 0], [0, 0.026]]) badge.lineTo(...p);
  const cut = new THREE.Path();
  cut.moveTo(0, 0.016);
  for (const p of [[-0.007, 0], [0, -0.016], [0.007, 0], [0, 0.016]]) cut.lineTo(...p);
  badge.holes.push(cut);
  part(new THREE.ExtrudeGeometry(badge, { depth: 0.003, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 2 }), chrome, 0, 0, 0.034);
  wheel.position.set(0, -0.423, -0.426);
  wheel.rotation.x = -0.354;
  group = dash;
  // Lower the scuttle so the road stays in view.
  for (const mesh of dash.children) mesh.position.y -= 0.058;
  box(shell, 0.36, -0.416, -1.269, 1.57, 0.166, 0.194, 0.043);
  box(rubber, 0.36, -0.332, -1.304, 1.534, 0.019, 0.059);
  for (const x of [-0.105, 0.825]) {
    box(rubber, x, -0.328, -1.214, 0.311, 0.012, 0.077);
    for (let i = 0; i < 17; i++) box(shell, x - 0.144 + i * 0.018, -0.32, -1.214, 0.006, 0.006, 0.065);
  }
  box(black, 0.36, -1.08, 0.38, 1.74, 0.16, 3.18);
  box(liner, 0.36, 0.377, 0.77, 1.63, 0.12, 2.85, 0.055);
  box(rubber, 0.36, 0.345, -0.544, 1.64, 0.064, 0.12, 0.03);
  rod(black, [0.252, 0.333, -0.591], [0.252, 0.19, -0.599], 0.015);
  mirror(0.252, 0.193, -0.593, 0.226, 0.071, -0.12, 0.5, 0.59);
  for (const side of [-1, 1]) {
    const x = 0.36 + side * 0.839;
    box(liner, x - side * 0.044, -0.017, -0.91, 0.072, 0.079, 1.281, 0.037, -0.709, side * 0.128);
    box(rubber, x - side * 0.025, -0.006, -0.923, 0.095, 0.073, 1.291, 0.034, -0.709, side * 0.128);
    box(liner, x, 0.039, -0.463, 0.043, 0.672, 0.046, 0.016, 0.086);
    box(shell, x - side * 0.081, -0.424, -0.947, 0.24, 0.239, 0.949, 0.059);
    box(rubber, x - side * 0.07, -0.291, -0.979, 0.151, 0.054, 0.885, 0.022);
    for (let i = -4; i <= 4; i++) {
      box(black, x - side * 0.082, -0.261, -0.875 + i * 0.014, 0.095 - 0.003 * i * i, 0.006, 0.008, 0.003);
    }
    box(liner, x, 0.311, 0.723, 0.156, 0.09, 2.44, 0.033);
    for (const z of [0.236, 1.267, 1.944]) box(shell, x, 0, z, 0.117, 0.682, z > 1.9 ? 0.285 : 0.112, 0.032);
    for (const z of [-0.243, 0.768]) {
      box(leather, x, -0.638, z, 0.166, 0.87, 1.01, 0.051);
      box(shell, x - side * 0.02, -0.265, z, 0.137, 0.126, 1.014, 0.032);
      box(silver, x - side * 0.092, -0.324, z, 0.009, 0.008, 0.93);
      box(rubber, x - side * 0.09, -0.399, z - 0.137, 0.023, 0.092, 0.208, 0.011);
      box(chrome, x - side * 0.105, -0.39, z - 0.14, 0.026, 0.023, 0.146, 0.01, -0.13);
      box(shell, x - side * 0.098, -0.541, z, 0.153, 0.085, 0.616, 0.04);
    }
    box(leather, x, -0.669, 1.675, 0.191, 0.971, 0.813, 0.047);
    rod(rubber, [x, -0.231, -0.608], [x + side * 0.16, -0.169, -0.815], 0.021);
    mirror(x + side * 0.16, -0.11, -0.785, 0.214, 0.137, -side * 0.49, 0.5 + side * 0.34, 0.296);
  }
  box(leather, 0.36, -0.567, 2.004, 1.747, 0.892, 0.142, 0.03);
  box(shell, 0.36, 0.266, 2.022, 1.742, 0.12, 0.138);
  function seat(x, z, w) {
    box(leather, x, -0.706, z - 0.188, w, 0.156, 0.58, 0.06);
    box(cloth, x, -0.639, z - 0.216, w * 0.71, 0.062, 0.46, 0.026);
    box(leather, x, -0.381, z, w, 0.63, 0.151, 0.058, 0.153);
    box(cloth, x, -0.37, z - 0.054, w * 0.72, 0.515, 0.086, 0.034, 0.153);
    for (const side of [-1, 1]) {
      box(leather, x + side * w * 0.395, -0.381, z - 0.08, 0.088, 0.571, 0.156, 0.044, 0.157);
      rod(silver, [x + side * 0.067, -0.09, z + 0.04], [x + side * 0.067, 0.01, z + 0.04], 0.007);
    }
    box(leather, x, 0.036, z + 0.036, 0.248, 0.17, 0.123, 0.052);
    box(cloth, x, 0.047, z - 0.005, 0.196, 0.117, 0.068, 0.032);
  }
  seat(0.72, 0.201, 0.516);
  for (const x of [-0.135, 0.36, 0.855]) seat(x, 1.155, 0.48);

  // One draw per finish, with the wheel remaining independently steerable.
  for (const root of [dash, wheel]) {
    const batches = new Map();
    for (const mesh of root.children) {
      mesh.updateMatrix();
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      geometry.applyMatrix4(mesh.matrix);
      if (!batches.has(mesh.material)) batches.set(mesh.material, []);
      batches.get(mesh.material).push(geometry);
    }
    root.clear();
    for (const [mat, geometries] of batches) root.add(new THREE.Mesh(mergeGeometries(geometries), mat));
  }
  const along = new THREE.Vector3(0, 1, 0);
  return {
    update(dt, yaw, pitch) {
      wheel.rotation.z = -car.steer * 14;
      camera.rotation.set(pitch, -yaw, 0, 'YXZ');
      panel.update(dt);
      rear.update(dt);
      glass.update(dt, car.speed);
    },
    render(renderer, worldCamera, under) {
      const day = 1 - ctx.env.night.value;
      ambient.intensity = 0.27 + day * 2.13;
      sun.position.copy(ctx.env.sunDir.value).applyAxisAngle(along, car.yaw);
      sun.intensity = day * 1.72;
      screen.color.setScalar(0.38 + 0.62 * day);
      camera.fov = worldCamera.fov;
      camera.aspect = worldCamera.aspect;
      const { view } = worldCamera;
      if (view?.enabled) camera.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
      else camera.clearViewOffset();
      rear.render(renderer);
      glass.bind(under);
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse((child) => {
        child.geometry?.dispose();
        child.material?.dispose();
      });
      grain.dispose();
      rear.dispose();
      panel.texture.dispose();
      glass.map.dispose();
    },
  };
}
