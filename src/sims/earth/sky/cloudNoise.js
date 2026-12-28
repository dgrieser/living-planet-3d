/**
 * The noise the clouds are made of, baked once on the GPU, seamless in every direction:
 *
 * - `shape`   3D, R billows (Perlin–Worley, high inside a billow), G the smaller billows on top of them
 * - `detail`  3D, R fine billows, G wisps (the ridges between turbulent eddies)
 * - `weather` 1024², one tile = WEATHER_TILE metres: R cumulus field, B layered (stratiform) field, both equalised so that
 *   "value > 1 − c" covers the fraction c of the area; G how high a cloud grows, A variation over tens of kilometres
 * - `high`    1024²: R cirrus fibres, G altocumulus cells, B broad cover (equalised), A fine veil
 *
 * Three.js cannot draw into the slices of a 3D texture on WebGL2, so the volumes are drawn as atlases and read back once.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, Loop, float, int, uint, vec2, vec3, vec4, uvec3, texture, screenCoordinate, screenUV, floor, fract, dot, mix, min, sqrt, sin, cos, abs, smoothstep,
  saturate,
} from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';

export const WEATHER_TILE = 81920;
/** extinction inside the low deck (1/m): layers, heaps */
export const EXTINCTION = [0.022, 0.062];
/** optical depth of a closed middle layer */
export const MID_DEPTH = 5.5;
/** a cloud of optical depth τ lets 1 / (1 + THIN τ) of the light through (two-stream approximation, g = 0.85) */
export const THIN = 0.11;

/** Three random numbers per lattice cell (PCG3D; exact integers, so every device bakes the same sky). */
const hash3 = Fn(([cell]) => {
  const v = uvec3(cell).mul(uint(1664525)).add(uint(1013904223)).toVar();
  v.x.addAssign(v.y.mul(v.z));
  v.y.addAssign(v.z.mul(v.x));
  v.z.addAssign(v.x.mul(v.y));
  v.assign(v.bitXor(v.shiftRight(uvec3(16))));
  v.x.addAssign(v.y.mul(v.z));
  v.y.addAssign(v.z.mul(v.x));
  v.z.addAssign(v.x.mul(v.y));
  return vec3(v.shiftRight(uvec3(8))).div(16777216);
});
/** Separate the spatial jitter of adjacent cloud rays from the sequence used for dithered surfaces. */
export const rayJitter = (pixel, frame) => fract(hash3(vec3(pixel, 3)).x.add(frame.mul(0.61803398875)));
const wrap = (cell, period) => cell.sub(floor(cell.div(period)).mul(period));

/** Gradient noise, period in cells per axis, about −1 … 1. */
const perlin = Fn(([p, period, seed]) => {
  const cell = floor(p).toVar();
  const f = fract(p).toVar();
  const w = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
  const corner = (x, y, z) => {
    const o = vec3(x, y, z);
    const g = hash3(wrap(cell.add(o), period).add(seed)).mul(2).sub(1);
    return dot(g, f.sub(o));
  };
  const plane = (z) => mix(mix(corner(0, 0, z), corner(1, 0, z), w.x), mix(corner(0, 1, z), corner(1, 1, z), w.x), w.y);
  return mix(plane(0), plane(1), w.z).mul(1.4);
});
const fbm = (p, f, seed, octaves) => {
  let sum = float(0);
  for (let o = 0; o < octaves; o++) sum = sum.add(perlin(p.mul(f * 2 ** o), vec3(f * 2 ** o), float(seed + o * 41)).mul(0.5 ** o));
  return sum;
};
/** The same in the plane: the third axis only selects the pattern. */
const fbm2 = (p, f, seed, octaves) => {
  let sum = float(0);
  for (let o = 0; o < octaves; o++) sum = sum.add(perlin(vec3(p.mul(f * 2 ** o), 0.37 + 0.21 * o), vec3(f * 2 ** o, f * 2 ** o, 64), float(seed + o * 41)).mul(0.5 ** o));
  return sum;
};
/** 1 − distance to the nearest of one random point per cell, `n` cells per period. */
const cells3 = Fn(([p, n, seed]) => {
  const q = p.mul(n).toVar();
  const cell = floor(q).toVar();
  const best = float(9).toVar();
  Loop({ start: int(-1), end: int(1), type: 'int', name: 'cz', condition: '<=' }, ({ cz }) => {
    Loop({ start: int(-1), end: int(1), type: 'int', name: 'cy', condition: '<=' }, ({ cy }) => {
      Loop({ start: int(-1), end: int(1), type: 'int', name: 'cx', condition: '<=' }, ({ cx }) => {
        const c = cell.add(vec3(float(cx), float(cy), float(cz))).toVar();
        const d = c.add(hash3(wrap(c, vec3(n)).add(seed))).sub(q).toVar();
        best.assign(min(best, dot(d, d)));
      });
    });
  });
  return float(1).sub(sqrt(best));
});
const cells2 = Fn(([p, n, seed]) => {
  const q = p.mul(n).toVar();
  const cell = floor(q).toVar();
  const best = float(9).toVar();
  Loop({ start: int(-1), end: int(1), type: 'int', name: 'cy', condition: '<=' }, ({ cy }) => {
    Loop({ start: int(-1), end: int(1), type: 'int', name: 'cx', condition: '<=' }, ({ cx }) => {
      const c = cell.add(vec2(float(cx), float(cy))).toVar();
      const d = c.add(hash3(vec3(wrap(c, vec2(n)), 7).add(seed)).xy).sub(q).toVar();
      best.assign(min(best, dot(d, d)));
    });
  });
  return float(1).sub(sqrt(best));
});
const ridge = (p, f, seed) => float(1).sub(abs(perlin(p.mul(f), vec3(f), float(seed))).mul(1.6));

const shapeNoise = (p) => {
  const b = cells3(p, float(8), float(300)).toVar();
  const c = cells3(p, float(16), float(400)).toVar();
  const big = cells3(p, float(4), float(200)).mul(0.42).add(b.mul(0.3)).add(c.mul(0.1)).add(fbm(p, 4, 20, 3).mul(0.3));
  const small = b.mul(0.3).add(c.mul(0.42)).add(cells3(p, float(32), float(500)).mul(0.28));
  return [big, small];
};
const detailNoise = (p) => [
  cells3(p, float(4), float(600)).mul(0.5).add(cells3(p, float(8), float(700)).mul(0.32)).add(cells3(p, float(16), float(800)).mul(0.18)),
  ridge(p, 4, 900).mul(0.5).add(ridge(p, 8, 950).mul(0.32)).add(ridge(p, 16, 990).mul(0.18)),
];
const weatherNoise = (p) => {
  // bending the coordinates takes the regularity out of the cells
  const bent = p.add(vec2(fbm2(p, 9, 1000, 3), fbm2(p, 9, 1200, 3)).mul(0.012)).toVar();
  const broad = fbm2(p, 5, 1400, 3).toVar();
  const cell = cells2(bent, float(40), float(1600)).toVar();
  const cluster = cells2(bent, float(17), float(1700)).toVar();
  return [
    cell.mul(0.62).add(cluster.mul(0.34)).add(broad.mul(0.32)).add(fbm2(p, 32, 1800, 3).mul(0.16)),
    cluster.mul(0.5).add(cell.mul(0.25)).add(fbm2(p, 14, 2000, 3).mul(0.35)).add(broad.mul(0.2)),
    fbm2(p, 6, 2200, 6).add(cells2(bent, float(26), float(2500)).mul(0.22)),
    fbm2(p, 3, 2600, 4),
  ];
};
/** Generating cells of the ice clouds, the direction their streaks are drawn in, cells of the middle clouds, broad cover. */
const highSource = (p) => {
  const tufts = fbm2(p, 24, 3000, 4).toVar();
  const speckle = hash3(vec3(floor(p.mul(1024)), 5)).x;
  const grain = smoothstep(0.1, 0.75, tufts).mul(speckle.mul(0.65).add(0.35)).add(smoothstep(0.2, 0.9, fbm2(p, 96, 3200, 2)).mul(0.55));
  const angle = fbm2(p, 3, 3400, 3).mul(0.5).add(0.25);
  // Irregular clusters instead of a single wave running through every bank.
  const cluster = fbm2(p, 13, 3600, 3).mul(1.35).add(0.5);
  const bent = p.add(vec2(fbm2(p, 20, 3800, 2), fbm2(p, 20, 3900, 2)).mul(0.006)).toVar();
  const cells = cells2(bent, float(64), float(4000)).mul(0.55).add(cells2(bent, float(110), float(4100)).mul(0.3)).add(cluster.mul(0.24)).add(fbm2(p, 40, 4200, 3).mul(0.2));
  return [grain, angle, cells, fbm2(p, 3, 4400, 4)];
};


/** 0 … 1 between two measured extremes. */
const range = (v, [a, b]) => saturate(v.sub(a).div(b - a));
const QUANTILES = [0, 0.02, 0.06, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 0.94, 0.98, 1];
/** Rank of a value (0 … 1) from the measured quantiles of its field. */
const rank = (v, q) => {
  let sum = float(0);
  for (let i = 1; i < q.length; i++) sum = sum.add(range(v, [q[i - 1], q[i]]).mul(QUANTILES[i] - QUANTILES[i - 1]));
  return sum;
};
/** Extremes (0.2 % and 99.8 %) and quantiles of the fields above; they never change, the noise is exact. */
const MEASURED = {
  big: [0.0236, 0.7553], small: [0.2187, 0.7635], billow: [0.1936, 0.7726], wisp: [0.1099, 0.961], long: [0.0006, 0.5329], short: [0, 0.7634],
  weather: [
    [-0.0349, 0.1893, 0.2773, 0.3503, 0.4389, 0.5042, 0.5629, 0.6209, 0.6851, 0.7687, 0.8362, 0.915, 1.0751],
    [-0.1244, 0.0884, 0.173, 0.2438, 0.3253, 0.385, 0.4395, 0.4935, 0.5542, 0.6342, 0.6989, 0.783, 1.0151],
    [-1.1367, -0.5936, -0.4041, -0.2663, -0.1181, -0.003, 0.1028, 0.2046, 0.3117, 0.4412, 0.5438, 0.6591, 0.9],
    [-0.82, -0.7164, -0.5475, -0.3939, -0.2316, -0.1093, 0.0133, 0.1324, 0.2645, 0.4503, 0.5604, 0.673, 0.8868],
  ],
  cells: [0.1073, 0.2775, 0.3544, 0.4187, 0.4963, 0.5545, 0.607, 0.6585, 0.7159, 0.7903, 0.8511, 0.9221, 1.0726],
  broad: [-0.6818, -0.5323, -0.3982, -0.3111, -0.1744, -0.0602, 0.041, 0.1396, 0.2337, 0.3662, 0.4748, 0.608, 0.9454],
};

/** Draws a volume as an atlas of slices and copies it into a 3D texture. */
async function bakeVolume(renderer, name, size, columns, noise) {
  const rows = size / columns;
  const width = size * columns;
  const height = size * rows;
  const target = createTarget(`${name} atlas`, width, height, { type: THREE.UnsignedByteType, filter: THREE.NearestFilter });
  const pass = createPass(`${name} noise`, Fn(() => {
    const pixel = floor(screenCoordinate.xy).toVar();
    const tile = floor(pixel.div(size)).toVar();
    const p = vec3(pixel.sub(tile.mul(size)), tile.x.add(tile.y.mul(columns))).add(0.5).div(size).toVar();
    const [r, g] = noise(p);
    return vec4(r, g, 0, 1);
  })());
  pass.render(renderer, target);
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
  pass.dispose();
  target.dispose();
  const flip = renderer.backend.isWebGLBackend === true; // its rows start at the bottom
  const data = new Uint8Array(size ** 3 * 2);
  for (let z = 0, to = 0; z < size; z++) {
    const left = (z % columns) * size;
    const top = Math.floor(z / columns) * size;
    for (let y = 0; y < size; y++) {
      const row = flip ? height - 1 - top - y : top + y;
      let from = (row * width + left) * 4;
      for (let x = 0; x < size; x++, from += 4) {
        data[to++] = pixels[from];
        data[to++] = pixels[from + 1];
      }
    }
  }
  const volume = new THREE.Data3DTexture(data, size, size, size);
  volume.name = name;
  volume.format = THREE.RGFormat;
  volume.type = THREE.UnsignedByteType;
  volume.minFilter = THREE.LinearFilter;
  volume.magFilter = THREE.LinearFilter;
  volume.wrapS = THREE.RepeatWrapping;
  volume.wrapT = THREE.RepeatWrapping;
  volume.wrapR = THREE.RepeatWrapping;
  volume.unpackAlignment = 1;
  volume.needsUpdate = true;
  return volume;
}

function mapTarget(name, size, type = THREE.UnsignedByteType) {
  const target = createTarget(name, size, size, { type, wrapS: THREE.RepeatWrapping });
  target.texture.wrapT = THREE.RepeatWrapping;
  if (type === THREE.UnsignedByteType) {
    target.texture.generateMipmaps = true;
    target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  }
  return target;
}

export async function createCloudNoise(renderer) {
  const m = MEASURED;
  const size = 1024;
  const weather = mapTarget('cloud weather', size);
  const weatherPass = createPass('cloud weather', Fn(() => {
    const f = weatherNoise(screenUV.toVar());
    return vec4(...f.map((v, i) => rank(v, m.weather[i])));
  })());
  weatherPass.render(renderer, weather);
  weatherPass.dispose();

  const source = mapTarget('high cloud source', size, THREE.HalfFloatType);
  const sourcePass = createPass('high cloud source', Fn(() => {
    const [grain, angle, cells, broad] = highSource(screenUV.toVar());
    return vec4(grain, angle, cells, broad);
  })());
  sourcePass.render(renderer, source);
  sourcePass.dispose();
  const high = mapTarget('high clouds', size);
  const highPass = createPass('high clouds', Fn(() => {
    const tex = texture(source.texture);
    /** mean of the cells upstream along the flow, the weight fading with the distance */
    const smear = (steps, stride) => {
      const at = screenUV.toVar();
      const sum = float(0).toVar();
      Loop(steps, ({ i }) => {
        const s = tex.sample(at).level(0).toVar();
        sum.addAssign(s.r.mul(float(1).sub(float(i).div(steps))));
        at.addAssign(vec2(cos(s.g), sin(s.g)).mul(stride / size));
      });
      return sum.div((steps + 1) / 2);
    };
    const long = range(smear(56, 1.7), m.long).toVar();
    const short = range(smear(18, 1.1), m.short);
    const s = tex.sample(screenUV).level(0).toVar();
    return vec4(long.mul(0.62).add(short.mul(0.38)), rank(s.b, m.cells), rank(s.a, m.broad), long);
  })());
  highPass.render(renderer, high);
  highPass.dispose();
  source.dispose();

  const [shape, detail] = await Promise.all([
    bakeVolume(renderer, 'cloud shape', 128, 16, (p) => shapeNoise(p).map((v, i) => range(v, i ? m.small : m.big))),
    bakeVolume(renderer, 'cloud detail', 64, 8, (p) => detailNoise(p).map((v, i) => range(v, i ? m.wisp : m.billow))),
  ]);
  return {
    shape, detail, weather: weather.texture, high: high.texture,
    dispose() { for (const t of [shape, detail, weather, high]) t.dispose(); },
  };
}
