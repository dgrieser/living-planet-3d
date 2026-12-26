/**
 * What all solid surfaces outdoors share: tileable noise, scanned materials without visible repetition, rain-wet and
 * snow-covered looks. Used by the ground, the roads and the buildings.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, clamp, cos, dFdx, dFdy, dot, exp, float, floor, fract, int, max, min, mix, normalize, pow, saturate,
  select, sin, smoothstep, step, texture, uniform, vec2, vec3, renderGroup, length,
} from 'three/tsl';
import { temporalNoise } from '../core/noise.js';

const NOISE = 256;

/** Tileable gradient noise, four independent channels: fbm coarse, fbm coarse, fbm fine, ridged. 0 … 1. */
function noiseTexture() {
  const data = new Uint8Array(NOISE * NOISE * 4);
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const layer = (cells) => {
    const g = new Float32Array(cells * cells * 2);
    for (let i = 0; i < cells * cells; i++) {
      const a = random() * Math.PI * 2;
      g[i * 2] = Math.cos(a);
      g[i * 2 + 1] = Math.sin(a);
    }
    return (x, y) => {
      const px = (x / NOISE) * cells;
      const py = (y / NOISE) * cells;
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      const fx = px - ix;
      const fy = py - iy;
      const s = (t) => t * t * t * (t * (t * 6 - 15) + 10);
      const c = (dx, dy) => {
        const o = (((iy + dy) % cells) * cells + ((ix + dx) % cells)) * 2;
        return g[o] * (fx - dx) + g[o + 1] * (fy - dy);
      };
      const u = s(fx);
      const v = s(fy);
      return ((c(0, 0) * (1 - u) + c(1, 0) * u) * (1 - v) + (c(0, 1) * (1 - u) + c(1, 1) * u) * v) * 1.5;
    };
  };
  const channels = [[4, 5, 0.5], [4, 5, 0.5], [16, 4, 0.6], [6, 4, 0.55]].map(([cells, octaves, gain], channel) => {
    const layers = Array.from({ length: octaves }, (_, o) => layer(Math.min(128, cells * 2 ** o)));
    const out = new Float32Array(NOISE * NOISE);
    let lo = Infinity;
    let hi = -Infinity;
    for (let y = 0; y < NOISE; y++) {
      for (let x = 0; x < NOISE; x++) {
        let v = 0;
        let a = 1;
        for (const f of layers) {
          const n = f(x, y);
          v += (channel === 3 ? 1 - 2 * Math.abs(n) : n) * a;
          a *= gain;
        }
        out[y * NOISE + x] = v;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    return out.map((v) => (v - lo) / (hi - lo));
  });
  for (let i = 0; i < NOISE * NOISE; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = Math.round(channels[c][i] * 255);
  const tex = new THREE.DataTexture(data, NOISE, NOISE);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  tex.name = 'surface noise';
  return tex;
}

export function createSurfaces(ctx) {
  const { env } = ctx;
  const noise = noiseTexture();
  /** seconds, for ripples; kept small so that single precision stays smooth */
  const rippleTime = uniform(0).setGroup(renderGroup);

  /** Tileable noise (4 channels, 0 … 1) at a position in metres; `size` = metres per repetition (divides 8192). */
  const noiseAt = (p, size) => texture(noise, p.div(size));

  /** Per-pixel random numbers 0 … 1 that change every frame; the temporal antialiasing averages what they decide. */
  const dither = (salt = 0) => temporalNoise(env, salt);

  const hash2 = (p) => fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));

  /**
   * Samples a scanned material at `p` (metres) without visible repetition: the plane is cut into a triangular lattice, every
   * corner shifts the texture differently, and each pixel picks one of its three corners at random (one tap, the temporal
   * antialiasing blends). Materials with a laying pattern (`regular` = 1) are not shifted.
   * @returns {{ color, ratio (albedo relative to its mean), height, normal (x, y image axes, z out), roughness, ao, lookup (for selfShade) }}
   */
  function sampleScan(set, layer, p, { regular = float(0), random = dither(3), dx = dFdx(p), dy = dFdy(p) } = {}) {
    const index = int(layer);
    const tile = set.tile.element(index);
    const uv = p.div(tile).toVar();
    const st = vec2(uv.x.add(uv.y.mul(0.57735)), uv.y.mul(1.1547)).mul(0.85).toVar();
    const cell = floor(st).toVar();
    const f = fract(st).toVar();
    const upper = step(1, f.x.add(f.y)).toVar();
    // barycentric weights of the corners (0,0)|(1,1), (0,1)|(1,0), (1,0)|(0,1)
    const w = mix(vec3(float(1).sub(f.x).sub(f.y), f.y, f.x), vec3(f.x.add(f.y).sub(1), float(1).sub(f.y), float(1).sub(f.x)), upper);
    const sharp = pow(max(w, 0), vec3(5)).toVar();
    const pick = random.mul(sharp.x.add(sharp.y).add(sharp.z)).toVar();
    const corner = select(pick.lessThan(sharp.x), vec2(upper), select(pick.lessThan(sharp.x.add(sharp.y)), vec2(upper, float(1).sub(upper)), vec2(float(1).sub(upper), upper)));
    const shift = hash2(cell.add(corner)).mul(float(1).sub(regular)).toVar();
    // v runs south in our maps while the images' v runs down: north is up in both
    const at = uv.add(shift).toVar();
    const grad = [dx.div(tile), dy.div(tile)];
    const s = set.sample(index, at, grad);
    // a laid pattern has to repeat; the stains on it need not, and from a distance they are all one sees of it
    const broad = texture(set.albedo, at).depth(index).level(Math.log2(set.size) - 2.6).rgb;
    s.color = s.color.mul(mix(vec3(1), clamp(set.mean.element(index).div(max(broad, vec3(0.004))), 0.6, 1.7), regular.mul(0.9))).toVar();
    return { ...s, lookup: { set, index, at, grad, tile }, ratio: s.color.div(max(set.mean.element(index), vec3(0.004))) };
  }

  /**
   * The shadow that the relief of a scanned surface throws on itself: a few steps through its heights towards the light. This, more than
   * its colour, tells brick from a picture of brick.
   * @param {object} s result of sampleScan @param to direction to the light along the axes of `p` @param rise … and out of the surface
   * @returns share of the direct light, 0 … 1
   */
  const selfShade = (s, to, rise, exaggerate = 1.6) => {
    const lit = float(1).toVar();
    const steps = ctx.quality.reliefSteps;
    if (!steps) return lit;
    const { set, index, at, grad, tile } = s.lookup;
    const depth = set.relief.element(index).mul(exaggerate).toVar();
    const along = max(length(to), 1e-3).toVar();
    const slope = max(rise, 0.01).div(along).toVar();
    // how far the longest shadows reach, and how much of the surface a pixel covers (m)
    const reach = min(depth.div(max(slope, 0.1)), tile.mul(0.12)).toVar();
    const coarse = max(length(grad[0]), length(grad[1])).mul(tile).div(max(reach, 1e-5)).toVar();
    // (under closed clouds hardly any light has a direction)
    const sunny = env.lightColor.g.greaterThan(env.skyIrradiance.g.mul(0.06));
    If(sunny.and(rise.greaterThan(0)).and(along.greaterThan(0.02)).and(coarse.lessThan(1.5)), () => {
      const way = to.div(along).mul(reach.div(tile)).toVar();
      const fall = reach.mul(slope).div(depth).toVar();
      const start = dither(9).toVar();
      const above = float(0).toVar();
      for (let k = 0; k < steps; k++) {
        const t = start.add(k).div(steps);
        above.assign(max(above, set.heightAt(index, at.add(way.mul(t)), grad).sub(s.height).sub(fall.mul(t))));
      }
      lit.assign(float(1).sub(saturate(above.sub(0.03).mul(5)).mul(float(1).sub(smoothstep(0.5, 1.5, coarse)))));
    });
    return lit;
  };

  /**
   * Tarmac: a grey of its own with grit, damp stains and paler worn places. The scans show it from half a metre; from eye level the grit is
   * finer than a pixel and the ground would look like putty.
   * @param {object} o { color, ratio (of the scan), p (m), footprint: size of a pixel on the ground (m), n2, n8, n64: noiseAt(p, 2 | 8 | 64) }
   */
  const tarmac = ({ color, ratio, p, footprint, n2, n8, n64 }) => {
    const grit = noiseAt(p.yx.add(n8.rg.mul(0.2)), 1).b.sub(0.5).mul(smoothstep(0.03, 0.006, footprint)).toVar();
    const coarse = n2.b.sub(0.5).mul(smoothstep(0.12, 0.02, footprint)).toVar();
    const scan = pow(clamp(dot(ratio, vec3(0.3, 0.59, 0.11)), 0.3, 2.2), 0.3);
    const stain = smoothstep(0.55, 0.68, n8.b.mul(0.55).add(n2.g.mul(0.3)).add(n64.b.mul(0.15))).toVar();
    const worn = smoothstep(0.4, 0.75, n64.a.mul(0.5).add(n8.g.mul(0.5))).toVar();
    const grey = dot(color, vec3(0.3, 0.59, 0.11));
    return mix(vec3(grey).mul(vec3(0.755, 0.76, 0.8)), color.mul(0.76), 0.22).mul(scan).mul(grit.mul(1.0).add(coarse.mul(0.14)).add(1))
      .mul(stain.mul(-0.2).add(1)).mul(worn.mul(0.16).add(0.92));
  };

  /** Tangent normal of a material laid flat (u east, v south) on a surface with the unit normal n (x east, z south). */
  const layNormal = (n, t, strength = float(1)) => {
    const d = vec2(t.x, t.y.negate()).mul(strength);
    return normalize(vec3(n.x.add(d.x.mul(n.y)), n.y.mul(t.z), n.z.add(d.y.mul(n.y))));
  };

  /** Slopes of a few overlapping rain-drop rings at p (metres). */
  const ripples = Fn(([p]) => {
    const sum = vec2(0).toVar();
    for (let k = 0; k < 3; k++) {
      const q = p.mul(3.1 + k * 0.9).add(vec2(k * 17.3, k * 9.1)).toVar();
      const c = floor(q).toVar();
      const h = hash2(c.add(k * 5.7)).toVar();
      const age = fract(rippleTime.mul(1.1 + k * 0.13).add(h.x.mul(7.1)).add(h.y.mul(3.7))).toVar();
      const d = fract(q).sub(h.mul(0.5).add(0.25)).toVar();
      const r = length(d).toVar();
      const wave = sin(r.sub(age.mul(0.5)).mul(55)).mul(exp(abs(r.sub(age.mul(0.5))).mul(-22))).mul(float(1).sub(age)).mul(step(r, 0.5));
      sum.addAssign(d.div(max(r, 0.02)).mul(wave));
    }
    return sum;
  });

  /**
   * Rain and snow on a surface.
   * @param {object} s { color, normal (drawing frame), roughness, ao } as nodes
   * @param {object} o { p: stable xz (m), height: 0 … 1 relief of the material, porosity: 0 … 1 how much it darkens,
   *   puddles: 0 … 1 how much water stands, keepSnow: 0 … 1 (0 = cleared or warm), distance }
   */
  const weather = (s, { p, height = float(0.5), porosity = float(0.5), puddles = float(0), keepSnow = float(1), distance = float(10) }) => {
    const color = s.color.toVar();
    const normal = s.normal.toVar();
    const roughness = s.roughness.toVar();
    const ao = s.ao.toVar();
    If(env.wetness.greaterThan(0.01), () => {
      const wet = env.wetness.mul(saturate(normal.y.mul(1.6).sub(0.2))).toVar();
      const n = noiseAt(p, 32).toVar();
      const level = saturate(n.r.mul(0.75).add(n.b.mul(0.25)).sub(height.mul(0.22)).sub(float(0.78).sub(wet.mul(puddles).mul(0.42))).mul(9)).mul(step(0.01, puddles)).mul(smoothstep(0.94, 0.985, normal.y)).toVar();
      color.mulAssign(mix(float(1), mix(0.9, 0.5, porosity), max(wet, level)));
      roughness.assign(mix(roughness, max(roughness.mul(mix(0.45, 0.75, porosity)), 0.12), wet));
      roughness.assign(mix(roughness, 0.04, level));
      const drops = ripples(p).mul(saturate(env.rain.mul(0.4))).mul(saturate(float(1).sub(distance.div(25)))).mul(0.35).toVar();
      normal.assign(normalize(mix(normal, vec3(drops.x, 1, drops.y), level)));
      ao.assign(mix(ao, 1, level));
    });
    If(env.snow.greaterThan(0.0005), () => {
      const n = noiseAt(p, 16).toVar();
      const fine = noiseAt(p, 2).b;
      const depth = env.snow.mul(keepSnow).toVar();
      // thin snow lies in the hollows first, disappears on steep faces
      // (from afar in patches of all sizes, bent by the largest: repeated as they are they would look like a wallpaper. All sizes divide the
      // 8192 m after which p starts again)
      const bent = p.add(noiseAt(p, 8192).level(4).rg.sub(0.5).mul(700)).toVar();
      const wide = noiseAt(bent, 128).r.mul(0.7).add(noiseAt(bent, 1024).g.mul(0.8)).add(noiseAt(bent.yx, 4096).b.mul(1.2)).sub(1.35);
      // (from kilometres above the patches run together)
      const patches = mix(n.r, wide.mul(mix(float(1.1), float(0.3), smoothstep(3500, 14000, distance))).add(0.5), smoothstep(40, 260, distance));
      const amount = depth.mul(26).add(patches.sub(0.5).mul(0.9)).sub(height.mul(float(1).sub(saturate(depth.mul(14)))).mul(0.8)).add(0.12);
      const cover = saturate(amount.mul(2.2)).mul(smoothstep(0.42, 0.72, normal.y)).mul(step(0.0005, depth)).toVar();
      color.assign(mix(color, vec3(0.8, 0.83, 0.87).mul(n.b.mul(0.06).add(0.95)), cover));
      roughness.assign(mix(roughness, mix(0.62, 0.8, fine), cover));
      const smooth = normalize(vec3(n.r.sub(n.g).mul(0.16), 1, n.b.sub(n.a).mul(0.16)).add(vec3(normal.x, 0, normal.z).mul(0.8)));
      normal.assign(normalize(mix(normal, smooth, cover.mul(saturate(depth.mul(9).add(0.35))))));
      ao.assign(mix(ao, 1, cover.mul(0.8)));
    });
    return { color, normal, roughness: clamp(roughness, 0.03, 1), ao };
  };

  /** Turns a horizontal direction by an angle (radians, clockwise from north on a z-south plane → unit vector). */
  const heading = (angle) => vec2(sin(angle), cos(angle).negate());

  return {
    noise, noiseAt, dither, hash2, sampleScan, selfShade, tarmac, layNormal, ripples, weather, heading,
    update({ time }) { rippleTime.value = time % 512; },
    dispose() { noise.dispose(); },
  };
}

