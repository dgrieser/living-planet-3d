/**
 * Overhead lines: every conductor hangs in its curve between two towers. A wire is far thinner than a pixel, so it is drawn at least
 * one pixel wide with as many of its pixels left out as it is too wide.
 */
import * as THREE from 'three/webgpu';
import { Fn, attribute, cameraPosition, cross, float, length, max, modelWorldMatrix, normalize, positionLocal, renderGroup, smoothstep, uniform, varyingProperty, vec3, vec4 } from 'three/tsl';
import { ARMS, HANG, TIP } from './models.js';

const CELL = 4096;
const RANGE = 5200;
const STEPS = 14;

export function createWires(ctx, lines) {
  const { env, surfaces: kit, world, post } = ctx;
  const pixel = uniform(0.001).setGroup(renderGroup);
  const vWidth = varyingProperty('float', 'vWireShare');
  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0.4, roughness: 0.55, color: 0x3a3c3e });
  material.name = 'overhead lines';
  material.positionNode = Fn(() => {
    const at = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz.toVar();
    const wire = attribute('wire', 'vec4'); // direction, radius with the side as its sign
    const view = cameraPosition.sub(at).toVar();
    const d = length(view).toVar();
    const radius = wire.w.abs();
    const half = max(radius, d.mul(pixel).mul(0.55)).toVar();
    vWidth.assign(radius.div(half).mul(float(1).sub(smoothstep(RANGE * 0.7, RANGE, d))));
    return positionLocal.add(normalize(cross(wire.xyz, view)).mul(half).mul(wire.w.sign()));
  })();
  material.normalNode = normalize(vec3(0, 1, 0.0001));
  material.maskNode = vWidth.greaterThan(kit.dither(2));
  material.colorNode = vec3(0.05, 0.052, 0.055).mul(float(1).sub(env.wetness.mul(0.3)));

  const cells = new Map();
  const put = (cell, a, b, sag, radius) => {
    const { position, wire, index } = cell;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const slope = d[1] - 4 * sag * (1 - 2 * t);
      const m = Math.hypot(d[0], slope, d[2]) || l;
      for (const side of [-1, 1]) {
        position.push(a[0] + d[0] * t - cell.x, a[1] + d[1] * t - 4 * sag * t * (1 - t), a[2] + d[2] * t - cell.z);
        wire.push(d[0] / m, slope / m, d[2] / m, radius * side);
      }
      if (i) {
        const o = position.length / 3 - 4;
        index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
  };
  for (const { points, variant } of lines) {
    const n = points.length;
    // across the line at each tower: half-way between the directions of both spans
    const across = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      return [-(b[2] - a[2]) / l, (b[0] - a[0]) / l];
    });
    for (let i = 0; i + 1 < n; i++) {
      const [p, q] = [points[i], points[i + 1]];
      const span = Math.hypot(q[0] - p[0], q[2] - p[2]);
      if (span < 4 || span > 900) continue;
      const mx = (p[0] + q[0]) / 2;
      const mz = (p[2] + q[2]) / 2;
      const key = `${Math.floor(mx / CELL)},${Math.floor(mz / CELL)}`;
      if (!cells.has(key)) cells.set(key, { x: (Math.floor(mx / CELL) + 0.5) * CELL, z: (Math.floor(mz / CELL) + 0.5) * CELL, position: [], wire: [], index: [] });
      const cell = cells.get(key);
      const sag = span * Math.min(0.027, 0.008 + span * 0.00005);
      const place = (k, off, up) => [points[k][0] + across[k][0] * off, points[k][1] + up, points[k][2] + across[k][1] * off];
      for (const [up, offsets] of ARMS[variant]) for (const off of offsets) put(cell, place(i, off, up - HANG[variant]), place(i + 1, off, up - HANG[variant]), sag, variant === 'minor' ? 0.008 : 0.016);
      if (variant !== 'minor' && variant !== 'portal') put(cell, place(i, 0, TIP[variant]), place(i + 1, 0, TIP[variant]), sag * 0.8, 0.01);
    }
  }
  const meshes = [];
  for (const cell of cells.values()) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cell.position), 3));
    geometry.setAttribute('wire', new THREE.BufferAttribute(new Float32Array(cell.wire), 4));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(cell.index), 1));
    geometry.computeBoundingSphere();
    geometry.boundingSphere.radius += 6;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'overhead lines';
    mesh.position.set(cell.x, 0, cell.z);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    world.add(mesh);
    meshes.push(mesh);
  }
  return {
    meshes,
    update({ eye, camera }) {
      pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / post.size.height;
      for (const mesh of meshes) {
        const { center, radius } = mesh.geometry.boundingSphere;
        mesh.visible = ctx.state.hero && Math.hypot(mesh.position.x + center.x - eye.x, center.y - eye.y, mesh.position.z + center.z - eye.z) < radius + RANGE;
      }
    },
    dispose() {
      for (const mesh of meshes) {
        world.remove(mesh);
        mesh.geometry.dispose();
      }
      material.dispose();
    },
  };
}
