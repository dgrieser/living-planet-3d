/**
 * Clouds: a ray-marched low deck (cumulus … stratus, by env.cloudType), two thin layers above it (altocumulus / altostratus,
 * cirrus) and, seen from space, the clouds of the whole globe.
 *
 * The clouds are kept at the full size of the picture. Every frame traces one ray for each block of 2 × 2 … 4 × 4 pixels
 * (`cloudBlock` of the quality tier), another pixel of the block each time; a resolve pass puts the rays where they belong in a
 * history that follows the camera and the wind. The history does not know the scene: it holds the light and transmittance of the whole
 * ray together with the distances at which the cloud begins and has its centre of mass, and the composite pass lets the
 * part in front of the scene through – so houses and hills cut clouds with sharp edges and nothing has to be repaired when
 * they move.
 *
 * Shapes live in "pattern" coordinates: metres in the area frame's plane, moving with the wind.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, Break, float, int, vec2, vec3, vec4, uniform, texture, texture3D, screenUV, floor, max, min, abs, sqrt, exp, clamp, mix, dot,
  normalize, length, log2, pow, acos, asin, atan, sin, cos, select, saturate, smoothstep, renderGroup, outputStruct, property,
} from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';
import { WGS84 } from '../model/geodesy.js';
import { createCloudNoise, rayJitter, EXTINCTION, MID_DEPTH, THIN, WEATHER_TILE } from './cloudNoise.js';
import { createGlobe } from './cloudGlobe.js';

const STRETCH = WGS84.a / WGS84.b;
/** all tiles divide this length (m), so pattern coordinates can wrap */
const WRAP = WEATHER_TILE * 3;
const SHAPE_TILE = 5120;
const DETAIL_TILE = 1024;
const CIRRUS_TILE = WRAP / 4;
const CELL_TILE = WRAP / 12;
const MID_HEIGHT = 4200;
const HIGH_HEIGHT = 9200;
/** the volume ends here (m), clouds beyond are lost in the haze */
const REACH = 170000;
/** camera heights between which the volume gives way to the globe's cloud field */
const SPACE = [32000, 70000];
/** side of the shadow map on the ground (m) near the ground; grows as the camera rises. Divides WRAP. */
const SHADOW_EXTENT = WRAP / 12;
const SUN_COLOR = [1.03, 1, 0.96];
/** brightness of the air in the shadow of the clouds: of single ones, and what a closed thin deck adds because it glows all over */
const AIR_SHADE = 0.36;
const AIR_GLOW = 1.15;
const LUMA = [0.2126, 0.7152, 0.0722];
/** camera heights (m) between which the clouds of the globe join in */
const GLOBE_FROM = [7200, 11000];

const shared = (value, type) => uniform(value, type).setGroup(renderGroup);
const wrap = (v, size = WRAP) => ((v % size) + size) % size;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mixed = (a, b, t) => a + (b - a) * t;
const hg = (c, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-4), 1.5));

/** The pixels of a block, each as far from the ones before it as possible (Bayer's order, and a knight's move for 3 × 3). */
const blockOrder = (n) => {
  if (n === 3) return [0, 4, 8, 1, 5, 6, 2, 3, 7].map((i) => [i % 3, Math.floor(i / 3)]);
  let cells = [[0, 0]];
  for (let size = 1; size < n; size *= 2) cells = [[0, 0], [1, 1], [1, 0], [0, 1]].flatMap(([x, y]) => cells.map((c) => [c[0] * 2 + x, c[1] * 2 + y]));
  return cells;
};

/** Where a view starts from; the pictures and the sky panorama use one each. */
const createObserver = () => ({
  /** pattern position (x, z wrapped at WRAP), height above the sea (y) */
  origin: shared(new THREE.Vector3()),
  /** the same for the two high layers, which drift with other winds: xy = mid, zw = high */
  upper: shared(new THREE.Vector4()),
  height: shared(100),
});

export async function create(ctx) {
  const { renderer, env, atmosphere, post } = ctx;
  const { quality } = ctx;
  const noise = await createCloudNoise(renderer);
  const shapeTex = texture3D(noise.shape);
  const detailTex = texture3D(noise.detail);
  const weatherTex = texture(noise.weather);
  const highTex = texture(noise.high);

  const u = {
    /** radius of the sphere at sea level (m) and up at the camera, in the stretched frame of the atmosphere */
    ground: float(WGS84.a),
    up: shared(new THREE.Vector3(0, 1, 0)),
    axis: shared(new THREE.Vector3(0, 1, 0)),
    /** pattern axes in the drawing frame */
    east: shared(new THREE.Vector3(1, 0, 0)),
    south: shared(new THREE.Vector3(0, 0, 1)),
    vertical: shared(new THREE.Vector3(0, 1, 0)),
    /** the light on the clouds: the Sun until it is well below the horizon, then the Moon */
    lightDir: shared(new THREE.Vector3(0, 1, 0)),
    lightE0: shared(4),
    /** 0 … 1 the sky is closed all around */
    closed: shared(0),
    base: shared(1200),
    top: shared(2400),
    /** low, mid, high */
    cover: shared(new THREE.Vector3()),
    type: shared(1),
    /** light on the undersides from below: ground bounce and towns (irradiance / π, pre-exposed) */
    bounce: shared(new THREE.Color(0, 0, 0)),
    evolve: shared(0),
    steps: shared(72, 'int'),
    lightSteps: shared(6, 'int'),
    airSteps: shared(6, 'int'),
    volume: shared(1),
    /** the clouds of the globe: 0 off … 1 */
    globe: shared(0),
    /** 0 … 1 the clouds' shadow in the air near the ground */
    shade: shared(0),
    /** brightness of the air in that shadow */
    airShade: shared(AIR_SHADE),
  };
  /** light through the clouds, from above */
  const shadowMap = {
    /** drawing frame → pattern: x, z offset; height of the drawing frame's origin (y) */
    offset: shared(new THREE.Vector3()),
    /** pattern position of its centre and its side */
    center: shared(new THREE.Vector2()), extent: shared(SHADOW_EXTENT),
    /** pattern metres the light travels sideways per metre it sinks */
    slope: shared(new THREE.Vector2()),
    /** pattern of the low deck → pattern of the middle layer */
    mid: shared(new THREE.Vector2()),
    /** 1 / mean dimming already contained in env.lightColor; 0 … 1 use of the map */
    gain: shared(1), on: shared(0),
    sample: shared(new THREE.Vector3()), alpha: shared(1),
  };
  const observer = createObserver();
  const groundObserver = createObserver();

  // --- shapes ---------------------------------------------------------------------------------------------------------

  /** Low deck: x margin, y height, zw bend the repeating billows using the larger weather field. */
  const column = (q, lod, broad) => {
    const w = weatherTex.sample(q.div(WEATHER_TILE)).level(lod).toVar();
    const c = u.cover.x;
    const cover = c.add(broad.sub(0.5).mul(c.mul(float(1).sub(c))).mul(1.1)).add(smoothstep(0.72, 1, c).mul(0.36));
    return vec4(mix(w.b, w.r, u.type).sub(float(1).sub(cover)), w.g, w.ag.sub(0.5).mul(vec2(3400, 520))).toVar();
  };
  /** Variation of the cover over tens of kilometres: a ray and its way to the light share one value. */
  const broadAt = (q) => weatherTex.sample(q.div(WRAP).add(vec2(0.37, 0.11))).level(0).a;

  /**
   * Margin by which a point lies inside a cloud: > 0 inside, −1 … 0 outside. `fine` (0 … 1) adds the small billows.
   * @returns vec4(margin, height within the deck 0 … 1, 0 in the creases between billows … 1 on their crests, how dense the cloud is)
   */
  const margin = (q, h, lod, broad, fine) => {
    const c = column(q, lod, broad);
    const thickness = u.top.sub(u.base);
    const y = h.sub(u.base).div(thickness).toVar();
    const inside = c.x.mul(1.25).toVar();
    // A heap is a dome: as high as it is wide, and the narrower the higher up. A layer has one height with gentle swells.
    const grow = c.y.mul(0.72).add(0.36).toVar();
    const rise = y.div(grow).toVar();
    const dome = inside.sub(rise.mul(rise).mul(0.5)).add(rise.mul(rise.oneMinus()).max(0).mul(0.1));
    const sheet = min(inside, c.y.mul(0.35).add(0.62).sub(y).mul(2.2));
    const p = vec3(q.x.add(c.z), h.sub(u.evolve), q.y.add(c.w)).toVar();
    const s = shapeTex.sample(p.div(SHAPE_TILE)).level(0).rg.toVar();
    const swell = s.r.mul(0.66).add(s.g.mul(0.34)).sub(0.5).toVar();
    // Heaps share one level where the vapour condenses, a little higher towards the rim. A layer hangs in shallow pouches.
    const lift = mix(c.y.sub(0.5).mul(0.2).add(swell.mul(0.5)).add(0.09).mul(min(float(900).div(thickness), 1)), max(float(0.3).sub(inside), 0).mul(0.14).add(s.g.mul(0.04)), u.type);
    const floorEdge = y.sub(max(lift, 0)).mul(mix(float(4), float(9), u.type)).toVar();
    // the sides boil more than the foot, and never so much that holes open in the body
    const boil = mix(float(0.5), smoothstep(0, 0.25, y).mul(0.28).add(0.5), u.type);
    const result = mix(sheet, dome, u.type).add(swell.mul(boil)).toVar();
    const crest = float(0.6).toVar();
    if (fine) {
      const surface = min(result, floorEdge);
      If(surface.greaterThan(-0.2).and(surface.lessThan(0.36)).and(fine.greaterThan(0.01)), () => {
        const d = detailTex.sample(p.div(DETAIL_TILE)).level(0).rg.toVar();
        const e = detailTex.sample(p.yzx.div(DETAIL_TILE / 4)).level(0).rg.toVar();
        // the smallest billows only show close by
        const f = detailTex.sample(p.zxy.div(DETAIL_TILE / 15)).level(0).rg.toVar();
        const close = saturate(fine.mul(2.4).sub(1.4)).toVar();
        // wisps where dry air mixes in from below, cauliflower on top
        const round = saturate(y.mul(5)).toVar();
        const coarse = mix(d.g.oneMinus(), d.r, round).toVar();
        const small = mix(e.g.oneMinus(), e.r, round).toVar();
        const tiny = mix(f.g.oneMinus(), f.r, round).toVar();
        const bump = coarse.sub(0.6).mul(0.32).add(small.sub(0.6).mul(0.17).mul(saturate(fine.mul(2).sub(0.6)))).add(tiny.sub(0.6).mul(0.075).mul(close)).mul(fine).toVar();
        result.addAssign(bump);
        floorEdge.addAssign(bump.mul(0.9));
        crest.assign(mix(float(0.6), saturate(coarse.mul(0.58).add(small.mul(0.42)).add(tiny.sub(0.5).mul(0.3).mul(close))), fine));
      });
    }
    // the flat base joins the body in a soft edge
    const joint = saturate(floorEdge.sub(result).div(0.24).mul(0.5).add(0.5)).toVar();
    // young and dying heaps are thin, layers have thick and thin places
    const dense = mix(c.y.mul(c.y).mul(1.5).add(0.3).mul(clamp(swell.mul(2.6).add(0.9), 0.3, 2)), smoothstep(-0.04, 0.32, inside).mul(0.75).add(0.25), u.type);
    return vec4(mix(floorEdge, result, joint).sub(joint.mul(joint.oneMinus()).mul(0.12)), y, crest, dense).toVar();
  };
  /** Extinction (1/m) from the margin and the height in the deck. */
  const extinction = (m) => smoothstep(0, mix(float(0.2), float(0.18), u.type), m.x).mul(saturate(m.y.mul(0.9).add(0.4)).mul(mix(float(0.35), float(1), smoothstep(0, 0.12, m.y)))).mul(mix(float(EXTINCTION[0]), float(EXTINCTION[1]), u.type)).mul(m.w);

  /** Altocumulus … altostratus at a pattern position of the middle layer: (p) → 0 gap … 1 cloud */
  const midField = (q, lod) => {
    const c = u.cover.y;
    const broad = highTex.sample(q.div(WRAP / 2)).level(0).b;
    const bias = broad.sub(1).add(c.mul(1.08).add(smoothstep(0.55, 1, c).mul(0.3))).toVar();
    // broken cells at the edge of a field grow together towards its middle
    return (p, fine = null) => {
      const cells = highTex.sample(p.div(CELL_TILE)).level(lod).g;
      const larger = highTex.sample(p.div(CELL_TILE * 3).add(0.4)).level(lod).g;
      const body = cells.mul(0.62).add(larger.mul(0.5)).sub(0.74).add(bias.mul(1.35)).mul(1.15).toVar();
      if (fine) {
        // each flake is made of smaller ones and frays at its rim
        const flakes = highTex.sample(p.div(CELL_TILE / 5).add(vec2(0.13, 0.57))).level(lod.add(Math.log2(5))).g;
        const frays = detailTex.sample(vec3(p, 90).div(640)).level(0).g;
        const threads = detailTex.sample(vec3(p.yx, 30).div(160)).level(0).g;
        body.addAssign(mix(float(0), flakes.sub(0.62).mul(0.34).add(frays.sub(0.5).mul(0.2)).add(threads.sub(0.5).mul(0.1)), fine.mul(saturate(float(1.35).sub(body)))));
      }
      return saturate(body).toVar();
    };
  };
  /** … and its optical depth: thin at the rim, thick in the middle of a cell. The few flakes of an almost empty layer are wisps, not scraps of paper. */
  const midDepth = (body) => body.mul(body.mul(0.75).add(0.25)).mul(mix(float(4), float(MID_DEPTH), smoothstep(0.5, 1, u.cover.y))).mul(smoothstep(0.03, 0.32, u.cover.y));

  // --- rays ---------------------------------------------------------------------------------------------------------------

  /** Distances along a ray from height `h0` to the sphere at height `at`: x near, y far; both −1 when it is missed. */
  const crossings = (h0, mu, at) => {
    const c = h0.sub(at).mul(u.ground.mul(2).add(h0).add(at));
    const b = u.ground.add(h0).mul(mu);
    const disc = b.mul(b).sub(c).toVar();
    const root = sqrt(max(disc, 0));
    // the stable pair of roots: one by the sum without cancellation, the other by their product
    const big = select(b.greaterThan(0), b.negate().sub(root), b.negate().add(root)).toVar();
    const other = c.div(select(abs(big).lessThan(1e-3), float(1e-3), big));
    return select(disc.lessThan(0), vec2(-1), vec2(min(big, other), max(big, other)));
  };
  /** Height above the sea at distance t. */
  const heightAt = (h0, mu, t) => {
    const r0 = u.ground.add(h0);
    const c = h0.mul(u.ground.mul(2).add(h0)).add(t.mul(r0.mul(mu).mul(2).add(t)));
    return c.div(sqrt(r0.mul(r0).add(t.mul(r0.mul(mu).mul(2).add(t)))).add(u.ground));
  };
  /** A view ray in the frame where the Earth is a sphere. Distances t there are `scale` × true ones; `flat` = pattern metres per t. */
  const rayFrame = (dir) => {
    const stretched = dir.add(u.axis.mul(dot(dir, u.axis).mul(STRETCH - 1))).toVar();
    const scale = length(stretched).toVar();
    const unit = stretched.div(scale).toVar();
    return { scale, unit, mu: dot(unit, u.up).toVar(), flat: vec2(dot(dir, u.east), dot(dir, u.south)).div(scale).toVar() };
  };
  /** Sun or Moon (pre-exposed irradiance) at height h (m), seen from the ray's distance t. */
  const lightAt = (h, muLight) => {
    const direct = atmosphere.transmittance(max(h, 0).div(1000), muLight).mul(u.lightE0).mul(vec3(...SUN_COLOR)).toVar();
    // scattered to and fro between closed decks and the sky above them it loses the colour of a low sun
    return mix(direct, vec3(0.955, 1, 1.075).mul(dot(direct, vec3(...LUMA))), u.closed);
  };

  // --- shadows on the ground ----------------------------------------------------------------------------------------------
  // The map repeats: a texel stays with its place in the pattern while the camera moves, and learns a little every time.
  const shadowSize = quality.cloudShadow;
  const shadowTarget = createTarget('cloud shadow', shadowSize, shadowSize, { wrapS: THREE.RepeatWrapping });
  shadowTarget.texture.wrapT = THREE.RepeatWrapping;
  const shadowPass = createPass('cloud shadow', Fn(() => {
    const at = screenUV.add(shadowMap.sample.xy).mul(shadowMap.extent).sub(shadowMap.center).toVar();
    const q = shadowMap.center.add(at.sub(floor(at.div(shadowMap.extent).add(0.5)).mul(shadowMap.extent))).toVar();
    const thickness = u.top.sub(u.base);
    const steps = 20;
    const path = thickness.mul(sqrt(dot(shadowMap.slope, shadowMap.slope).add(1))).div(steps);
    const noise = rayJitter(floor(screenUV.mul(shadowSize)), shadowMap.sample.z).toVar();
    const depth = float(0).toVar();
    const broad = broadAt(q).toVar();
    If(u.cover.x.greaterThan(0.005), () => {
      Loop(steps, ({ i }) => {
        const y = float(i).add(noise).div(steps).mul(thickness).toVar();
        depth.addAssign(extinction(margin(q.add(shadowMap.slope.mul(y)), u.base.add(y), float(0), broad, null)).mul(path));
        If(depth.greaterThan(6), () => { Break(); });
      });
    });
    If(u.cover.y.greaterThan(0.005), () => {
      const above = q.add(shadowMap.mid).add(shadowMap.slope.mul(max(float(MID_HEIGHT), u.top.add(700)).sub(u.base))).toVar();
      depth.addAssign(midDepth(midField(above, float(0))(above)).mul(0.6));
    });
    return vec4(exp(depth.negate()), 0, 0, shadowMap.alpha);
  })());
  shadowPass.material.transparent = true;
  const shadowNode = texture(shadowTarget.texture);
  /** Direct light through the clouds at a pattern position and height: x share that arrives, y 0 … 1 inside the map. */
  const shadowLookup = (p, h) => {
    const q = p.add(shadowMap.slope.mul(u.base.sub(h))).toVar();
    // both positions wrap: the shorter way round counts
    const away = q.sub(shadowMap.center).div(WRAP).toVar();
    away.assign(away.sub(floor(away.add(0.5))).mul(WRAP).div(shadowMap.extent));
    const edge = smoothstep(0.5, 0.4, max(abs(away.x), abs(away.y))).mul(shadowMap.on);
    const t = shadowNode.sample(q.div(shadowMap.extent)).level(0).r;
    return vec2(mix(t, float(1), smoothstep(u.base, u.top, h)), edge);
  };
  /** Direct light that reaches a point (drawing frame), relative to env.lightColor. */
  const shadowAt = (position) => {
    const s = shadowLookup(position.xz.add(shadowMap.offset.xz), position.y.add(shadowMap.offset.y)).toVar();
    return mix(float(1), min(s.x.mul(shadowMap.gain), 40), s.y);
  };
  /** Share of the direct light that the air at a pattern position gets. */
  const airLight = (p, h) => {
    const s = shadowLookup(p, h).toVar();
    return mix(float(1).div(shadowMap.gain), s.x, s.y);
  };
  /** Light scattered in the air when only `lit` of it lies in direct light: what is left comes from the grey clouds. */
  const shadeAir = (light, lit) => mix(vec3(0.94, 1, 1.1).mul(dot(light, vec3(...LUMA)).mul(u.airShade)), light, lit);

  // --- all layers along a ray ----------------------------------------------------------------------------------------------

  /**
   * Light and transmittance of all layers along a ray.
   * @returns {{ light, through, near, mean }} premultiplied radiance with the air in front, transmittance, distances (m)
   */
  function trace(view, dir, jitter, { steps, lightSteps, airSteps, fine = true }) {
    const { scale, unit, mu, flat } = rayFrame(dir);
    const h0 = view.height;
    const lightUnit = normalize(u.lightDir.add(u.axis.mul(dot(u.lightDir, u.axis).mul(STRETCH - 1)))).toVar();
    const cosLight = dot(unit, lightUnit).toVar();
    const muLight0 = dot(lightUnit, u.up).toVar();
    const lightFlat = vec2(dot(lightUnit, u.east), dot(lightUnit, u.south)).toVar();
    /** cos of the light's zenith angle at the ray's distance t */
    const muLightAt = (t) => muLight0.mul(u.ground.add(h0)).add(cosLight.mul(t)).div(u.ground.add(heightAt(h0, mu, t)));

    const color = vec3(0).toVar();
    const through = float(1).toVar();
    const near = float(1e7).toVar();
    const weighted = float(0).toVar(); // ∫ distance dT
    const over = (light, opacity, distance) => {
      color.addAssign(light.mul(through));
      weighted.addAssign(distance.mul(opacity).mul(through));
      near.assign(select(opacity.greaterThan(0.02), min(near, distance), near));
      through.mulAssign(float(1).sub(opacity));
    };
    const ground = crossings(h0, mu, float(0)).toVar();
    const groundAt = select(mu.lessThan(0).and(ground.y.greaterThan(0)), max(ground.x, 0), float(1e9)).toVar();

    // --- low deck
    const low = () => {
      const toBase = crossings(h0, mu, u.base).toVar();
      const toTop = crossings(h0, mu, u.top).toVar();
      const start = float(0).toVar();
      const end = float(-1).toVar();
      If(h0.lessThan(u.base), () => {
        start.assign(toBase.y);
        end.assign(toTop.y);
      }).ElseIf(h0.lessThan(u.top), () => {
        end.assign(select(mu.lessThan(0).and(toBase.x.greaterThan(0)), toBase.x, toTop.y));
      }).Else(() => {
        If(mu.lessThan(0).and(toTop.x.greaterThan(0)), () => {
          start.assign(toTop.x);
          end.assign(select(toBase.x.greaterThan(0), toBase.x, toTop.y));
        });
      });
      end.assign(min(end, min(groundAt, float(REACH))));
      If(end.greaterThan(start).and(u.cover.x.greaterThan(0.005)).and(start.lessThan(REACH * 0.95)), () => {
        const thickness = u.top.sub(u.base);
        const count = float(steps);
        const smallest = max(float(24), thickness.div(count.mul(0.55))).toVar();
        // Looking down from orbit, a distance-only step can skip the entire
        // deck. Keep several samples across even a thin layer on a steep ray.
        const limit = max(smallest, end.sub(start).div(12)).toVar();
        const t = start.add(jitter.mul(clamp(start.mul(0.012), smallest, limit))).toVar();
        const broad = broadAt(view.origin.xz.add(flat.mul(mix(start, min(end, start.add(20000)), 0.3)))).toVar();
        const last = float(0).toVar(); // length of the step that led here
        const probing = float(0).toVar(); // short steps left after the edge of a cloud was found
        const sum = vec4(0).toVar(); // direct, scattered many times, from above, from below
        const T = float(1).toVar();
        const reached = float(0).toVar();
        const first = float(-1).toVar();
        const phase0 = mix(hg(cosLight, 0.82), hg(cosLight, -0.22), 0.42).toVar();
        const phase1 = mix(hg(cosLight, 0.5), hg(cosLight, -0.12), 0.45).toVar();
        const away = saturate(cosLight.mul(-0.5).add(0.5)).toVar();
        Loop({ start: int(0), end: int(steps), type: 'int', name: 's' }, ({ s }) => {
          If(t.greaterThan(end).or(T.lessThan(0.012)), () => { Break(); });
          const q = view.origin.xz.add(flat.mul(t)).toVar();
          const h = heightAt(h0, mu, t).toVar();
          const lod = log2(max(t.div(22000), 1)).toVar();
          const detail = fine ? saturate(float(1.25).sub(t.div(26000))) : null;
          const m = margin(q, h, lod, broad, detail);
          const coarse = max(clamp(t.mul(0.012), smallest, limit), end.sub(t).div(max(count.sub(float(s)), 1)).mul(0.5)).toVar();
          If(m.x.greaterThan(0).and(probing.lessThan(0.5)).and(last.greaterThan(coarse.mul(0.5))), () => {
            // a long step has gone through the surface: back, and through it once more with short steps
            t.subAssign(last);
            last.mulAssign(0.2);
            t.addAssign(last);
            probing.assign(5);
          }).ElseIf(m.x.greaterThan(0), () => {
            const step = clamp(last, coarse.mul(0.22), coarse).toVar();
            last.assign(step.mul(1.5));
            probing.assign(3);
            const sigma = extinction(m).mul(smoothstep(REACH, REACH * 0.6, t)).toVar();
            // optical depth towards the light: steps that grow
            const depth = float(0).toVar();
            const reachL = float(0).toVar();
            const stepL = thickness.mul(0.03).toVar();
            Loop({ start: int(0), end: int(lightSteps), type: 'int', name: 'l' }, ({ l }) => {
              const s1 = reachL.add(stepL.mul(0.5));
              const hl = h.add(s1.mul(muLight0)).toVar();
              If(hl.greaterThan(u.top).or(hl.lessThan(u.base)), () => { Break(); });
              depth.addAssign(extinction(margin(q.add(lightFlat.mul(s1)), hl, lod, broad, detail && detail.mul(select(l.lessThan(2), float(1), float(0))))).mul(stepL));
              reachL.addAssign(stepL);
              stepL.mulAssign(1.8);
            });
            // light reaches the creases between the billows on fewer ways
            const open = m.z.mul(0.75).add(0.42).toVar();
            // octaves of scattering (Wrenninge): the more often the light was scattered, the deeper it gets and the less it knows its direction
            const powder = mix(float(1), float(1).sub(exp(sigma.mul(-70))), away.mul(0.5));
            const direct = phase0.mul(exp(depth.negate())).mul(1.2)
              .add(phase1.mul(exp(depth.mul(-0.3))).mul(1.3))
              .add(exp(depth.mul(-0.09)).mul(0.06)).mul(powder).mul(open);
            // a layer lets light through that a heap loses out of its sides
            const deep = float(0.17).div(depth.mul(mix(float(THIN), float(THIN * 2.2), u.type)).add(1)).mul(powder).mul(open);
            // the sky above and the ground below, through what lies between
            const up = saturate(m.y);
            const above = exp(up.oneMinus().mul(thickness).mul(sigma).mul(-0.1)).mul(0.78).add(0.22).mul(open);
            const below = exp(up.mul(thickness).mul(sigma).mul(-0.16));
            const stepT = exp(sigma.mul(step).negate()).toVar();
            const gain = T.mul(stepT.oneMinus()).toVar();
            sum.addAssign(vec4(direct, deep, above, below).mul(gain));
            reached.addAssign(t.mul(gain));
            first.assign(select(first.lessThan(0), t, first));
            T.mulAssign(stepT);
            t.addAssign(step);
          }).Else(() => {
            // empty air: the farther from the next cloud, the longer the step
            If(probing.greaterThan(0.5), () => { probing.subAssign(1); }).Else(() => { last.assign(coarse.mul(clamp(m.x.mul(-5), 1, 3.2))); });
            t.addAssign(last);
          });
        });
        const opacity = T.oneMinus().toVar();
        If(opacity.greaterThan(0.001), () => {
          const mean = reached.div(opacity).toVar();
          const light = lightAt(mix(u.base, u.top, 0.55), muLightAt(mean)).toVar();
          // light that has wandered through a thick deck is the mean of sun and sky: white
          const white = mix(light, vec3(0.95, 1, 1.08).mul(dot(light, vec3(...LUMA))), u.cover.x.mul(u.cover.x).mul(0.55).add(0.4));
          // a closed deck is not the same thickness everywhere: brighter and darker fields, drawn out in streaks
          const under = view.origin.xz.add(flat.mul(mean)).toVar();
          const tone = weatherTex.sample(under.div(WEATHER_TILE / 5)).level(log2(max(mean.div(9000), 1))).g.mul(0.62)
            .add(weatherTex.sample(under.yx.div(vec2(WEATHER_TILE / 22, WEATHER_TILE / 14))).level(log2(max(mean.div(3000), 1))).g.mul(0.38)).toVar();
          const through2 = mix(float(1), tone.mul(0.7).add(0.62), u.closed);
          const lit = light.mul(sum.x).add(white.mul(sum.y).mul(through2)).add(env.skyIrradiance.div(Math.PI).mul(sum.z).mul(through2).mul(0.9)).add(u.bounce.mul(sum.w));
          color.addAssign(lit.mul(through));
          weighted.addAssign(mean.mul(opacity).mul(through));
          near.assign(min(near, max(first, 0)));
          through.mulAssign(T);
        });
      });
    };

    /** distance to a thin layer, or a huge number */
    const layerAt = (at) => {
      const hit = crossings(h0, mu, at).toVar();
      const t = select(h0.lessThan(at), hit.y, select(mu.lessThan(0).and(hit.x.greaterThan(0)), hit.x, float(1e9))).toVar();
      return select(t.greaterThan(groundAt).or(t.lessThan(0)), float(1e9), t).toVar();
    };
    // --- altocumulus and altostratus
    const mid = () => {
      const height = max(float(MID_HEIGHT), u.top.add(700)).toVar();
      const t = layerAt(height);
      If(t.lessThan(260000).and(u.cover.y.greaterThan(0.005)), () => {
        const q = view.upper.xy.add(flat.mul(t)).toVar();
        const lod = log2(max(t.div(sqrt(max(abs(mu), 0.002))).mul(0.0016).div(CELL_TILE / 1024), 1)).toVar();
        const field = midField(q, lod);
        const body = field(q, smoothstep(60000, 12000, t)).toVar();
        const toLight = lightFlat.div(max(abs(muLight0), 0.18)).mul(170);
        const shade = field(q.add(toLight)).add(field(q.add(toLight.mul(2.2)))).mul(0.5).toVar();
        const depth = midDepth(body).toVar();
        const slant = min(float(1).div(max(abs(mu), 0.12)), 4);
        const opacity = float(1).sub(exp(depth.mul(slant).negate())).mul(smoothstep(0, 900, t)).mul(smoothstep(260000, 120000, t)).toVar();
        const down = select(h0.lessThan(height), float(1), float(0)); // seen from below: light has to come through
        const beside = midDepth(shade).toVar();
        const depthL = mix(beside.mul(0.8), depth.mul(0.8).add(beside.mul(0.9)), down).toVar();
        const direct = mix(hg(cosLight, 0.8), hg(cosLight, -0.2), 0.4).mul(exp(depthL.negate())).add(hg(cosLight, 0.35).mul(exp(depthL.mul(-0.4)))).add(exp(depthL.mul(-0.2)).mul(0.08));
        const deep = float(0.15).div(depthL.mul(THIN * 2.5).add(1));
        const light = lightAt(height, muLightAt(t)).toVar();
        const lit = light.mul(direct).add(mix(light, vec3(0.97, 1, 1.05).mul(dot(light, vec3(...LUMA))), u.cover.y.mul(0.8)).mul(deep)).add(env.skyIrradiance.div(Math.PI).mul(0.85)).add(u.bounce.mul(0.5));
        over(lit.mul(opacity), opacity, t);
      });
    };
    // --- cirrus
    const high = () => {
      const height = max(float(HIGH_HEIGHT), u.top.add(900)).toVar();
      const t = layerAt(height);
      If(t.lessThan(380000).and(u.cover.z.greaterThan(0.005)), () => {
        const q = view.upper.zw.add(flat.mul(t)).toVar();
        const foot = t.div(sqrt(max(abs(mu), 0.002))).mul(0.0016).toVar();
        const a = highTex.sample(q.div(CIRRUS_TILE)).level(log2(max(foot.div(CIRRUS_TILE / 1024), 1))).toVar();
        // the same fibres smaller: strands inside the strands
        const b = highTex.sample(q.div(CIRRUS_TILE / 3).add(vec2(0.31, 0.62))).level(log2(max(foot.div(CIRRUS_TILE / 3072), 1))).toVar();
        const e = highTex.sample(q.div(CIRRUS_TILE / 9).add(vec2(0.73, 0.12))).level(log2(max(foot.div(CIRRUS_TILE / 9216), 1))).toVar();
        const c = u.cover.z;
        // banks some 10 km wide with thinner places between them, where the blue shows
        const banks = highTex.sample(q.div(WRAP / 4).add(vec2(0.61, 0.17))).level(0).b;
        const broad = highTex.sample(q.div(WRAP / 1.0).add(0.23)).level(0).b.add(banks.sub(0.5).mul(0.75)).toVar();
        const bias = broad.sub(1).add(c.mul(1.1)).add(smoothstep(0.6, 1, c).mul(0.04)).toVar();
        const strands = a.r.mul(b.r.mul(1.1).add(0.45)).mul(e.r.mul(0.8).add(0.65)).add(a.a.mul(b.a).mul(0.25));
        const veil = smoothstep(0.55, 1.25, c.add(bias.sub(0.35).mul(0.75))).mul(0.24).mul(b.a.mul(0.7).add(0.65));
        // ice drifts as a soft veil; single fibres only show faintly in it, sharp all over they would look like strokes of a brush
        const haze = highTex.sample(q.div(CIRRUS_TILE).add(vec2(0.07, 0.03))).level(log2(max(foot.div(CIRRUS_TILE / 1024), 1)).max(4.2)).toVar();
        const soft = haze.r.mul(0.7).add(haze.a.mul(0.45)).toVar();
        const body = soft.mul(soft).mul(strands.mul(0.75).add(0.5)).toVar();
        const depth = body.mul(smoothstep(-0.12, 0.75, bias)).mul(0.95).add(veil).toVar();
        const slant = min(float(1).div(max(abs(mu), 0.1)), 6);
        const opacity = float(1).sub(exp(depth.mul(slant.mul(0.55).add(0.45)).negate())).mul(smoothstep(0, 1500, t)).mul(smoothstep(380000, 290000, t)).toVar();
        // ice crystals: strong forward scattering and the faint 22° halo in an even veil
        const angle = acos(clamp(cosLight, -1, 1)).mul(180 / Math.PI).toVar();
        const halo = smoothstep(21.2, 22.3, angle).mul(exp(max(angle.sub(22.3), 0).mul(-0.32))).mul(veil).mul(0.55);
        const direct = hg(cosLight, 0.78).mul(0.62).add(hg(cosLight, 0.2).mul(0.7)).add(0.075).add(halo).mul(exp(depth.mul(-0.35)));
        const lit = lightAt(height, muLightAt(t)).mul(direct).add(env.skyIrradiance.div(Math.PI).mul(0.55)).add(u.bounce.mul(0.3)).toVar();
        // yellow light from the sun and blue from the sky would add up to violet: by day ice is white
        lit.assign(mix(lit, vec3(0.985, 1, 1.03).mul(dot(lit, vec3(...LUMA))), smoothstep(0.12, 0.45, env.lightDir.y).mul(0.8)));
        over(lit.mul(opacity), opacity, t);
      });
    };
    If(h0.lessThan(MID_HEIGHT), () => { low(); mid(); high(); }).Else(() => { high(); mid(); low(); });

    const opacity = through.oneMinus().toVar();
    const mean = weighted.div(max(opacity, 1e-4)).toVar();
    // the air under the deck: shafts of light between the shadows
    const lit = float(1).toVar();
    const depth = float(0).toVar(); // how much of the ray's air lies there
    If(h0.lessThan(u.base), () => {
      const toBase = crossings(h0, mu, u.base);
      const reach = min(min(toBase.y, groundAt), 45000).toVar();
      const taps = 5;
      const sum = vec2(0).toVar();
      Loop({ start: int(0), end: int(taps), type: 'int', name: 'a' }, ({ a }) => {
        const k = float(a).add(jitter).div(taps).toVar();
        const t = k.mul(k).mul(reach).toVar();
        const w = k.mul(exp(t.div(-24000)));
        sum.addAssign(vec2(airLight(view.origin.xz.add(flat.mul(t)), heightAt(h0, mu, t)), 1).mul(w));
      });
      lit.assign(sum.x.div(max(sum.y, 1e-4)));
      depth.assign(float(1).sub(exp(reach.div(-9000))));
    });
    If(opacity.greaterThan(0.002), () => {
      const air = atmosphere.aerial(dir, mean.div(scale), airSteps, jitter);
      color.assign(color.mul(air.through).add(shadeAir(air.light, lit).mul(opacity)));
    }).Else(() => {
      color.assign(vec3(0));
      near.assign(20000);
      mean.assign(20000);
    });
    through.mulAssign(float(1).sub(lit.oneMinus().mul(depth).mul(saturate(u.airShade.oneMinus()))));
    // A veil can be visible without any single layer crossing the 2% threshold.
    // Never filter the sentinel distance into an adjacent, opaque cloud.
    return { light: color, through, near: min(near, mean).div(scale), mean: mean.div(scale) };
  }

  // --- what the ground sees: a panorama of the sky for the ambient light and for reflections ------------------------------------
  const PANORAMA = quality.cloudPanorama;
  const rich = PANORAMA[0] > 200;
  const panorama = createTarget('cloud panorama', PANORAMA[0], PANORAMA[1], { wrapS: THREE.RepeatWrapping });
  const panoramaPass = createPass('cloud panorama', Fn(() => {
    const azimuth = screenUV.x.mul(2 * Math.PI);
    const elevation = screenUV.y.mul(screenUV.y).mul(Math.PI / 2);
    const dir = u.east.mul(cos(azimuth).mul(cos(elevation))).add(u.south.mul(sin(azimuth).mul(cos(elevation)))).add(u.vertical.mul(sin(elevation)));
    const r = trace(groundObserver, normalize(dir).toVar(), float(0.5), { steps: int(rich ? 40 : 28), lightSteps: int(4), airSteps: int(4), fine: rich });
    return vec4(min(r.light, vec3(6e3)), r.through);
  })());
  /** Clouds towards a unit direction above the horizon, seen from the ground: rgb light, a transmittance. */
  const skyAt = (dir) => {
    const up = dot(dir, u.vertical);
    const azimuth = atan(dot(dir, u.south), dot(dir, u.east)).div(2 * Math.PI);
    const elevation = asin(clamp(up, 0, 1)).div(Math.PI / 2);
    return texture(panorama.texture, vec2(azimuth, clamp(sqrt(elevation), 0.5 / PANORAMA[1], 1 - 0.5 / PANORAMA[1]))).level(0);
  };
  ctx.environment.addLayer((dir, color) => {
    const c = skyAt(dir).toVar();
    return mix(color, color.mul(c.a).add(c.rgb), u.volume);
  });

  // --- the picture's rays -------------------------------------------------------------------------------------------------
  const view = {
    right: shared(new THREE.Vector3(1, 0, 0)), up: shared(new THREE.Vector3(0, 1, 0)), forward: shared(new THREE.Vector3(0, 0, -1)),
    /** tangents of the half field of view, shift of the image centre */
    lens: shared(new THREE.Vector4(1, 1, 0, 0)),
    /** offset of this frame's rays within a block (history pixels, 0 … block − 1) */
    offset: shared(new THREE.Vector2()),
    traceSize: shared(new THREE.Vector2(1, 1)), historySize: shared(new THREE.Vector2(1, 1)),
    previous: shared(new THREE.Matrix4()), move: shared(new THREE.Vector3()), valid: shared(0),
    /** shift between the composite pass' jittered picture and the history */
    shift: shared(new THREE.Vector2()),
  };
  const rayOf = (uv) => view.forward
    .add(view.right.mul(uv.x.mul(2).sub(1).add(view.lens.z).mul(view.lens.x)))
    .add(view.up.mul(float(1).sub(uv.y.mul(2)).add(view.lens.w).mul(view.lens.y)));

  /** side of the block of pixels that share a ray per frame, and the order in which they get theirs */
  const block = quality.cloudBlock;
  const order = blockOrder(block);
  const pair = (name) => {
    const target = new THREE.RenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false });
    target.textures[0].name = `${name} light`;
    target.textures[1].name = `${name} distance`;
    return target;
  };
  const traceTarget = pair('clouds');
  const history = [pair('cloud history a'), pair('cloud history b')];
  let current = 0;

  /** A full-screen pass with two outputs: `body` returns [light, distance]. */
  const pairPass = (name, body) => {
    const outputs = [property('vec4'), property('vec4')];
    const pass = createPass(name, null);
    pass.material.colorNode = Fn(() => {
      body().forEach((value, i) => outputs[i].assign(value));
      return vec4(0);
    })();
    pass.material.outputNode = outputStruct(...outputs);
    return pass;
  };
  const tracePass = pairPass('clouds', () => {
    const pixel = floor(screenUV.mul(view.traceSize));
    const uv = pixel.mul(block).add(view.offset).add(0.5).div(view.historySize);
    const dir = normalize(rayOf(uv)).toVar();
    const r = trace(observer, dir, rayJitter(pixel, env.frame).toVar(), u);
    // distances in kilometres, weighted by the opacity: that is how they are averaged
    const opacity = r.through.oneMinus();
    return [vec4(min(r.light, vec3(6e3)), r.through), vec4(r.near.div(1000).mul(opacity), r.mean.div(1000).mul(opacity), opacity, 1)];
  });

  const traceLight = texture(traceTarget.textures[0]);
  const traceDistance = texture(traceTarget.textures[1]);
  const oldLight = texture(history[0].textures[0]);
  const oldDistance = texture(history[0].textures[1]);
  const squash = (c) => vec4(c.rgb.div(max(c.r, max(c.g, c.b)).add(1)), c.a);
  const expand = (c) => vec4(c.rgb.div(max(float(1).sub(max(c.r, max(c.g, c.b))), 1e-3)), c.a);
  const resolvePass = pairPass('cloud history', () => {
    const uv = screenUV;
    const pixel = floor(uv.mul(view.historySize)).toVar();
    // this frame's rays sit at `offset` inside each block
    const at = pixel.sub(view.offset).div(block).add(0.5).div(view.traceSize).toVar();
    const texel = vec2(1).div(view.traceSize).toVar();
    const now = squash(traceLight.sample(at)).toVar();
    const distance = traceDistance.sample(at).toVar();
    const m1 = vec4(0).toVar();
    const m2 = vec4(0).toVar();
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const c = squash(traceLight.sample(at.add(vec2(x, y).mul(texel)))).toVar();
        m1.addAssign(c);
        m2.addAssign(c.mul(c));
      }
    }
    const mean = m1.div(9).toVar();
    const sigma = sqrt(max(m2.div(9).sub(mean.mul(mean)), 0)).toVar();
    // where the cloud was: the camera has moved, and the wind has moved the cloud
    const dir = normalize(rayOf(uv)).toVar();
    const far = distance.y.div(max(distance.z, 1e-4)).mul(1000).toVar();
    const previous = dir.mul(far).add(view.move).toVar();
    const clip = view.previous.mul(vec4(previous, 1)).toVar();
    const from = saturate(clip.xy.div(max(clip.w, 1e-4)).mul(vec2(0.5, -0.5)).add(0.5)).toVar();
    const motion = length(from.sub(uv).mul(view.historySize)).toVar();
    const inside = from.greaterThan(0).all().and(from.lessThan(1).all()).and(clip.w.greaterThan(0)).and(view.valid.greaterThan(0.5));

    // Catmull–Rom in five taps keeps the history sharp
    const pos = from.mul(view.historySize);
    const center = floor(pos.sub(0.5)).add(0.5).toVar();
    const f = pos.sub(center).toVar();
    const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5));
    const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
    const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
    const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5));
    const w12 = w1.add(w2).toVar();
    const tc0 = center.sub(1).div(view.historySize);
    const tc12 = center.add(w2.div(w12)).div(view.historySize);
    const tc3 = center.add(2).div(view.historySize);
    const sum = vec4(0).toVar();
    const weights = float(0).toVar();
    for (const [x, y, w] of [[tc12.x, tc0.y, w12.x.mul(w0.y)], [tc0.x, tc12.y, w0.x.mul(w12.y)], [tc12.x, tc12.y, w12.x.mul(w12.y)], [tc3.x, tc12.y, w3.x.mul(w12.y)], [tc12.x, tc3.y, w12.x.mul(w3.y)]]) {
      sum.addAssign(squash(max(oldLight.sample(vec2(x, y)), 0)).mul(w));
      weights.addAssign(w);
    }
    const old = sum.div(weights).toVar();
    const oldFar = oldDistance.sample(from).toVar();
    // A pixel that gets its own ray learns from that ray; in between it only drifts towards what the rays around it say, so that
    // the detail it has gathered stays. `age` counts its own rays: the first ones weigh most.
    const fresh = pixel.sub(floor(pixel.div(block)).mul(block)).sub(view.offset).abs().lessThan(vec2(0.5)).all();
    // During a dive the centre hardly moves in screen space, even as the
    // distance halves. Reject old distances before they clip the cloud on
    // the ground or stretch an edge into spokes around the zoom centre.
    const travel = length(view.move).div(max(far, 20)).toVar();
    const expected = length(previous).toVar();
    const error = abs(oldFar.y.mul(1000).sub(expected.mul(oldFar.z))).div(max(expected.mul(oldFar.z), 30));
    const refresh = max(smoothstep(0.025, 0.15, travel), smoothstep(0.08, 0.32, error).mul(smoothstep(0, 0.035, travel))).toVar();
    const age = select(inside, oldFar.w.mul(refresh.oneMinus()), float(0)).toVar();
    const moving = saturate(motion.div(24)).toVar();
    const spread = sigma.mul(mix(float(2.4), float(1.25), moving)).add(0.004);
    old.assign(clamp(old, mean.sub(spread), mean.add(spread)));
    const own = max(float(1).div(age.add(1)), mix(float(0.16), float(0.3), moving));
    const drift = select(age.lessThan(0.5), float(0.5), float(0.012 * (3 / (block * block - 1))).add(moving.mul(0.05)));
    const weight = select(inside, max(refresh, select(fresh, own, drift)), float(1)).toVar();
    const light = expand(mix(old, now, weight));
    const seen = min(select(fresh, age.add(1), age.sub(moving.mul(0.25))), 8);
    return [vec4(light.rgb, saturate(light.a)), vec4(mix(oldFar.xyz, distance.xyz, max(weight, clamp(travel.mul(35), 0.08, 1))), max(seen, 0))];
  });

  // --- the clouds of the globe, from above ------------------------------------------------------------------------------------
  const globe = createGlobe({ ctx, u, observer, rayFrame, crossings, column, broadAt, shapeTex, highTex });

  // --- composite --------------------------------------------------------------------------------------------------------------
  const shownLight = texture(history[0].textures[0]);
  const shownDistance = texture(history[0].textures[1]);
  post.addLayer({
    order: 10,
    before() { renderClouds(); },
    apply(color, info) {
      If(u.volume.greaterThan(0).and(info.isSky.not()).and(u.shade.greaterThan(0)), () => {
        // the air between the camera and the scene lies partly in the shadow of the clouds
        const ray = rayFrame(info.dir);
        const reach = min(info.distance, 40000).mul(ray.scale).toVar();
        const lit = float(0).toVar();
        for (let i = 0; i < 2; i++) {
          const t = info.noise.add(i).div(2).mul(reach);
          lit.addAssign(airLight(observer.origin.xz.add(ray.flat.mul(t)), heightAt(observer.height, ray.mu, t)).mul(0.5));
        }
        color.assign(max(color.sub(info.air.sub(shadeAir(info.air, lit)).mul(u.shade)), 0));
      });
      If(u.globe.greaterThan(0), () => { globe(color, info); });
      If(u.volume.greaterThan(0), () => {
        const uv = info.uv.add(view.shift);
        const cloud = shownLight.sample(uv).toVar();
        const d = shownDistance.sample(uv).toVar();
        const near = d.x.div(max(d.z, 1e-3)).mul(1000);
        const mean = d.y.div(max(d.z, 1e-3)).mul(1000);
        // share of the cloud that lies in front of the scene
        const share = select(info.isSky, float(1), saturate(info.distance.sub(near).div(max(mean.sub(near).mul(2), 60)))).mul(u.volume);
        color.assign(color.mul(mix(float(1), cloud.a, share)).add(cloud.rgb.mul(share)));
      });
    },
  });

  ctx.shadow.cloud = shadowAt;

  function renderShadow(target, light, cut) {
    const { height } = target;
    const on = height < 38000 && light.y > 0.01;
    shadowMap.on.value = on ? smooth(0.01, 0.05, light.y) * (1 - smooth(25000, 38000, height)) : 0;
    if (!on) { shadowReady = false; return; }
    // Keep the map a little wider than the view from overhead.
    // Every size divides WRAP, including the last one when the origin wraps.
    const extent = SHADOW_EXTENT * (target.agl < 8500 ? 1 : target.agl < 17000 ? 2 : target.agl < 25500 ? 3 : 4);
    const down = Math.max(light.y, 0.05);
    shadowMap.slope.value.set(light.x / down, light.z / down);
    // the map lies at the height of the cloud base: its centre is where the light over the camera comes through
    const rise = Math.max(0, u.base.value - (height - target.agl));
    const texel = extent / shadowSize;
    const cx = wrap(observer.origin.value.x + shadowMap.slope.value.x * rise);
    const cz = wrap(observer.origin.value.z + shadowMap.slope.value.y * rise);
    shadowMap.center.value.set(Math.round(cx / texel) * texel, Math.round(cz / texel) * texel);
    const fresh = !shadowReady || extent !== shadowMap.extent.value || cut;
    shadowMap.extent.value = extent;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    // Resolve four different sub-texel positions on a cut. Afterwards each
    // quarter of the map visits all four positions over successive updates.
    const rows = shadowSize / 4;
    // Keep the shadow footprint steady beside a walker or a driver.
    const spacing = smooth(400, 1800, target.agl) / (8 * shadowSize);
    shadowTarget.scissorTest = !fresh;
    if (!fresh) shadowTarget.scissor.set(0, (frame % 4) * rows, shadowSize, rows);
    for (let i = 0; i < (fresh ? 4 : 1); i++) {
      const sample = fresh ? i : Math.floor(frame / 4) % 4;
      const x = (sample & 1) ? 1 : -1;
      const y = (sample & 2) ? 1 : -1;
      shadowMap.sample.value.set((2 * x - y) * spacing, (x + 2 * y) * spacing, fresh ? i : frame % 64);
      shadowMap.alpha.value = fresh ? 1 / (i + 1) : 0.3;
      shadowPass.render(renderer, shadowTarget);
    }
    renderer.autoClear = autoClear;
    shadowReady = true;
  }
  let shadowReady = false;
  let panoramaAge = 1e9;
  const shownSky = { exposure: 1, low: 0, mid: 0, light: 0 };
  let measuring = false;
  /**
   * Sky light on level ground (klux) from the picture of the sky just drawn: the formula in light.js cannot know how dense
   * the clouds came out, and the exposure follows it.
   */
  function measureSky(light) {
    if (measuring || light.sun.altitude < -6) return;
    measuring = true;
    const exposure = env.exposure.value;
    const { clear, eSky } = light.state;
    const { width, height } = panorama;
    renderer.readRenderTargetPixelsAsync(panorama, 0, 0, width, height).then((pixels) => {
      const read = pixels instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (x) => x;
      const flip = renderer.backend.isWebGLBackend === true; // its rows start at the bottom
      let sum = 0;
      for (let j = 0; j < height; j++) {
        const v = (j + 0.5) / height;
        const elevation = (v * v * Math.PI) / 2;
        const weight = Math.sin(elevation) * Math.cos(elevation) * ((Math.PI * v) / height) * ((2 * Math.PI) / width);
        const row = (flip ? height - 1 - j : j) * width * 4;
        for (let i = 0; i < width; i++) {
          const o = row + i * 4;
          const luminance = read(pixels[o]) * 0.2126 + read(pixels[o + 1]) * 0.7152 + read(pixels[o + 2]) * 0.0722;
          sum += (luminance / exposure + (read(pixels[o + 3]) * clear) / Math.PI) * weight;
        }
      }
      if (sum > 0 && Number.isFinite(sum)) light.correct(sum / Math.max(eSky, 1e-9), eSky);
    }).catch(() => {}).finally(() => { measuring = false; });
  }

  let probing = false;
  let probeAge = 1e9;
  /** How much of the direct light comes through the clouds where the camera stands: the exposure follows it. */
  function probeShade(light) {
    if (probing) return;
    const extent = shadowMap.extent.value;
    const texel = extent / shadowSize;
    const at = (origin, slope) => origin + slope * (u.base.value - observer.height.value);
    const cell = (v) => Math.min(shadowSize - 2, Math.floor(wrap(v, extent) / texel));
    const px = at(observer.origin.value.x, shadowMap.slope.value.x);
    const pz = at(observer.origin.value.z, shadowMap.slope.value.y);
    // as in shadowLookup: towards the rim of the map, and beyond it, the mean counts
    const away = (v, centre) => Math.abs((v - centre) / WRAP - Math.floor((v - centre) / WRAP + 0.5)) * (WRAP / extent);
    const known = shadowMap.on.value * (1 - THREE.MathUtils.smoothstep(Math.max(away(px, shadowMap.center.value.x), away(pz, shadowMap.center.value.y)), 0.4, 0.5));
    if (known < 0.01) {
      light.shade(null);
      return;
    }
    probing = true;
    const [x, y] = [cell(px), cell(pz)];
    const flip = renderer.backend.isWebGLBackend === true; // its rows start at the bottom
    renderer.readRenderTargetPixelsAsync(shadowTarget, x, flip ? shadowSize - 2 - y : y, 2, 2).then((pixels) => {
      const read = pixels instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v;
      const share = THREE.MathUtils.lerp(1 / shadowMap.gain.value, read(pixels[0]), known);
      if (Number.isFinite(share)) light.shade(share);
    }).catch(() => {}).finally(() => { probing = false; });
  }

  const size = { width: 0, height: 0 };
  const lastEye = new THREE.Vector3();
  const lastViewProjection = new THREE.Matrix4();
  const viewProjection = new THREE.Matrix4();
  const windStep = new THREE.Vector3(); // metres the low clouds moved since the last frame
  let first = true;
  let frame = 0;
  let visible = true;

  function renderClouds() {
    if (u.volume.value <= 0) { first = true; return; }
    const { camera } = ctx;
    // Resolve the moving cloud field independently of terrain and cockpit.
    const full = quality.cloudScale ? {
      width: Math.ceil(post.size.width * quality.cloudScale),
      height: Math.ceil(post.size.height * quality.cloudScale),
    } : post.size;
    const tw = Math.max(2, Math.ceil(full.width / block));
    const th = Math.max(2, Math.ceil(full.height / block));
    if (size.width !== full.width || size.height !== full.height) {
      Object.assign(size, full);
      traceTarget.setSize(tw, th);
      for (const h of history) h.setSize(full.width, full.height);
      view.traceSize.value.set(tw, th);
      view.historySize.value.set(full.width, full.height);
      first = true;
    }
    const e = camera.matrixWorld.elements;
    view.right.value.set(e[0], e[1], e[2]);
    view.up.value.set(e[4], e[5], e[6]);
    view.forward.value.set(-e[8], -e[9], -e[10]);
    const p = camera.projectionMatrix.elements;
    view.lens.value.set(1 / p[0], 1 / p[5], p[8], p[9]);
    const jitter = post.cam.u.jitter.value;
    view.shift.value.set((jitter.x - p[8]) / 2, (p[9] - jitter.y) / 2);
    view.offset.value.set(...order[frame % order.length]);
    viewProjection.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix);
    const eye = ctx.view.position;
    if (first) { lastViewProjection.copy(viewProjection); lastEye.copy(eye); }
    view.previous.value.copy(lastViewProjection);
    view.move.value.subVectors(eye, lastEye).sub(windStep);
    view.valid.value = first ? 0 : 1;

    tracePass.render(renderer, traceTarget);
    oldLight.value = history[current].textures[0];
    oldDistance.value = history[current].textures[1];
    current = 1 - current;
    resolvePass.render(renderer, history[current]);
    shownLight.value = history[current].textures[0];
    shownDistance.value = history[current].textures[1];
    lastViewProjection.copy(viewProjection);
    lastEye.copy(eye);
    first = false;
    frame++;
  }

  // --- per frame ----------------------------------------------------------------------------------------------------------------
  const drift = { low: new THREE.Vector2(), mid: new THREE.Vector2(), high: new THREE.Vector2() };
  const stretchedUp = new THREE.Vector3();
  let evolve = 0;

  function place(target, x, z, height) {
    target.origin.value.set(wrap(x - drift.low.x), height, wrap(z - drift.low.y));
    target.upper.value.set(wrap(x - drift.mid.x), wrap(z - drift.mid.y), wrap(x - drift.high.x), wrap(z - drift.high.y));
    target.height.value = height;
  }

  return {
    noise, uniforms: u, skyAt, shadowAt,
    /** Without clouds the light is that of a clear day. */
    setVisible(on) {
      visible = on;
      first = true;
      panoramaAge = 1e9;
    },
    before() { if (!visible) env.cloudCover.value.set(0, 0, 0); },
    update(tick) {
      const dt = tick.dt * (ctx.state.timeScale ?? 1);
      const wind = env.wind.value;
      // the wind grows with the height and turns to the right (Ekman)
      const blow = (d, gain, turn) => {
        const c = Math.cos(turn) * gain;
        const s = Math.sin(turn) * gain;
        const dx = (wind.x * c - wind.y * s) * dt;
        const dz = (wind.x * s + wind.y * c) * dt;
        d.set(wrap(d.x + dx), wrap(d.y + dz));
        return [dx, dz];
      };
      const [dx, dz] = blow(drift.low, 1.7, 0.3);
      blow(drift.mid, 2.3, 0.45);
      blow(drift.high, 3.4, 0.6);
      windStep.set(dx, 0, dz);
      evolve = (evolve + 0.7 * dt) % (SHAPE_TILE * DETAIL_TILE);

      const { eye, height } = tick;
      u.axis.value.copy(env.earthAxis.value);
      stretchedUp.copy(eye).sub(ctx.view.center);
      stretchedUp.addScaledVector(u.axis.value, stretchedUp.dot(u.axis.value) * (STRETCH - 1));
      u.up.value.copy(stretchedUp).normalize();
      // in the stretched frame the ellipsoid is a sphere of the equatorial radius
      place(observer, eye.x, eye.z, Math.max(1, stretchedUp.length() - WGS84.a));
      place(groundObserver, eye.x, eye.z, Math.max(1, tick.ground + 2));

      const cover = env.cloudCover.value;
      u.cover.value.copy(cover);
      u.base.value = env.cloudBase.value;
      u.top.value = Math.max(env.cloudTop.value, env.cloudBase.value + 250);
      u.type.value = env.cloudType.value;
      u.evolve.value = evolve * env.cloudType.value;
      u.steps.value = quality.cloudSteps;
      u.lightSteps.value = quality.cloudLightSteps;
      u.airSteps.value = quality.aerialSteps;
      u.volume.value = visible ? 1 - smooth(...SPACE, height) : 0;
      u.globe.value = visible ? smooth(...GLOBE_FROM, height) : 0;
      u.shade.value = 1 - smooth(4000, 9000, height);
      globe.update(tick);

      const { sun } = ctx.light;
      const useSun = sun.altitude > -7 || env.moonE0.value <= 0;
      u.lightDir.value.copy(useSun ? env.sunDir.value : env.moonDir.value);
      u.lightE0.value = useSun ? env.sunE0.value : env.moonE0.value * smooth(-7, -9, sun.altitude);
      const g = ctx.environment.ground.value;
      const down = Math.max(0, env.lightDir.value.dot(stretchedUp)) / stretchedUp.length();
      const l = env.lightColor.value;
      const s = env.skyIrradiance.value;
      const lamps = (ctx.lamps?.level ?? ctx.state.lampKlux) * env.night.value * env.exposure.value * 0.05;
      const shade = 1 - 0.6 * cover.x;
      u.closed.value = 0.94 * smooth(0.6, 0.97, 1 - (1 - cover.x) * (1 - cover.y * 0.9) * (1 - cover.z * 0.2));
      // inside the cloud the green of the fields mixes with the light of the sky
      u.airShade.value = AIR_SHADE + AIR_GLOW * u.closed.value * Math.exp((u.base.value - u.top.value) / 2400);
      const grey = (g.r + g.g + g.b) / 3;
      const back = (k, i) => mixed(k, grey, 0.6) * (l[i] * down * shade + s[i]);
      u.bounce.value.setRGB((back(g.r, 'r') + lamps) / Math.PI, (back(g.g, 'g') + lamps * 0.62) / Math.PI, (back(g.b, 'b') + lamps * 0.32) / Math.PI);
      const { anchor } = tick;
      shadowMap.offset.value.set(wrap(anchor.x - drift.low.x), anchor.y, wrap(anchor.z - drift.low.y));
      shadowMap.gain.value = 1 / tick.light.direct;
      shadowMap.mid.value.set(drift.low.x - drift.mid.x, drift.low.y - drift.mid.y);
      renderShadow({ height, agl: tick.agl }, env.lightDir.value, tick.cut);
      probeAge += tick.dt;
      if (tick.cut || probeAge > 0.3) {
        probeAge = 0;
        if (shadowMap.on.value > 0.5 && cover.x > 0.01 && height < u.base.value) probeShade(ctx.light);
        else ctx.light.shade(null);
      }
      panoramaAge += tick.dt;
      // its light is pre-exposed: a new exposure needs a new picture, and so does a change of the weather
      const closed = env.cloudCover.value;
      const change = Math.abs(Math.log(env.exposure.value / shownSky.exposure)) + 3 * (Math.abs(closed.x - shownSky.low) + Math.abs(closed.y - shownSky.mid)) + Math.abs(tick.light.eSky - shownSky.light) / (tick.light.eSky + 1e-9);
      if (panoramaAge > 6 || tick.cut || (change > 0.1 && panoramaAge > 0.35)) {
        panoramaAge = 0;
        Object.assign(shownSky, { exposure: env.exposure.value, low: closed.x, mid: closed.y, light: tick.light.eSky });
        panoramaPass.render(renderer, panorama);
        measureSky(ctx.light);
        ctx.environment.refresh();
      }
      if (tick.cut) first = true;
    },
    dispose() {
      tracePass.dispose();
      resolvePass.dispose();
      shadowPass.dispose();
      panoramaPass.dispose();
      shadowTarget.dispose();
      panorama.dispose();
      traceTarget.dispose();
      for (const h of history) h.dispose();
      noise.dispose();
      globe.dispose();
    },
  };
}
