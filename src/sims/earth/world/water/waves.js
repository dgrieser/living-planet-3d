/**
 * The waves of the open water as four tileable, animated patches (cascades) from a 400 m swell patch down to ripples of a
 * hand's width. Every patch is a sum of a few dozen waves with whole numbers of periods per side, drawn into small textures
 * each frame: that needs no compute shader, and every wave runs with its own correct speed.
 *
 * Long waves follow a JONSWAP spectrum of the weather's wave height; short ones keep an equal share of slope per octave, so
 * that the total roughness of the sea is the one Cox and Munk measured in the Sun's glitter for the wind speed.
 */
import * as THREE from 'three/webgpu';
import { Fn, Loop, cos, dot, float, int, ivec2, max, renderGroup, screenUV, sin, smoothstep, texture, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { createPass, createTarget } from '../../core/pass.js';

const G = 9.81;
const TAU = Math.PI * 2;
/** size of the patch (m), its shortest and longest wave (m), direction of its axes; sizes and turns hide the repetition */
export const CASCADES = Object.freeze([
  { size: 397, lo: 36, hi: 340, turn: 0.21 },
  { size: 89, lo: 8.4, hi: 36, turn: -0.63 },
  { size: 19.7, lo: 1.9, hi: 8.4, turn: 1.02 },
  { size: 4.3, lo: 0.36, hi: 1.9, turn: -1.31 },
]);
const WAVES = 40;
/** depth of the North Sea off Fanø that the long waves feel (m) */
const SEA_DEPTH = 9;
const DETAIL = 5; // a whole number: the patch still repeats
/** seconds in which a wave fades out before it takes another direction */
const TURN = 3;

/** Share of the wind's slope variance per octave of wavelength (Cox & Munk 1954 over about ten octaves). */
const slopePerOctave = (wind) => (0.0025 + 0.0046 * wind) / 10;
/** Peak period (s) of a wave height in the North Sea's short, steep seas. */
const peakPeriod = (height) => Math.max(3.4, 4.3 * Math.sqrt(height));

function jonswap(w, wp) {
  const s = w <= wp ? 0.07 : 0.09;
  return w ** -5 * Math.exp(-1.25 * (wp / w) ** 4) * 3.3 ** Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp));
}

export function createWaves(ctx) {
  const { renderer, quality, surfaces, env } = ctx;
  const N = quality.id === 'eco' ? 64 : quality.id === 'low' ? 96 : quality.id === 'medium' ? 128 : 256;
  const options = { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping };
  const make = (name, size, mips) => {
    const t = createTarget(name, size, size, options);
    t.texture.wrapT = THREE.RepeatWrapping;
    if (mips) {
      t.texture.generateMipmaps = true;
      t.texture.minFilter = THREE.LinearMipmapLinearFilter;
      t.texture.anisotropy = quality.anisotropy;
    }
    return t;
  };

  // --- the waves ------------------------------------------------------------------------------------------------------------
  let seed = 11;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const data = new Float32Array(WAVES * CASCADES.length * 4);
  const table = new THREE.DataTexture(data, WAVES, CASCADES.length, THREE.RGBAFormat, THREE.FloatType);
  table.name = 'waves';
  const waves = CASCADES.flatMap((cascade, c) => Array.from({ length: WAVES }, (_, i) => {
    const octaves = Math.log2(cascade.hi / cascade.lo);
    const u = (i + random()) / WAVES;
    // two uniform numbers → a bell around the wind's direction; short waves run in all directions
    const bell = Math.sqrt(-2 * Math.log(1 - 0.98 * random())) * Math.cos(TAU * random());
    return { c, length: cascade.hi * 2 ** (-u * octaves), offset: bell * [0.36, 0.5, 0.72, 0.95][c], phase: random() * TAU, ix: 0, iz: 0, gain: 0, turn: 0, octaves: octaves / WAVES };
  }));

  const state = { height: 0, wind: 0, dirX: 1, dirZ: 0, norm: 1 };
  /** x … w: slope variance of each cascade as it is drawn */
  const slopeVariance = uniform(new THREE.Vector4()).setGroup(renderGroup);
  /** slope variance of all ripples shorter than the last cascade's */
  const microVariance = uniform(0.004).setGroup(renderGroup);
  const variance = [0, 0, 0, 0];
  let clock = 0;

  let foamTime = 0;
  function update({ dt, cut, ocean, ripples: visible }, { height, wind, dirX, dirZ }) {
    const ease = cut ? 1 : 1 - Math.exp(-dt / 2);
    state.height += (height - state.height) * ease;
    state.wind += (wind - state.wind) * ease;
    const heading = Math.atan2(dirZ, dirX);
    const wp = TAU / peakPeriod(state.height);
    // spectrum scaled to the wave height
    let m0 = 0;
    for (let i = 0; i < 64; i++) {
      const w = wp * 0.5 * 2 ** ((i + 0.5) / 14);
      m0 += jonswap(w, wp) * w * (Math.LN2 / 14);
    }
    const scale = (state.height * state.height) / 16 / m0;
    const slope = slopePerOctave(state.wind);
    /** the longest wave this wind can raise */
    const grown = 0.83 * state.wind * state.wind;
    variance.fill(0);
    // when the wind turns, a quarter of the waves at a time fades out and comes back in the new direction
    clock += dt;
    const shift = Math.floor(clock / (2 * TURN)) % 4;
    waves.forEach((wave, i) => {
      const { size, turn } = CASCADES[wave.c];
      const k0 = TAU / wave.length;
      const direction = heading + wave.offset - turn;
      const away = Math.abs(((direction - wave.turn + Math.PI) % TAU + TAU) % TAU - Math.PI);
      const move = away > 0.16 && (wave.gain < 1 || i % 4 === shift);
      wave.gain = cut ? 1 : Math.min(1, Math.max(0, wave.gain + (move ? -dt : dt) / TURN));
      if (cut || (move && wave.gain <= 0) || (!wave.ix && !wave.iz)) {
        const r = size / wave.length;
        wave.ix = Math.round(Math.cos(direction) * r);
        wave.iz = Math.round(Math.sin(direction) * r);
        if (!wave.ix && !wave.iz) wave.ix = 1;
        wave.turn = direction;
        wave.k = (Math.hypot(wave.ix, wave.iz) * TAU) / size;
        wave.w = Math.sqrt(G * wave.k * Math.tanh(wave.k * SEA_DEPTH));
      }
      const { k, w } = wave;
      // energy of this wave's share of the spectrum
      const long = jonswap(w, wp) * scale * (w / 2) * wave.octaves * Math.LN2;
      const short = (slope * wave.octaves) / (k0 * k0);
      const windSea = short * Math.exp(-((wave.length / grown) ** 2));
      const energy = wave.c === 0 ? long : wave.c === 1 ? Math.max(long, windSea) : wave.c === 2 ? Math.max(windSea, Math.min(long, short * 2.5)) : short;
      const a = Math.sqrt(2 * energy) * wave.gain;
      variance[wave.c] += (a * a * k * k) / 2;
      wave.phase = (wave.phase - w * dt) % TAU;
      data[i * 4] = wave.ix * TAU;
      data[i * 4 + 1] = wave.iz * TAU;
      data[i * 4 + 2] = wave.phase;
      data[i * 4 + 3] = a;
    });
    slopeVariance.value.set(...variance);
    microVariance.value = slope * 2.2 + 0.0008;
    table.needsUpdate = true;
    // Advance the phases even out of view. Rivers and ponds only sample
    // cascades 2 and 3, both in the one ripple texture.
    foamTime += dt;
    if (ocean) {
      draw(foamTime);
      foamTime = 0;
    }
    if (visible) ripplePass.render(renderer, ripples);
  }

  // --- the textures ---------------------------------------------------------------------------------------------------------
  const row = uniform(0, 'int');
  const size = uniform(1);
  const decay = uniform(0.98);
  const threshold = uniform(0.5);
  const spread = uniform(0.1);
  const waveAt = (i, j = row) => texture(table).load(ivec2(i, j));
  /** displacement (m): crests are drawn together sideways */
  const movePass = createPass('wave displacement', Fn(() => {
    const sum = vec4(0).toVar();
    Loop({ start: int(0), end: int(WAVES), type: 'int', condition: '<' }, ({ i }) => {
      const w = waveAt(i).toVar();
      const phase = dot(w.xy, screenUV).add(w.z).toVar();
      const k = max(w.xy.length(), 1e-3);
      const s = sin(phase).mul(w.w).negate();
      sum.addAssign(vec4(w.x.div(k).mul(s), cos(phase).mul(w.w), w.y.div(k).mul(s), 0));
    });
    return sum;
  })());
  const previous = texture(new THREE.Texture());
  /** x, y slope, z how much the crests are squeezed together, w foam they left behind */
  const foamPass = createPass('wave slopes and foam', Fn(() => {
    const sum = vec3(0).toVar();
    Loop({ start: int(0), end: int(WAVES), type: 'int', condition: '<' }, ({ i }) => {
      const w = waveAt(i).toVar();
      const phase = dot(w.xy, screenUV).add(w.z).toVar();
      const a = w.w.div(size).toVar();
      const s = sin(phase).mul(a).negate();
      sum.addAssign(vec3(w.x.mul(s), w.y.mul(s), w.xy.length().mul(a).mul(cos(phase))));
    });
    // the surface leans further over where it is squeezed
    const lean = max(float(1).sub(sum.z.mul(0.8)), 0.35);
    const foam = max(previous.sample(screenUV).a.mul(decay).sub(0.002), smoothstep(threshold, threshold.add(spread.mul(0.8)).add(0.02), sum.z));
    return vec4(sum.xy.div(lean), sum.z, foam);
  })());
  /** the slopes of the two short cascades: x, y the longer, z, w the shorter one */
  const ripplePass = createPass('ripple slopes', Fn(() => {
    const sum = vec4(0).toVar();
    Loop({ start: int(0), end: int(WAVES), type: 'int', condition: '<' }, ({ i }) => {
      const [a, b] = [2, 3].map((c) => {
        const w = waveAt(i, int(c)).toVar();
        return w.xy.mul(sin(dot(w.xy, screenUV).add(w.z)).mul(w.w.div(-CASCADES[c].size)));
      });
      sum.addAssign(vec4(a, b));
    });
    return sum;
  })());

  const moves = CASCADES.slice(0, 3).map((_, i) => make(`wave displacement ${i}`, N >> 1, false));
  const slopes = [0, 1].map((i) => ['a', 'b'].map((k) => make(`wave slopes ${i} ${k}`, N, true)));
  const ripples = make('ripple slopes', N, true);
  const slopeTextures = slopes.map(([a]) => texture(a.texture));
  let flip = 0;
  function draw(dt) {
    flip = 1 - flip;
    decay.value = Math.exp(-dt / 2.6);
    moves.forEach((target, i) => {
      row.value = i;
      movePass.render(renderer, target);
    });
    slopes.forEach((pair, i) => {
      row.value = i;
      size.value = CASCADES[i].size;
      previous.value = pair[1 - flip].texture;
      // as many crests break as Monahan & O'Muircheartaigh (1980) counted for the wind speed: 0.5 % at 8 m/s, 7 % at 18 m/s
      spread.value = Math.sqrt(variance[i]);
      threshold.value = Math.max(1.5, 4.1 - 0.135 * state.wind) * spread.value;
      foamPass.render(renderer, pair[flip]);
      slopeTextures[i].value = pair[flip].texture;
    });
  }

  // --- for the shaders of the water ---------------------------------------------------------------------------------------------
  /** position of the drawing frame's origin in each patch, 0 … 1 */
  const origins = uniformArray(CASCADES.map(() => new THREE.Vector4()), 'vec4').setGroup(renderGroup);
  const uvOf = (i, xz) => {
    const { size: L, turn } = CASCADES[i];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return vec2(dot(xz, vec2(c, s)), dot(xz, vec2(-s, c))).div(L).add(origins.element(i).xy);
  };
  /** patch directions → drawing frame */
  const turned = (i, v) => {
    const [c, s] = [Math.cos(CASCADES[i].turn), Math.sin(CASCADES[i].turn)];
    return vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
  };
  return {
    state, slopeVariance, microVariance,
    // Bend the repeating patches in world space. Displacements and normals
    // must sample the same phase, including when the drawing origin moves.
    coordinates(xz) {
      const field = surfaces.noiseAt(xz.add(env.anchorXZ), 1024).level(1);
      return xz.add(field.rg.sub(0.5).mul(44));
    },
    // Blend a band into roughness before its crests alias or its entire
    // texture repeats every few pixels. Footprint is in metres per pixel.
    visibility(i, footprint) {
      const { lo, size } = CASCADES[i];
      return smoothstep(lo * 0.08, size / 26, footprint).oneMinus();
    },
    /** @returns {Node<vec4>} slope x, slope z (drawing frame) of cascade i; for 0 and 1 also the squeeze of the crests and foam */
    slope(i, xz) {
      const uv = uvOf(i, xz);
      const s = (i < 2 ? slopeTextures[i] : texture(ripples.texture)).sample(uv).bias(0.3).toVar();
      return i < 2 ? vec4(turned(i, s.xy), s.zw) : vec4(turned(i, i === 2 ? s.xy : s.zw), 0, 0);
    },
    /** Ripples of a finger's to a hand's width, for the metres around the eye: the shortest cascade once more, five times smaller. */
    detail(xz) {
      const uv = uvOf(3, xz).mul(DETAIL).add(vec2(0.31, 0.77));
      return turned(3, texture(ripples.texture).sample(vec2(uv.y, uv.x.negate())).bias(0.3).zw).yx.mul(vec2(-1, 1));
    },
    /** Displacement (m) of cascade i, for vertex shaders. */
    move(i, xz) {
      const d = texture(moves[i].texture, uvOf(i, xz)).level(0).toVar();
      const h = turned(i, d.xz);
      return vec4(h.x, d.y, h.y, 0).xyz;
    },
    setAnchor({ x, z }) {
      CASCADES.forEach(({ size: L, turn }, i) => {
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        const f = (v) => v / L - Math.floor(v / L);
        origins.array[i].set(f(x * c + z * s), f(-x * s + z * c), 0, 0);
      });
    },
    update,
    dispose() {
      for (const t of [...moves, ...slopes.flat(), ripples]) t.dispose();
      for (const p of [movePass, foamPass, ripplePass]) p.dispose();
      table.dispose();
    },
  };
}
