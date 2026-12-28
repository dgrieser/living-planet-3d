import * as THREE from 'three/webgpu';
import { createPopulation } from '../../model/wildlife.js';
import { anatomy, coatTexture } from './fauna.js';

const { sin, cos, PI } = Math;

function deer(b, t, a, move) {
  const lower = (1 - a.attention) * (1 - move) * (0.5 + 0.5 * sin(t * 0.81));
  b.neck.rotation.set(1.79 * lower + 0.28 * move, 0.12 * sin(t) + a.glance * 0.31, 0);
  b.head.rotation.set(-0.74 * lower - 0.23 * move + 0.041 * sin(1.7 * t), 0.27 * sin(t * 0.82) + a.glance * 0.53, 0.062 * cos(t));
  b.rack.scale.setScalar(a.scale > 0.963 ? 1 : 0.001);
  const bound = Math.max(0, sin(a.stride)) * Math.min(1, a.speed / 5);
  b.body.position.y = bound * 7 - 0.98 * move * cos(a.stride * 2);
  for (const d of [-1, 1]) {
    b['ear' + d].rotation.set(sin(t * 3 + d) * 0.1, d * (a.attention * 0.71 - 0.3), d * a.attention * 0.3);
    for (const rear of [false, true]) {
      const leg = (rear ? 'hind' : 'fore') + d;
      const phase = a.stride + (d < 0 ? PI : 0) + (rear ? 3.02 : 0);
      const bend = move * Math.max(0, cos(phase)) * (rear ? 0.59 : 0.73);
      b[leg].rotation.x = -sin(phase) * move * 0.39 - bend * 0.48;
      b['knee' + leg].rotation.x = bend;
    }
  }
}

function rabbit(b, t, a, move) {
  const hop = Math.max(0, sin(a.stride)) * move;
  b.body.position.y = 12.5 * hop;
  b.body.rotation.x = -0.17 * cos(a.stride) * hop;
  b.head.rotation.set((1 - a.attention) * (0.32 + 0.42 * sin(3.2 * t)) - 0.18 * a.attention, 0.21 * sin(t * 1.65) + a.glance * 0.6, 0.08 * sin(t));
  for (const d of [-1, 1]) {
    b['ear' + d].rotation.set(-move * 0.97 - b.head.rotation.x * 0.68 + 0.17 * cos(t * 2.8 + d), 0, d * 0.1 * sin(t * 4 + d));
    b['hind' + d].rotation.x = -0.72 * hop * cos(a.stride);
    b['fore' + d].rotation.x = 0.94 * hop * cos(a.stride);
  }
}

function pheasant(b, t, a, move) {
  const stride = move * sin(a.stride);
  const peck = (1 - a.attention) * (1 - move) * (0.5 + 0.5 * sin(t * 3)) ** 3;
  b.body.position.y = Math.abs(stride) * 1.51;
  b.neck.rotation.x = 0.27 + 1.95 * peck + 0.35 * move;
  b.head.rotation.set(0.1 - 0.91 * peck - 0.47 * move, sin(t * 2.6) * 0.46 + a.glance * 0.73, 0);
  b.tail.rotation.x = sin(1.9 * t) * 0.05 + stride * 0.08;
  for (const d of [-1, 1]) {
    const leg = b['leg' + d];
    leg.rotation.x = -d * stride * 0.46;
    leg.position.y = 18 + Math.max(0, cos(a.stride) * d) * move * 3.6;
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
  // Share each species' geometry, texture and material. Keep a small pool
  // of independent skeletons so turning the camera never rebuilds an animal.
  const group = new THREE.Group();
  group.name = 'Fanø wildlife';
  ctx.world.add(group);
  const species = new Map();
  let material;
  return {
    update({ eye, dt, time }) {
      for (const pool of species.values()) pool.count = 0;
      for (const a of population.update(eye, dt)) {
        const { kind, x, y, z, yaw } = a;
        if (!species.has(kind)) species.set(kind, { ...anatomy(kind), count: 0, animals: [] });
        const pool = species.get(kind);
        if (pool.animals.length === pool.count) {
          material ??= new THREE.MeshStandardMaterial({ map: coatTexture(), vertexColors: true, roughness: 0.89 });
          const animal = pool.create(material);
          pool.animals.push(animal);
          group.add(animal.mesh);
        }
        const { mesh, rig } = pool.animals[pool.count++];
        mesh.visible = true;
        mesh.position.set(x, y - (x * x + z * z) / 12742000, z);
        mesh.scale.setScalar(a.scale * 0.01);
        // Fit to the ground between the feet, including the cross slope.
        const span = (kind === 'deer' ? 0.27 : 0.12) * a.scale;
        const dx = sin(yaw) * span, dz = cos(yaw) * span;
        const slope = (u, v) => {
          const rise = ctx.terrain.heightAt(x + u, z + v) - ctx.terrain.heightAt(x - u, z - v);
          return Number.isFinite(rise) ? THREE.MathUtils.clamp(Math.atan(rise / (2 * span)), -0.53, 0.53) : 0;
        };
        mesh.rotation.set(-slope(dx, dz), yaw, slope(dz, -dx), 'YXZ');
        poses[kind](rig, time + a.phase, a, Math.min(1, a.speed * 1.52));
      }
      for (const { animals, count } of species.values()) {
        for (let i = count; i < animals.length; i++) animals[i].mesh.visible = false;
      }
    },
    dispose() {
      group.removeFromParent();
      for (const pool of species.values()) {
        for (const animal of pool.animals) animal.mesh.skeleton.dispose();
        pool.geometry.dispose();
      }
      material?.map.dispose();
      material?.dispose();
    },
  };
}
