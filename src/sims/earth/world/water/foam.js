/** The lace of foam on water: a tileable web of bubbles, drawn once. R lace (the last strands are the brightest), G fine bubbles. */
import * as THREE from 'three/webgpu';
import { Fn, dot, float, floor, fract, length, max, min, mod, screenUV, sin, smoothstep, sqrt, texture, vec2, vec4 } from 'three/tsl';
import { createPass, createTarget } from '../../core/pass.js';

const SIZE = 512;

export function createFoam(ctx) {
  const target = createTarget('foam', SIZE, SIZE, { type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping });
  target.texture.wrapT = THREE.RepeatWrapping;
  target.texture.generateMipmaps = true;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  target.texture.anisotropy = Math.min(8, ctx.quality.anisotropy);

  const hash = (p) => fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));
  /** Distance to the nearest edge between two cells of a jittered grid with `n` cells per side, in cells. */
  const web = (uv, n, seed) => {
    const p = uv.mul(n).toVar();
    const c = floor(p).toVar();
    const f = fract(p).toVar();
    const first = float(8).toVar();
    const second = float(8).toVar();
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const o = vec2(x, y);
        const d = length(o.add(hash(mod(c.add(o), n).add(seed)).mul(0.92).add(0.04)).sub(f)).toVar();
        second.assign(min(second, max(first, d)));
        first.assign(min(first, d));
      }
    }
    return second.sub(first);
  };
  const pass = createPass('foam', Fn(() => {
    const TAU = Math.PI * 2;
    const uv = screenUV;
    // a gentle swirl bends the straight cell walls
    const bend = vec2(sin(uv.y.mul(TAU * 3).add(sin(uv.x.mul(TAU * 2)).mul(1.7))), sin(uv.x.mul(TAU * 4).add(sin(uv.y.mul(TAU * 3)).mul(1.3)))).mul(0.013)
      .add(vec2(sin(uv.y.mul(TAU * 11).add(uv.x.mul(TAU * 5))), sin(uv.x.mul(TAU * 13).sub(uv.y.mul(TAU * 4)))).mul(0.0035));
    const q = uv.add(bend).toVar();
    const wall = (d, width) => smoothstep(width, 0, d);
    const a = wall(web(q, 7, 3), 0.34).toVar();
    const b = wall(web(q.add(bend.yx), 16, 17), 0.38).toVar();
    const c = wall(web(q, 38, 29), 0.5).toVar();
    const d = wall(web(uv, 96, 41), 0.6).toVar();
    const lace = a.mul(0.5).add(b.mul(0.34)).add(c.mul(0.2)).add(d.mul(0.1)).toVar();
    return vec4(sqrt(lace.mul(0.86)), c.mul(0.45).add(d.mul(0.55)), 0, 1);
  })());
  pass.render(ctx.renderer, target);
  pass.dispose();
  return {
    texture: target.texture,
    /** @param {Node<vec2>} p position (m) @param {number} size metres per repetition */
    at: (p, size) => texture(target.texture, p.div(size)).rg,
    dispose() { target.dispose(); },
  };
}
