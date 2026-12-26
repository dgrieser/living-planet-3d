/** Materials of the drawn trees: sprays and wood of the grown models, and their shadow casters. */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, attribute, cameraNear, cameraPosition, cos, cross, dFdx, dFdy, dot, float, floor, fract, int, interleavedGradientNoise, length, log2, luminance, max, mix, normalize, positionView, positionWorld, property, saturate, select, sin, smoothstep, sqrt,
  step, texture, uniformArray, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { shadowNoise, temporalNoise } from '../../core/noise.js';
import { PlantMaterial, sprayState, sprayVertex, surface, turned, woodVertex } from './nodes.js';

/** Floats per drawn tree in the instance buffers: iA foot xyz (drawing frame), yaw · iB scale xz, y, model layer, number of sprays or patches ·
 * iC species, timing, phase 0 … 1, spray size factor · iD tint rgb, fade towards the impostor · iE crowding, height, first texel of the wood list, girth */
export const INSTANCE_STRIDE = 20;
const instanceNodes = () => ['iA', 'iB', 'iC', 'iD', 'iE'].map((n) => attribute(n, 'vec4'));

export function createPlantMaterials(ctx, tables, wind) {
  const { env, surfaces } = ctx;
  const { leaves, bark } = tables;
  const petals = uniformArray(tables.petals.map((c) => new THREE.Vector4(...c)), 'vec4');
  const moss = uniformArray(tables.moss, 'float');
  const leafSize = leaves.size;
  const needles = ['spruce', 'pine', 'larch'].map((n) => leaves.index(n));

  /** Spray lookup coordinate: four cells per layer, image rows run down. */
  const sprayUv = (cell, corner) => vec2(cell.mod(2), floor(cell.div(2))).add(vec2(corner.x.mul(0.985).add(0.5), float(1).sub(corner.y.mul(0.985)).sub(0.0075))).mul(0.5);

  // --- sprays ---------------------------------------------------------------------------------------------------------------
  function sprayStage({ flutter = true } = {}) {
    const [a, b, c, d, e] = instanceNodes();
    const card = attribute('part', 'float');
    const corner = attribute('position', 'vec3').xy;
    const turn = vec2(cos(a.w), sin(a.w)).toVar();
    const scale = vec3(b.x, b.y, b.x);
    const v = sprayVertex(tables, { layer: b.z, card, corner, scale, size: c.w, count: b.w });
    const s = sprayState(tables, { species: c.x, timing: c.y, random: v.random, cell: v.cell });
    const local = turned(v.position, turn).toVar();
    const foot = a.xz.add(env.anchorXZ);
    const move = wind.sway({ p: local, height: e.y, foot, phase: c.z });
    const world = local.add(a.xyz).add(move.offset).toVar();
    const normal = turned(v.normal, turn).toVar();
    if (flutter) {
      const t = env.time.mul(v.random.mul(5).add(6)).add(v.random.mul(91));
      world.addAssign(normal.mul(sin(t).mul(corner.y).add(sin(t.mul(1.37)).mul(corner.x)).mul(v.size).mul(move.strength).mul(move.gust.add(0.25)).mul(0.16)));
    }
    return { v, s, world, normal, turn, corner, tint: d.rgb, fade: d.w, crowd: e.x, species: c.x, height: e.y, local };
  }

  const vUv = varyingProperty('vec2', 'vPlantUv');
  const vLayer = varyingProperty('vec4', 'vPlantLayer'); // layer, leafy, flower, fade
  const vColor = varyingProperty('vec4', 'vPlantColor'); // factor on the scanned colour, light through the leaf
  const vOutward = varyingProperty('vec4', 'vPlantOutward'); // direction out of the crown, seen sky
  const vNormal = varyingProperty('vec4', 'vPlantNormal'); // blade normal, random
  const vSide = varyingProperty('vec3', 'vPlantSide');
  /** the picture of the spray at a pixel: colour and petals · tilt, light through, occlusion · tilt, a number for the leaf, level */
  const seen = { color: property('vec4', 'sprayColor'), leaf: property('vec4', 'sprayLeaf'), more: property('vec4', 'sprayMore') };

  /**
   * Which part of the picture a spray covers: crisp leaves close by; where a leaf is smaller than a pixel the filtered coverage is
   * dithered, so the crown keeps its density at any distance. The level is finer than a still picture could bear – single leaves
   * must stay visible, or every spray would look like one huge leaf – the temporal antialiasing averages it.
   * @returns {{ level, color, limit: (noise) => least alpha that is drawn }}
   */
  function coverage(uv, layer) {
    const dx = dFdx(uv).toVar();
    const dy = dFdy(uv).toVar();
    const longest = max(length(dx), length(dy));
    const texel = max(sqrt(dx.x.mul(dy.y).sub(dx.y.mul(dy.x)).abs()), longest.mul(0.35)).mul(leafSize);
    const level = max(log2(max(texel, 1e-4)).sub(0.75), 0).toVar();
    const color = texture(leaves.albedo, uv).depth(layer).level(level).toVar();
    const soft = saturate(level.sub(0.5).mul(0.4)).toVar();
    return { level, color, limit: (noise) => mix(mix(float(0.42), float(0.56), noise), noise.mul(0.94).add(0.03), soft) };
  }

  function leafMaterial() {
    const material = new PlantMaterial(ctx, 'leaves');
    material.side = THREE.DoubleSide;
    // a leaf must not shade itself when the light comes from behind: look its shadow up towards the light
    material.shadowNormalNode = env.lightDir.mul(2.5);
    material.positionNode = Fn(() => {
      const { v, s, world, normal, turn, corner, tint, fade, crowd, height, local } = sprayStage();
      vUv.assign(sprayUv(s.cell, corner));
      vLayer.assign(vec4(s.layer, s.leaf, s.flower, fade));
      const mean = leaves.mean.element(int(s.layer));
      const hue = fract(v.random.mul(91.7)).sub(0.5);
      const own = vec3(hue.mul(0.1).add(1), float(1).add(hue.mul(0.04)), float(1).sub(hue.mul(0.03))).mul(fract(v.random.mul(33.1)).mul(0.07).add(0.965));
      vColor.assign(vec4(select(s.leaf.greaterThan(0.5), s.color.mul(tint).mul(own).div(mean), vec3(0.72, 0.6, 0.54)), s.through));
      // in a closed stand little sky reaches the lower branches
      const deep = mix(float(1), smoothstep(-0.1, 0.95, local.y.div(height)).mul(0.75).add(0.25), crowd);
      vOutward.assign(vec4(turned(v.outward, turn), v.sky.mul(deep)));
      vNormal.assign(vec4(normal, v.random));
      vSide.assign(turned(v.side, turn));
      return world;
    })();
    /** What the pixel shows of the spray's picture; drops the pixels between the leaves. → what both stages below need */
    const look = () => {
      const layer = int(vLayer.x.add(0.5)).toVar();
      const cover = coverage(vUv, layer);
      const albedo = cover.color;
      const view = normalize(cameraPosition.sub(positionWorld)).toVar();
      const blade = normalize(vNormal.xyz).toVar();
      const slant = dot(blade, view).toVar();
      const flower = vLayer.z.greaterThan(0.5).toVar();
      const alpha = albedo.a.toVar();
      const petal = float(0).toVar();
      If(flower, () => {
        // blossom: tufts of petals where leaves will be
        const q = vUv.mul(34);
        const cell = floor(q);
        const h = fract(sin(dot(cell, vec2(12.9898, 78.233)).add(vNormal.w.mul(40))).mul(43758.5453)).toVar();
        const center = vec2(h, fract(h.mul(71.7))).mul(0.4).add(0.3);
        const r = length(fract(q).sub(center));
        const dense = petals.element(int(vLayer.y)).w.toVar();
        petal.assign(smoothstep(0.44, 0.38, r).mul(step(float(1).sub(dense.mul(0.75)), h)));
        alpha.mulAssign(max(max(petal, step(h, 0.45).mul(0.35)), step(dense, 0.5)));
      });
      // gaps between groups of leaves: from afar a full picture would look like one huge leaf; close up the leaves themselves are seen
      const apart = smoothstep(6, 16, length(cameraPosition.sub(positionWorld))).toVar();
      If(apart.greaterThan(0).and(vLayer.y.greaterThan(0.5).and(vLayer.x.lessThan(Math.min(...needles) - 0.5).or(vLayer.x.greaterThan(Math.max(...needles) + 0.5)))), () => {
        const q = vUv.mul(12);
        const h = fract(sin(dot(floor(q), vec2(12.9898, 78.233)).add(vNormal.w.mul(40))).mul(43758.5453)).toVar();
        const center = vec2(fract(h.mul(71.7)), fract(h.mul(33.1))).mul(0.3).add(0.35);
        alpha.mulAssign(float(1).sub(step(h, apart.mul(0.46)).mul(smoothstep(0.62, 0.44, length(fract(q).sub(center))))));
      });
      // blades seen edge-on would show as lines
      alpha.mulAssign(smoothstep(0.02, 0.2, slant.abs()));
      // Vary coverage within each spray even where its mip is nearly uniform.
      // A 16-texel patch is about a pixel at level 3 and moves with the leaf.
      const patch = floor(vUv.mul(leafSize / 16));
      const threshold = fract(interleavedGradientNoise(patch).add(vNormal.w));
      Discard(alpha.lessThan(cover.limit(threshold)));
      Discard(vLayer.w.greaterThan(temporalNoise(env, 1)));

      const n = texture(leaves.normal, vUv).depth(layer).level(cover.level).toVar();
      const xy = n.rg.mul(2).sub(1).mul(1.15).toVar();
      // no two leaves are alike: their tilt in the picture tells them apart
      const tone = fract(floor(xy.x.mul(4).add(8)).mul(0.37).add(floor(xy.y.mul(4).add(8)).mul(0.61)).add(vNormal.w)).toVar();
      seen.color.assign(vec4(albedo.rgb, petal));
      seen.leaf.assign(n);
      seen.more.assign(vec4(xy, tone, cover.level));
    };
    // Sprays are flat, crowns are not: every leaf lies a little in front of or behind its spray, so that neighbouring sprays
    // reach into each other leaf by leaf instead of ending at the outline of a picture.
    if (ctx.renderer.reversedDepthBuffer) {
      material.depthNode = Fn(() => {
        look();
        const z = positionView.z.negate().toVar();
        const behind = seen.more.z.sub(0.35).mul(0.16).add(float(1).sub(seen.leaf.a).mul(0.2)).mul(vLayer.y).mul(smoothstep(90, 40, z)).mul(smoothstep(0.5, 3, z));
        return cameraNear.div(z.add(behind));
      })();
    }
    material.colorNode = Fn(() => {
      if (!ctx.renderer.reversedDepthBuffer) look();
      const albedo = seen.color;
      const petal = seen.color.w;
      const n = seen.leaf;
      const { x: tiltX, y: tiltY, z: tone, w: level } = seen.more;
      const xy = vec2(tiltX, tiltY).toVar();
      const view = normalize(cameraPosition.sub(positionWorld)).toVar();
      const blade = normalize(vNormal.xyz).toVar();
      const slant = dot(blade, view).toVar();
      const flip = select(slant.lessThan(0), float(-1), float(1));
      const side = normalize(vSide);
      const up = normalize(cross(blade, side)).negate();
      const outward = normalize(vOutward.xyz).toVar();
      // The leaves tilt around the outside of the crown rather than around the plane of their picture: that plane is not there in a real
      // crown, and shaded as one surface it would show as a plate.
      const flat = normalize(mix(blade.mul(flip), outward, vLayer.y.mul(0.72))).toVar();
      const detail = normalize(side.mul(xy.x).add(up.mul(xy.y)).mul(1.7).add(flat.mul(sqrt(max(float(1).sub(dot(xy, xy)), 0.1))))).toVar();
      const fine = saturate(float(1).sub(level.mul(0.4))).mul(vLayer.y).toVar();
      const color = albedo.rgb.mul(vColor.rgb).mul(mix(vec3(1), mix(vec3(0.58, 0.7, 0.74), vec3(1.14, 1.3, 1.08), tone), fine)).toVar();
      // (photos of the island: the greens of trees and bushes are duller than those of single leaves)
      color.assign(mix(vec3(luminance(color)), color, 0.8));
      color.assign(mix(color, petals.element(int(vLayer.y)).xyz.mul(float(0.8).add(n.a.mul(0.25))), petal));
      // where single leaves cannot be told apart, the crown shades as a whole and not spray by spray
      const merge = saturate(level.mul(0.3)).mul(0.45);
      surface.normal.assign(normalize(mix(detail, outward, merge)));
      surface.outward.assign(outward);
      surface.sky.assign(vOutward.w.mul(n.a.mul(n.a).mul(1.25).add(0.14)));
      surface.leafy.assign(vLayer.y);
      // leaves under others on the same twig
      surface.sun.assign(smoothstep(0.15, 0.75, n.a).mul(0.8).add(0.2));
      surface.gloss.assign(mix(float(0.3), float(1), vLayer.y).mul(n.a));
      // light passing a leaf loses its blue and most of its red
      const pass = color.mul(vec3(1.02, 1.16, 0.38)).add(vec3(0.001, 0.005, 0)).mul(vColor.a).mul(n.b.mul(0.8).add(0.3)).mul(vLayer.y);
      surface.through.assign(mix(pass, color.mul(0.6), petal));
      color.mulAssign(mix(float(1), float(0.72), env.wetness));
      snowOn(color, detail.y.mul(0.5).add(blade.y.abs().mul(0.5)).add(vOutward.y.mul(0.3)), float(0.8), vNormal.w);
      return vec4(color, 1);
    })();
    return material;
  }

  /** Snow lies on what faces the sky; `hold` how well the surface keeps it. */
  function snowOn(color, up, hold, random) {
    If(env.snow.greaterThan(0.002), () => {
      const amount = saturate(env.snow.mul(9)).mul(hold);
      const cover = smoothstep(float(0.95).sub(amount.mul(0.85)), float(1.15).sub(amount.mul(0.6)), up.add(random.mul(0.25)));
      color.assign(mix(color, vec3(0.78, 0.81, 0.86), cover));
      surface.through.mulAssign(float(1).sub(cover));
      surface.leafy.mulAssign(float(1).sub(cover.mul(0.5)));
    });
  }

  // --- wood -------------------------------------------------------------------------------------------------------------------
  function woodStage() {
    const [a, b, c, d, e] = instanceNodes();
    const turn = vec2(cos(a.w), sin(a.w)).toVar();
    const v = woodVertex(tables, {
      layer: b.z, patch: attribute('part', 'float'), first: int(e.z), corner: attribute('position', 'vec3').xy, scale: vec3(b.x, b.y, b.x), girth: e.w, count: b.w,
    });
    const local = turned(v.position, turn).toVar();
    const move = wind.sway({ p: local, height: e.y, foot: a.xz.add(env.anchorXZ), phase: c.z });
    return { v, local, world: local.add(a.xyz).add(move.offset), turn, tint: d.rgb, fade: d.w, crowd: e.x, species: c.x, timing: c.y, height: e.y };
  }

  const wUv = varyingProperty('vec4', 'vWoodUv'); // uv, height above the foot, relative height
  const wLayer = varyingProperty('vec4', 'vWoodLayer'); // layer, fade, moss, sky
  const wNormal = varyingProperty('vec3', 'vWoodNormal');
  const wAxis = varyingProperty('vec4', 'vWoodAxis'); // axis, branch radius
  const wColor = varyingProperty('vec3', 'vWoodColor');
  const wLow = varyingProperty('vec4', 'vWoodLow'); // colour at the foot, relative height of the change

  function woodMaterial() {
    const material = new PlantMaterial(ctx, 'wood');
    material.outputNode = null; // trunks hardly move: they keep the whole antialiasing
    material.shadowNormalNode = normalize(wNormal);
    material.positionNode = Fn(() => {
      const { v, local, world, turn, fade, crowd, species, timing, height } = woodStage();
      const upper = tables.species(species, timing, 3).toVar();
      const lower = tables.species(species, timing, 4).toVar();
      const mean = bark.mean.element(int(upper.w)).toVar();
      const h = local.y.div(height).toVar();
      wUv.assign(vec4(v.uv, local.y, h));
      const deep = mix(float(1), smoothstep(-0.1, 0.9, h).mul(0.7).add(0.3), crowd);
      wLayer.assign(vec4(upper.w, fade, moss.element(int(species)), v.sky.mul(deep)));
      wNormal.assign(turned(v.normal, turn));
      wAxis.assign(vec4(turned(v.axis, turn), v.radius));
      wColor.assign(upper.rgb.div(mean));
      wLow.assign(vec4(lower.rgb.div(mean), lower.w));
      return world;
    })();
    material.colorNode = Fn(() => {
      Discard(wLayer.y.greaterThan(temporalNoise(env, 1)));
      const s = bark.sample(wLayer.x.add(0.5), wUv.xy);
      const normal = normalize(wNormal).toVar();
      const up = normalize(wAxis.xyz);
      const right = normalize(cross(up, normal));
      const n = normalize(right.mul(s.normal.x).add(up.mul(s.normal.y)).add(normal.mul(s.normal.z))).toVar();
      const noise = surfaces.noiseAt(vec2(wUv.x.mul(1.3).add(wNormal.x.mul(0.5)), wUv.z), 4).toVar();
      // rough old bark at the foot, smooth young bark above
      const foot = smoothstep(wLow.w.mul(1.25), wLow.w.mul(0.75), wUv.w.add(noise.r.sub(0.5).mul(0.2)));
      const color = s.color.mul(mix(wColor, wLow.rgb, foot)).toVar();
      // algae and moss on the weather side (north-west), most near the ground
      const weather = saturate(dot(n, vec3(-0.6, 0.35, -0.7)).mul(0.8).add(0.35));
      const green = saturate(weather.mul(wLayer.z).mul(noise.g.mul(1.5)).mul(float(1.5).sub(smoothstep(0.3, 9, wUv.z).mul(0.9)))).mul(smoothstep(0.02, 0.09, wAxis.w)).toVar();
      color.assign(mix(color, vec3(0.075, 0.095, 0.03).mul(s.height.mul(0.9).add(0.5)), green.mul(0.75)));
      color.mulAssign(mix(float(1), float(0.5), env.wetness.mul(0.9)));
      surface.normal.assign(n);
      surface.outward.assign(n);
      surface.through.assign(vec3(0));
      surface.sky.assign(wLayer.w.mul(s.ao).mul(saturate(wUv.z.mul(0.5).add(0.45))));
      surface.leafy.assign(0);
      surface.sun.assign(1);
      surface.gloss.assign(mix(float(0.12), float(0.8), env.wetness));
      snowOn(color, n.y.add(s.height.mul(0.1)), float(1), noise.b);
      return vec4(color, 1);
    })();
    return material;
  }

  // --- shadow casters -----------------------------------------------------------------------------------------------------------
  function leafShadowMaterial() {
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.name = 'leaf shadow';
    const uv = varyingProperty('vec3', 'vShadowUv');
    material.positionNode = Fn(() => {
      const { s, world, corner } = sprayStage({ flutter: false });
      uv.assign(vec3(sprayUv(s.cell, corner), s.layer));
      return world;
    })();
    material.maskShadowNode = Fn(() => {
      const { color, limit } = coverage(uv.xy, int(uv.z.add(0.5)));
      return color.a.greaterThan(limit(shadowNoise()));
    })();
    return material;
  }
  function woodShadowMaterial() {
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'wood shadow';
    material.positionNode = Fn(() => woodStage().world)();
    return material;
  }

  return { leaf: leafMaterial(), wood: woodMaterial(), leafShadow: leafShadowMaterial(), woodShadow: woodShadowMaterial(), };
}

/** Unit geometry repeated `count` times: a quad (or four, to bend) per spray. */
export function sprayGeometry(count, bent) {
  const corners = bent ? [-0.5, 0, 0.5].flatMap((x) => [0, 0.5, 1].map((y) => [x, y])) : [[-0.5, 0], [-0.5, 1], [0.5, 0], [0.5, 1]];
  const quads = bent ? [0, 1, 3, 4].map((i) => [i, i + 1, i + 3, i + 4]) : [[0, 1, 2, 3]];
  return repeated(count, corners, quads);
}

/** `sides` quads around a piece of a branch, `count` times. */
export function woodGeometry(count, sides = 4) {
  const steps = Array.from({ length: sides + 1 }, (_, k) => k / sides);
  return repeated(count, steps.flatMap((x) => [[x, 0], [x, 1]]), steps.slice(1).map((_, k) => [k * 2 + 1, k * 2, k * 2 + 3, k * 2 + 2]));
}

function repeated(count, corners, quads) {
  const n = corners.length;
  const position = new Float32Array(count * n * 3);
  const part = new Float32Array(count * n);
  const index = new Uint32Array(count * quads.length * 6);
  let o = 0;
  for (let i = 0; i < count; i++) {
    corners.forEach(([x, y], k) => {
      position[(i * n + k) * 3] = x;
      position[(i * n + k) * 3 + 1] = y;
      part[i * n + k] = i;
    });
    for (const [a, b, c, d] of quads) for (const k of [a, b, c, c, b, d]) index[o++] = i * n + k;
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}
