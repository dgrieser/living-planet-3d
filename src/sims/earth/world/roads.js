/**
 * Roads, pavements, kerbs, squares, paths and rails: baked surfaces with crisp edges (tools/earth-pipeline/PRODUCTS.md, roads/),
 * one mesh per chunk of 1024 m, all with one material. The shader knows for every point how far the edge of its strip is and
 * what lies beyond it (`pEdge`): grit and grass eat into free edges, gutters run along kerbs, traffic polishes the wheel tracks.
 * Far away the aerial photo shows the roads anyway: the meshes dissolve into it.
 */
import { detailTier } from '../core/quality.js';
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, dFdx, dFdy, dot, float, floor, fract, int, length, luminance,
  mat4, max, min, mix, modelViewMatrix, normalize, positionLocal, positionWorld, renderGroup, saturate, select, sign, smoothstep, step, uniform, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';
import { nordbyPaint, PAINT_AREAS, paintAt } from './nordbyPaint.js';
import { fitRoads } from '../data/fanoePaths.js';
import { quayWalkAt } from './landmarks/quay.js';
import { advanceFade } from './lod.js';

const CHUNK = 1024;

/**
 * By material code: scanned layer, laid (texture follows the road), porosity, puddles, snow that stays, relief,
 * soft = width (m) of the frayed transition at a free edge, photo = how much of the aerial photo's colour is taken.
 */
const LOOK = [
  { name: 'asphalt road', layer: 'asphalt', porosity: 0.55, puddles: 0.8, snow: 0.2, relief: 0.8, soft: 0.05, photo: 0.45 },
  { name: 'worn asphalt', layer: 'asphalt_worn', porosity: 0.6, puddles: 0.9, snow: 0.55, relief: 0.9, soft: 0.06, photo: 0.6, tone: 0.88 },
  { name: 'slabs', layer: 'paving_slabs', laid: 1, porosity: 0.6, puddles: 0.55, snow: 0.55, relief: 1, soft: 0, photo: 0.22, tone: 0.7 },
  { name: 'clinker', layer: 'paving_blocks', laid: 1, porosity: 0.6, puddles: 0.6, snow: 0.5, relief: 1, soft: 0.02, photo: 0.75, tone: 0.86 },
  { name: 'cobbles', layer: 'cobblestone', laid: 1, porosity: 0.45, puddles: 0.7, snow: 0.55, relief: 1.1, soft: 0.05, photo: 0.6 },
  { name: 'gravel', layer: 'gravel_fine', porosity: 0.6, puddles: 0.8, snow: 0.85, relief: 1, soft: 0.42, photo: 0.6 },
  { name: 'dirt', layer: 'dirt', porosity: 0.9, puddles: 1, snow: 0.85, relief: 1, soft: 0.5, photo: 0.6 },
  { name: 'kerb', layer: 'concrete', porosity: 0.6, puddles: 0, snow: 0.7, relief: 0.5, soft: 0, photo: 0, tone: 0.76 },
  { name: 'concrete', layer: 'concrete', porosity: 0.65, puddles: 0.5, snow: 0.7, relief: 0.9, soft: 0.03, photo: 0.3, tone: 0.76 },
  { name: 'ballast', layer: 'ballast', porosity: 0.6, puddles: 0, snow: 0.7, relief: 1.2, soft: 0.35, photo: 0.3 },
  { name: 'steel rail', layer: 'concrete', porosity: 0, puddles: 0, snow: 0.05, relief: 0, soft: 0, photo: 0 },
  { name: 'sleepers', layer: 'concrete', porosity: 0.7, puddles: 0, snow: 0.8, relief: 1, soft: 0, photo: 0 },
  { name: 'boardwalk', layer: 'dirt', laid: 1, porosity: 0.7, puddles: 0, snow: 0.9, relief: 0.4, soft: 0, photo: 0.2 },
  { name: 'grass track', layer: 'dirt', porosity: 0.8, puddles: 1, snow: 0.95, relief: 1, soft: 0.4, photo: 0.6 },
  { name: 'painted metal', layer: 'concrete', porosity: 0, puddles: 0, snow: 0.2, relief: 0, soft: 0, photo: 0 },
  { name: 'compacted shell gravel', layer: 'gravel_fine', porosity: 0.74, puddles: 0.54, snow: 0.85, relief: 0.85, soft: 0.18, photo: 0.24, tone: 1.28 },
];
/** Metres within which the meshes give way to the photo. */
const RANGE = { low: [300, 450], medium: [420, 650], high: [900, 1300], ultra: [1300, 1800] };
/** Metres up to which the vertical faces of a chunk are drawn. */
const SIDES = 260;
/** Fanø's outer beach: its inner edge as x at every 2000 m of z from −6000 (area frame); drifting sand lies on the roads near it. */
const BEACH = { fanoe: [-3320, -3019, -1733, -729, 31, 737, 1700] };

export async function create(ctx) {
  const { world, env, surfaces: kit, terrain } = ctx;
  const scans = ctx.materials.get('ground');
  const base = `${ctx.sources.base}roads/`;
  const index = await fetch(`${base}index.json`).then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('html') ? r.json() : null)).catch(() => null);
  if (!scans || !index?.chunks?.length) return null;
  const available = new Set(index.chunks);
  const range = uniform(new THREE.Vector2(...(RANGE[detailTier(ctx.quality)] ?? RANGE.high))).setGroup(renderGroup);
  const fade = uniform(1).onObjectUpdate(({ object }) => object.userData.fade ?? 1);
  const harbour = ctx.areaId === 'fanoe' ? nordbyPaint() : null;
  const material = createMaterial();
  const chunks = new Map();
  const arrivals = [];
  let nextId = 0;
  const pending = new Map();
  const worker = new Worker(new URL('./roadWorker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: { id, result, error } }) => {
    const chunk = pending.get(id);
    if (!chunk) return; // the camera moved away
    pending.delete(id);
    if (error) console.warn('earth roads:', chunk.key, error);
    if (result) arrivals.push([chunk, result]);
    else chunk.state = 'empty';
  };
  const stats = { chunks: 0, triangles: 0 };

  function createMaterial() {
    const danish = ctx.areaId === 'fanoe' ? 1 : 0;
    const layerOf = uniformArray(LOOK.map((l) => Math.max(0, scans.index(l.layer))), 'float');
    const lookA = uniformArray(LOOK.map((l) => new THREE.Vector4(l.porosity, l.puddles, l.snow, l.relief)), 'vec4');
    const lookB = uniformArray(LOOK.map((l) => new THREE.Vector4(l.laid ?? 0, l.soft, l.photo, l.tone ?? 1)), 'vec4');
    const clinker = scans.index('clinker');
    const bump = 2.2 / ctx.quality.tileSegments; // m: 7 cm on phones, 4 cm on computers
    const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    material.name = 'roads';

    // The cells of the terrain are several metres wide and may stand above the road by some centimetres, far away by a pixel or
    // so: the road is drawn as if it were lifted by that much.
    material.vertexNode = Fn(() => {
      const view = modelViewMatrix.mul(vec4(positionLocal, 1)).toVar();
      const clip = cameraProjectionMatrix.mul(view).toVar();
      const d = length(view.xyz).toVar();
      const facing = abs(dot(attribute('normal', 'vec3'), positionWorld.sub(cameraPosition).div(max(d, 0.1))));
      const nearer = clamp(max(d.mul(0.0012), bump).div(max(facing, 0.01)).div(max(d, 0.1)), 0.0006, 0.05).mul(smoothstep(0.5, 2, d));
      const moved = cameraProjectionMatrix.mul(vec4(view.xyz.mul(float(1).sub(nearer)), 1)).toVar();
      return vec4(clip.xy, moved.z.div(moved.w).mul(clip.w), clip.w);
    })();

    /** Coverage of a painted line: how much of a pixel of size `f` lies within ± half of `x` = 0. */
    const line = (x, half, f) => min(saturate(float(half).sub(abs(x)).div(f).add(0.5)), float(half).mul(2).div(f));
    /** Coverage of dashes along v. */
    const dashes = (v, on, off, f) => {
      const period = on + off;
      return mix(line(fract(v.div(period)).sub(0.5).mul(period), on / 2, f), float(on / period), smoothstep(period * 0.42, period, f));
    };
    const beach = BEACH[ctx.areaId];

    /** columns: colour and roughness; normal (drawing frame) and occlusion; metalness */
    const shade = Fn(() => {
      const position = positionWorld;
      const p = position.xz.add(env.anchorXZ).toVar();
      const distance = length(cameraPosition.sub(position)).toVar();
      const strip = attribute('roadUv', 'vec3').toVar();
      const info = attribute('roadInfo', 'vec4');
      const edge = attribute('roadEdge', 'vec4').toVar();
      const mat = int(info.x.mul(255).add(0.5)).toVar();
      const mark = int(info.y.mul(255).add(0.5)).toVar();
      if (danish) If(info.z.greaterThan(0.5), () => { mat.assign(15); });
      const u = strip.x;
      const v = strip.y;
      const w = strip.z;
      const flat = normalize(attribute('normal', 'vec3')).toVar();
      // some of the small steps between two surfaces look into the ground: nobody can see them from there
      const toEye = cameraPosition.sub(position);
      flat.assign(select(abs(flat.y).lessThan(0.5).and(dot(flat, toEye).lessThan(0)), flat.negate(), flat));
      // where the road follows the ground, the ground knows its slope better than the rounded corners of the triangles do
      const land = ctx.terrain.window.normal(position.xz).xyz.toVar();
      flat.assign(normalize(mix(flat, land, smoothstep(0.9965, 0.999, dot(flat, land)))));
      const random = kit.dither(5).toVar();
      const a = lookA.element(mat).toVar();
      const b = lookB.element(mat).toVar();
      const n8 = kit.noiseAt(p, 8).toVar();
      const n64 = kit.noiseAt(p, 64).toVar();
      const n2 = kit.noiseAt(p, 2).toVar();

      const dpx = dFdx(p).toVar();
      const dpy = dFdy(p).toVar();
      const dsx = dFdx(strip).toVar();
      const dsy = dFdy(strip).toVar();
      const centerWidth = max(length(vec2(dsx.x, dsy.x).sub(vec2(dsx.z, dsy.z).mul(0.5))), 0.002).toVar();
      const rise = vec2(dFdx(position.y), dFdy(position.y)).toVar();
      const fu = max(length(vec2(dsx.x, dsy.x)), 0.002).toVar();
      const fv = max(length(vec2(dsx.y, dsy.y)), 0.002).toVar();
      const footprint = max(length(dpx), length(dpy)).toVar();
      // directions across (u) and along (v) the road on the ground
      const det = dsx.x.mul(dsy.y).sub(dsy.x.mul(dsx.y)).toVar();
      const usable = abs(det).greaterThan(1e-12);
      const alongU = dpx.mul(dsy.y).sub(dpy.mul(dsx.y)).mul(sign(det)).toVar();
      const alongV = dpy.mul(dsx.x).sub(dpx.mul(dsy.x)).mul(sign(det)).toVar();
      const eu = select(usable, alongU.div(max(length(alongU), 1e-9)), vec2(1, 0)).toVar();
      const ev = select(usable, alongV.div(max(length(alongV), 1e-9)), vec2(0, 1)).toVar();

      // --- edges
      const ribbon = step(0.01, w).toVar();
      const right = w.sub(u).toVar();
      const free = mix(float(1).sub(edge.x).mul(1.6), min(u.add(float(1).sub(edge.x).mul(5)), right.add(float(1).sub(edge.y).mul(5))), ribbon).toVar();
      const kerb = mix(float(5), min(u.add(float(1).sub(edge.z).mul(5)), right.add(float(1).sub(edge.w).mul(5))), ribbon).toVar();
      const fray = n2.b.mul(0.43).add(n8.r.mul(0.38)).add(n64.g.mul(0.19)).toVar();
      const across = abs(u.sub(w.mul(0.5))).toVar();
      const keep = float(1).toVar();
      // Only open verges fray. Keep a clean join at kerbs and between
      // adjoining paved strips. A broad scuff and finer grit break the edge.
      const verge = max(b.y, select(mat.lessThanEqual(4).or(mat.equal(8)), 0.115, 0)).toVar();
      If(verge.greaterThan(0.001), () => {
        const soft = max(verge, min(footprint.mul(0.5), 0.55));
        keep.assign(smoothstep(-0.2, 1, free.div(soft).add(fray.sub(0.5).mul(2.8))));
      });
      // tracks: two ruts, grass between them
      const track = ribbon.mul(step(2.2, w)).mul(step(w, 4.6));
      const middle = float(1).sub(smoothstep(0.18, 0.5, across.add(fray.sub(0.5).mul(0.5)))).mul(track).toVar();
      const rut = float(1).sub(smoothstep(0.2, 0.42, abs(across.sub(0.8)).add(fray.sub(0.5).mul(0.35)))).mul(track).toVar();
      If(mat.equal(13), () => { keep.assign(select(w.greaterThan(2.2), rut.mul(0.95), keep.mul(0.6))); });
      If(mat.equal(5).or(mat.equal(6)), () => { keep.mulAssign(float(1).sub(middle.mul(smoothstep(0.35, 0.6, n64.g)).mul(0.92))); });
      // out on the beach a track is no more than the ruts of the last cars in the sand
      const inland = float(1e5).toVar();
      if (beach) {
        const at = clamp(position.z.add(env.anchor.z).div(2000).add(3), 0, beach.length - 1.001).toVar();
        const line = beach.slice(1).reduce((sum, x, i) => sum.add(clamp(at.sub(i), 0, 1).mul(x - beach[i])), float(beach[0]));
        inland.assign(position.x.add(env.anchor.x).sub(line).mul(0.93));
        // At Kirkevejen the general coastline runs behind the last dune.
        // Measure from the actual asphalt end, along the beach access.
        const delta = position.xz.add(env.anchor.xz).sub(vec2(-1761, -2255));
        const local = smoothstep(36, 82, length(delta)).oneMinus();
        inland.assign(mix(inland, dot(delta, vec2(0.787, -0.618)), local));
        const sand = smoothstep(5, 10.5, inland.add(n8.r.sub(0.5).mul(6)).add(n2.g.sub(0.5).mul(2))).oneMinus();
        const hard = mat.lessThan(5).or(mat.equal(7)).or(mat.equal(8));
        If(hard, () => { keep.mulAssign(sand.mul(local).oneMinus()); });
      }
      const onSand = smoothstep(-1, 15, inland).oneMinus().mul(select(mat.equal(5).or(mat.equal(6)).or(mat.equal(13)), 1, 0)).toVar();
      keep.assign(mix(keep, rut.mul(smoothstep(0.25, 0.6, n64.r.mul(0.6).add(n8.g.mul(0.4)))).mul(0.6), onSand));
      if (danish) keep.mulAssign(info.w.oneMinus()); // worn footpath continues in the ground cover
      // the photo takes over
      const gone = max(fade.oneMinus(), smoothstep(range.x, range.y, distance));
      Discard(keep.lessThan(random.mul(0.98).add(0.01)).or(gone.greaterThan(random.oneMinus())));

      // --- the scanned surface, along the road where it was laid
      const laid = b.x.greaterThan(0.5);
      // sides of bridges and kerbs: along the wall and up
      const wall = abs(flat.y).lessThan(0.5);
      const level = normalize(vec2(flat.z.negate(), flat.x).add(vec2(1e-6, 0))).toVar();
      const q = select(wall, vec2(dot(p, level), position.y), select(laid, strip.xy, p)).toVar();
      const dx = select(wall, vec2(dot(dpx, level), rise.x), select(laid, dsx.xy, dpx)).toVar();
      const dy = select(wall, vec2(dot(dpy, level), rise.y), select(laid, dsy.xy, dpy)).toVar();
      // the photo's colour in the middle of the road: roofs and trees lean over its edges
      const middleOf = position.xz.add(eu.mul(w.mul(0.5).sub(u)).mul(ribbon));
      const photo = terrain.window.photo(middleOf, float(3)).toVar();
      // … which shows nothing of walls and the underside of bridges
      const seen = float(1).sub(smoothstep(230, 330, distance)).mul(step(0.5, flat.y)).toVar();
      const layer = layerOf.element(mat).toVar();
      // red bricks where the photo shows red paving
      const red = smoothstep(1.5, 1.95, photo.r.div(max(photo.b, 0.01))).mul(seen).mul(ribbon);
      If(mat.equal(3).and(red.greaterThan(kit.dither(7))), () => { layer.assign(clinker); });
      // gutters of small concrete stones along the kerbs of the streets
      const gutter = float(1).sub(smoothstep(0.29, 0.31, kerb)).mul(step(int(mat).toFloat(), 1.5)).toVar();
      If(gutter.greaterThan(0.5), () => { layer.assign(scans.index('concrete')); });
      const s = kit.sampleScan(scans, layer, q, { regular: b.x, random: kit.dither(6), dx, dy });
      const L = env.lightDir;
      const own = kit.selfShade(s, select(wall, vec2(dot(L.xz, level), L.y), select(laid, vec2(dot(L.xz, eu), dot(L.xz, ev)), L.xz)), dot(L, flat)).toVar();
      const mean = scans.mean.element(int(layer)).toVar();
      // the photo's colour: hue fully, brightness only in part – it holds shadows and cars
      const ratio = photo.div(max(mean, 0.01)).toVar();
      const bright = max(luminance(photo).div(max(luminance(mean), 0.01)), 0.02).toVar();
      const hue = mix(vec3(1), ratio.div(bright), select(mat.equal(3), float(0.8), float(0.45))).toVar();
      hue.y.assign(min(hue.y, hue.x.add(hue.z).mul(0.505))); // paving is never green, the trees above it are
      const tint = hue.mul(clamp(bright, 0.72, 1.3)).toVar();
      const color = s.color.mul(mix(vec3(1), clamp(tint, 0.6, 1.5), b.z.mul(seen).mul(float(1).sub(gutter)))).mul(b.w).toVar();
      const roughness = s.roughness.toVar();
      const ao = s.ao.toVar();
      const height = s.height.toVar();
      const metal = float(0).toVar();
      const keepSnow = a.z.toVar();
      const puddles = a.y.toVar();
      const relief = a.w.mul(float(1).sub(smoothstep(60, 260, distance).mul(0.7))).toVar();
      color.mulAssign(n64.r.mul(0.44).add(n8.g.mul(0.3)).add(n64.b.mul(n8.a).mul(0.2)).add(0.58));

      // --- traffic: every lane has two polished tracks and a dark line of oil between them
      const wide = step(4.6, w);
      const lane = mix(across, abs(across.sub(w.mul(0.25))), wide).toVar();
      const wheel = float(1).sub(smoothstep(0.12, 0.42, abs(lane.sub(0.82)).add(n8.r.sub(0.5).mul(0.1)).add(n2.g.sub(0.5).mul(0.08)))).mul(ribbon).mul(step(2.6, w)).toVar();
      const drip = float(1).sub(smoothstep(0.05, 0.4, lane)).mul(ribbon).mul(step(2.6, w)).mul(n64.b.mul(0.8)).toVar();
      const isRoad = step(int(mat).toFloat(), 1.5).toVar();
      If(isRoad.greaterThan(0.5).and(gutter.lessThan(0.5)), () => {
        // (here more, there less: even bands would shine like rails under a low sun)
        const trodden = wheel.mul(smoothstep(0.3, 0.75, n64.b.mul(0.7).add(n8.a.mul(0.35)))).toVar();
        color.assign(kit.tarmac({ color, ratio: s.ratio, p, footprint, n2, n8, n64 }));
        color.mulAssign(trodden.mul(-0.12).add(1).mul(drip.mul(-0.16).add(1)).mul(0.86));
        roughness.subAssign(trodden.mul(0.03));
        // repairs: rectangles of younger asphalt with a sealed seam
        const at = vec2(v.div(14.5), u.div(max(w.mul(0.5), 2.2))).toVar();
        const cell = floor(at).toVar();
        const h = kit.hash2(cell.add(vec2(w.mul(3.1).floor(), 7))).toVar();
        const h2 = kit.hash2(cell.add(31.7)).toVar();
        const in2 = vec2(fract(at.x).sub(h.y.mul(0.5).add(0.25)).mul(14.5), fract(at.y).sub(h2.x.mul(0.3).add(0.35)).mul(max(w.mul(0.5), 2.2))).toVar();
        const box = max(abs(in2.x).sub(h2.y.mul(2.6).add(0.5)), abs(in2.y).sub(h2.x.mul(0.45).add(0.3))).add(n2.r.sub(0.5).mul(0.015)).toVar();
        const some = step(0.66, h.x).mul(ribbon).mul(step(3.4, w)).toVar();
        const inside = saturate(box.negate().div(max(fv, fu)).add(0.5)).mul(some).toVar();
        color.mulAssign(mix(vec3(1), vec3(h2.x.mul(0.26).add(0.62)), inside));
        const seam = line(box, 0.02, max(fv, fu)).mul(some);
        color.mulAssign(seam.mul(-0.6).add(1));
        roughness.assign(mix(roughness, 0.42, seam));
        // cracks, some of them filled with bitumen
        const old = smoothstep(0.45, 0.7, n64.g).mul(float(1).sub(inside)).toVar();
        const crack = smoothstep(0.955, 0.985, n8.a.add(n2.b.sub(0.5).mul(0.05))).mul(old).mul(float(1).sub(smoothstep(0.02, 0.07, footprint))).toVar();
        color.mulAssign(crack.mul(-0.55).add(1));
        ao.mulAssign(crack.mul(-0.4).add(1));
        keepSnow.assign(mix(mix(a.z, 1, float(1).sub(smoothstep(0.35, 1.1, min(free, kerb)))), 0.02, wheel.mul(0.9).mul(mat.equal(0).select(float(1), 0.75))));
        puddles.mulAssign(wheel.mul(0.5).add(0.55));
      });

      // --- grit, leaves and moss gather along the edges
      const rim = min(free, kerb).toVar();
      const dust = smoothstep(0.33, 0, free.add(fray.sub(0.5).mul(0.32))).mul(step(0.001, verge));
      color.assign(mix(color, vec3(0.19, 0.145, 0.092).mul(n2.r.add(0.44)), dust.mul(0.38)));
      // (in some places more, in others none: an even band would look like a cord)
      const swept = smoothstep(0.3, 0.7, n8.g.mul(0.5).add(n64.g.mul(0.5))).toVar();
      const dirt = float(1).sub(smoothstep(0.01, mix(float(0.12), float(0.5), swept), rim.add(fray.sub(0.5).mul(0.35)))).mul(step(int(mat).toFloat(), 4.5)).mul(swept.mul(0.7).add(0.3)).toVar();
      color.assign(mix(color, vec3(0.118, 0.106, 0.086).mul(n2.b.mul(0.5).add(0.75)), dirt.mul(0.45)));
      const moss = dirt.mul(smoothstep(0.5, 0.72, n8.g.mul(0.6).add(n64.a.mul(0.4)))).mul(float(1).sub(height.mul(0.5)));
      color.assign(mix(color, vec3(0.05, 0.075, 0.02), moss.mul(0.6)));
      puddles.assign(mix(puddles, 1, float(1).sub(smoothstep(0.1, 0.5, kerb))));
      ao.mulAssign(smoothstep(0, 0.16, kerb).mul(0.45).add(0.55));
      // moss in the joints of quiet paving
      If(laid.and(mat.lessThan(5)), () => {
        const quiet = smoothstep(0.52, 0.75, n64.a);
        const joint = float(1).sub(smoothstep(0.2, 0.5, height));
        color.assign(mix(color, vec3(0.055, 0.075, 0.025), joint.mul(quiet).mul(0.55)));
        relief.mulAssign(1.15);
      });
      If(gutter.greaterThan(0.5), () => {
        const joint = max(line(fract(v.mul(2)).sub(0.5).mul(0.5), 0.004, fv), line(kerb.sub(0.15), 0.003, fu)).mul(float(1).sub(smoothstep(0.01, 0.05, footprint)));
        color.mulAssign(joint.mul(-0.5).add(1).mul(0.62));
      });

      // --- kerb stones, rails, sleepers, planks, painted metal
      If(mat.equal(7), () => {
        const joint = line(fract(v).sub(0.5), 0.005, fv).mul(float(1).sub(smoothstep(0.02, 0.08, footprint)));
        color.mulAssign(joint.mul(-0.6).add(1).mul(kit.hash2(floor(v.add(0.5)).mul(vec2(1.7, 9.2))).x.mul(0.22).add(0.66)));
        // faces: the slabs of paths and squares end in the same pale concrete as their top
        color.mulAssign(mix(n2.b.mul(0.3).add(1.15), 1, smoothstep(0.2, 0.6, flat.y.add(n2.b.mul(0.3)))));
      });
      If(mat.equal(10), () => {
        const top = smoothstep(0.7, 0.9, flat.y);
        color.assign(mix(vec3(0.11, 0.055, 0.032).mul(n2.b.mul(0.6).add(0.7)), vec3(0.46, 0.45, 0.44), top));
        roughness.assign(mix(0.85, 0.24, top));
        metal.assign(top.mul(0.95));
        ao.assign(1);
      });
      If(mat.equal(11), () => { color.mulAssign(vec3(0.62, 0.56, 0.5).mul(n8.b.mul(0.5).add(0.6))); });
      If(mat.equal(12), () => {
        // planks across the walk
        const plank = v.div(0.145).toVar();
        const h = kit.hash2(floor(plank).mul(vec2(3.1, 1.3))).toVar();
        const gap = line(fract(plank).sub(0.5).abs().sub(0.5).mul(0.145), 0.005, fv);
        const grain = kit.noiseAt(vec2(u.mul(0.4).add(h.x.mul(9)), v.mul(9)), 2).b;
        color.assign(vec3(0.21, 0.175, 0.135).mul(h.y.mul(0.35).add(0.75)).mul(grain.mul(0.5).add(0.75)).mul(gap.mul(-0.85).add(1)));
        roughness.assign(0.82);
        height.assign(0.5);
        relief.assign(0);
      });
      If(mat.equal(14), () => {
        color.assign(vec3(0.3, 0.33, 0.32).mul(n8.b.mul(0.16).add(0.9)));
        roughness.assign(0.45);
        ao.assign(1);
      });

      // --- paint
      const mapped = float(0).toVar();
      const edgeLines = () => line(min(u, right).sub(0.24), danish ? 0.05 : 0.06, fu).mul(step(5.2, w));
      if (harbour) {
        // p wraps every 8192 m. The surveyed markings need the actual area frame.
        const area = position.xz.add(env.anchor.xz);
        const inside = PAINT_AREAS.map(([x, z, width, depth]) => {
          const uv = area.sub(vec2(x, z)).div(vec2(width, depth));
          return min(uv.x, uv.y).greaterThan(0).and(max(uv.x, uv.y).lessThan(1));
        }).reduce((a, b) => a.or(b));
        If(inside, () => {
          // Exclude the raised slab and clinker footways, including
          // small triangles of pavement between the ferry lanes.
          If(mat.lessThanEqual(1).or(mat.equal(8)), () => {
            mapped.assign(paintAt(harbour, area, dpx, dpy, footprint, line));
          });
          // Supersede automatic markings only along the re-traced waterfront.
          const corridor = area.y.lessThan(-5415).select(122, area.y.lessThan(-5300).select(101, 79));
          If(area.x.greaterThan(corridor).and(area.y.greaterThan(-5573)), () => { mark.assign(0); });
        });
        // Strandvejen opposite Ny Form. Follow the road's own centre
        // through the beach bend. Paired short dashes across the shop
        // frontage turn into solid double lines into the curve.
        const shop = area.sub(vec2(-2511, -3743));
        If(abs(shop.x).lessThan(32).and(abs(shop.y).lessThan(32)), () => {
          const along = dot(shop, vec2(-0.691, 0.723));
          const cross = dot(shop, vec2(0.723, 0.691));
          If(mark.equal(3).and(abs(cross).lessThan(10)), () => {
            const centre = abs(u.sub(w.mul(0.5))).sub(0.118);
            const solid = along.greaterThan(7.7).or(along.lessThan(-10.8));
            const pair = line(centre, 0.048, centerWidth).mul(solid.select(float(1), dashes(along, 1, 0.65, fv)));
            // The edge paint wears away at the shop apron. Blend back
            // to the normal edge strokes well before the override ends.
            const edges = edgeLines().mul(smoothstep(8, 21, abs(along)));
            mapped.assign(max(pair, edges));
            mark.assign(0);
          });
          // The automatic bays on the hotel side ran through the hedge.
          If(mark.equal(5).and(cross.greaterThan(-12)), () => { mark.assign(0); });
        });
      }
      If(mark.greaterThan(0).or(mapped.greaterThan(0)), () => {
        const paint = float(0).toVar();
        const center = u.sub(w.mul(0.5));
        const f = fu;
        If(mark.equal(1), () => { paint.assign(line(center, 0.06, centerWidth).mul(danish ? dashes(v, 2.5, 5, fv) : dashes(v, 3, 6, fv))); });
        If(mark.equal(2), () => { paint.assign(line(center, 0.06, centerWidth)); });
        If(mark.equal(3), () => {
          const middleLine = line(center, 0.06, centerWidth).mul(danish ? dashes(v, 5, 10, fv) : dashes(v, 4, 8, fv));
          paint.assign(max(middleLine, edgeLines()));
        });
        If(mark.equal(4), () => { paint.assign(dashes(u, 0.5, 0.5, f).mul(smoothstep(0.15, 0.19, min(u, right)))); });
        If(mark.equal(5), () => {
          paint.assign(max(dashes(v, 0.1, 2.4, fv).mul(smoothstep(5.05, 5, u)), line(u.sub(5), 0.05, f)));
        });
        If(mark.equal(6), () => { paint.assign(line(min(u, right).sub(0.1), 0.05, f)); });
        If(mark.equal(7), () => {
          const mine = step(select(w.greaterThan(4.4), w.mul(0.5).add(0.1), float(0.3)), u).mul(step(0.2, right));
          const teeth = fract(u.div(0.75)).sub(0.5).mul(0.75);
          paint.assign((danish ? saturate(float(0.25).mul(float(1).sub(v.div(0.55))).sub(abs(teeth)).div(f).add(0.5)) : line(teeth, 0.25, f).mul(saturate(float(0.5).sub(v).div(fv).add(0.5)))).mul(mine));
        });
        If(mark.equal(8), () => { paint.assign(step(w.mul(0.5), u).mul(saturate(float(0.5).sub(v).div(fv).add(0.5)))); });
        paint.assign(max(paint, mapped));
        // worn by the wheels, broken where the asphalt is rough
        const worn = saturate(n2.b.mul(0.8).add(n8.r.mul(0.5)).sub(height.mul(0.25)).add(0.42).sub(wheel.mul(0.22))).toVar();
        paint.mulAssign(mix(float(0.78), smoothstep(0.3, 0.62, worn).mul(0.92), float(1).sub(smoothstep(20, 90, distance))));
        color.assign(mix(color, vec3(0.56, 0.56, 0.53), paint));
        roughness.assign(mix(roughness, 0.55, paint));
        relief.mulAssign(paint.mul(-0.6).add(1));
      });

      // --- sand from the beach
      if (beach) {
        const near = saturate(float(1).sub(inland.sub(60).div(380))).toVar();
        If(near.greaterThan(0.01), () => {
          const waves = n8.r.mul(0.6).add(n64.g.mul(0.5)).add(n2.r.mul(0.12)).toVar();
          const cover = smoothstep(0.86, 1.06, waves.add(near.mul(0.42)).sub(smoothstep(0.1, 1.6, rim).mul(0.2)).sub(wheel.mul(0.12))).max(onSand).toVar();
          color.assign(mix(color, vec3(0.43, 0.38, 0.292).mul(n2.b.mul(0.25).add(0.86)).mul(onSand.mul(-0.2).add(1)), cover));
          roughness.assign(mix(roughness, 0.9, cover));
          relief.mulAssign(cover.mul(-0.6).add(1));
        });
      }

      // --- normal: the scan's axes are east and south, or across and along the road
      const bump = select(laid, eu, vec2(1, 0)).mul(s.normal.x).sub(select(laid, ev, vec2(0, 1)).mul(s.normal.y)).mul(relief).toVar();
      // on vertical faces the relief would point nowhere
      bump.mulAssign(smoothstep(0.3, 0.7, flat.y));
      const normal = normalize(vec3(flat.x.add(bump.x), flat.y.mul(s.normal.z), flat.z.add(bump.y))).toVar();

      const out = kit.weather({ color: max(color, 0.004), normal, roughness, ao }, { p, height, porosity: a.x, puddles, keepSnow, distance });
      return mat4(vec4(out.color, out.roughness), vec4(out.normal, out.ao), vec4(metal, own, 0, 0), vec4(0));
    })().toVar();

    material.colorNode = shade.element(0).xyz;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
    material.roughnessNode = shade.element(0).w;
    material.aoNode = shade.element(1).w.mul(ctx.enclosure.at());
    material.metalnessNode = shade.element(2).x;
    material.receivedShadowNode = (shadow) => shadow.mul(shade.element(2).y);
    return material;
  }

  function build(chunk, { meta, index, floats, bytes, low, high }) {
    if (ctx.areaId === 'fanoe') fitRoads(chunk.cx, chunk.cz, index, floats, bytes);
    // The road bake drapes a pavement over the retaining wall and stairs.
    // Cull just those slabs and kerbs, keeping the top/side draw ranges.
    if (ctx.areaId === 'fanoe' && chunk.cx === 0 && chunk.cz === -6) {
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i], b = index[i + 1], c = index[i + 2];
        const surface = bytes[a * 12 + 4];
        if (surface !== 2 && surface !== 7) continue;
        const x = (floats[a * 6] + floats[b * 6] + floats[c * 6]) / 3;
        const z = (floats[a * 6 + 2] + floats[b * 6 + 2] + floats[c * 6 + 2]) / 3 + chunk.cz * CHUNK;
        if (Number.isFinite(quayWalkAt(x, z, 1.65))) index[i + 1] = a;
      }
    }
    const geometry = new THREE.BufferGeometry();
    const big = new THREE.InterleavedBuffer(floats, 6);
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(big, 3, 0));
    geometry.setAttribute('roadUv', new THREE.InterleavedBufferAttribute(big, 3, 3));
    const normals = new THREE.InterleavedBuffer(new Int8Array(bytes.buffer), 12);
    const flags = new THREE.InterleavedBuffer(bytes, 12);
    geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(normals, 4, 0, true));
    geometry.setAttribute('roadInfo', new THREE.InterleavedBufferAttribute(flags, 4, 4, true));
    geometry.setAttribute('roadEdge', new THREE.InterleavedBufferAttribute(flags, 4, 8, true));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, (low + high) / 2, CHUNK / 2), Math.hypot(CHUNK / 2 + 30, CHUNK / 2 + 30, (high - low) / 2 + 2));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'roads';
    mesh.receiveShadow = true;
    mesh.position.set(chunk.cx * CHUNK, 0, chunk.cz * CHUNK);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    chunk.triangles = [meta.tops, meta.triangles];
    mesh.userData.fade = ctx.state.fast ? 1 : 0;
    chunk.mesh = mesh;
    world.add(mesh);
  }

  const away = (chunk, eye) => Math.hypot(Math.max(0, Math.abs(eye.x - (chunk.cx + 0.5) * CHUNK) - CHUNK / 2), Math.max(0, Math.abs(eye.z - (chunk.cz + 0.5) * CHUNK) - CHUNK / 2));

  function drop(chunk) {
    if (pending.delete(chunk.id)) worker.postMessage({ id: chunk.id });
    chunk.state = 'gone';
    if (chunk.mesh) {
      world.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
    chunks.delete(chunk.key);
  }

  function stream(eye, agl, dt) {
    const reach = Math.sqrt(Math.max(0, range.value.y ** 2 - Math.max(0, agl) ** 2)) + 60;
    const n = Math.ceil(reach / CHUNK);
    const ex = Math.floor(eye.x / CHUNK);
    const ez = Math.floor(eye.z / CHUNK);
    if (agl < range.value.y) {
      for (let dz = -n; dz <= n; dz++) {
        for (let dx = -n; dx <= n; dx++) {
          const key = `${ex + dx}_${ez + dz}`;
          if (!available.has(key) || chunks.has(key)) continue;
          const chunk = { key, cx: ex + dx, cz: ez + dz, state: 'loading', id: nextId++ };
          if (away(chunk, eye) > reach) continue;
          chunks.set(key, chunk);
          pending.set(chunk.id, chunk);
          worker.postMessage({ id: chunk.id, url: `${base}${key}.bin.gz` });
        }
      }
    }
    for (const chunk of [...chunks.values()]) {
      const d = away(chunk, eye);
      if (d > reach * 1.3 + 500) drop(chunk);
      else if (chunk.mesh) {
        chunk.mesh.userData.fade = advanceFade(chunk.mesh.userData.fade, dt, ctx.state.fast);
        chunk.mesh.visible = d < reach && agl < range.value.y;
        // kerb faces, shoulders and skirts come last in the index and are too narrow to be seen from afar
        chunk.sides = Math.hypot(d, agl) < SIDES;
        chunk.mesh.geometry.setDrawRange(0, chunk.triangles[chunk.sides ? 1 : 0] * 3);
      }
    }
  }

  return {
    stats, material,
    get idle() { return arrivals.length === 0 && ![...chunks.values()].some((c) => c.state === 'loading'); },
    update({ eye, agl, dt }) {
      if (!ctx.state.hero) {
        if (chunks.size) for (const chunk of [...chunks.values()]) drop(chunk);
        return;
      }
      stream(eye, agl, dt);
      for (let k = ctx.state.fast ? 9 : 1; k > 0 && arrivals.length; k--) {
        const [chunk, result] = arrivals.shift();
        if (chunk.state === 'gone') continue;
        try {
          build(chunk, result);
          chunk.state = 'ready';
        } catch (error) {
          // a chunk of another format: the others go on
          chunk.state = 'empty';
          console.warn('earth roads:', chunk.key, error);
        }
      }
      stats.chunks = stats.triangles = 0;
      for (const chunk of chunks.values()) {
        if (!chunk.mesh?.visible) continue;
        stats.chunks++;
        stats.triangles += chunk.triangles[chunk.sides ? 1 : 0];
      }
    },
    dispose() {
      for (const chunk of [...chunks.values()]) drop(chunk);
      worker.terminate();
      harbour?.dispose();
      material.dispose();
    },
  };
}
