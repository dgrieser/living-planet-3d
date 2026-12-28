import * as THREE from 'three/webgpu';
import { createPopulation } from '../../model/wildlife.js';

const { sin, cos, PI } = Math;
const black = 0x221b17, cream = 0xe9d9b8, ochre = 0xb18050;

function deer(part, t, a, move) {
  const coat = a.scale > 0.95 ? 0x996342 : 0x81553d;
  const bob = 0.034 * sin(a.stride * 2) * move;
  part(coat, 0, 0.608 + bob, 0, 0.159, 0.206, 0.442, -0.02);
  part(cream, 0, 0.624 + bob, -0.388, 0.103, 0.127, 0.078);
  part(ochre, 0, 0.548 + bob, 0.273, 0.116, 0.151, 0.132);
  const reach = 0.44 + (a.alert ? 0 : (1 - move) * 1.86 * (0.5 + 0.5 * sin(t * 0.81)));
  const y = 0.628 + bob + cos(reach) * 0.431, z = 0.28 + sin(reach) * 0.431;
  part(coat, 0, (0.631 + y) / 2, (0.28 + z) / 2, 0.101, 0.309, 0.099, reach);
  part(coat, 0, y, z, 0.092, 0.102, 0.14, 0.28);
  part(ochre, 0, y - 0.049, z + 0.129, 0.067, 0.065, 0.112, 0.32);
  part(black, 0, y - 0.079, z + 0.219, 0.053, 0.04, 0.034);
  for (const d of [-1, 1]) {
    part(black, d * 0.078, y + 0.013, z + 0.063, 0.015, 0.018, 0.019);
    part(coat, d * 0.102, y + 0.115, z - 0.057, 0.048, 0.117, 0.028, -0.37 + sin(t * 3 + d) * 0.08, -0.57 * d);
    part(cream, d * 0.109, y + 0.124, z - 0.034, 0.027, 0.081, 0.014, -0.35, -0.57 * d);
    for (const back of [false, true]) {
      const phase = a.stride + (d < 0 ? PI : 0) + (back ? 3.02 : 0);
      const hip = back ? -0.272 : 0.274, x = 0.098 * d;
      const knee = hip + (back ? -0.042 : 0.027) + 0.118 * sin(phase) * move;
      const foot = hip + 0.213 * sin(phase + 0.28) * move;
      const lift = 0.119 * move * Math.max(0, cos(phase));
      part(coat, x, 0.466 + bob, (knee + hip) / 2, 0.063, 0.237, back ? 0.098 : 0.059, (hip - knee) * 3);
      part(0x70503b, x, 0.176 + lift * 0.5, (knee + foot) / 2, 0.028, 0.165 - lift * 0.43, 0.03, (knee - foot) * 3);
      part(black, x, 0.032 + lift, foot + 0.012, 0.036, 0.039, 0.052);
    }
  }
}

function rabbit(part, t, a, move) {
  const grey = a.scale < 0.93 ? 0x64544b : 0x957f6c;
  const hop = Math.max(0, sin(a.stride)) * move, y = 0.134 + hop * 0.139;
  const head = y + (a.alert ? 0.128 : 0.064 + 0.046 * sin(t * 3.7));
  part(grey, 0, y, -0.017, 0.111, 0.122, 0.201, 0.13 * cos(a.stride) * move);
  part(cream, 0, y + 0.019, -0.206, 0.044, 0.048, 0.053);
  part(grey, 0, head, 0.147, 0.081, 0.082, 0.091);
  part(0xc3ac91, 0, head - 0.029, 0.22, 0.046, 0.037, 0.043);
  part(black, 0, head - 0.021, 0.262, 0.013, 0.01, 0.009);
  for (const d of [-1, 1]) {
    part(black, d * 0.066, head + 0.012, 0.19, 0.012, 0.013, 0.012);
    const angle = -0.23 + 0.15 * sin(t * 2.8 + d) - move * 0.85;
    for (const inner of [false, true]) part(inner ? 0xc49985 : grey, d * 0.038, head + 0.064 + 0.067 * cos(angle), 0.127 + 0.076 * sin(angle) + (inner ? 0.014 : 0), inner ? 0.015 : 0.026, inner ? 0.063 : 0.082, 0.012, angle, -0.15 * d);
    part(grey, 0.077 * d, y - 0.026, -0.105, 0.06, 0.109, 0.099, 0.38 + hop * 0.7);
    for (const s of [-1, 1]) part(grey, 0.067 * d, y - 0.107, s * (0.097 + hop * 0.098), 0.027, 0.029, 0.077, 0.24 * s);
  }
}

function pheasant(part, t, a, move) {
  const stride = move * sin(a.stride);
  const y = 0.248 + Math.abs(stride) * 0.026;
  const angle = a.alert ? 0.17 : 1 + sin(t * 3) * 0.96 * (1 - move);
  const h = y + 0.21 * cos(angle), z = 0.143 + 0.186 * sin(angle);
  part(0x9e4f23, 0, y, 0, 0.105, 0.108, 0.227, -0.06);
  part(0x18453e, 0, (h + y) / 2, (z + 0.143) / 2, 0.049, 0.144, 0.055, angle);
  part(cream, 0, y + 0.114 * cos(angle), 0.143 + 0.104 * sin(angle), 0.053, 0.014, 0.059, angle);
  part(0x144840, 0, h, z, 0.054, 0.062, 0.062);
  part(0xd0a466, 0, h - 0.01, z + 0.073, 0.021, 0.017, 0.047, 0.19);
  for (const d of [-1, 1]) {
    part(0xb72d19, d * 0.044, h, z + 0.014, 0.019, 0.036, 0.048);
    part(black, d * 0.061, h + 0.01, z + 0.028, 0.008, 0.009, 0.009);
    part(0x765540, 0.078 * d, y + 0.014, -0.032, 0.044, 0.078, 0.171, -0.14);
    for (let j = 0; j < 5; j++) part(0xc0965f, d * 0.117, y + 0.018, j * 0.034 - 0.093, 0.005, 0.028, 0.008, 0.62);
    part(ochre, 0.047 * d, 0.121, 0.057 * d * stride, 0.012, 0.139, 0.012, -0.53 * d * stride);
    part(ochre, 0.047 * d, 0.014 + Math.max(0, cos(a.stride) * d) * move * 0.05, 0.028 + 0.107 * d * stride, 0.016, 0.012, 0.057);
    part(0x9c6f45, d * 0.019, y + 0.067, -0.34, 0.023, 0.018, 0.308, 0.17 + stride * 0.057);
  }
}

const poses = { deer, rabbit, pheasant };

export function createWildlife(ctx) {
  const probe = {
    touch(kind, dx, dz, r) { if (dx * dx + dz * dz < (this.radius + r) ** 2) this.blocked = true; },
  };
  const population = createPopulation((x, z, kind) => {
    const cover = ctx.terrain.coverAt(x, z);
    if (!(cover >= 10 && cover <= 14 || cover >= 20 && cover <= 34 || cover >= 40 && cover <= 42 || cover === 7)) return NaN;
    const h = ctx.terrain.heightAt(x, z);
    if (h <= ctx.env.seaLevel.value + 0.07 || ctx.modules.buildings?.insideBuilding(x, z)) return NaN;
    probe.x = x;
    probe.z = z;
    probe.base = h;
    probe.radius = kind === 'deer' ? 0.37 : 0.16;
    if (ctx.modules.buildings?.nearestFacade(x, z, probe.radius)) return NaN;
    probe.blocked = false;
    ctx.modules.props?.obstacleAt(probe);
    for (const tree of ctx.modules.trees?.treesNear(x, z, probe.radius + 0.46) ?? []) {
      if (tree.height > 2.5) probe.touch('bump', x - tree.x, z - tree.z, Math.min(0.46, 0.07 + tree.height * 0.011));
    }
    return probe.blocked ? NaN : h;
  });
  // All visible bodies, limbs, ears and plumage share one draw and shadow pass.
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), new THREE.MeshStandardMaterial({ roughness: 0.86 }), 32 * 32);
  mesh.name = 'Fanø wildlife';
  mesh.count = 0;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  ctx.world.add(mesh);
  const body = new THREE.Object3D(), joint = new THREE.Object3D(), color = new THREE.Color();
  const part = (paint, x, y, z, rx, ry, rz, bend = 0, tilt = 0) => {
    joint.position.set(x, y, z);
    joint.rotation.set(bend, 0, tilt);
    joint.scale.set(rx, ry, rz);
    joint.updateMatrix();
    mesh.setMatrixAt(mesh.count, joint.matrix.premultiply(body.matrix));
    mesh.setColorAt(mesh.count++, color.setHex(paint));
  };
  return {
    mesh,
    update({ eye, dt, time }) {
      mesh.count = 0;
      for (const a of population.update(eye, dt)) {
        if (mesh.count + 32 > mesh.instanceMatrix.count) break;
        body.position.set(a.x, a.y - (a.x * a.x + a.z * a.z) / 12742000, a.z);
        body.rotation.y = a.yaw;
        body.scale.setScalar(a.scale);
        body.updateMatrix();
        poses[a.kind](part, time + a.phase, a, Math.min(1, a.speed * 1.52));
      }
      mesh.visible = mesh.count > 0;
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
