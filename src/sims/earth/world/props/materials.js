/**
 * The one material of all street furniture, fences and hedges. Every vertex names what it is made of (shape.js, `M`), its colour, how far
 * it is visible and which degree of detail it belongs to.
 */
import { detailTier } from '../../core/quality.js';
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, attribute, cameraPosition, cameraViewMatrix, cos, cross, dFdx, dFdy, dot, float, floor, fract, int, length, mat4, max, min, mix, normalize, output, positionLocal, positionView, positionWorld, renderGroup, saturate,
  select, sin, smoothstep, step, texture, uniform, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';
import { shadowNoise } from '../../core/noise.js';
import { shadowTexel } from '../../sky/shadows.js';
import { AFLOAT, FARTHEST, M, rangeCode } from './shape.js';

/** By kind: roughness, metalness, facade scan ('' = none) and its strength, dirt 0 … 1, snow that stays 0 … 1. */
const LOOK = {
  paint: [0.42, 0, '', 0, 0.35, 0.9], steel: [0.48, 0.75, '', 0, 0.4, 0.8], wood: [0.82, 0, 'timber_beam', 0.8, 0.5, 1], brick: [0.88, 0, 'brick_red', 0.9, 0.5, 1],
  stone: [0.9, 0, 'stone_wall', 1, 0.6, 1], glass: [0.07, 0, '', 0, 0.1, 0], concrete: [0.88, 0, 'concrete_panel', 0.7, 0.8, 1], plastic: [0.5, 0, '', 0, 0.35, 0.9],
  lamp: [0.25, 0, '', 0, 0, 0], sign: [0.4, 0, '', 0, 0.12, 0.3], mesh: [0.5, 0.3, '', 0, 0, 0], pickets: [0.82, 0, '', 0, 0.4, 0.4], rock: [0.9, 0, 'plaster_rough', 0.8, 0.9, 1],
  iron: [0.5, 0.35, '', 0, 0.5, 0.9], bars: [0.45, 0.2, '', 0, 0.2, 0], water: [0.03, 0, '', 0, 0, 0], signal: [0.3, 0, '', 0, 0, 0], fabric: [0.92, 0, '', 0, 0.2, 1],
  paling: [0.92, 0, '', 0, 0.3, 0.3], lattice: [0.5, 0.4, '', 0, 0, 0], leaf: [0.52, 0, '', 0, 0, 1], hedge: [0.62, 0, '', 0, 0, 1],
  boards: [0.82, 0, 'wood_planks', 0.8, 0.5, 1],
};

/** Metres from the camera up to which large things (masts, towers, boats) are drawn in detail. */
export const DETAIL = { low: 240, medium: 320, high: 420, ultra: 520 };
/** Metres from the camera where the detailed models give way to the simple ones. */
export const NEAR = { low: 30, medium: 42, high: 60, ultra: 80 };

export function createPropMaterial(ctx, signs) {
  const { env, surfaces: kit } = ctx;
  const scans = ctx.materials.get('facade');
  const leaves = ctx.materials.get('leaves');
  const danish = ctx.areaId === 'fanoe';
  const kinds = Object.keys(M).sort((a, b) => M[a] - M[b]).map((name) => LOOK[name]);
  const layerOf = uniformArray(kinds.map((l) => (l[2] ? scans.index(l[2]) : -1)), 'float');
  const lookA = uniformArray(kinds.map((l) => new THREE.Vector4(l[0], l[1], l[3], l[4])), 'vec4');
  const lookB = uniformArray(kinds.map((l) => l[5]), 'float');
  const near = uniform(NEAR[detailTier(ctx.quality)] ?? NEAR.high).setGroup(renderGroup);
  /** … as the bundle of a model tells it, so that both models dissolve at the same place */
  const detailOf = (id) => (rangeCode(DETAIL[id] ?? DETAIL.high) / 255) ** 2 * FARTHEST;
  const detail = uniform(detailOf(detailTier(ctx.quality))).setGroup(renderGroup);
  /** the eye in the drawing frame; cameraPosition is the light's own in the shadow pass */
  const eye = uniform(new THREE.Vector3()).setGroup(renderGroup);
  const layers = Object.fromEntries(['hornbeam', 'laurel', 'beech_dry', 'spruce'].map((n) => [n, Math.max(0, leaves.index(n))]));

  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  material.name = 'street furniture';

  const uv = attribute('propUv', 'vec2');
  const tint = attribute('propColor', 'vec4');
  const info = attribute('propInfo', 'vec4'); // range code, random, flag or sway, tier
  const kindOf = () => int(tint.w.mul(255).add(0.5));

  /** Coverage of bars of a width at a regular distance; averages where they get finer than a pixel (f = pixel size). */
  const bars = (x, period, width, f) => {
    const d = abs(fract(x.div(period)).sub(0.5)).mul(period);
    const sharp = saturate(float(width / 2).sub(d).div(f).add(0.5)).mul(min(1, float(width).div(f)));
    return mix(sharp, float(width / period), smoothstep(period * 0.35, period, f));
  };

  /** The clipped surface of a hedge: the dense middle of a scanned twig in every cell, turned at random; two such sheets lie over each other. */
  const sheet = (p, dx, dy, layer, turn, size) => {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const q = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c))).div(size).toVar();
    const cell = floor(q).toVar();
    const h = kit.hash2(cell.add(turn * 10)).toVar();
    const angle = h.x.mul(Math.PI * 2).add(turn).toVar();
    const [cc, ss] = [cos(angle).toVar(), sin(angle).toVar()];
    const spin = (v) => vec2(v.x.mul(cc).sub(v.y.mul(ss)), v.x.mul(ss).add(v.y.mul(cc)));
    const at = spin(fract(q).sub(0.5)).mul(0.25).add(vec2(0.25, 0.24)).add(vec2(floor(h.y.mul(1.999)), floor(fract(h.y.mul(7.3)).mul(1.999))).mul(0.5));
    const slopes = [spin(dx).mul(0.25 / size), spin(dy).mul(0.25 / size)];
    const n = texture(leaves.normal, at).depth(layer).grad(...slopes).toVar();
    const xy = n.rg.sub(0.5).toVar();
    return { leaf: texture(leaves.albedo, at).depth(layer).grad(...slopes).toVar(), ao: n.a, slope: vec2(xy.x.mul(cc).add(xy.y.mul(ss)), xy.y.mul(cc).sub(xy.x.mul(ss))) };
  };
  const spruce = () => tint.z.lessThan(0.1);
  const leafLayer = () => select(spruce(), float(layers.spruce), select(evergreen(), float(layers.laurel), select(env.leaves.greaterThan(info.y.mul(0.5).add(0.2)), float(layers.hornbeam), float(layers.beech_dry))));
  const evergreen = () => fract(tint.x.mul(7.31)).lessThan(0.42);
  /** Colour factor on the scanned leaves: seasons and differences from hedge to hedge. */
  const leafTint = () => {
    const own = fract(tint.x.mul(23.7)).toVar();
    const season = mix(mix(vec3(0.74, 0.74, 0.7), vec3(1.05, 1.1, 0.65), env.spring), vec3(1.7, 1.1, 0.45), env.autumn.mul(0.8));
    return select(evergreen().or(spruce()), vec3(0.74, 0.8, 0.7), select(env.leaves.greaterThan(info.y.mul(0.5).add(0.2)), season, vec3(0.92, 0.8, 0.66))).mul(own.mul(0.35).add(0.8));
  };

  // leaves tremble in the wind, boats and buoys ride on the tide and the swell
  const placed = Fn(() => {
    const at = positionLocal.toVar();
    const kind = kindOf().toVar();
    If(kind.equal(M.leaf), () => {
      const blow = min(length(env.wind), 14).mul(info.z).mul(0.0045).toVar();
      const t = env.time.mul(info.y.mul(3).add(5)).add(info.y.mul(80)).toVar();
      at.addAssign(vec3(sin(t), sin(t.mul(1.3)).mul(0.6), sin(t.mul(0.83).add(2))).mul(blow));
    });
    If(int(info.w.mul(255).add(0.5)).greaterThanEqual(AFLOAT), () => {
      at.y.addAssign(env.seaLevel.add(sin(env.time.mul(info.y.mul(0.4).add(0.9)).add(info.y.mul(40))).mul(min(env.waveHeight, 1.5)).mul(0.05)));
    });
    return at;
  });
  material.positionNode = placed();
  // posts and signs are thinner than the cells of the wider shadow maps and would lose their shadows there
  material.castShadowPositionNode = placed().add(attribute('normal', 'vec3').mul(min(shadowTexel(ctx.quality.shadowSize).mul(0.6), 0.14)));

  /** 1 where the thing is there: fades with the distance, holes of the patterned kinds. */
  const present = Fn(([noise]) => {
    const kind = kindOf().toVar();
    const p = uv.toVar();
    const dx = dFdx(p).toVar();
    const dy = dFdy(p).toVar();
    const random = noise.toVar();
    const d = length(positionWorld.sub(eye)).toVar();
    const range = info.x.mul(info.x).mul(FARTHEST);
    const tier = int(info.w.mul(255).add(0.5)).bitAnd(3).toVar();
    const swap = random.lessThan(smoothstep(near.mul(0.75), near, d).oneMinus()).toVar();
    const fade = random.mul(0.22).add(0.78).toVar();
    const from = select(tier.equal(0), swap, select(tier.equal(1), swap.not(), select(tier.equal(3), d.greaterThanEqual(detail.mul(fade)), int(1).equal(1))));
    const seen = from.and(d.lessThan(range.mul(fade))).toVar();
    If(seen, () => {
      const f = vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y))).max(0.0005).toVar();
      const cover = float(1).toVar();
      If(kind.equal(M.glass), () => { cover.assign(0.34); });
      If(kind.equal(M.pickets), () => { cover.assign(bars(p.x, 0.11, 0.07, f.x)); });
      If(kind.equal(M.bars), () => { cover.assign(bars(p.x, 0.125, 0.02, f.x)); });
      If(kind.equal(M.mesh), () => {
        const g = f.x.add(f.y).mul(0.75);
        const a = bars(p.x.add(p.y), 0.075, 0.0055, g);
        const b = bars(p.x.sub(p.y), 0.075, 0.0055, g);
        cover.assign(float(1).sub(float(1).sub(a).mul(float(1).sub(b))));
      });
      If(kind.equal(M.lattice), () => { cover.assign(bars(p.y.sub(0.04), 0.3, 0.007, f.y)); });
      If(kind.equal(M.paling), () => {
        const n = kit.noiseAt(vec2(p.x, p.x.mul(0.3)), 2).toVar();
        const wave = n.b.mul(0.02).add(p.x);
        cover.assign(max(bars(wave, 0.045, 0.024, f.x), bars(p.y.sub(0.35), 0.5, 0.02, f.y)).mul(step(p.y, n.b.mul(0.4).add(0.72))));
      });
      If(kind.equal(M.leaf), () => {
        cover.assign(smoothstep(0.3, 0.6, texture(leaves.albedo, p).depth(int(leafLayer().add(0.5))).grad(dx, dy).a));
        // from a few metres away the leaves of a twig run into one: gaps between them, or it would look like a single huge leaf
        const q = p.mul(13).toVar();
        const h = fract(sin(dot(floor(q), vec2(12.9898, 78.233)).add(info.y.mul(40))).mul(43758.5453)).toVar();
        const center = vec2(fract(h.mul(71.7)), fract(h.mul(33.1))).mul(0.3).add(0.35);
        cover.mulAssign(float(1).sub(step(h, 0.6).mul(smoothstep(0.012, 0.03, max(length(dx), length(dy)))).mul(smoothstep(0.7, 0.5, length(fract(q).sub(center))))));
      });
      seen.assign(cover.greaterThan(random.mul(0.98).add(0.01)));
    });
    return seen;
  });
  material.maskNode = present(kit.dither(1));
  material.maskShadowNode = present(shadowNoise());

  /** columns: colour and roughness; normal (drawing frame) and occlusion; emitted light and metalness */
  const shade = Fn(() => {
    const kind = kindOf().toVar();
    const p = positionWorld.xz.add(env.anchorXZ).toVar();
    const a = lookA.element(kind).toVar();
    const q = uv.toVar();
    const dx = dFdx(q).toVar();
    const dy = dFdy(q).toVar();
    const px = dFdx(positionWorld).toVar();
    const py = dFdy(positionWorld).toVar();
    const view = cameraPosition.sub(positionWorld).toVar();
    const distance = length(view).toVar();
    view.divAssign(max(distance, 0.01));
    const normal = normalize(attribute('normal', 'vec3')).toVar();
    const seed = info.y.toVar();
    const paint = tint.rgb.pow(2.2).toVar();
    const color = paint.toVar();
    const roughness = a.x.toVar();
    const metal = a.y.toVar();
    const ao = float(1).toVar();
    const height = float(0.5).toVar();
    const glow = vec3(0).toVar();
    const n4 = kit.noiseAt(vec2(positionWorld.y.add(env.anchor.y), p.x.add(p.y)), 4).toVar();
    const flat = normalize(cross(px, py)).toVar();
    flat.assign(select(dot(flat, view).lessThan(0), flat.negate(), flat));

    // white paint fills the grain of the wood and is renewed before it goes grey
    const white = smoothstep(0.5, 0.75, min(paint.r, paint.b)).mul(select(kind.equal(M.wood), float(1), float(0))).toVar();
    const layer = layerOf.element(kind).toVar();
    If(layer.greaterThanEqual(0), () => {
      const tile = scans.tile.element(int(layer)).toVar();
      const at = q.add(vec2(floor(seed.mul(8)).mul(0.37), 0)).div(tile);
      const s = scans.sample(layer, at, [dx.div(tile), dy.div(tile)]);
      const ratio = s.color.div(max(scans.mean.element(int(layer)), vec3(0.01)));
      color.assign(paint.mul(mix(vec3(1), ratio, a.z.mul(float(1).sub(white.mul(0.8))))));
      roughness.assign(mix(a.x, s.roughness, 0.6));
      ao.assign(mix(1, s.ao, 0.8));
      height.assign(s.height);
      // the scan's axes on the surface, from how position and coordinates change across the screen
      const t = px.mul(dy.y).sub(py.mul(dx.y)).toVar();
      const b = py.mul(dx.x).sub(px.mul(dy.x)).toVar();
      const g = select(dx.x.mul(dy.y).sub(dx.y.mul(dy.x)).lessThan(0), float(-1), float(1));
      normal.assign(normalize(normal.mul(s.normal.z).add(normalize(t.add(1e-9)).mul(g).mul(s.normal.x).mul(a.z)).add(normalize(b.add(1e-9)).mul(g).mul(s.normal.y).mul(a.z))));
    });

    If(kind.equal(M.sign), () => {
      color.assign(texture(signs.texture, q).grad(dx, dy).rgb);
    });
    If(kind.equal(M.glass), () => {
      color.assign(vec3(0.02, 0.026, 0.026));
      normal.assign(select(dot(normal, view).lessThan(0), normal.negate(), normal));
    });
    If(kind.equal(M.water), () => { color.mulAssign(0.35); normal.assign(normalize(vec3(n4.r.sub(0.5).mul(0.08), 1, n4.g.sub(0.5).mul(0.08)))); });
    // thin things seen from both sides
    If(kind.equal(M.fabric).or(kind.equal(M.mesh)).or(kind.equal(M.lattice)).or(kind.equal(M.bars)).or(kind.equal(M.pickets)).or(kind.equal(M.paling)), () => {
      normal.assign(select(dot(normal, view).lessThan(0), normal.negate(), normal));
    });
    If(kind.equal(M.pickets).or(kind.equal(M.paling)), () => { color.mulAssign(n4.b.mul(0.5).add(0.7)); });

    // --- hedges
    If(kind.equal(M.leaf).or(kind.equal(M.hedge)), () => {
      const layerNo = int(leafLayer().add(0.5)).toVar();
      const tone = leafTint().toVar();
      const patchy = kit.noiseAt(p.add(positionWorld.y.mul(0.7)), 4).toVar();
      If(kind.equal(M.leaf), () => {
        const t = texture(leaves.albedo, q).depth(layerNo).grad(dx, dy).toVar();
        const n = texture(leaves.normal, q).depth(layerNo).grad(dx, dy).toVar();
        const lift = select(spruce(), float(0.8), tint.y.sub(0.35).mul(1.7)).toVar();
        color.assign(t.rgb.mul(tone).mul(lift.mul(0.5).add(0.52)));
        ao.assign(n.a.mul(0.4).add(0.6).mul(lift.mul(0.25).add(0.75)));
        normal.assign(normalize(normal.add(flat.mul(0.35)).add(vec3(n.r.sub(0.5), 0, n.g.sub(0.5)).mul(0.7))));
      }).Else(() => {
        const one = sheet(q, dx, dy, layerNo, 0.5, 0.21);
        const two = sheet(q.add(vec2(3.7, 1.9)), dx, dy, layerNo, 2.3, 0.17);
        const top = smoothstep(0.35, 0.65, one.leaf.a).toVar();
        const under = smoothstep(0.35, 0.65, two.leaf.a);
        // the leaves inside the hedge are dark, those outside are drawn one by one close by
        const inner = mix(leaves.mean.element(layerNo).mul(0.36), two.leaf.rgb.mul(two.ao).mul(0.6), under);
        const deep = mix(float(0.86), float(1), smoothstep(14, 60, distance));
        color.assign(mix(inner, one.leaf.rgb.mul(one.ao.mul(0.85).add(0.2)), top).mul(tone).mul(deep));
        ao.assign(mix(float(0.6), one.ao.mul(0.35).add(0.65), top));
        const slope = mix(two.slope, one.slope, top).toVar();
        normal.assign(normalize(normal.add(vec3(slope.x, slope.y.negate(), slope.x.negate()).mul(1.5)).add(patchy.rgb.sub(0.5).mul(0.7))));
      });
      // leaves turned edge-on to the eye would mirror the low sun like white paper: none is flatter than 25° to the view
      const toEye = normalize(eye.sub(positionWorld)).toVar();
      normal.assign(normalize(normal.add(toEye.mul(max(0, float(0.42).sub(dot(normal, toEye)))))));
      roughness.assign(0.78);
      // (brighter than the scanned leaves: in the shade a hedge also lives on the light that comes through them)
      color.mulAssign(patchy.r.mul(0.6).add(patchy.b.mul(0.4)).add(0.5).mul(select(env.leaves.greaterThan(0.3).or(evergreen()), vec3(1.12, 1.42, 0.8), vec3(1.42))));
      // bare and dark at the foot
      const foot = smoothstep(0, 0.45, select(kind.equal(M.hedge), min(q.y, 1), float(1)));
      color.mulAssign(foot.mul(0.45).add(0.55));
      ao.mulAssign(foot.mul(0.35).add(0.65));
    });

    // --- lights
    const lit = env.night.mul(env.exposure).toVar();
    If(kind.equal(M.lamp), () => {
      // some lamps go out after one o'clock
      const out = info.z.greaterThan(0.5).and(env.localMinutes.greaterThan(60)).and(env.localMinutes.lessThan(300));
      color.assign(paint.mul(0.75));
      glow.assign(paint.mul(vec3(1, 0.86, 0.68)).mul(select(out, float(0), float(3.2))).mul(lit));
    });
    If(kind.equal(M.signal), () => {
      // which light: red, yellow or green lens; anything warm and bright is a fairy light
      const fairy = tint.r.greaterThan(0.9).and(tint.g.greaterThan(0.6));
      const phase = fract(env.time.div(64).add(seed)).mul(64).toVar();
      const red = tint.r.greaterThan(tint.g.mul(2));
      const yellow = tint.r.greaterThan(tint.b.mul(2)).and(red.not());
      const on = select(red, phase.lessThan(34), select(yellow, phase.greaterThan(32).and(phase.lessThan(34)).or(phase.greaterThan(60)), phase.greaterThan(34).and(phase.lessThan(60))));
      const hue = select(red, vec3(1, 0.07, 0.03), select(yellow, vec3(1, 0.5, 0.05), vec3(0.06, 1, 0.5)));
      const dim = mix(float(4.5), float(1.2), env.night);
      color.assign(paint.mul(select(fairy, float(1), float(0.12))));
      glow.assign(select(fairy, vec3(1, 0.62, 0.26).mul(9).mul(max(lit, env.exposure.mul(0.4))), hue.mul(select(on, dim, float(0))).mul(env.exposure)));
      roughness.assign(0.25);
    });

    // --- weathering: dust and algae, more on the north side and on top
    const dirt = a.w.mul(float(1).sub(white.mul(0.7))).toVar();
    color.mulAssign(mix(float(1), n4.g.mul(0.5).add(n4.b.mul(0.4)).add(0.55), dirt.mul(0.6)));
    const algae = saturate(normal.z.negate().mul(0.5).add(normal.y.mul(0.35)).add(n4.r).sub(0.75).mul(2)).mul(dirt.sub(0.4).max(0)).toVar();
    color.assign(mix(color, vec3(0.07, 0.085, 0.035), algae));
    metal.mulAssign(float(1).sub(algae));

    const out = kit.weather({ color, normal, roughness, ao }, { p, height, porosity: saturate(roughness.sub(0.35).mul(1.4)), puddles: 0, keepSnow: lookB.element(kind), distance });
    metal.mulAssign(step(length(out.color.sub(vec3(0.8, 0.83, 0.87))), 0.09).oneMinus());
    return mat4(vec4(out.color, out.roughness), vec4(out.normal, out.ao), vec4(min(glow, 3e4), metal), vec4(0));
  })().toVar();

  material.colorNode = shade.element(0).xyz;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
  material.roughnessNode = shade.element(0).w;
  material.aoNode = shade.element(1).w.mul(ctx.enclosure.at());
  material.metalnessNode = shade.element(2).w;
  material.emissiveNode = shade.element(2).xyz;
  // the leaves of hedges tremble: the temporal antialiasing holds them less long (flora/nodes.js, crisp)
  const leafy = select(kindOf().equal(M.leaf).or(kindOf().equal(M.hedge)), float(1), float(0));
  material.outputNode = vec4(output.rgb, float(1).sub(leafy.mul(float(1).sub(smoothstep(25, 110, positionView.z.negate())))));

  return {
    material,
    update(eyeAt, anchor) { eye.value.copy(eyeAt).sub(anchor); },
    near, detail,
    danish,
    dispose() { material.dispose(); },
  };
}
