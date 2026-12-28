/**
 * Rain, snow and lightning.
 *
 * Near the camera single drops and flakes fall through three nested boxes that travel with the view; each one is a capsule as
 * long as its way during the exposure of a picture, seen from the moving camera. They are drawn over the antialiased picture
 * (post.addOverlay), because the temporal antialiasing would wipe them out. Farther away rain and snow are a veil that takes
 * the contrast from the land and hangs in shafts below the clouds; it belongs to the composite pass, like the flash of lightning
 * in the clouds.
 */
import { detailTier } from '../core/quality.js';
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, acos, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cross, dot, exp, float, floor, fract, int, ivec2, length, max, min, mix, positionGeometry, pow,
  renderGroup, saturate, select, sin, smoothstep, step, texture, uniform, uniformArray, varying, vec2, vec3, vec4, screenUV, cos,
} from 'three/tsl';

const LAYERS = 3;
const CLASSES = 4;
/** drops and flakes for the full intensity, splashes on the ground */
const COUNT = { low: [3000, 3500, 200], medium: [6500, 6500, 400], high: [14000, 13000, 900], ultra: [20000, 18000, 1300] };
/** seconds a streak lasts for the eye */
const SHUTTER = 1 / 42;
const KINDS = {
  rain: { boxes: [7, 20, 54], share: [0.3, 0.34, 0.36], /** more drops than are drawn: farther ones stand for several */ gain: [1, 2.1, 4.6], full: 14 /* mm/h */ },
  snow: { boxes: [5, 14, 38], share: [0.26, 0.36, 0.38], gain: [1, 1.25, 1.7], full: 4.5 },
};
const SPLASH_AREA = 16; // m
const MAX_SEGMENTS = 420;
/** illuminance of a stroke on the ground 3 km away, as the eye averages it (klux) */
const FLASH_KLUX = 0.3;
const FLASH_COLOR = [0.78, 0.86, 1.15];

const clampNumber = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ramp = (a, b, x) => { const t = clampNumber((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const frac = (x) => x - Math.floor(x);

/** Extinction (1/m) of rain and snowfall (mm/h of water). */
export const rainExtinction = (rate) => (rate > 0 ? 0.00036 * rate ** 0.66 : 0);
export const snowExtinction = (rate, wind = 0) => (rate > 0 ? 0.0021 * rate ** 0.9 * (1 + (wind / 16) ** 2) : 0);

/**
 * The channel of a lightning stroke from (0, height, 0) to the ground at (x, 0, z), broken again and again, with branches.
 * @returns {number} segments written into `out`, 8 numbers each: from xyz, brightness, to xyz, width
 */
export function strikeChannel(height, random, out, limit = MAX_SEGMENTS) {
  let count = 0;
  const put = (a, b, brightness, width) => {
    if (count >= limit) return;
    out.set([a[0], a[1], a[2], brightness, b[0], b[1], b[2], width], count * 8);
    count++;
  };
  const path = (from, to, levels, rough) => {
    let points = [from, to];
    let spread = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * rough;
    for (let l = 0; l < levels; l++) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const k = 0.35 + 0.3 * random();
        next.push([a[0] + (b[0] - a[0]) * k + (random() - 0.5) * spread, a[1] + (b[1] - a[1]) * k + (random() - 0.5) * spread * 0.35, a[2] + (b[2] - a[2]) * k + (random() - 0.5) * spread], b);
      }
      points = next;
      spread *= 0.54;
    }
    return points;
  };
  const main = path([0, height, 0], [(random() - 0.5) * height * 0.7, 0, (random() - 0.5) * height * 0.7], 7, 0.24);
  for (let i = 1; i < main.length; i++) put(main[i - 1], main[i], 1, 1);
  const branch = (from, direction, size, brightness, depth) => {
    const to = [from[0] + direction[0] * size, Math.max(height * 0.04, from[1] - size * (0.5 + 0.6 * random())), from[2] + direction[1] * size];
    const points = path(from, to, 5, 0.26);
    for (let i = 1; i < points.length; i++) put(points[i - 1], points[i], brightness * (1 - (0.8 * i) / points.length), 0.45);
    if (depth > 0) for (let k = 0; k < 2; k++) {
      const a = Math.atan2(direction[1], direction[0]) + (random() - 0.5) * 2;
      branch(points[Math.floor(points.length * (0.25 + 0.5 * random()))], [Math.cos(a), Math.sin(a)], size * 0.45, brightness * 0.55, depth - 1);
    }
  };
  const branches = 4 + Math.floor(random() * 4);
  for (let k = 0; k < branches; k++) {
    const a = random() * Math.PI * 2;
    branch(main[Math.floor(main.length * (0.06 + 0.7 * ((k + random()) / branches)))], [Math.cos(a) * 0.8, Math.sin(a) * 0.8], height * (0.16 + 0.24 * random()), 0.32 + 0.2 * random(), k % 2);
  }
  return count;
}

export function create(ctx) {
  const { env, post, lamps, terrain, view, state } = ctx;
  const { cam } = post;
  const shared = (value, type) => uniform(value, type).setGroup(renderGroup);
  const vectors = (n) => uniformArray(Array.from({ length: n }, () => new THREE.Vector3()), 'vec3').setGroup(renderGroup);
  const scene = new THREE.Scene();
  const pixel = shared(0.001); // angle of a pixel
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  const quad = () => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
  };
  function sprites(name, geometry, vertexNode, fragmentNode) {
    const material = new THREE.NodeMaterial();
    material.name = name;
    material.transparent = true;
    material.blending = THREE.CustomBlending; // colour comes multiplied by its opacity
    material.blendSrc = THREE.OneFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.depthTest = false;
    material.depthWrite = false;
    material.side = THREE.DoubleSide;
    material.vertexNode = vertexNode;
    material.fragmentNode = fragmentNode;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }
  /** Share of a sprite at view depth z that is not hidden by the scene, soft over `soft` metres. */
  const unhidden = (z, soft) => saturate(cam.linear(post.depthNode.sample(screenUV).r).sub(z).div(soft).add(0.5));
  const toClip = (p) => cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1));

  /** Snow on the ground throws the light back up. */
  const bounce = smoothstep(0.003, 0.05, env.snow).mul(0.55).add(1);

  /** What a small particle at p (drawing frame) scatters towards the camera, seen along the unit direction `dir`. */
  const scattered = Fn(([p, dir, forward, body]) => {
    // sky from above, half as much from the ground
    const light = env.skyIrradiance.mul(body).mul(bounce).toVar();
    const lobe = (c) => float(1).sub(forward.mul(forward)).div(pow(forward.mul(forward).add(1).sub(forward.mul(c).mul(2)), 1.5)).div(4 * Math.PI);
    light.addAssign(env.lightColor.mul(min(lobe(dot(dir, env.lightDir)), 0.6)));
    const field = lamps.light;
    If(env.night.mul(field.any).greaterThan(0.02), () => {
      const q = p.xz.sub(field.origin).div(field.cell).toVar();
      If(q.x.greaterThan(0).and(q.y.greaterThan(0)).and(q.x.lessThan(field.cells)).and(q.y.lessThan(field.cells)), () => {
        const cell = ivec2(floor(q)).toVar();
        for (let k = 0; k < 2; k++) {
          const lamp = texture(field.grid).load(ivec2(cell.x.mul(field.perCell).add(k), cell.y)).toVar();
          If(lamp.w.greaterThan(0), () => {
            const to = vec3(lamp.x.add(field.origin.x), lamp.y, lamp.z.add(field.origin.y)).sub(p).toVar();
            const d = max(length(to), 0.35).toVar();
            const toLamp = to.div(d).toVar();
            const index = floor(lamp.w);
            const cone = smoothstep(-0.12, 0.35, toLamp.y);
            const reach = saturate(float(1).sub(d.div(30)));
            light.addAssign(field.colors.element(int(index)).mul(lamp.w.sub(index).mul(64).mul(cone).mul(reach).div(d.mul(d).add(0.3)).mul(lobe(dot(dir, toLamp)).add(0.03)).mul(env.exposure).mul(env.night)));
          });
        }
      });
    });
    return light;
  });

  // --- drops and flakes -----------------------------------------------------------------------------------------------------
  const { quality } = ctx;
  function createFall(name) {
    const kind = KINDS[name];
    const rain = name === 'rain';
    const most = COUNT.ultra[rain ? 0 : 1];
    const u = {
      shift: vectors(LAYERS * CLASSES), centre: vectors(LAYERS), way: vectors(CLASSES),
      boxes: uniformArray(kind.boxes, 'float'), gain: uniformArray(kind.gain, 'float'),
      /** radius of a middling drop (m), opacity */
      drop: shared(new THREE.Vector2(0.001, 0.3)),
    };
    const geometry = quad();
    const data = new Float32Array(most * 4);
    for (let i = 0; i < most; i++) {
      // the layers alternate so that any first part of the list holds all of them
      const r = (i * 0.61803398875) % 1;
      const layer = r < kind.share[0] ? 0 : r < kind.share[0] + kind.share[1] ? 1 : 2;
      data.set([Math.random(), Math.random(), Math.random(), layer * CLASSES + (i % CLASSES) + Math.random() * 0.98], i * 4);
    }
    geometry.setAttribute('drop', new THREE.InstancedBufferAttribute(data, 4));
    geometry.instanceCount = 0;

    const vPlace = varying(vec4(0), `v_${name}_place`); // across, along (in radii), half length (radii), view depth
    const vColor = varying(vec4(0), `v_${name}_color`);
    const vSeed = varying(vec2(0), `v_${name}_seed`);
    const vertex = Fn(() => {
      const seed = attribute('drop', 'vec4');
      const index = int(floor(seed.w)).toVar();
      const random = fract(seed.w).toVar();
      const layer = index.div(CLASSES).toVar();
      const kindOf = index.sub(layer.mul(CLASSES)).toVar();
      const box = u.boxes.element(layer).toVar();
      const f = fract(seed.xyz.add(u.shift.element(index))).toVar();
      const rel = f.sub(0.5).mul(box).add(u.centre.element(layer)).toVar();
      const edge = min(min(min(f.x, f.x.oneMinus()), min(f.y, f.y.oneMinus())), min(f.z, f.z.oneMinus()));
      if (!rain) {
        // flakes rock and spiral down
        const phase = random.mul(60).add(env.time.mul(random.mul(0.9).add(1.1)));
        rel.addAssign(vec3(sin(phase), sin(phase.mul(1.7)).mul(0.25), cos(phase.mul(0.83).add(random.mul(9)))).mul(random.mul(0.14).add(0.05)));
      }
      const distance = max(length(rel), 0.05).toVar();
      const dir = rel.div(distance).toVar();
      const way = u.way.element(kindOf).toVar();
      const across = way.sub(dir.mul(dot(way, dir))).toVar(); // the way as the camera sees it
      const long = max(length(across), 1e-5).toVar();
      const along = across.div(long).toVar();
      const side = cross(along, dir);
      const real = u.drop.x.mul(random.mul(0.9).add(0.55)).toVar();
      // never thinner than a pixel, but fainter; what is close is out of focus
      const blur = max(float(0.55).sub(distance), 0).mul(rain ? 0.006 : 0.018);
      const radius = max(real, distance.mul(pixel).mul(rain ? 0.62 : 0.8)).add(blur).toVar();
      const ratio = real.div(radius);
      const half = long.mul(0.5).toVar();
      const reach = half.add(radius).toVar();
      const opacity = u.drop.y.mul(rain ? ratio : ratio.mul(ratio).mul(min(real.mul(2.2).div(max(half, real)), 1))).mul(u.gain.element(layer)).mul(smoothstep(0, 0.1, edge)).mul(smoothstep(0.12, 0.5, distance)).toVar();
      const p = cameraPosition.add(rel).toVar();
      const light = scattered(p, dir, float(rain ? 0.82 : 0.55), float(rain ? 0.3 : 0.27));
      vColor.assign(vec4(light, min(opacity, rain ? 0.5 : 0.95)));
      vPlace.assign(vec4(positionGeometry.x, positionGeometry.y.mul(reach).div(radius), half.div(radius), dot(rel, cam.u.forward)));
      vSeed.assign(vec2(random, radius.div(max(distance.mul(pixel), 1e-6))));
      const corner = p.add(along.mul(positionGeometry.y.mul(reach))).add(side.mul(positionGeometry.x.mul(radius)));
      return select(opacity.greaterThan(0.002), toClip(corner), vec4(3, 3, 3, 1));
    })();
    const fragment = Fn(() => {
      const beyond = max(abs(vPlace.y).sub(vPlace.z), 0).toVar();
      const q = vec2(vPlace.x, beyond);
      const d = length(q).toVar();
      let body;
      if (rain) body = float(1).sub(smoothstep(0.25, 1, d));
      else {
        // clumps of crystals, visible only on large flakes
        const a = q.x.mul(5).add(vSeed.x.mul(40));
        const ragged = sin(a).mul(sin(vPlace.y.mul(5.7).add(vSeed.x.mul(23)))).mul(0.28).mul(smoothstep(2, 6, vSeed.y));
        body = float(1).sub(smoothstep(0.3, 1, d.add(ragged)));
      }
      const alpha = body.mul(vColor.a).mul(unhidden(vPlace.w, 0.12));
      return vec4(vColor.rgb.mul(alpha), alpha);
    })();
    const mesh = sprites(name, geometry, vertex, fragment);

    const fallen = Array.from({ length: CLASSES }, () => new THREE.Vector3()); // way of each class since the start (m)
    const v = new THREE.Vector3();
    return {
      mesh,
      /** @param {number} rate mm/h @param {object} s { wind, eye, forward, move (m/s), agl, dt } */
      update(rate, s) {
        const strength = Math.min(1, rate / kind.full);
        const n = rate > 0 ? Math.round(COUNT[detailTier(quality)][rain ? 0 : 1] * (rain ? 0.12 + 0.88 * strength ** 0.6 : 0.1 + 0.9 * strength ** 0.75) * ramp(0, 0.12, rate)) : 0;
        mesh.geometry.instanceCount = n;
        mesh.visible = n > 0;
        if (!n) return;
        u.drop.value.set(rain ? 0.00075 + 0.0007 * strength ** 0.5 : 0.0026 + 0.0016 * strength, rain ? 0.34 : 0.85);
        kind.boxes.forEach((box, l) => {
          const c = u.centre.array[l];
          c.copy(s.forward).multiplyScalar(box * 0.34);
          c.y = Math.min(box * 0.5, Math.max(c.y, box * 0.5 - s.agl - 0.4));
        });
        for (let k = 0; k < CLASSES; k++) {
          // drops of 1 … 3 mm; flakes of dry and wet snow
          const speed = rain ? 4.6 + 1.35 * k + 0.8 * strength : 0.75 + 0.24 * k;
          v.set(s.wind.x * (rain ? 0.85 : 1), -speed, s.wind.y * (rain ? 0.85 : 1));
          fallen[k].addScaledVector(v, s.dt);
          u.way.array[k].copy(v).addScaledVector(s.move, -1).multiplyScalar(SHUTTER * (rain ? 1 : 0.3));
          for (let l = 0; l < LAYERS; l++) {
            const box = kind.boxes[l];
            const c = u.centre.array[l];
            const at = (axis) => frac((fallen[k][axis] - s.eye[axis] - c[axis]) / box + 0.5);
            u.shift.array[l * CLASSES + k].set(at('x'), at('y'), at('z'));
          }
        }
      },
    };
  }
  const rain = createFall('rain');
  const snow = createFall('snow');

  // --- splashes -----------------------------------------------------------------------------------------------------------------
  const splashPlace = shared(new THREE.Vector2());
  const splash = (() => {
    const geometry = quad();
    const most = COUNT.ultra[2];
    const data = new Float32Array(most * 4);
    for (let i = 0; i < data.length; i++) data[i] = Math.random();
    geometry.setAttribute('drop', new THREE.InstancedBufferAttribute(data, 4));
    geometry.instanceCount = 0;
    const vUv = varying(vec4(0), 'v_splash_uv'); // −1 … 1 across, 0 … 1 up, age, seed
    const vColor = varying(vec4(0), 'v_splash_color');
    const vDepth = varying(float(0), 'v_splash_depth');
    const vertex = Fn(() => {
      const seed = attribute('drop', 'vec4');
      const clock = env.time.mul(seed.w.mul(1.2).add(2.4)).add(seed.z.mul(37)).toVar();
      const round = floor(clock).toVar();
      const age = fract(clock).mul(2.2).toVar(); // the rest of the round nothing is seen
      const h = fract(vec2(seed.x.add(round.mul(0.7548777)), seed.y.add(round.mul(0.5698403)))).toVar();
      const rel = fract(h.sub(splashPlace)).sub(0.5).mul(SPLASH_AREA).toVar();
      const xz = cameraPosition.xz.add(rel).toVar();
      const ground = terrain.window.height(xz).toVar();
      const y = max(ground, env.seaLevel.sub(env.anchor.y)).add(0.004);
      const base = vec3(xz.x, y, xz.y).toVar();
      const to = base.sub(cameraPosition).toVar();
      const distance = max(length(to), 0.1).toVar();
      const size = max(seed.w.mul(0.018).add(0.014), distance.mul(pixel).mul(1.6)).toVar();
      const right = vec2(to.z.negate(), to.x).div(max(length(to.xz), 0.05));
      const p = base.add(vec3(right.x, 0, right.y).mul(positionGeometry.x.mul(size).mul(1.5))).add(vec3(0, positionGeometry.y.mul(0.5).add(0.5).mul(size).mul(1.7), 0));
      const fade = float(1).sub(smoothstep(SPLASH_AREA * 0.3, SPLASH_AREA * 0.5, max(abs(rel.x), abs(rel.y)))).mul(smoothstep(0.3, 1, distance));
      vUv.assign(vec4(positionGeometry.x.mul(1.5), positionGeometry.y.mul(0.5).add(0.5).mul(1.7), age, seed.z.mul(6.28)));
      vColor.assign(vec4(scattered(base, to.div(distance), float(0.7), float(0.32)), fade.mul(0.55)));
      vDepth.assign(dot(to, cam.u.forward));
      return select(age.lessThan(1).and(ground.greaterThan(-900)).and(fade.greaterThan(0.01)), toClip(p), vec4(3, 3, 3, 1));
    })();
    const fragment = Fn(() => {
      const age = vUv.z;
      const sum = float(0).toVar();
      // droplets thrown up in a crown
      for (let k = 0; k < 5; k++) {
        const a = vUv.w.add(k * 1.257);
        const x = cos(a).mul(age).mul(1.25);
        const y = age.mul(float(3.4).add(sin(a.mul(3)).mul(0.9))).mul(age.oneMinus()).add(0.06);
        sum.addAssign(float(1).sub(smoothstep(0.04, 0.26, length(vUv.xy.sub(vec2(x, y))))));
      }
      sum.addAssign(float(1).sub(smoothstep(0.05, 0.22, length(vec2(vUv.x.mul(0.45), vUv.y)))).mul(float(1).sub(smoothstep(0, 0.5, age))));
      const alpha = min(sum, 1).mul(age.oneMinus()).mul(vColor.a).mul(unhidden(vDepth, 0.1));
      return vec4(vColor.rgb.mul(alpha), alpha);
    })();
    return sprites('splashes', geometry, vertex, fragment);
  })();

  // --- lightning ---------------------------------------------------------------------------------------------------------------------
  const flash = {
    /** irradiance on the scene, pre-exposed; brightness of the channel */
    light: shared(0), channel: shared(0),
    dir: shared(new THREE.Vector3(0, 0.3, -1)), origin: shared(new THREE.Vector3()),
    /** 1 / m of the rain between here and there */
    air: shared(0),
  };
  const segments = new Float32Array(MAX_SEGMENTS * 8);
  const bolt = (() => {
    const geometry = quad();
    const buffer = new THREE.InstancedInterleavedBuffer(segments, 8);
    geometry.setAttribute('segmentFrom', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute('segmentTo', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
    geometry.instanceCount = 0;
    const vPlace = varying(vec4(0), 'v_bolt_place');
    const vLight = varying(vec2(0), 'v_bolt_light');
    const vertex = Fn(() => {
      const from = attribute('segmentFrom', 'vec4');
      const to = attribute('segmentTo', 'vec4');
      const a = flash.origin.add(from.xyz).sub(cameraPosition).toVar();
      const b = flash.origin.add(to.xyz).sub(cameraPosition).toVar();
      const middle = a.add(b).mul(0.5).toVar();
      const distance = length(middle).toVar();
      const dir = middle.div(distance).toVar();
      const d = b.sub(a).toVar();
      const across = d.sub(dir.mul(dot(d, dir))).toVar();
      const long = max(length(across), 1e-3).toVar();
      const along = across.div(long).toVar();
      const radius = max(distance.mul(pixel).mul(1.1), 0.35).mul(to.w.mul(0.75).add(0.35)).toVar();
      const half = long.mul(0.5).toVar();
      vPlace.assign(vec4(positionGeometry.x, positionGeometry.y.mul(half.add(radius)).div(radius), half.div(radius), dot(middle, cam.u.forward)));
      // so bright that it pierces rain which hides everything else
      vLight.assign(vec2(from.w.mul(max(exp(distance.mul(flash.air).negate()), 0.14)), float(1).sub(smoothstep(env.cloudBase.sub(40), env.cloudBase.add(140), flash.origin.y.add(env.anchor.y).add(mix(from.y, to.y, positionGeometry.y.mul(0.5).add(0.5)))))));
      return toClip(cameraPosition.add(middle).add(along.mul(positionGeometry.y.mul(half.add(radius)))).add(cross(along, dir).mul(positionGeometry.x.mul(radius))));
    })();
    const fragment = Fn(() => {
      const d = length(vec2(vPlace.x, max(abs(vPlace.y).sub(vPlace.z), 0)));
      const body = float(1).sub(smoothstep(0.1, 1, d)).mul(vLight.x).mul(vLight.y).mul(step(0, cam.linear(post.depthNode.sample(screenUV).r).sub(vPlace.w)));
      return vec4(vec3(...FLASH_COLOR).mul(body.mul(flash.channel)), body.mul(saturate(flash.channel)));
    })();
    return sprites('lightning', geometry, vertex, fragment);
  })();

  /** Where the last stroke hit (area frame) and its return strokes. */
  const stroke = { at: new THREE.Vector3(), age: 1e9, pulses: [], channel: false, distance: 3000 };
  let pause = 2.5;
  /** Lets lightning strike `distance` metres away towards `heading` (degrees). @param {boolean} [ground] false: inside the clouds */
  function strike({ heading = Math.random() * 360, distance = 1200 + 6500 * Math.random() ** 1.5, ground = Math.random() < 0.45 } = {}) {
    const a = (heading * Math.PI) / 180;
    stroke.at.set(view.position.x + Math.sin(a) * distance, 0, view.position.z - Math.cos(a) * distance);
    stroke.at.y = terrain.heightAt(stroke.at.x, stroke.at.z) ?? 0;
    Object.assign(stroke, { age: 0, channel: ground, distance });
    // never more than three flashes within a second
    const n = reducedMotion?.matches ? 1 : 1 + Math.floor(Math.random() * 2.6);
    stroke.pulses = Array.from({ length: n }, (_, i) => ({ t: i * (0.36 + 0.12 * Math.random()), a: i ? 0.35 + 0.5 * Math.random() : 1 }));
    if (ground) {
      const height = Math.max(250, env.cloudBase.value + 120 - stroke.at.y);
      bolt.geometry.instanceCount = strikeChannel(height, Math.random, segments);
      bolt.geometry.attributes.segmentFrom.data.needsUpdate = true;
    }
  }
  function updateLightning({ dt, anchor, cut }, thunder, strength) {
    pause -= dt;
    if (thunder * strength > 0.3 && pause <= 0 && !cut) {
      strike();
      pause = 4 + 9 * Math.random();
    }
    stroke.age += dt;
    let i = 0;
    for (const p of stroke.pulses) {
      const t = stroke.age - p.t;
      if (t >= 0) i += p.a * Math.min(1, t / 0.012 + 0.4) * (Math.exp(-t / 0.05) + 0.16 * Math.exp(-t / 0.22));
    }
    if (i < 0.004 || strength <= 0) {
      flash.light.value = flash.channel.value = 0;
      bolt.visible = false;
      return;
    }
    const received = FLASH_KLUX * (3000 / Math.max(700, stroke.distance)) ** 2 * i * env.exposure.value * strength;
    flash.light.value = received / (1 + received / (2.2 - 1.3 * env.night.value)); // the dark-adapted eye is dazzled long before that
    flash.channel.value = 26 * Math.min(1, i * 1.3);
    flash.dir.value.set(stroke.at.x - view.position.x, Math.max(200, env.cloudBase.value - view.position.y) * (stroke.channel ? 0.75 : 1.15), stroke.at.z - view.position.z).normalize();
    flash.origin.value.copy(stroke.at).sub(anchor);
    bolt.visible = stroke.channel;
  }

  // --- the veil and the flash in the composite pass ---------------------------------------------------------------------------------
  const veil = { density: shared(0), /** share of it that hangs in shafts */ shafts: shared(0), snow: shared(0), /** sunlight that gets through the clouds as a beam */ beam: shared(0) };
  const STEPS = 5;
  /** Uneven pattern −1 … 1 without a texture (the composite pass has none to spare); p in turns, repeats after whole ones. */
  const WAVES = [[1, 2, 0.4], [-2, 1, 1.9], [3, 1, 3.1], [-1, 4, 5.2], [5, -3, 0.8], [4, 6, 2.6]];
  const pattern = (p) => {
    let sum = float(0);
    WAVES.forEach(([x, z, phase], i) => { sum = sum.add(sin(p.x.mul(x).add(p.y.mul(z)).mul(2 * Math.PI).add(phase)).mul(i < 3 ? 0.3 : 0.2)); });
    return sum;
  };
  post.addLayer({
    order: 20, // in front of the clouds
    apply(color, { dir, distance, isSky, noise, mu }) {
      const glow = float(0).toVar();
      If(flash.light.greaterThan(0), () => {
        const away = acos(clamp(dot(dir, flash.dir), -1, 1)).toVar();
        const cloudy = min(env.cloudCover.x.add(env.cloudCover.y), 1);
        // the clouds glow around the channel; the land is lit by them, lamplight is not
        const lump = pattern(dir.xz.div(max(mu, 0.12)).mul(0.16)).mul(0.5).add(0.5);
        glow.assign(exp(away.mul(-4.2)).mul(1.7).add(exp(away.mul(-1.5)).mul(0.3)).add(0.035));
        // relief of the clouds as the picture already shows it, only stronger
        const relief = clamp(dot(color, vec3(0.3, 0.5, 0.2)).mul(Math.PI).div(max(env.skyIrradiance.g, 1e-6)), 0.25, 1.8).toVar();
        const shade = min(color, env.skyIrradiance.mul(0.24)).div(max(env.skyIrradiance, vec3(1e-6)));
        const lit = select(isSky, vec3(glow.mul(cloudy).mul(relief.mul(relief)).mul(lump.mul(1.1).add(0.35))).mul(smoothstep(-0.02, 0.05, mu)), shade.mul(1.35));
        color.addAssign(lit.mul(vec3(...FLASH_COLOR)).mul(flash.light));
      });
      If(veil.density.greaterThan(1e-7), () => {
        // from the ground to the cloud base
        const under = env.cloudBase.sub(env.cameraHeight).toVar();
        const start = select(under.lessThan(0), select(mu.lessThan(-1e-3), under.div(min(mu, -1e-3)), float(1e9)), float(0)).toVar();
        const end = min(min(distance, 40000), select(under.greaterThan(0).and(mu.greaterThan(0)), under.add(80).div(max(mu, 1e-3)), float(40000)));
        const span = max(end.sub(start), 0).toVar();
        const depth = float(0).toVar();
        const at = cameraPosition.xz.add(env.anchorXZ).sub(env.windOffset).toVar();
        for (let i = 0; i < STEPS; i++) {
          const a = i / STEPS;
          const b = (i + 1) / STEPS;
          const s = start.add(span.mul(mix(float(a * a), float(b * b), noise)));
          const shaft = smoothstep(-0.1, 0.75, pattern(at.add(dir.xz.mul(s)).div(8192))).mul(2.4).add(0.12);
          depth.addAssign(mix(float(1), shaft, smoothstep(300, 2600, s).mul(veil.shafts)).mul(span.mul(b * b - a * a)));
        }
        const through = exp(depth.mul(veil.density).negate());
        const g = 0.6;
        const phase = float((1 - g * g) / (4 * Math.PI)).div(pow(float(1 + g * g).sub(dot(dir, env.lightDir).mul(2 * g)), 1.5));
        // lit by the sky and, below, by the land
        const light = env.skyIrradiance.div(Math.PI).mul(mix(float(0.78), float(0.95), veil.snow)).mul(bounce).add(env.lightColor.mul(phase).mul(veil.beam)).add(vec3(...FLASH_COLOR).mul(flash.light).mul(glow).mul(0.45));
        color.assign(mix(light, color, through));
      });
    },
  });

  // --- per frame -----------------------------------------------------------------------------------------------------------------------
  const lastEye = new THREE.Vector3();
  const move = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const situation = { wind: env.wind.value, eye: view.position, forward, move, agl: 0, dt: 0 };
  post.addOverlay({ scene, active: () => rain.mesh.visible || snow.mesh.visible || splash.visible || bolt.visible });

  return {
    strike,
    /** Seconds since the last stroke, its distance (m): thunder follows after distance / 340 s. */
    stroke,
    update(tick) {
      const { eye, height, agl, camera, dt, cut } = tick;
      const time = dt * (state.timeScale ?? 1);
      const values = ctx.modules?.weather?.values;
      const base = env.cloudBase.value;
      // nothing falls above the clouds
      const below = 1 - ramp(base, base + Math.max(150, (env.cloudTop.value - base) * 0.6), height);
      const rate = env.rain.value * below;
      const flakes = env.snowfall.value * below;
      const wind = Math.hypot(env.wind.value.x, env.wind.value.y);

      if (cut || dt <= 0) move.set(0, 0, 0);
      else {
        move.copy(eye).sub(lastEye).divideScalar(dt).clampLength(0, 45).multiplyScalar(0.7);
      }
      lastEye.copy(eye);
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / post.size.height;
      Object.assign(situation, { agl, dt: time });
      rain.update(rate, situation);
      snow.update(flakes, situation);

      const drops = agl < 14 ? COUNT[detailTier(quality)][2] * ramp(0.15, 9, rate) * (1 - ramp(8, 14, agl)) : 0;
      splash.geometry.instanceCount = Math.round(drops);
      splash.visible = drops >= 1;
      splashPlace.value.set(frac(eye.x / SPLASH_AREA), frac(eye.z / SPLASH_AREA));

      const extinction = rainExtinction(rate) + snowExtinction(flakes, wind);
      veil.density.value = extinction;
      veil.snow.value = flakes > 0 ? flakes / (flakes + rate) : 0;
      veil.shafts.value = 0.25 + 0.7 * env.cloudType.value;
      veil.beam.value = Math.max(0, ((tick.light?.direct ?? 1) - 0.03) / 0.97);
      flash.air.value = extinction;
      updateLightning(tick, values?.thunder ?? 0, below);
    },
    dispose() {
      for (const mesh of [rain.mesh, snow.mesh, splash, bolt]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
