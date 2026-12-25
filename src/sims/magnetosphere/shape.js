/**
 * The drawn shape of the magnetosphere, shared by every shader of this simulation: plasma volume, field
 * lines, wind and aurora all read the same uniforms, so the picture always moves as one piece.
 *
 * Lengths are Earth radii, +x points at the Sun, +y is the magnetic north pole. On the dayside both
 * boundaries are the paraboloids of physics.js. Down the tail a paraboloid flares too much, so there the
 * magnetopause follows a curve that levels off at 30 R⊕ like the fit of Shue et al.
 */
import * as THREE from 'three';

export const SHAPE_GLSL = /* glsl */ `
  uniform float uR0;      // nose of the magnetopause; without a field, the ionosphere that stops the wind
  uniform float uC;       // width of its paraboloid, ρ² = uC (uR0 − x)
  uniform float uBs;      // nose of the bow shock
  uniform float uShield;  // 1 = magnetic field … 0 = none
  uniform float uTail;    // where the drawing of the tail ends (a positive length)

  // signed square of the magnetopause radius at station x; negative in front of the nose
  float pauseSquare(float x) {
    float u = max(0., -x / uR0);
    return uC * (x > 0. ? uR0 - x : uR0 * (1. + u / (1. + u / 2.7)));
  }
  float shockSquare(float x) { return 4. * uR0 * (uBs - x); }

  /**
   * Path of a parcel of wind. free: where it would be without the obstacle; rho: its distance from the
   * axis up there. Straight and at full speed as far as the bow shock – a supersonic wind cannot know what
   * lies ahead –, then slowed to a third at the nose and led around the boundary. x and radius come back,
   * hot tells how freshly it was shocked. A refinement of streamlineRadius() in physics.js.
   */
  vec2 streamline(float free, float rho, out float hot) {
    float meet = uBs - rho * rho / (4. * uR0);
    float since = meet - free;
    if (since <= 0.) { hot = 0.; return vec2(free, rho); }
    float slow = .8 * uR0 * exp(-rho * rho / (uR0 * uR0));
    float x = meet - (since - .68 * slow * (1. - exp(-since / max(.01, slow))));
    float turn = pauseSquare(x - .28 * uR0) - max(0., pauseSquare(meet - .28 * uR0)) * exp(-(meet - x) / (1.1 * uR0));
    hot = smoothstep(0., .04 * uR0, since) * exp(-max(0., uR0 - x) / (2.6 * uR0));
    return vec2(x, sqrt(rho * rho + max(0., turn)));
  }
`;

/** The same two boundaries for the labels. */
export function pauseSquare(shape, x) {
  const nose = shape.uR0.value;
  const u = Math.max(0, -x / nose);
  return shape.uC.value * (x > 0 ? nose - x : nose * (1 + u / (1 + u / 2.7)));
}
export const shockSquare = (shape, x) => 4 * shape.uR0.value * (shape.uBs.value - x);

/** Uniforms of SHAPE_GLSL plus the clocks and the noise that the volumes share. */
export function createShape() {
  return {
    uR0: { value: 10.9 },
    uC: { value: 24 },
    uBs: { value: 14.2 },
    uShield: { value: 1 },
    uTail: { value: 60 },
    uTime: { value: 0 },
    uFlow: { value: 0 }, // distance the free wind has travelled, R⊕
    uNoise: { value: createNoise() },
  };
}

const SIZE = 64;

/**
 * A tile of soft 3D noise that repeats in every direction: two independent fields, each three octaves.
 * Random lattices are blown up with cubic B-splines, which hides their grid.
 */
function createNoise() {
  let seed = 5731;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const total = SIZE ** 3;
  const data = new Uint8Array(total * 2);
  const spline = (f) => [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6];
  for (let channel = 0; channel < 2; channel++) {
    const sum = new Float32Array(total);
    for (const [cells, weight] of [[8, 1], [16, 0.55], [32, 0.32]]) {
      let field = Float32Array.from({ length: cells ** 3 }, () => random() - 0.5);
      let dims = [cells, cells, cells];
      const weights = Array.from({ length: SIZE }, (_, i) => spline((i * cells) / SIZE - Math.floor((i * cells) / SIZE)));
      for (let axis = 0; axis < 3; axis++) {
        const next = [...dims];
        next[axis] = SIZE;
        const out = new Float32Array(next[0] * next[1] * next[2]);
        const stride = axis === 0 ? 1 : axis === 1 ? dims[0] : dims[0] * dims[1];
        let w = 0;
        const at = [0, 0, 0];
        for (at[2] = 0; at[2] < next[2]; at[2]++) {
          for (at[1] = 0; at[1] < next[1]; at[1]++) {
            for (at[0] = 0; at[0] < next[0]; at[0]++) {
              const cell = Math.floor((at[axis] * cells) / SIZE);
              const k = weights[at[axis]];
              const origin = (axis === 0 ? 0 : at[0]) + (axis === 1 ? 0 : at[1] * dims[0]) + (axis === 2 ? 0 : at[2] * dims[0] * dims[1]);
              let v = 0;
              for (let j = 0; j < 4; j++) v += k[j] * field[origin + ((cell + j + cells - 1) % cells) * stride];
              out[w++] = v;
            }
          }
        }
        field = out;
        dims = next;
      }
      for (let i = 0; i < total; i++) sum[i] += field[i] * weight;
    }
    let square = 0;
    for (const v of sum) square += v * v;
    const gain = 0.2 / Math.sqrt(square / total); // ±2.5 standard deviations fill the range
    for (let i = 0; i < total; i++) data[i * 2 + channel] = Math.min(255, Math.max(0, 255 * (0.5 + gain * sum[i])));
  }
  const texture = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  texture.format = THREE.RGFormat;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
