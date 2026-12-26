/**
 * Temporal antialiasing: the camera is shifted by a sub-pixel offset every frame and the frames are accumulated,
 * reprojected with the depth buffer (everything but plants and water stands still, so camera motion is enough).
 */
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec2, vec3, vec4, uniform, texture, screenUV, select, max, abs, mix, clamp, length, renderGroup, dot, saturate } from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';

const halton = (i, b) => { let f = 1; let r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);

// Quadratic B-spline centred on the output pixel. Positive jitter samples farther
// right/down, so the neighbour on the left/above gets the larger weight.
function reconstructionWeights(out, jitter) {
  out.set(0.5 * (0.5 + jitter) ** 2, 0.75 - jitter ** 2, 0.5 * (0.5 - jitter) ** 2);
}

export function createTaa({ renderer, cam, depthNode, colorNode }) {
  const u = {
    /** previous view-projection for camera-relative positions; the translation since then is added first */
    previous: uniform(new THREE.Matrix4()).setGroup(renderGroup),
    move: uniform(new THREE.Vector3()).setGroup(renderGroup),
    texel: uniform(new THREE.Vector2()).setGroup(renderGroup),
    shift: uniform(new THREE.Vector2()).setGroup(renderGroup),
    kernelX: uniform(new THREE.Vector3()).setGroup(renderGroup),
    kernelY: uniform(new THREE.Vector3()).setGroup(renderGroup),
    still: uniform(0).setGroup(renderGroup),
    valid: uniform(0).setGroup(renderGroup),
  };
  const targets = [createTarget('taa a', 1, 1), createTarget('taa b', 1, 1)];
  const history = texture(targets[0].texture);
  let index = 0;

  const toYCoCg = (c) => vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
  const toRgb = (c) => { const t = c.x.sub(c.z); return vec3(t.add(c.y), c.x.add(c.z), t.sub(c.y)); };
  // weighting by luminance keeps bright pixels from flickering
  const squash = (c) => c.div(max(c.r, max(c.g, c.b)).add(1));
  const expand = (c) => c.div(max(float(1).sub(max(c.r, max(c.g, c.b))), 1e-4));

  // History lives on the unjittered pixel grid. Only the panel shift belongs in the motion vector.
  function reproject(uv) {
    // closest depth in the neighbourhood: edges move with the object in front
    const depth = depthNode.sample(uv).r.toVar();
    const depthUv = uv.toVar();
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const at = uv.add(vec2(x, y).mul(u.texel));
      const d = depthNode.sample(at).r.toVar();
      const nearer = cam.nearer(d, depth);
      depthUv.assign(select(nearer, at, depthUv));
      depth.assign(select(nearer, d, depth));
    }
    const ray = cam.ray(depthUv, u.shift);
    const far = cam.isFar(depth);
    const position = ray.mul(cam.linear(depth)).toVar();
    const clip = u.previous.mul(select(far, vec4(ray, 0), vec4(position.add(u.move), 1))).toVar();
    return vec3(clip.xy.div(max(clip.w, 1e-5)).mul(vec2(0.5, -0.5)).add(0.5).add(uv.sub(depthUv)), clip.w);
  }

  function sampleHistory(prevUv) {
    // Catmull–Rom in five taps keeps the history sharp
    const pos = prevUv.div(u.texel);
    const center = pos.sub(0.5).floor().add(0.5).toVar();
    const f = pos.sub(center).toVar();
    const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5));
    const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
    const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
    const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5));
    const w12 = w1.add(w2).toVar();
    const tc0 = center.sub(1).mul(u.texel);
    const tc12 = center.add(w2.div(w12)).mul(u.texel);
    const tc3 = center.add(2).mul(u.texel);
    const tap = (x, y, w) => vec4(max(history.sample(vec2(x, y)).rgb, 0), 1).mul(w);
    const sum = tap(tc12.x, tc0.y, w12.x.mul(w0.y))
      .add(tap(tc0.x, tc12.y, w0.x.mul(w12.y)))
      .add(tap(tc12.x, tc12.y, w12.x.mul(w12.y)))
      .add(tap(tc3.x, tc12.y, w3.x.mul(w12.y)))
      .add(tap(tc12.x, tc3.y, w12.x.mul(w3.y)))
      .toVar();
    return max(sum.rgb.div(sum.a), 0);
  }

  const pass = createPass('taa', Fn(() => {
    const uv = screenUV;
    const previous = vec3(uv, 1).toVar();
    const historyColor = vec3(0).toVar();
    If(u.still.greaterThan(0.5), () => {
      historyColor.assign(history.sample(uv).rgb);
    }).Else(() => {
      previous.assign(reproject(uv));
      historyColor.assign(sampleHistory(clamp(previous.xy, 0, 1)));
    });
    const motion = length(previous.xy.sub(uv).div(u.texel)).toVar();
    const old = toYCoCg(squash(historyColor)).toVar();
    const m1 = vec3(0).toVar();
    const m2 = vec3(0).toVar();
    const current = vec3(0).toVar();
    // Reuse the variance taps to resolve subpixel foliage before accumulating it.
    // Include neighbours in the mask so it survives when jitter misses a blade.
    const filtered = vec4(0).toVar();
    const wx = [u.kernelX.x, u.kernelX.y, u.kernelX.z];
    const wy = [u.kernelY.x, u.kernelY.y, u.kernelY.z];
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const pixel = colorNode.sample(uv.add(vec2(x, y).mul(u.texel))).toVar();
        const c = toYCoCg(squash(max(pixel.rgb, 0))).toVar();
        if (!x && !y) current.assign(c);
        filtered.addAssign(vec4(c, pixel.a.oneMinus()).mul(wx[x + 1].mul(wy[y + 1])));
        m1.addAssign(c);
        m2.addAssign(c.mul(c));
      }
    }
    const plant = saturate(filtered.a.mul(2)).toVar();
    current.assign(mix(current, filtered.rgb, plant));
    const mean = m1.div(9);
    const sigma = max(m2.div(9).sub(mean.mul(mean)), 0).sqrt();
    // A single blade can miss all nine samples for a frame. Give its history more room
    // while stationary and narrow the bounds as motion reveals new surfaces.
    const moving = saturate(motion.div(12));
    const spread = mix(plant.mul(0.9).add(1.65), float(0.9), moving);
    // clip the history towards the mean of the neighbourhood
    const offset = old.sub(mean);
    const unit = abs(offset.div(sigma.mul(spread).add(vec3(0.003, 0.0015, 0.0015))));
    const over = max(unit.x, max(unit.y, unit.z));
    const clipped = mean.add(offset.div(max(over, 1)));
    const onScreen = previous.greaterThan(0).all().and(previous.xy.lessThan(1).all());
    // Wind needs a shorter history, but still enough samples to resolve coverage and shadow noise.
    const fresh = clamp(float(0.055).add(motion.mul(0.006)), 0.055, 0.22).add(plant.mul(0.045));
    const weight = select(onScreen.and(u.valid.greaterThan(0.5)), fresh, float(1));
    return vec4(expand(toRgb(mix(clipped, current, weight))), 1);
  })());

  const relative = new THREE.Matrix4();
  const lastEye = new THREE.Vector3();
  const lastViewProjection = new THREE.Matrix4();
  let frame = 0;
  let first = true;
  return {
    get texture() { return targets[index].texture; },
    /** Sub-pixel offset of this frame in pixels. */
    jitter() { return JITTER[frame % JITTER.length]; },
    setSize(w, h) {
      if (targets[0].width === w && targets[0].height === h) return;
      targets.forEach((t) => t.setSize(w, h));
      u.texel.value.set(1 / w, 1 / h);
      first = true;
    },
    /** forget the history (a cut) */
    reset() { first = true; },
    /** @param {THREE.Camera} camera (unjittered projection) @param {THREE.Vector3} eye area-frame position */
    render(camera, eye) {
      relative.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix);
      if (first) { lastViewProjection.copy(relative); lastEye.copy(eye); }
      const projection = camera.projectionMatrix.elements;
      const [x, y] = this.jitter();
      reconstructionWeights(u.kernelX.value, x);
      reconstructionWeights(u.kernelY.value, y);
      u.shift.value.set(projection[8], projection[9]);
      u.still.value = relative.equals(lastViewProjection) && eye.equals(lastEye) ? 1 : 0;
      u.previous.value.copy(lastViewProjection);
      u.move.value.subVectors(eye, lastEye);
      u.valid.value = first ? 0 : 1;
      history.value = targets[index].texture;
      index = 1 - index;
      pass.render(renderer, targets[index]);
      lastViewProjection.copy(relative);
      lastEye.copy(eye);
      first = false;
      frame++;
    },
    dispose() { pass.dispose(); targets.forEach((t) => t.dispose()); },
  };
}
