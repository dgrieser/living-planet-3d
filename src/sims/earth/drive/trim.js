import * as THREE from 'three/webgpu';
import { normalWorld, positionWorld, reflect, smoothstep, uniform } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Soft highlights from the windows and headlining in cabin space. The
// driver's eye stays at the origin, even looking sideways or behind.
export function finishes() {
  const light = uniform(new THREE.Color());
  const ray = reflect(positionWorld.normalize(), normalWorld);
  const height = ray.y.add(ray.x.mul(0.32)).sub(ray.z.mul(0.19));
  const band = (y, width) => smoothstep(0, width, height.sub(y).abs()).oneMinus();
  const windows = band(0.18, 0.37).mul(0.52).add(band(0.46, 0.052))
    .add(band(-0.15, 0.06).mul(0.23)).add(band(0.8, 0.18).mul(0.39))
    .add(smoothstep(0.79, 0.88, ray.x.abs()).mul(0.38));
  function finish(color, specular, shininess, polish = 0) {
    const mat = new THREE.MeshPhongNodeMaterial({ color, specular, shininess });
    if (polish) mat.emissiveNode = light.mul(windows).mul(polish);
    return mat;
  }
  const pixels = new Uint8Array(128 * 128 * 4);
  let seed = 193;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels.fill(148 + (seed >>> 26) * 1.58, i, i + 3);
    pixels[i + 3] = 255;
  }
  const grain = new THREE.DataTexture(pixels, 128, 128);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.generateMipmaps = true;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.needsUpdate = true;

  const shell = finish(0x494848, 0x404040, 18);
  const leather = finish(0x383635, 0x44413e, 22);
  const cloth = finish(0x414044, 0x0b0b0b, 10);
  const grille = finish(0xac9f92, 0x716963, 22);
  grille.map = grain;
  for (const mat of [shell, leather, cloth]) {
    mat.map = mat.bumpMap = grain;
    mat.bumpScale = mat === cloth ? 0.7 : 0.42;
  }
  // All printed switch legends share one small atlas, including stalks and EDC.
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  const ink = new THREE.CanvasTexture(canvas);
  ink.colorSpace = THREE.SRGBColorSpace;
  ink.anisotropy = 4;
  const labels = new THREE.MeshBasicMaterial({ map: ink, alphaTest: 0.26 });
  const slots = new Map();
  function legend(text, w, h, color) {
    const key = text + color;
    if (!slots.has(key)) {
      const i = slots.size;
      slots.set(key, i);
      g.fillStyle = color;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = 'bold 43px sans-serif';
      g.fillText(text, (i % 8) * 128 + 64, Math.floor(i / 8) * 64 + 34, 114);
    }
    const i = slots.get(key);
    return new THREE.PlaneGeometry(w, h).setAttribute('uv', atlasUV(i % 8, Math.floor(i / 8), 1, 1, 8, 8));
  }
  return {
    light, grain, shell, leather, cloth, grille, ink, labels, legend,
    liner: finish(0xb7afa4, 0x171616, 9),
    rubber: finish(0x2d2b2c, 0x282728, 19),
    black: finish(0x0c0b0c, 0x030303, 10),
    piano: finish(0x171617, 0x666464, 84, 0.043),
    silver: finish(0x898380, 0x999590, 40, 0.12),
    chrome: finish(0x423e3d, 0xeeeeee, 85, 0.95),
    red: new THREE.MeshBasicMaterial({ color: 0xff402b }),
  };
}

// Texture rectangle measured from top left in canvas pixels.
export function atlasUV(x, y, w, h, width, height) {
  const l = x / width;
  const r = (x + w) / width;
  const t = 1 - y / height;
  const b = 1 - (y + h) / height;
  return new THREE.Float32BufferAttribute([l, t, r, t, l, b, r, b], 2);
}

// A rounded outline through the supplied corners, in the local XY plane.
export function outline(points, radius) {
  const path = new THREE.Shape();
  const corners = points.map(([x, y]) => new THREE.Vector2(x, y));
  corners.forEach((v, i) => {
    const toward = (j) => {
      const other = corners[(i + j + corners.length) % corners.length];
      return v.clone().lerp(other, Math.min(0.5, radius / v.distanceTo(other)));
    };
    const a = toward(-1);
    const b = toward(1);
    if (!i) path.moveTo(a.x, a.y);
    else path.lineTo(a.x, a.y);
    path.quadraticCurveTo(v.x, v.y, b.x, b.y);
  });
  path.closePath();
  return path;
}

// Subassemblies use millimetres. Bake their local transforms into the
// static or steerable batch only once, when entering the driver's seat.
export function parts(root, materials) {
  function add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz, 'YXZ');
    root.add(mesh);
    return mesh;
  }
  function at(x, y, z, rx = 0, ry = 0, rz = 0) {
    const child = new THREE.Group();
    root.add(child);
    child.position.set(x, y, z);
    child.rotation.set(rx, ry, rz, 'YXZ');
    return parts(child, materials);
  }
  function box(mat, x, y, z, w, h, d, r = 2, ...rot) {
    return add(r ? new RoundedBoxGeometry(w, h, d, r > 20 ? 2 : 1, r) : new THREE.BoxGeometry(w, h, d), mat, x, y, z, ...rot);
  }
  function disc(mat, x, y, z, r, depth) {
    return add(new THREE.CylinderGeometry(r, r, depth, 32), mat, x, y, z, Math.PI / 2);
  }
  function pipe(mat, radius, points) {
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    add(new THREE.TubeGeometry(path, points.length * 3, radius, 7), mat);
  }
  function plate(mat, points, radius, z, depth, bevel = 1) {
    const geo = new THREE.ExtrudeGeometry(outline(points, radius), {
      depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4,
    });
    // ExtrudeGeometry's default UVs are in model units.
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 142, uv.getY(i) / 142);
    return add(geo, mat, 0, 0, z - depth - bevel);
  }
  function surface(mat, cols, rows, position, repeat = 1) {
    const geo = new THREE.PlaneGeometry(1, 1, cols, rows);
    const { uv, position: pos } = geo.attributes;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      pos.setXYZ(i, ...position(u, v));
      uv.setXY(i, u * repeat, v * repeat);
    }
    geo.computeVertexNormals();
    return add(geo, mat);
  }
  function label(text, x, y, z, w, h, color = '#f6efdb') {
    add(materials.legend(text, w, h, color), materials.labels, x, y, z);
  }
  return { ...materials, add, at, box, disc, pipe, plate, surface, label };
}
