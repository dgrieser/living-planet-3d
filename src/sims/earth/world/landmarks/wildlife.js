import * as THREE from 'three/webgpu';
import { createHerd } from '../../model/cattle.js';
import { createPopulation } from '../../model/wildlife.js';
import { anatomy } from './fauna.js';

const { sin, cos, PI } = Math;

function deer(b, t, a, move) {
  const lower = (1 - a.attention) * (1 - move) * (0.5 + 0.5 * sin(t * 0.81));
  b.neck.rotation.set(1.79 * lower + 0.28 * move, 0.12 * sin(t) + a.glance * 0.31, 0);
  b.head.rotation.set(-0.74 * lower - 0.23 * move + 0.041 * sin(1.7 * t), 0.27 * sin(t * 0.82) + a.glance * 0.53, 0.062 * cos(t));
  if (b.rack) b.rack.scale.setScalar(a.buck ? 1 : 0.001);
  else {
    // Relatively big head, shorter muzzle and long ears on the young.
    b.head.scale.set(1.13, 1.12, 0.86);
    b.neck.rotation.x += 0.07 * sin(2.2 * t);
  }
  const run = Math.min(1, a.gait / 5);
  const bound = (0.5 + 0.5 * sin(a.stride)) ** 2 * run;
  b.body.position.y = bound * 7 - 0.98 * move * cos(a.stride * 2);
  b.body.rotation.x = -0.084 * run * cos(a.stride);
  b.body.scale.x = 1 + 0.011 * sin(t * 2.5);
  b.neck.rotation.x += 0.06 * move * sin(a.stride * 2);
  for (const d of [-1, 1]) {
    b['ear' + d].rotation.set(sin(t * 3 + d) * 0.1, d * (a.attention * 0.71 - 0.3), d * a.attention * 0.3);
    for (const rear of [false, true]) {
      const leg = (rear ? 'hind' : 'fore') + d;
      // Opposite leg pairs at a walk, hind feet gathering together at a bound.
      const phase = a.stride + (d < 0 ? PI - 2.74 * run : 0) + (rear ? 3.02 : 0);
      const bend = move * (0.5 + 0.5 * cos(phase)) ** 2 * (rear ? 0.64 : 0.78);
      b[leg].rotation.x = -sin(phase) * move * (0.31 + run * 0.24) - bend * 0.48;
      b['knee' + leg].rotation.x = bend;
    }
  }
}

function rabbit(b, t, a, move) {
  const hop = (0.5 + 0.5 * sin(a.stride)) ** 2 * move;
  const reach = cos(a.stride) * move;
  b.body.position.y = (5 + a.gait * 1.6) * hop;
  b.body.scale.z = 1 + 0.14 * hop;
  b.body.scale.y = 1 + 0.036 * hop - 0.057 * (0.5 - 0.5 * sin(a.stride)) ** 2 * move;
  b.head.position.y = 17 + 1.64 * (a.attention - move);
  const sniff = sin(27 * t) * (0.5 + 0.5 * sin(3.2 * t));
  b.nose.position.y = -0.2 + 0.18 * sniff;
  b.tail.rotation.x = 0.11 * sin(4.23 * t) + hop * 0.61;
  b.body.scale.x = 1 + 0.022 * sin(t * 4.7);
  b.body.rotation.x = -0.14 * reach;
  b.head.rotation.set((1 - a.attention) * (0.32 + 0.42 * sin(3.2 * t)) - 0.18 * a.attention, 0.21 * sin(t * 1.65) + a.glance * 0.6, 0.08 * sin(t));
  for (const d of [-1, 1]) {
    const flick = Math.max(0, cos(1.75 * t + d)) ** 16;
    b['ear' + d].rotation.set(-move * 0.97 - b.head.rotation.x * 0.68 - 0.27 * flick, d * (0.43 + 0.55 * flick),
      d * ((1 - a.attention) * 0.14 - 0.19 * flick));
    b['hind' + d].rotation.x = 0.74 * reach + 0.28 * hop;
    b['fore' + d].position.z = 8 + 1.66 * cos(a.stride) * move;
    b['fore' + d].rotation.x = -0.66 * reach + 0.2 * hop;
  }
}

function pheasant(b, t, a, move) {
  const stride = move * sin(a.stride);
  const peck = (1 - a.attention) * (1 - move) * (0.5 + 0.5 * sin(t * 3)) ** 3;
  b.body.position.y = move * sin(a.stride) ** 2 * 1.34;
  b.neck.rotation.x = 0.27 + 1.95 * peck + 0.35 * move + 0.16 * stride;
  b.body.rotation.z = 0.046 * stride;
  b.head.rotation.set(0.1 - 0.91 * peck - 0.47 * move, sin(t * 2.6) * 0.46 + a.glance * 0.73, 0);
  b.tail.rotation.x = sin(1.9 * t) * 0.05 + stride * 0.08;
  for (const d of [-1, 1]) {
    const leg = b['leg' + d];
    leg.rotation.x = -d * stride * 0.46;
    leg.position.y = 18 + (0.5 + 0.5 * cos(a.stride) * d) ** 2 * move * 3.6;
  }
}

function cow(b, t, a) {
  const graze = a.lying ? 0 : (1 - a.attention) * THREE.MathUtils.smoothstep(sin(t * 0.33), -1, -0.17);
  b.body.position.y = a.lying ? -33 : 0;
  b.body.scale.x = 1 + sin(t * 1.63) * 0.013;
  b.neck.rotation.set(graze * 1.14 + 0.03 * sin(t * 1.5), 0.19 * a.glance, 0);
  b.head.rotation.set(0.055 * sin(t * 1.2) - graze * 0.12, 0.18 * cos(t * 0.65) + a.glance * 0.51, 0.04 * sin(t));
  b.jaw.rotation.set(0.04 * sin(t * 5.3), 0.045 * cos(t * 5.3), 0);
  b.tail.rotation.z = sin(t * 3.1) * (0.09 + 0.58 * Math.max(0, cos(t * 0.74)) ** 6);
  for (const d of [-1, 1]) {
    b['ear' + d].rotation.z = d * (0.07 + 0.31 * Math.max(0, cos(t * 1.85 + d)) ** 14);
    if (a.lying) continue;
    for (const rear of [false, true]) {
      const leg = (rear ? 'hind' : 'fore') + d;
      const phase = a.stride + (rear ? 1.9 : 0) + (d === 1 ? PI : 0);
      const walking = THREE.MathUtils.smoothstep(a.gait, 0, 0.14);
      const bend = walking * 0.35 * (0.5 + 0.5 * cos(phase)) ** 2;
      b[leg].rotation.x = -walking * sin(phase) * 0.31 - 0.46 * bend;
      b['knee' + leg].rotation.x = bend;
    }
  }
}

const poses = { deer, rabbit, pheasant, cow };

export function createWildlife(ctx, map = null) {
  const graze = createHerd();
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
  const height = ctx.terrain.meshHeightAt ?? ctx.terrain.heightAt;
  const material = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.89 });
  return {
    update({ eye, dt, time, mode }) {
      for (const pool of species.values()) pool.count = 0;
      const animals = population.update(eye, dt, mode);
      graze(animals, eye, dt, ctx.terrain.heightAt, ctx.env.seaLevel.value);
      for (const a of animals) {
        const { kind, x, y, z, yaw } = a;
        const skin = a.fawn ? 'fawn' : a.lying ? 'restingCow' : kind;
        if (!species.has(skin)) species.set(skin, { ...anatomy(skin), count: 0, animals: [] });
        const pool = species.get(skin);
        if (pool.animals.length === pool.count) {
          const animal = pool.create(material);
          pool.animals.push(animal);
          group.add(animal.mesh);
        }
        const { mesh, rig } = pool.animals[pool.count++];
        mesh.visible = true;
        mesh.scale.setScalar(a.scale * 0.01);
        // Fit the stance to the visible triangles. Distant silhouettes only
        // need the centre sample, even for the larger groups.
        const blend = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - eye.x, z - eye.z, y - eye.y), 32, 54);
        let floor = height(x, z), pitch = 0, roll = 0;
        if (!Number.isFinite(floor)) floor = y;
        if (blend > 0) {
          const span = (kind === 'cow' ? 0.56 : kind === 'deer' ? 0.27 : 0.11) * a.scale;
          const dx = sin(yaw) * span, dz = cos(yaw) * span;
          const front = height(x + dx, z + dz), rear = height(x - dx, z - dz);
          const side = height(x + dz, z - dx) - height(x - dz, z + dx);
          const slope = (rise) => THREE.MathUtils.clamp(Math.atan(rise / (2 * span)), -0.53, 0.53) * blend;
          if (Number.isFinite(front + rear)) {
            pitch = slope(rear - front);
            floor += blend * (0.5 * (front + rear) - floor);
          }
          if (Number.isFinite(side)) roll = slope(side);
        }
        mesh.position.set(x, floor - 0.007 * a.scale - (x * x + z * z) / 12742000, z);
        const follow = 1 - Math.exp(-dt * 13);
        a.pitch = (a.pitch ?? pitch) + (pitch - (a.pitch ?? pitch)) * follow;
        a.roll = (a.roll ?? roll) + (roll - (a.roll ?? roll)) * follow;
        mesh.rotation.set(a.pitch, yaw, a.roll, 'YXZ');
        const t = time + a.phase;
        const blink = 1 - 0.94 * Math.max(0, cos(t * 1.29 + 0.41 * sin(t))) ** 310;
        rig['eye-1'].scale.y = rig.eye1.scale.y = blink;
        poses[kind](rig, t, a, Math.min(1, a.gait * 1.52));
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
      map?.image?.close?.();
      map?.dispose();
      material.dispose();
    },
  };
}
