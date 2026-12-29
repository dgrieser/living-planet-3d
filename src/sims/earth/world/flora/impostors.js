/**
 * Distant trees: every model is photographed from the directions of a hemisphere into an atlas (coverage, kind of surface,
 * occlusion; normal and depth), so that a single quad per tree shows it from any side, lit by the current light and in the
 * colours of the day. Neighbouring views and their depth are combined per pixel; the temporal antialiasing averages the choice.
 *
 * Models are photographed in a box scaled to −1 … 1 (radius and half height), so slender trees use the whole picture.
 */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, abs, attribute, cameraPosition, cos, cross, dot, float, floor, fract, int, log2, max, mix, modelWorldMatrix, normalize, pow, saturate, screenCoordinate, select, sign, sin, smoothstep,
  sqrt, texture, uniform, varyingProperty, vec2, vec3, vec4, uniformArray, step,
} from 'three/tsl';
import { createPass, createTarget } from '../../core/pass.js';
import { impostorLayout } from '../../core/quality.js';
import { shadowNoise, temporalNoise } from '../../core/noise.js';
import { PlantMaterial, TAU, sprayState, sprayVertex, surface, woodVertex } from './nodes.js';
import { sprayGeometry, woodGeometry } from './materials.js';
import { SPECIES } from './species.js';
import { CANOPY_BLEND, TREE_BLEND } from '../lod.js';

const OVERSAMPLE = 4;
/** Depth of the photographed box along the view: half its diagonal. */
const DEPTH = 1.4143;

/** Hemisphere ↔ square: the zenith in the middle, the horizon along the edge. */
const toSquare = (d) => {
  const p = d.xz.div(abs(d.x).add(abs(d.y)).add(abs(d.z)));
  return vec2(p.x.add(p.y), p.y.sub(p.x));
};
const fromSquare = (e) => {
  const x = e.x.sub(e.y).mul(0.5);
  const z = e.x.add(e.y).mul(0.5);
  return normalize(vec3(x, float(1).sub(abs(x)).sub(abs(z)), z));
};
const fromSquareJs = (u, v) => {
  const x = (u - v) / 2;
  const z = (u + v) / 2;
  return new THREE.Vector3(x, 1 - Math.abs(x) - Math.abs(z), z).normalize();
};
/** Half height of the box seen from a direction with the height y. */
const halfHeight = (y) => y.add(sqrt(max(float(1).sub(y.mul(y)), 0)));

export function createImpostors(ctx, tables, wind) {
  const { renderer, env, quality } = ctx;
  const { grid: GRID, frame: FRAME, layers: LAYERS } = impostorLayout(quality);
  const size = GRID * FRAME;

  // --- atlas ------------------------------------------------------------------------------------------------------------------
  const atlases = ['surface', 'shape'].map((name) => {
    const target = new THREE.RenderTarget(size, size, { depth: LAYERS, type: THREE.UnsignedByteType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true });
    target.texture.name = `impostor ${name}`;
    target.texture.isArrayTexture = true;
    target.texture.mipmapsAutoUpdate = false;
    return target;
  });
  const photo = createTarget('impostor photo', FRAME * OVERSAMPLE, FRAME * OVERSAMPLE, { type: THREE.UnsignedByteType, filter: THREE.LinearFilter });
  photo.depthBuffer = true;

  // --- photographing -------------------------------------------------------------------------------------------------------------
  const u = {
    layer: uniform(0), box: uniform(new THREE.Vector3(1, 1, 1)), direction: uniform(new THREE.Vector3(0, 0, 1)), species: uniform(0), count: uniform(1), mode: uniform(0), first: uniform(0, 'int'),
  };
  const right = normalize(cross(vec3(0, 1, 0), u.direction));
  const up = cross(u.direction, right);
  /** Metres of the model → the box → the picture. */
  const project = (p) => {
    const q = p.sub(vec3(0, u.box.y, 0)).div(vec3(u.box.x, u.box.y, u.box.x)).toVar();
    return { clip: vec4(dot(q, right), dot(q, up).div(halfHeight(u.direction.y)), dot(q, u.direction).div(DEPTH).mul(renderer.reversedDepthBuffer ? 0.5 : -0.5).add(0.5), 1), depth: dot(q, u.direction).div(DEPTH) };
  };
  const pUv = varyingProperty('vec4', 'vPhotoUv'); // uv, layer, depth
  const pNormal = varyingProperty('vec3', 'vPhotoNormal');
  const pInfo = varyingProperty('vec4', 'vPhotoInfo'); // sky, leaf, random, –
  const packNormal = (n) => {
    const s = abs(n.x).add(abs(n.y)).add(abs(n.z));
    const e = n.xz.div(s).toVar();
    const folded = vec2(float(1).sub(abs(e.y)).mul(select(e.x.greaterThanEqual(0), float(1), float(-1))), float(1).sub(abs(e.x)).mul(select(e.y.greaterThanEqual(0), float(1), float(-1))));
    return select(n.y.lessThan(0), folded, e);
  };
  /** Both pictures from one shader: brightness relative to the species' colour, leaf, occlusion – or normal and depth. */
  const write = (detail, leaf, sky, normal, depth) => select(u.mode.lessThan(0.5), vec4(detail.mul(0.5), leaf, sky, 1), vec4(packNormal(normal).mul(0.5).add(0.5), depth.mul(0.5).add(0.5), 1));

  const { leaves, bark } = tables;
  const petals = uniformArray(tables.petals.map((c) => new THREE.Vector4(...c)), 'vec4');
  const luminance = (c) => dot(c, vec3(0.3, 0.59, 0.11));
  const photoLeaf = new THREE.NodeMaterial();
  photoLeaf.name = 'photo leaves';
  photoLeaf.side = THREE.DoubleSide;
  photoLeaf.vertexNode = Fn(() => {
    const v = sprayVertex(tables, { layer: u.layer, card: attribute('part', 'float'), corner: attribute('position', 'vec3').xy, scale: vec3(1), size: float(1), count: u.count });
    const s = sprayState(tables, { species: u.species, timing: float(3.5), random: v.random, cell: v.cell });
    const { clip, depth } = project(v.position);
    const corner = attribute('position', 'vec3').xy;
    pUv.assign(vec4(vec2(s.cell.mod(2), floor(s.cell.div(2))).add(vec2(corner.x.mul(0.985).add(0.5), float(1).sub(corner.y.mul(0.985)).sub(0.0075))).mul(0.5), s.layer, depth));
    pNormal.assign(normalize(mix(v.normal.mul(sign(dot(v.normal, v.outward))), v.outward, 0.72)));
    pInfo.assign(vec4(v.sky, s.leaf, v.random, s.flower.mul(petals.element(int(u.species)).w)));
    return clip;
  })();
  photoLeaf.fragmentNode = Fn(() => {
    const layer = int(pUv.z.add(0.5));
    const c = texture(leaves.albedo, pUv.xy).depth(layer).toVar();
    // from far off a twig fills only a part of a pixel: as many pixels keep it as it covers, so a bare crown stays a haze of twigs
    const grain = fract(sin(dot(screenCoordinate.xy.add(pInfo.z.mul(91)), vec2(12.9898, 78.233))).mul(43758.5453));
    Discard(c.a.lessThan(select(pInfo.y.add(pInfo.w).greaterThan(0.25), float(0.4), grain.mul(0.38).add(0.04))));
    const own = fract(pInfo.z.mul(33.1)).mul(0.24).add(0.88);
    // 0 wood, 0.08 twigs, 0.5 leaves, 1 petals
    return write(luminance(c.rgb).div(luminance(leaves.mean.element(layer))).mul(own), pInfo.y.mul(0.5).add(pInfo.w.mul(0.5)).max(0.08), pInfo.x, normalize(pNormal), pUv.w);
  })();
  const photoWood = new THREE.NodeMaterial();
  photoWood.name = 'photo wood';
  photoWood.vertexNode = Fn(() => {
    const v = woodVertex(tables, { layer: u.layer, patch: attribute('part', 'float'), first: u.first, corner: attribute('position', 'vec3').xy, scale: vec3(1), girth: float(1), count: u.count });
    const { clip, depth } = project(v.position);
    pUv.assign(vec4(v.uv, 0, depth));
    pNormal.assign(v.normal);
    pInfo.assign(vec4(v.sky, v.position.y, 0, 0));
    return clip;
  })();
  photoWood.fragmentNode = Fn(() => {
    const layer = tables.species(u.species, float(3), 3).w;
    const c = texture(bark.albedo, pUv.xy).depth(int(layer)).rgb;
    return write(luminance(c).div(luminance(bark.mean.element(int(layer)))), float(0), pInfo.x, normalize(pNormal), pUv.w);
  })();

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const leafMesh = new THREE.Mesh(sprayGeometry(tables.limits.cards, false), photoLeaf);
  const woodMesh = new THREE.Mesh(woodGeometry(tables.limits.wood), photoWood);
  for (const mesh of [leafMesh, woodMesh]) {
    mesh.geometry.instanceCount = 1;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  // counts differ between sprays and wood: the draw range cuts them, not the uniform
  u.count.value = 1e6;

  /** Averages the oversampled picture; colours stay multiplied by the coverage, so filtering is exact. */
  const shrink = createPass('impostor shrink', Fn(() => {
    const at = fract(screenCoordinate.xy.div(FRAME)).toVar();
    const sum = vec4(0).toVar();
    // Each bilinear tap averages a 2×2 block of the 4×4 source texels.
    for (const y of [-0.25, 0.25]) {
      for (const x of [-0.25, 0.25]) sum.addAssign(texture(photo.texture, at.add(vec2(x, y).div(FRAME))).level(0));
    }
    return sum.mul(0.25);
  })());
  shrink.material.blending = THREE.NoBlending;

  const clear = new THREE.Color(0, 0, 0);
  const keepColor = new THREE.Color();
  const jobs = []; // { model, layer, view }
  const used = new Array(LAYERS).fill(null);

  function photograph(job, views) {
    const { model } = job;
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(keepColor);
    renderer.setClearColor(clear, 0);
    u.layer.value = model.layer;
    u.box.value.set(model.width * 1.01, model.top * 0.505, 0);
    u.species.value = SPECIES.findIndex((s) => s.name === model.species);
    u.first.value = tables.offsets.wood;
    leafMesh.geometry.setDrawRange(0, model.cardCount * 6);
    woodMesh.geometry.setDrawRange(0, model.woodCount * 24);
    const end = Math.min(GRID * GRID, job.view + views);
    for (; job.view < end; job.view++) {
      const i = job.view % GRID;
      const j = Math.floor(job.view / GRID);
      u.direction.value.copy(fromSquareJs((i / (GRID - 1)) * 2 - 1, (j / (GRID - 1)) * 2 - 1));
      for (let mode = 0; mode < 2; mode++) {
        u.mode.value = mode;
        renderer.autoClear = true;
        renderer.setRenderTarget(photo);
        renderer.render(scene, camera);
        const atlas = atlases[mode];
        atlas.viewport.set(i * FRAME, j * FRAME, FRAME, FRAME);
        atlas.scissor.set(i * FRAME, j * FRAME, FRAME, FRAME);
        atlas.scissorTest = true;
        renderer.autoClear = false;
        shrink.render(renderer, atlas, job.layer);
      }
    }
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    renderer.setClearColor(keepColor, alpha);
    if (job.view < GRID * GRID) return false;
    if (model.impostor !== job.layer) {
      model.impostor = job.layer;
      tables.writeInfo(model);
    }
    return true;
  }

  // --- drawing -----------------------------------------------------------------------------------------------------------------------
  const range = {
    /** lod: factor on the distance where the impostors take over; far: end of the trees; focal length in pixels */
    lod: uniform(1), far: uniform(3000), focal: uniform(800),
  };
  /** Share of the chunk's trees that are drawn: distant chunks leave out some and draw the others larger. */
  const keep = uniform(1).onObjectUpdate(({ object }) => object.userData.keep ?? 1);
  const fade = uniform(1).onObjectUpdate(({ object }) => object.userData.fade ?? 1);

  const iA = attribute('iA', 'vec4'); // foot (chunk frame), height
  const iB = attribute('iB', 'vec4'); // radius, model × 32 + species, timing + 8 × phase (0 … 255) + 2048 × rank (0 … 255), tint + 256 × crowding

  function tree() {
    const model = floor(iB.y.div(32)).toVar();
    const species = iB.y.sub(model.mul(32)).toVar();
    const rank = floor(iB.z.div(2048)).div(255).toVar();
    const rest = iB.z.mod(2048).toVar();
    const phase = floor(rest.div(8)).div(255).toVar();
    const crowd = floor(iB.w.div(256)).div(255);
    const tint = iB.w.mod(256).div(128);
    const info = tables.info(model, 0).toVar();
    const more = tables.info(model, 1).toVar();
    const scale = vec2(iB.x.div(more.x), iA.w.div(info.w)).toVar();
    const box = vec2(info.x.mul(scale.x).mul(1.01), info.y.mul(scale.y).mul(0.505)).toVar();
    const foot = modelWorldMatrix.mul(vec4(iA.xyz, 1)).xyz.toVar();
    const turn = vec2(cos(phase.mul(TAU)), sin(phase.mul(TAU))).toVar();
    return { model, species, rank, timing: rest.mod(8), phase, crowd, tint, info, ready: more.w, box, foot, turn, middle: foot.add(vec3(0, box.y, 0)).toVar() };
  }
  /** Where the impostor takes over from the grown model; the same formula as in trees.js. */
  const handover = (height, radius, crowd) => max(height, radius.mul(2)).mul(4.2).add(20).mul(float(1).sub(crowd.mul(0.25))).mul(range.lod);

  const vPoint = varyingProperty('vec3', 'vImpostorPoint'); // on the quad, box frame
  const vEye = varyingProperty('vec3', 'vImpostorEye');
  const vFrame = varyingProperty('vec4', 'vImpostorFrame'); // continuous view index, layer, level
  const vLook = varyingProperty('vec4', 'vImpostorLook'); // fade in, fade out, crowding, petal index
  const vEarly = varyingProperty('vec4', 'vImpostorEarly'); // leaf colour, light through leaves
  const vLate = varyingProperty('vec4', 'vImpostorLate'); // leaf colour of the last to turn, blossom
  const vBark = varyingProperty('vec4', 'vImpostorBark'); // bark, relative height
  const vBarkLow = varyingProperty('vec4', 'vImpostorBarkLow');
  const vTurn = varyingProperty('vec4', 'vImpostorTurn'); // cos, sin, box ratio, colour variation
  const corner = attribute('position', 'vec3').xy;
  const nowhere = vec3(0, -1e7, 0);
  /** World → box frame of the tree. */
  const toBox = (v, t) => vec3(v.x.mul(t.turn.x).sub(v.z.mul(t.turn.y)).div(t.box.x), v.y.div(t.box.y), v.z.mul(t.turn.x).add(v.x.mul(t.turn.y)).div(t.box.x));

  /** The quad that shows the box from a direction: corners in world space. */
  function quad(t, view) {
    const r = normalize(cross(vec3(0, 1, 0), view)).toVar();
    const v = cross(view, r).toVar();
    const half = vec2(t.box.x, t.box.y.mul(sqrt(max(float(1).sub(view.y.mul(view.y)), 0))).add(t.box.x.mul(abs(view.y)))).mul(1.04).toVar();
    return { offset: r.mul(corner.x.mul(half.x)).add(v.mul(corner.y.mul(half.y))), half };
  }

  function impostorMaterial() {
    const material = new PlantMaterial(ctx, 'distant trees');
    material.positionNode = Fn(() => {
      const t = tree();
      const toEye = cameraPosition.sub(t.middle).toVar();
      const distance = toEye.length().toVar();
      const start = handover(iA.w, iB.x, t.crowd).toVar();
      // Match the CPU's measured tree centre, independent of the model's atlas bounds.
      const measured = cameraPosition.sub(t.foot).sub(vec3(0, iA.w.mul(0.5), 0)).length();
      const fadeIn = smoothstep(start.mul(TREE_BLEND), start, measured).mul(t.ready);
      // the last trees before the end of the range, and those a distant chunk leaves out, dissolve
      const spare = saturate(keep.sub(t.rank).mul(12).add(1));
      const fadeOut = min1(smoothstep(range.far.mul(CANOPY_BLEND), range.far, distance).oneMinus(), spare).mul(fade);
      const view = toEye.div(distance).toVar();
      t.box.mulAssign(inverseRoot(keep));
      const { offset, half } = quad(t, view);
      const visible = t.info.z.greaterThan(-0.5).and(fadeIn.greaterThan(0)).and(fadeOut.greaterThan(0));
      const move = wind.sway({ p: vec3(0, t.box.y.mul(corner.y.add(1)), 0), height: t.box.y.mul(2), foot: t.foot.xz.add(env.anchorXZ), phase: t.phase });
      const eye = toBox(toEye, t).toVar();
      vPoint.assign(toBox(offset, t));
      vEye.assign(eye);
      const e = normalize(vec3(eye.x, max(eye.y, 0.001), eye.z));
      const g = toSquare(e).mul(0.5).add(0.5).mul(GRID - 1);
      const pixels = half.y.mul(2).mul(range.focal).div(distance);
      vFrame.assign(vec4(g, t.info.z, max(log2(float(FRAME).div(pixels)).sub(0.9), 0)));
      const early = tables.species(t.species, t.timing, 0);
      const late = tables.species(t.species, t.timing, 1);
      const through = tables.species(t.species, t.timing, 2).z;
      const tone = tintOf(t.tint, t.phase);
      vEarly.assign(vec4(early.rgb.mul(tone), through));
      vLate.assign(vec4(late.rgb.mul(tone), late.w));
      const upper = tables.species(t.species, t.timing, 3);
      const lower = tables.species(t.species, t.timing, 4);
      vBark.assign(vec4(upper.rgb, lower.w));
      vBarkLow.assign(vec4(lower.rgb, move.gust.mul(move.strength)));
      vLook.assign(vec4(fadeIn, fadeOut, t.crowd, t.species));
      vTurn.assign(vec4(t.turn, t.box.x.div(t.box.y), t.phase));
      const local = iA.xyz.add(vec3(0, t.box.y, 0)).add(offset).add(move.offset);
      return select(visible, local, nowhere);
    })();
    material.colorNode = Fn(() => {
      const noise = temporalNoise(env).toVar();
      // the grown model fades with the same pattern (materials.js)
      Discard(temporalNoise(env, 1).greaterThan(vLook.x).or(temporalNoise(env, 5).greaterThan(vLook.y)));
      // one of the four nearest views, mostly the nearest: a mixture of all would look blurred
      const choice = vec2(temporalNoise(env, 2), temporalNoise(env, 3)).sub(0.5).mul(0.5).add(0.5);
      const s = view(vPoint, vEye, floor(vFrame.xy.add(choice)).clamp(0, GRID - 1).toVar(), vFrame.z, vFrame.w);
      const a = s.a;
      const leafy = a.g.toVar();
      Discard(a.a.mul(seeThrough(leafy)).lessThan(mix(noise.mul(0.8).add(0.015), noise.mul(0.7).add(0.14), saturate(leafy.sub(0.1).mul(5)))));
      const leaf = smoothstep(0.1, 0.45, leafy).toVar();
      const petal = saturate(leafy.sub(0.55).mul(2.4)).toVar();
      const detail = pow(a.r.mul(2), 1.35);
      const upwards = s.point.y.mul(0.5).add(0.5).toVar();
      const foliage = mix(vEarly.rgb, vLate.rgb, vTurn.w.mul(0.5).add(0.25)).toVar();
      const wood = mix(vBark.rgb, vBarkLow.rgb, smoothstep(vBark.w.mul(1.25), vBark.w.mul(0.75), upwards)).toVar();
      // the bark of twigs is darker and redder than that of the trunk
      wood.mulAssign(mix(vec3(1), vec3(0.94, 0.9, 0.9), saturate(leafy.mul(13))));
      const color = mix(wood, foliage, leaf).mul(detail).toVar();
      color.assign(mix(color, mix(vec3(luminance(color)), color, 0.8), leaf)); // as in materials.js
      color.assign(mix(color, petals.element(int(vLook.w.add(0.5))).xyz.mul(0.9), petal));
      const n = s.normal;
      const normal = normalize(vec3(n.x.mul(vTurn.x).add(n.z.mul(vTurn.y)), n.y, n.z.mul(vTurn.x).sub(n.x.mul(vTurn.y)))).toVar();
      const deep = mix(float(1), smoothstep(-0.1, 0.95, upwards).mul(0.75).add(0.25), vLook.z).toVar();
      surface.normal.assign(normal);
      surface.outward.assign(normal);
      surface.sky.assign(pow(a.b, 1.35).mul(deep).mul(0.98));
      surface.leafy.assign(leaf);
      // direct light inside the crown and under the neighbours; the shadow maps do not resolve it out here
      const depth = pow(a.b, 1.3).mul(1.12);
      surface.sun.assign(depth.mul(mix(float(1), smoothstep(0.1, 0.9, upwards), vLook.z.mul(0.85))).mul(1.05));
      surface.gloss.assign(leaf.mul(0.25));
      surface.through.assign(color.mul(vec3(1.02, 1.16, 0.38)).add(vec3(0.001, 0.005, 0)).mul(vEarly.w).mul(0.7).mul(leaf));
      color.mulAssign(mix(float(1), mix(float(0.7), float(0.74), leaf), env.wetness));
      const amount = saturate(env.snow.mul(9)).toVar();
      const cover = smoothstep(float(0.95).sub(amount.mul(0.85)), float(1.25).sub(amount.mul(0.5)), normal.y.mul(0.8).add(detail.mul(0.2))).mul(step(0.0001, amount));
      color.assign(mix(color, vec3(0.78, 0.81, 0.86), cover));
      surface.through.mulAssign(float(1).sub(cover));
      return vec4(color, 1);
    })();
    // the quad stands for a round crown: shadows of others are looked up a little towards the light
    material.shadowNormalNode = env.lightDir.mul(4);
    return material;
  }

  /** A bare crown lets the ground shine through: the cards of its twigs are fuller than the twigs. */
  const seeThrough = (leafy) => float(1).sub(saturate(leafy.mul(13)).mul(float(1).sub(saturate(leafy.sub(0.1).mul(6)))).mul(0.5));

  /** Reads one photographed view for the ray through a point of the quad. */
  function view(point, eye, index, layer, level) {
    const f = fromSquare(index.div(GRID - 1).mul(2).sub(1)).toVar();
    const r = normalize(cross(vec3(0, 1, 0), f)).toVar();
    const v = cross(f, r).toVar();
    const extent = halfHeight(f.y).toVar();
    const ray = normalize(point.sub(eye)).toVar();
    const slope = dot(ray, f).toVar();
    const q = point.sub(ray.mul(dot(point, f).div(slope))).toVar();
    const l = int(layer.add(0.5));
    const uv = (p) => index.add(vec2(dot(p, r), dot(p, v).div(extent).negate()).mul(0.5).add(0.5).clamp(0.5 / FRAME, 1 - 0.5 / FRAME)).div(GRID);
    const first = texture(atlases[1].texture, uv(q)).depth(l).level(level).toVar();
    // the depth of the picture moves the lookup to where the ray meets the tree
    const depth = select(first.a.greaterThan(0.05), first.b.div(max(first.a, 0.05)).mul(2).sub(1).mul(DEPTH), float(0)).clamp(-0.9, 0.9);
    q.addAssign(ray.mul(depth.div(slope)));
    const at = uv(q).toVar();
    const a = texture(atlases[0].texture, at).depth(l).level(level).toVar();
    const b = texture(atlases[1].texture, at).depth(l).level(level).toVar();
    const inside = q.y.abs().lessThan(1.05);
    const scale = float(1).div(max(a.a, 0.02));
    const e = b.xy.div(max(b.a, 0.02)).mul(2).sub(1);
    const ny = float(1).sub(abs(e.x)).sub(abs(e.y)).toVar();
    const t = saturate(ny.negate());
    const normal = normalize(vec3(e.x.sub(sign(e.x).mul(t)), ny, e.y.sub(sign(e.y).mul(t))));
    return { a: vec4(a.rgb.mul(scale), select(inside, a.a, float(0))), normal, point: q };
  }

  /** Casters for the trees that are drawn as impostors: the view from the light, moved behind the crown so it does not shade itself. */
  function shadowMaterial() {
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.name = 'distant tree shadow';
    const point = varyingProperty('vec4', 'vCasterPoint');
    const direction = varyingProperty('vec3', 'vCasterDirection');
    material.positionNode = Fn(() => {
      const t = tree();
      const eye = cameraOfView.sub(t.middle);
      const start = handover(iA.w, iB.x, t.crowd);
      const visible = t.ready.greaterThan(0.5).and(eye.length().greaterThan(start.mul(0.92))).and(t.rank.lessThanEqual(keep));
      t.box.mulAssign(inverseRoot(keep));
      const { offset } = quad(t, env.lightDir);
      point.assign(vec4(toBox(offset, t), t.info.z));
      direction.assign(toBox(env.lightDir, t));
      return select(visible, iA.xyz.add(vec3(0, t.box.y, 0)).add(offset).sub(env.lightDir.mul(t.box.x.mul(0.75))), nowhere);
    })();
    material.maskShadowNode = Fn(() => {
      const d = normalize(vec3(direction.x, max(direction.y, 0.001), direction.z)).toVar();
      const index = floor(toSquare(d).mul(0.5).add(0.5).mul(GRID - 1).add(0.5)).clamp(0, GRID - 1).toVar();
      // The light is orthographic. Its projected silhouette needs only coverage,
      // without reconstructing depth and normals for each shadow texel.
      const f = fromSquare(index.div(GRID - 1).mul(2).sub(1)).toVar();
      const r = normalize(cross(vec3(0, 1, 0), f)).toVar();
      const v = cross(f, r);
      const q = point.xyz.sub(d.mul(dot(point.xyz, f).div(max(dot(d, f), 0.01))));
      const uv = vec2(dot(q, r), dot(q, v).div(halfHeight(f.y)).negate()).mul(0.5).add(0.5);
      const at = index.add(uv.clamp(1 / FRAME, 1 - 1 / FRAME)).div(GRID);
      const a = texture(atlases[0].texture, at).depth(int(point.w.add(0.5))).level(1).toVar();
      return a.a.mul(seeThrough(a.g.div(max(a.a, 0.02)))).greaterThan(shadowNoise().mul(0.5).add(0.2));
    })();
    return material;
  }
  /** The camera of the picture, also while the shadow maps are drawn. */
  const cameraOfView = uniform(new THREE.Vector3());
  const min1 = (a, b) => select(a.lessThan(b), a, b);
  const inverseRoot = (k) => pow(max(k, 0.05), -0.4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);

  return {
    range, cameraOfView, geometry, material: impostorMaterial(), shadow: shadowMaterial(), grid: GRID,
    get pending() { return jobs.length; },
    /** Photographs a model (again); it keeps its layer. */
    request(model) {
      if (jobs.some((j) => j.model === model && j.view === 0)) return true;
      let layer = used.indexOf(model);
      if (layer < 0) layer = used.indexOf(null);
      if (layer < 0) {
        // no room: borrow the pictures of a related model
        const kin = tables.models.find((m) => m.impostor >= 0 && m.species === model.species) ?? tables.models.find((m) => m.impostor >= 0 && m.spec.kind === model.spec.kind);
        if (!kin) return false; // layers reserved, but no matching photo has finished yet
        model.impostor = kin.impostor;
        tables.writeInfo(model);
        return true;
      }
      used[layer] = model;
      jobs.push({ model, layer, view: 0 });
      return true;
    },
    /** Works off the queue: `views` pictures per frame. */
    update(views) {
      let left = views;
      let changed = false;
      while (jobs.length && left > 0) {
        const before = jobs[0].view;
        const done = photograph(jobs[0], left);
        left -= jobs[0].view - before;
        if (done) {
          jobs.shift();
          changed = true;
        }
      }
      // The backend rebuilds every layer, even when only one model changed.
      if (changed) for (const atlas of atlases) renderer.backend.generateMipmaps(atlas.texture);
    },
    dispose() {
      for (const t of [...atlases, photo]) t.dispose();
      shrink.dispose();
      for (const m of [leafMesh, woodMesh]) { m.geometry.dispose(); m.material.dispose(); }
      geometry.dispose();
      this.material.dispose();
      this.shadow.dispose();
    },
  };
}

/** Colour factor of a single tree: brightness of its crown in the photo and a hue of its own. */
export const tintOf = (tint, random) => {
  const hue = fract(random.mul(7.31)).sub(0.5);
  return vec3(hue.mul(0.3).add(1), hue.mul(0.08).add(1), hue.mul(-0.16).add(1)).mul(mix(float(1), tint, 0.55));
};
/** The same on the CPU, for the grown models. */
export function tintJs(tint, random, out, o) {
  const hue = ((random * 7.31) % 1) - 0.5;
  const k = 1 + (tint / 128 - 1) * 0.55;
  out[o] = (1 + hue * 0.3) * k;
  out[o + 1] = (1 + hue * 0.08) * k;
  out[o + 2] = (1 - hue * 0.16) * k;
}
