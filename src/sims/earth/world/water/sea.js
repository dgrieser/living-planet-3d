/**
 * The sea: a second surface over the terrain's tiles at the water level of the moment. Offshore it carries the wave cascades;
 * towards a beach the waves of the shore field take over: they line up with the shore, steepen, break into white rollers and
 * run up the sand as thin sheets edged with foam.
 */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, attribute, cameraPosition, cameraViewMatrix, clamp, dFdx, dFdy, dot, exp, float, floor, length, log2, luminance, mat4, max, min, mix, normalize, pow,
  renderGroup, saturate, select, sin, smoothstep, sqrt, step, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { wakeAt } from './wake.js';
import { CASCADES } from './waves.js';

/** deepest sea drawn as a surface of its own (m from the camera); beyond, the ground's photo of the sea is enough */
const REACH = [70000, 110000];
const HIGHEST = 45000;

export function createSea(ctx, { waves, shore, foam, optics }) {
  const { terrain, env, surfaces: kit, quality } = ctx;
  /** waves of the surf since the start; its fraction moves them ashore */
  const surfPhase = uniform(0).setGroup(renderGroup);
  const surfPeriod = uniform(5).setGroup(renderGroup);
  const fade = env.seaShown;

  /** 1 where the waves of the surf have replaced the open sea's: in shallow water and at most two minutes from the shore. */
  const surfShare = (f) => smoothstep(env.waveHeight.mul(4).add(0.8), env.waveHeight.mul(2).add(0.35), f.z).mul(smoothstep(118, 80, f.x)).mul(shore.ready);

  /**
   * The surf at a place. @param {Node<vec4>} f shore field @param {Node<vec2>} p stable position (m) @param {Node<float>} least narrowest front
   * @param {Node<float>} level mip level of the noise (chosen by hand: the lookups jump from one wave to the next)
   * @param {Node<float>} coast how much of the shore field to use near its boundary
   * @returns {{ height, slope (per second of travel), broken, age (0 … 1 since the last crest), front (its steep part), run (swash level, m), wash (0 … 1), turn (0 … 1 of the swash), lip (unbroken crest height, m), share }}
   */
  const surfAt = (f, p, least, level, coast) => {
    const share = surfShare(f).mul(coast).toVar();
    const wash = float(1).sub(smoothstep(0, 7, f.x)).mul(shore.ready).mul(coast).toVar();
    const [height, slope, broken, age, front, run, turn, lip] = [0, 0, 0, 0, 0.42, 0, 0, 0].map((v) => float(v).toVar());
    If(max(share, wash).greaterThan(0), () => {
      const bend = kit.noiseAt(p, 512).level(level).r.sub(0.5).mul(1.7).toVar();
      const phase = surfPhase.add(f.x.div(surfPeriod)).add(bend).toVar();
      const count = floor(phase).toVar();
      age.assign(phase.sub(count));
      // every wave has its own places where it is high and where it is weak
      const heightOf = (wave) => {
        const n = kit.noiseAt(p.add(vec2(wave.mul(137.7), wave.mul(91.3))), 512).level(level);
        return f.y.mul(clamp(n.g.mul(2.3).sub(0.3), 0.15, 1.25)).mul(share);
      };
      const breaking = (h) => smoothstep(0.27, 0.43, h.div(max(f.z, 0.06))).mul(smoothstep(0.06, 0.2, h));
      // before the crest the water already rises to the next wave
      const last = heightOf(count).toVar();
      const next = heightOf(count.add(1)).toVar();
      // A coarse cell can span a whole period. Keep a falling side even
      // there, so the profile and its derivative never divide by zero.
      front.assign(max(mix(float(0.42), float(0.13), breaking(next)), min(least, 0.48)));
      const rising = step(front.oneMinus(), age).toVar();
      const size = mix(last, next, rising).toVar();
      broken.assign(breaking(size));
      const u = saturate(age.sub(front.oneMinus()).div(front)).toVar();
      const v = saturate(age.div(front.oneMinus())).toVar();
      // Meet at the crest with zero slope on both sides. Light through
      // the lip follows the same profile across the phase wrap.
      const shape = mix(smoothstep(0, 1, v).oneMinus(), smoothstep(0, 1, u), rising).toVar();
      const change = mix(v.mul(v.oneMinus()).mul(-6).div(front.oneMinus()), u.mul(u.oneMinus()).mul(6).div(front), rising);
      lip.assign(size.mul(shape).mul(shape).mul(broken.oneMinus()));
      height.assign(size.mul(shape).sub(last.add(next).mul(0.16)));
      slope.assign(size.mul(change).div(surfPeriod));
      // the last metres: every wave runs up the beach fast and slides back slowly
      const beat = surfPhase.add(bend).toVar();
      const beats = floor(beat).toVar();
      turn.assign(beat.sub(beats));
      const n = kit.noiseAt(p.add(vec2(beats.mul(53.1), beats.mul(17.9))), 256).level(level).g;
      const rush = select(turn.lessThan(0.3), sin(turn.mul(Math.PI / 0.6)), float(1).sub(pow(turn.sub(0.3).max(0).div(0.7), 2)));
      run.assign(rush.mul(n.mul(1.3).add(0.15)).sub(0.18).mul(f.w).mul(0.3).mul(wash));
    });
    return { height, slope, broken, age, front, run, wash, turn, lip, share };
  };

  /** How strong the long waves are here compared with the open sea; the surf replaces them near the beach. */
  const longWaves = (f, share) => {
    const arriving = mix(float(1), saturate(f.y.div(max(env.waveHeight, 0.05))), shore.ready);
    return arriving.mul(share.mul(0.72).oneMinus());
  };

  function build(tile, segments) {
    const near = segments > 16;
    const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, ior: 1.333, transparent: true, depthWrite: true });
    material.name = near ? 'sea' : 'far sea';
    material.envNode = vec3(0); // the mirrored sky is part of the emission

    // --- shape ----------------------------------------------------------------------------------------------------------------
    const cell = attribute('tileD', 'vec4').w.div(segments);
    const lift = Fn(() => {
      const base = tile.base;
      const xz = base.xz.toVar();
      const distance = length(base.sub(cameraPosition)).toVar();
      const out = vec3(0).toVar();
      if (near) {
        const f = shore.at(xz).toVar();
        const depth = env.seaLevel.sub(tile.height).toVar();
        const s = surfAt(f, xz.add(env.anchorXZ), cell.mul(1.6).div(sqrt(max(f.z, 0.2).mul(9.81)).mul(surfPeriod)), 0, smoothstep(0, 320, shore.edgeDistance(xz).negate()));
        const long = longWaves(f, s.share).mul(smoothstep(0, 1.2, depth)).toVar();
        const wavesAt = waves.coordinates(xz).toVar();
        for (let i = 0; i < 3; i++) {
          const { lo } = CASCADES[i];
          const keep = float(1).sub(smoothstep(lo * 0.16, lo * 0.4, cell)).mul(float(1).sub(smoothstep(lo * 30, lo * 60, distance))).mul(i < 2 ? long : saturate(depth.mul(0.8)));
          out.addAssign(waves.move(i, wavesAt).mul(keep));
        }
        out.y.addAssign(s.height.mul(float(1).sub(smoothstep(1.4, 4, cell))).add(s.run));
      }
      return out;
    })().toVar();
    const vHeight = varying(lift.y, 'vWaterHeight');
    const vBase = varying(tile.base, 'vWaterBase');
    // Outside the baked area the terrain knows the sea only as a plain at height 0: the water stays above it at low tide.
    const plain = tile.height.lessThan(0.05).and(tile.heroVertex.add(tile.seaFloorVertex).lessThan(0.5)).and(env.seaLevel.greaterThan(-6));
    const level = select(plain, max(env.seaLevel, tile.height.add(0.06)), env.seaLevel);
    const surface = tile.base.add(tile.up.mul(level.add(lift.y))).add(vec3(lift.x, 0, lift.z));
    const vSurface = varying(surface, 'vWaterSurface');
    // A little nearer to the eye than it is: the coarse meshes of ground and water must not fight in the shallows.
    material.positionNode = surface.add(cameraPosition.sub(surface).mul(0.0022)).sub(tile.up.mul(tile.skirt.mul(min(tile.skirtDepth, 6))));

    // --- look -------------------------------------------------------------------------------------------------------------------
    const shade = Fn(() => {
      const xz = vBase.xz.toVar();
      const p = xz.add(env.anchorXZ).toVar();
      const position = vSurface.toVar();
      const toEye = cameraPosition.sub(position).toVar();
      const distance = length(toEye).toVar();
      const eye = toEye.div(distance).toVar();
      const up = terrain.upAt(position).toVar();
      const ax = dFdx(xz).toVar();
      const ay = dFdy(xz).toVar();
      // At grazing angles one axis can cover a whole wave even when the
      // other still resolves it. Use both axes for the slope filter.
      const long = max(length(ax), length(ay)).toVar();
      const short = min(length(ax), length(ay)).toVar();
      const footprint = max(short, long.div(quality.anisotropy)).toVar();
      const wavePixel = sqrt(footprint.mul(long)).toVar();
      const wavesAt = waves.coordinates(xz).toVar();
      const random = kit.dither(9).toVar();

      const ground = tile.heightAt().toVar();
      const f = (near ? shore.smooth(xz) : shore.at(xz)).toVar();
      // Fade the surf before the edge of the measured field. Changing
      // travel time here instead would squeeze the last waves into a line.
      const edge = shore.edgeDistance(xz).toVar();
      // the fine tiles are all in the baked area; only the others, and devices that cannot look through the water, need the photo
      const photo = (near && quality.reflections ? vec3(0.1) : tile.photo().rgb).toVar();
      // A pixel's span in cycles of the local surf. Derive it from
      // travel time before wrapping the phase or discarding dry pixels.
      const tx = dFdx(f.x).toVar();
      const ty = dFdy(f.x).toVar();
      const cycles = length(vec2(tx, ty)).div(surfPeriod).toVar();
      const resolved = smoothstep(0.06, 0.42, cycles).oneMinus().toVar();
      const s = surfAt(f, p, cycles, log2(max(footprint.mul(0.5), 1)), smoothstep(0, 320, edge.negate()));
      // outside the baked area the photo tells where the sea is
      const blue = smoothstep(0, 0.012, photo.b.sub(photo.r)).mul(smoothstep(0.09, 0.05, luminance(photo))).mul(smoothstep(3, 0.5, ground));
      const flats = smoothstep(0.075, 0.1, luminance(photo)).mul(smoothstep(-0.35, -0.7, env.seaLevel)); // pale there: sand that falls dry
      const flooded = max(step(ground, env.seaLevel).mul(smoothstep(1.2, 1.8, env.seaLevel)), step(ground, 0.03).mul(flats.oneMinus()));
      const outside = max(blue, flooded).mul(smoothstep(-6, -2, env.seaLevel));
      const own = env.seaLevel.add(vHeight).sub(ground).toVar();
      // … and the depth at the edge of the area continues for some kilometres
      const guess = mix(max(f.z, 0.1), mix(max(env.seaLevel, 0).add(0.3), float(12), blue), smoothstep(200, 4000, edge));
      // around Fanø the heights know the flats and creeks; polders behind their dikes stay dry
      const floor = tile.seaFloor.mul(near ? 0 : 1).toVar();
      const open = max(smoothstep(0.3, 0.6, tile.surface().z), smoothstep(1.2, 1.8, env.seaLevel));
      photo.assign(mix(photo, vec3(0.15, 0.133, 0.1), floor));
      const depth = select(tile.hero.add(floor).greaterThan(0.5), own, guess).toVar();
      // nor its last wave heights and depths, which would draw stripes: out there the depth says how high the waves can be
      if (!near) {
        const beyond = smoothstep(0, 900, edge).toVar();
        f.y.assign(mix(f.y, min(env.waveHeight, depth.max(0).mul(0.25)), beyond));
        f.z.assign(mix(f.z, max(depth, 0.1), beyond));
      }
      const there = select(tile.hero.greaterThan(0.5), step(0, own), select(floor.greaterThan(0.5), step(0, own).mul(step(random, open)), step(random, outside))).mul(step(random, smoothstep(REACH[1], REACH[0], distance).mul(fade)));
      // Let the last centimetres of water show the underlying mud or
      // sand through the reflection. Keep the wash visible as it retreats.
      const bankNoise = kit.noiseAt(p, 8).r.sub(0.5).mul(0.034);
      const contact = smoothstep(0, 0.085, depth.add(bankNoise)).mul(smoothstep(0, 0.024, depth));
      Discard(there.lessThan(0.5));

      // --- slopes: gusts roughen some patches and leave others smooth
      const drift = p.sub(env.windOffset.mul(0.35)).toVar();
      const gust = kit.noiseAt(drift, 1024).toVar();
      // from high up the kilometre patches would line up like a wallpaper: bent and mixed with wider ones
      const high = smoothstep(2, 10, wavePixel).toVar();
      const wide = kit.noiseAt(drift, 8192).toVar();
      gust.assign(mix(gust, mix(kit.noiseAt(drift.add(wide.rg.mul(2600)), 4096), wide, 0.5), high));
      const gust2 = mix(kit.noiseAt(wavesAt.add(env.anchorXZ).sub(env.windOffset.mul(0.6)), 128), vec4(0.5), smoothstep(0.8, 4, wavePixel)).toVar();
      const breeze = clamp(gust.r.mul(1.5).add(gust2.g.mul(0.9)).sub(0.2), 0.25, 1.7).toVar();
      const calm = saturate(depth.mul(2.5)).toVar();
      const carried = longWaves(f, s.share).mul(smoothstep(0, 1.2, depth)).toVar();
      const weights = vec4(carried, carried, mix(0.55, 1, carried).mul(breeze).mul(calm.mul(0.7).add(0.3)), breeze.mul(calm.mul(0.6).add(0.4))).toVar();
      const slope = vec2(0).toVar();
      const squeeze = float(0).toVar();
      const caps = float(0).toVar();
      // the finest ripples are drawn near the eye and only roughen the surface farther out
      const fine = near ? smoothstep(0.01, 0.065, wavePixel).oneMinus().toVar() : float(0);
      if (near) slope.addAssign(waves.detail(wavesAt).mul(weights.w).mul(fine).mul(0.8));
      const variance = waves.microVariance.mul(breeze).mul(fine.mul(fine).mul(0.7).oneMinus()).toVar();
      CASCADES.forEach((_, i) => {
        const w = weights.element(i);
        const visible = waves.visibility(i, wavePixel).toVar();
        const d = waves.slope(i, wavesAt).toVar();
        slope.addAssign(d.xy.mul(w).mul(visible));
        if (i < 2) {
          // the shorter waves break where they ride on the crests of the long ones
          caps.addAssign(d.w.mul(w).mul(i ? smoothstep(-0.4, 1.3, squeeze.div(sqrt(waves.slopeVariance.x).mul(w).add(0.004))).mul(smoothstep(0.3, 0.6, gust2.a)) : smoothstep(0.28, 0.62, gust.b.mul(0.75).add(gust2.a.mul(0.25)))));
          squeeze.addAssign(d.z.mul(w).mul(visible));
        }
        // A slope's contribution to variance is proportional to its square.
        const lost = visible.mul(visible).oneMinus();
        variance.addAssign(waves.slopeVariance.element(i).mul(w).mul(w).mul(lost));
      });
      // on banks too shallow for them the waves break everywhere, not only the steepest
      const forced = saturate(env.waveHeight.div(max(f.z, 0.3)).mul(1.8).sub(0.75)).mul(shore.ready).mul(step(0.5, carried.add(s.share.mul(0.4)))).toVar();
      caps.assign(max(caps, forced.mul(smoothstep(0.03, 0.14, squeeze)).mul(0.8)));
      // direction of the surf: where the time to the shore grows
      const det = ax.x.mul(ay.y).sub(ax.y.mul(ay.x)).toVar();
      const seaward = vec2(tx.mul(ay.y).sub(ty.mul(ax.y)), ty.mul(ax.x).sub(tx.mul(ay.x))).div(select(det.abs().lessThan(1e-9), float(1e-9), det)).toVar();
      seaward.mulAssign(min(1, float(1.2).div(max(length(seaward), 1e-3))));
      const wake = near ? wakeAt(ctx, xz, footprint) : null;
      if (wake) {
        slope.mulAssign(wake.churned.mul(0.6).oneMinus());
        slope.addAssign(wake.slope);
      }
      const ripple = slope.toVar(); // without the jump at the crest of the surf, for shifting textures
      const bore = clamp(seaward.mul(s.slope), -1.1, 1.1).mul(resolved).toVar();
      slope.addAssign(bore);
      // rain
      const rings = kit.ripples(p).mul(saturate(env.rain.mul(0.4))).mul(saturate(float(1).sub(distance.div(30)))).mul(0.3);
      slope.addAssign(rings);
      const normal = normalize(up.sub(vec3(slope.x, 0, slope.y))).toVar();

      // --- foam
      const lace = (near ? foam.at(p.add(ripple.mul(0.4)), 6.4) : vec2(0.5)).toVar();
      const lace2 = (near ? foam.at(p.yx.add(gust2.rg.mul(3)), 25.6) : gust2.ba).toVar();
      const pattern = mix(lace.r, lace2.r, 0.45).toVar();
      const roller = s.broken.mul(max(smoothstep(s.front.mul(1.05).oneMinus(), s.front.mul(0.45).oneMinus(), s.age), float(1).sub(smoothstep(0.01, 0.07, s.age)))).toVar();
      const trail = s.broken.mul(exp(s.age.mul(-3.2))).mul(0.78);
      const thin = float(1).sub(smoothstep(0.004, 0.05, depth)).mul(max(tile.hero, floor));
      const rushing = float(1).sub(smoothstep(0.25, 0.5, s.turn));
      const sheet = s.wash.mul(smoothstep(0.05, 0.25, f.w)).mul(max(thin.mul(rushing).mul(1.1), float(0.66).sub(s.turn.mul(0.36))));
      const streaks = smoothstep(9, 24, length(env.wind)).mul(gust2.b).mul(carried);
      // bubbles gather in patches
      const patchy = near ? float(1) : kit.noiseAt(p, 64).b.mul(1.1).add(0.35);
      // When individual breakers are smaller than a pixel, keep their
      // average white coverage instead of sampling one bright crest.
      const breakers = mix(s.broken.mul(0.36), roller.mul(1.2).add(trail), resolved);
      const cover = clamp(max(breakers, sheet).add(caps.mul(0.95)).add(streaks.mul(caps.mul(0.4).add(0.3))).mul(patchy).add(wake ? wake.foam : 0), 0, 1.3).toVar();
      // near the eye the lace shows, far out only how much of it there is
      const bubbles = saturate(cover.sub(pattern.oneMinus()).mul(4));
      const white = mix(bubbles, saturate(cover.mul(0.72)), smoothstep(0.04, 0.88, wavePixel)).mul(smoothstep(0.01, 0.12, cover)).toVar();
      const foamLight = mix(lace.g.mul(0.35).add(0.72), float(0.9), smoothstep(0.02, 0.4, footprint));

      // --- water: green-brown and turbid near the coast, clearer outside
      const shallow = float(1).sub(smoothstep(1, 7, f.z)).toVar();
      const stirred = saturate(shallow.mul(0.7).add(s.share).add(gust.a.sub(0.5).mul(0.5))).toVar();
      // (the waves lift sand and the tide carries mud: one hardly sees one's feet)
      const sandy = float(1).sub(smoothstep(0.4, 2.4, f.z)).mul(stirred).toVar();
      const body = mix(mix(vec3(0.009, 0.028, 0.034), vec3(0.05, 0.058, 0.047), stirred), vec3(0.098, 0.092, 0.07), sandy.mul(0.75)).toVar();
      if (wake) body.assign(mix(body, vec3(0.16, 0.21, 0.18), wake.churned.mul(0.55)));
      const extinction = mix(vec3(0.7, 0.3, 0.36), vec3(2.4, 1.9, 2.4), stirred).add(sandy.mul(1.9));
      // light through the crests that stand against the Sun
      const against = pow(saturate(dot(eye, env.lightDir.negate()).mul(0.5).add(0.5)), 3);
      const crest = saturate(squeeze.mul(1.1).add(s.lip.mul(resolved).mul(1.05)));
      const glow = env.lightColor.mul(vec3(0.03, 0.075, 0.05)).mul(crest).mul(against.mul(1.6).add(0.12)).mul(smoothstep(0, 0.12, env.lightDir.y));
      // the Sun drawn into a net of moving lines on the ground
      let caustics = null;
      const light = optics.daylight(position, up);
      if (near) {
        const q = xz.add(env.anchorXZ).add(ripple.mul(depth.mul(0.9))).toVar();
        const drift = vec2(env.time.mul(0.11), env.time.mul(0.07));
        const net = min(foam.at(q.add(drift), 3.2).r, foam.at(q.yx.sub(drift.yx).add(1.3), 2.56).r);
        const lines = pow(smoothstep(0.34, 0.8, net), 1.6).mul(0.8).add(0.88);
        const sun = luminance(light.sun).toVar();
        const shown = smoothstep(0.3, 0.75, sun.div(sun.add(luminance(light.sky)))).mul(smoothstep(0.02, 0.2, depth)).mul(float(1).sub(smoothstep(0.35, 0.9, depth))).mul(float(1).sub(smoothstep(0.01, 0.12, footprint)));
        caustics = mix(float(1), lines, shown);
      }
      const out = optics.shade({
        light, position, eye, distance, up, normal, variance, depth, extinction, body, foam: white, foamLight, glow, bottomColor: photo,
        caustics,
      });
      return mat4(vec4(out.foam, out.roughness), vec4(normalize(mix(normal, up.sub(vec3(bore.x, 0, bore.y)), white.mul(0.7))), white), vec4(out.emission, max(white, contact)), vec4(0));
    })().toVar();

    material.colorNode = shade.element(0).xyz;
    material.roughnessNode = shade.element(0).w;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
    material.specularIntensityNode = shade.element(1).w.oneMinus();
    material.emissiveNode = shade.element(2).xyz;
    material.opacityNode = shade.element(2).w;
    material.alphaTest = 0.005;
    return material;
  }

  /** Tiles that may show water: the ground's lowest point lies below the highest wave. */
  const low = (node) => {
    let n = node;
    while (n && n.height.layer < 0) n = n.parent;
    return !n || n.height.min < env.seaLevel.value + 0.6 + env.waveHeight.value;
  };
  const wanted = (node) => fade.value > 0 && node.distance < REACH[1] && low(node);
  const fine = quality.tileSegments;
  const meshes = [
    terrain.addSurface({ name: 'sea', segments: fine, accept: (node) => node.z >= 16 && wanted(node), build: (tile) => build(tile, fine), renderOrder: 10 }),
    terrain.addSurface({ name: 'far sea', segments: 16, accept: (node) => node.z < 16 && wanted(node), build: (tile) => build(tile, 16), renderOrder: 9 }),
  ];
  for (const m of meshes) m.castShadow = false;

  return {
    meshes,
    update({ dt, height, cut }) {
      fade.value = 1 - THREE.MathUtils.smoothstep(height, HIGHEST * 0.6, HIGHEST);
      const period = 6 + 1.6 * Math.sqrt(env.waveHeight.value); // the long swell reaches the beach, the short wind sea has broken before
      surfPeriod.value += (period - surfPeriod.value) * (cut ? 1 : 1 - Math.exp(-dt / 6));
      surfPhase.value = (surfPhase.value + dt / surfPeriod.value) % 256;
    },
  };
}
