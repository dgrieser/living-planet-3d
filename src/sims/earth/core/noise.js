/** Per-pixel random numbers for dithered and few-sample effects; the temporal antialiasing averages what they decide. */
import { fract, interleavedGradientNoise, screenCoordinate, vec2 } from 'three/tsl';

/** A shadow map may survive for several frames. Keep its coverage fixed between redraws. */
export const shadowNoise = () => interleavedGradientNoise(screenCoordinate.xy);

/**
 * Interleaved gradient noise, moved on by the golden ratio every frame: evenly spread in space and over any run of frames.
 * (Shifting the pattern across the screen instead leaves faint lines where the shift runs along it.)
 * @param {object} env shared uniforms (core/env.js)
 * @param {number} [salt] integer; different numbers give independent patterns
 */
export const temporalNoise = (env, salt = 0) => fract(interleavedGradientNoise(screenCoordinate.xy.add(vec2(salt * 47, salt * 17))).add(env.frame.mul(0.61803398875 + salt * 0.0132)));
