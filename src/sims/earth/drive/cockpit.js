import * as THREE from 'three/webgpu';
import { finishes, outline, parts } from './trim.js';
import { frontDoor, sideMirror } from './doors.js';
import { dashboard } from './dashboard.js';
import { steeringColumn, steeringWheel } from './wheel.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { instruments } from './instruments.js';
import { mirrors } from './mirrors.js';
import { windshield } from './windshield.js';

// Curved housing, rolled lip, dip lever and swivel on a short windscreen shoe.
function rearView(p, reflection, aspect) {
  const { black, rubber, piano, shell } = p;
  p.box(black, 282, 286, -643, 78, 71, 45, 16, -0.54);
  p.box(rubber, 282, 278, -627, 67, 55, 39, 14, -0.54);
  p.pipe(black, 10, [[282, 275, -630], [272, 242, -610], [260, 222, -602], [256, 204, -596]]);
  const m = p.at(257, 195, -575, 0.165, -0.215, -0.015);
  m.disc(rubber, 0, 3, -23, 17, 18);
  const corners = [[-114, 32], [0, 35], [114, 32], [111, -29], [43, -33], [-43, -33], [-111, -29]];
  const edge = (s) => corners.map(([x, y]) => [x * s, y * s]);
  m.plate(rubber, edge(0.9), 17, 1, 21, 8);
  m.plate(shell, edge(0.98), 14, 4, 7, 3);
  m.plate(black, corners, 14, 6, 6, 1.5);
  m.plate(piano, edge(0.97), 12, 7, 3);
  m.box(rubber, 0, -36, 0, 34, 9, 18, 4, -0.29);
  m.box(black, 0, -40, 4, 26, 4, 9, 1);
  // One shared panorama, reversed horizontally. Render target V starts at the top.
  const glass = new THREE.ShapeGeometry(outline(edge(0.935), 11));
  const { position, uv } = glass.attributes;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, 0.5 - position.getX(i) * 0.0025, 0.46 - position.getY(i) * aspect * 0.0025);
  }
  m.add(glass, reflection, 0, 0, 7.5);
  // Bottom edge of the rear window, with the three folded head restraints.
  m.plate(black, [[-104, -29], [104, -29], [97, -25], [0, -21], [-97, -25]], 2, 8, 1, 0);
  for (const x of [-59, 0, 59]) {
    const y = x ? -24 : -26;
    m.box(black, x, y, 8.5, 30, 14, 1, 0);
    m.plate(rubber, [[x - 16, y], [x - 14, y + 10], [x + 14, y + 10], [x + 16, y]], 5, 9, 1, 0);
  }
}

/** Left-hand drive Scénic III. Parts in millimetres relative to the driver's eye,
 * with the centre line 36 cm to the right. Only the interior is drawn. */
export function createCabin(ctx, car) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 1, 0.035, 5);
  const panel = instruments(ctx, car);
  const rear = mirrors(ctx, car);
  const glass = windshield(scene, ctx.env);
  const ambient = new THREE.HemisphereLight(0xfff9f0, 0x786960);
  const sun = new THREE.DirectionalLight(0xffedd5);
  const dome = new THREE.PointLight(0xffd5aa, 0, 1.87);
  dome.position.set(0.34, 0.22, 0.07);
  const displayLight = new THREE.PointLight(0x59ddff, 0.018, 0.46);
  displayLight.position.set(0.253, -0.285, -0.793);
  scene.add(ambient, sun, dome, displayLight);
  const materials = finishes();
  const screen = new THREE.MeshBasicMaterial({ map: panel.texture });
  const reflection = new THREE.MeshBasicMaterial({ map: rear.texture });
  const dash = new THREE.Group();
  scene.add(dash);
  const wheel = new THREE.Group();
  scene.add(wheel);
  dash.scale.setScalar(0.001);
  wheel.scale.setScalar(0.001);
  const p = parts(dash, materials);
  const { box, pipe, shell, rubber, black, leather, cloth, liner, silver, chrome } = p;
  dashboard(p.at(360, 0, 0), screen);
  steeringColumn(p);
  const rim = steeringWheel(parts(wheel, materials));
  wheel.position.set(0, -0.417, -0.392);
  wheel.rotation.x = -0.53;
  box(leather, 360, -933, -433, 290, 302, 368, 54, -0.23);
  box(leather, 360, -863, 180, 218, 380, 583, 43);
  box(shell, 360, -416, -1269, 1570, 166, 194, 43);
  box(rubber, 360, -332, -1304, 1534, 19, 59);
  for (const x of [-105, 825]) {
    box(rubber, x, -328, -1214, 311, 12, 77);
    for (let i = -8; i <= 8; i++) box(shell, x + i * 18, -320, -1214, 6, 6, 65);
  }
  box(black, 360, -1080, 380, 1740, 160, 3180);
  box(liner, 360, 377, 770, 1630, 120, 2850, 55);
  box(rubber, 360, 345, -544, 1640, 64, 120, 30);
  const aspect = rear.texture.image.width / rear.texture.image.height;
  rearView(p, reflection, aspect);

  for (const side of [-1, 1]) {
    const x = 360 + side * 839;
    box(liner, x - side * 44, -17, -910, 81, 88, 1281, 37, -0.709, side * 0.128);
    box(rubber, x - side * 25, -6, -923, 116, 82, 1291, 34, -0.709, side * 0.128);
    box(black, x, -69, -758, 40, 526, 45, 14, 0.28);
    box(shell, x - side * 32, -475, -986, 139, 304, 846, 50);
    box(shell, x - side * 70, -356, -1008, 173, 105, 664, 47);
    for (let i = -4; i <= 4; i++) {
      box(black, x - side * 77, -304, -926 + i * 12, 94 - 2 * i * i, 5, 6);
    }
    frontDoor(p.at(x, 0, -243, 0, -side * Math.PI / 2), side);
    box(liner, x, 311, 723, 156, 90, 2440, 33);
    for (const z of [236, 1267, 1944]) box(shell, x, 0, z, 117, 682, z > 1900 ? 285 : 112, 32);
    // Rear door and quarter panel.
    box(leather, x, -638, 768, 166, 870, 1010, 51);
    box(shell, x - side * 20, -265, 768, 137, 126, 1014, 32);
    box(silver, x - side * 92, -324, 768, 9, 8, 930);
    box(rubber, x - side * 90, -399, 631, 23, 92, 208, 11);
    box(chrome, x - side * 105, -390, 628, 26, 23, 146, 10, -0.13);
    box(shell, x - side * 98, -541, 768, 153, 85, 616, 40);
    box(leather, x, -669, 1675, 191, 971, 813, 47);
    pipe(rubber, 21, [[x, -249, -654], [x + side * 83, -218, -680], [x + side * 144, -166, -638]]);
    sideMirror(p.at(x + side * 141, -137, -604, 0, -side * 0.63), side, reflection, aspect);
  }
  box(leather, 360, -567, 2004, 1747, 892, 142, 30);
  box(shell, 360, 266, 2022, 1742, 120, 138);
  function seat(x, z, w) {
    box(leather, x, -706, z - 188, w, 156, 580, 60);
    box(cloth, x, -639, z - 216, w * 0.71, 62, 460, 26);
    box(leather, x, -381, z, w, 630, 151, 58, 0.153);
    box(cloth, x, -370, z - 54, w * 0.72, 515, 86, 34, 0.153);
    for (const side of [-1, 1]) {
      const bolster = x + side * w * 0.395;
      box(leather, bolster, -381, z - 80, 88, 571, 156, 44, 0.157);
      box(leather, bolster, -651, z - 218, 99, 99, 486, 47, -0.06);
      pipe(liner, 1.1, [[bolster, -625, z - 455], [bolster, -598, z - 429], [bolster, -600, z - 201]]);
      pipe(liner, 1.1, [[bolster, -584, z - 189], [bolster, -294, z - 147], [bolster, -123, z - 118], [bolster, -97, z - 84]]);
      pipe(silver, 7, [[x + side * 67, -90, z + 40], [x + side * 67, 10, z + 40]]);
    }
    box(leather, x, 36, z + 36, 248, 170, 123, 52);
    box(cloth, x, 47, z - 5, 196, 117, 68, 32);
  }
  seat(720, 201, 516);
  for (const x of [-135, 360, 855]) seat(x, 1155, 480);

  // One draw per finish, with the wheel remaining independently steerable.
  for (const root of [dash, wheel]) {
    const batches = new Map();
    root.updateMatrixWorld(true);
    const inverse = root.matrixWorld.clone().invert();
    root.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld));
      if (!batches.has(mesh.material)) batches.set(mesh.material, []);
      batches.get(mesh.material).push(geometry);
    });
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
      ambient.intensity = 1.14 + day * 2.21;
      dome.intensity = 1.19 - 1.03 * day;
      materials.light.value.setRGB(0.78 + day * 0.45, 0.57 + day * 0.69, 0.39 + day * 0.94);
      materials.labels.color.setScalar(0.57 + 0.43 * day);
      sun.position.copy(ctx.env.sunDir.value).applyAxisAngle(along, car.yaw);
      sun.intensity = day * 1.72;
      screen.color.setScalar(1.85 - 0.6 * day);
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
      materials.grain.dispose();
      materials.ink.dispose();
      rim.dispose();
      rear.dispose();
      panel.texture.dispose();
      glass.map.dispose();
    },
  };
}
