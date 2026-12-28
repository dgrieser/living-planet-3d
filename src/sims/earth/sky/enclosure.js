/**
 * How much of the sky a place sees between houses and trees. The surroundings are drawn once in a while from straight above, as heights;
 * a pass looks for the horizon around every cell. Streets, courtyards, the feet of walls and the ground below trees get less light from the
 * sky than an open square: without that, everything in the shade is equally bright and looks like paper. (Corners and other small things
 * are the business of the ambient occlusion in post.js.)
 */
import { detailTier } from '../core/quality.js';
import * as THREE from 'three/webgpu';
import { Fn, abs, dot, float, max, min, mix, normalWorldGeometry, positionWorld, renderGroup, saturate, screenUV, smoothstep, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';

/** cells per side and their size (m) near the ground; with the height of the camera they grow */
const SIZE = { medium: [448, 0.65], high: [704, 0.5], ultra: [960, 0.45] };
/** Metres above and below the middle of the map that count. */
const ABOVE = 90;
const BELOW = 70;
/** frames after which the map is drawn again even if the camera stands still: houses and trees arrive one after the other */
const AGAIN = 45;
/** three directions (x, z) that share the sky, north first */
const SECTORS = [[0, -1], [Math.sqrt(3) / 2, 0.5], [-Math.sqrt(3) / 2, 0.5]];
/** the light that comes from walls and leaves instead of the sky they hide */
const RETURNED = 0.36;

export function createEnclosure(ctx) {
  const { renderer, quality } = ctx;
  const size = SIZE[detailTier(quality)];
  // everything lies open
  if (!size) return { at: () => float(1), draw() {}, update() {}, dispose() {} };
  const [cells, metres] = size;

  const drawn = new THREE.RenderTarget(cells, cells, { count: 0, depthBuffer: true, format: THREE.RedFormat });
  drawn.depthTexture = new THREE.DepthTexture(cells, cells, THREE.FloatType);
  drawn.depthTexture.name = 'heights from above';
  const map = createTarget('enclosure', cells, cells);
  const camera = new THREE.OrthographicCamera();
  const reversed = renderer.reversedDepthBuffer === true;
  camera._reversedDepth = reversed;

  /** middle (area frame) and side (m) of the next map, of the heights drawn last, and of the map that is shown */
  const next = { middle: new THREE.Vector3(0, -1e9, 0), side: 0 };
  const taken = { middle: new THREE.Vector3(), side: 0 };
  const shown = { middle: new THREE.Vector3(), side: 0 };
  const put = (to, from) => { to.middle.copy(from.middle); to.side = from.side; };
  const u = {
    /** middle in the drawing frame */
    middle: uniform(new THREE.Vector3()).setGroup(renderGroup),
    side: uniform(1).setGroup(renderGroup),
    /** 0 until the first map is there, and from far above */
    on: uniform(0).setGroup(renderGroup),
  };
  /** side of the map whose horizons are looked for */
  const span = uniform(1).setGroup(renderGroup);
  let age = Infinity;
  let fresh = false; // heights drawn, horizons not yet found

  const depth = texture(drawn.depthTexture);
  /** height of the cell at uv relative to the middle (m) */
  const heightAt = (uv) => {
    const d = depth.sample(uv).level(0).r;
    return (reversed ? d : float(1).sub(d)).mul(ABOVE + BELOW).sub(BELOW);
  };
  const pass = createPass('enclosure', Fn(() => {
    const uv = screenUV.toVar();
    const cell = 1 / cells;
    // the lowest of the neighbours: the ground reaches up to the walls, and eaves do not lie in the way
    const h = heightAt(uv).toVar();
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) h.assign(min(h, heightAt(uv.add(vec2(x * cell, y * cell)))));
    const open = [];
    const step = span.div(cells);
    for (const [k] of SECTORS.entries()) {
      const sum = float(0).toVar();
      for (let r = 0; r < 4; r++) {
        // every sector is a third of the circle
        const a = ((k + (r - 1.5) / 4) * 2 * Math.PI) / 3;
        const way = vec2(Math.sin(a), -Math.cos(a));
        const rise = float(0).toVar();
        for (let s = 0; s < 7; s++) {
          const d = 2.2 * 1.72 ** s * (1 + 0.16 * (r % 2)); // cells: 1 m … 30 m
          rise.assign(max(rise, heightAt(uv.add(way.mul(d * cell))).sub(h).sub(0.35).div(step.mul(d))));
        }
        // light of a slice of sky above the horizon on level ground
        sum.addAssign(float(1).div(rise.mul(rise).add(1)));
      }
      open.push(sum.div(4));
    }
    return vec4(open[0], open[1], open[2], h);
  })());

  const sheet = texture(map.texture);
  /**
   * Factor on the light of the sky for a point (drawing frame) and the normal of its face.
   */
  const at = Fn(([p, n]) => {
    // a wall looks at the street, not into the house
    const q = p.xz.add(n.xz.mul(0.95)).sub(u.middle.xz).toVar();
    const s = sheet.sample(q.div(u.side).add(0.5)).level(0).toVar();
    const w = vec3(...SECTORS.map(([x, z]) => saturate(dot(n.xz, vec2(x, z)).add(0.35)))).toVar();
    const seen = dot(s.xyz, w).div(max(w.x.add(w.y).add(w.z), 0.01)).toVar();
    const above = p.y.sub(u.middle.y).sub(s.w).toVar();
    // the higher up a wall, the lower the horizon
    seen.assign(mix(seen, 1, smoothstep(0, 14, above).mul(0.75)));
    // below leaves, roofs and bridges
    seen.mulAssign(mix(float(1), float(0.6), smoothstep(-0.6, -3.5, above)));
    const rim = smoothstep(0.5, 0.36, max(abs(q.x), abs(q.y)).div(u.side));
    return mix(float(1), mix(float(RETURNED), float(1), seen), rim.mul(u.on));
  });

  return {
    map,
    /** The factor for the surface that is being shaded. */
    at: (position = positionWorld, normal = normalWorldGeometry) => at(position, normal),
    /**
     * Draws the heights; called while the shadow maps are drawn, with their material.
     * @param {number} layers what casts shadows
     */
    draw(scene, anchor, layers) {
      if (age < AGAIN || fresh || !(next.side > 0)) return;
      age = 0;
      put(taken, next);
      camera.coordinateSystem = renderer.coordinateSystem;
      camera.left = camera.bottom = -taken.side / 2;
      camera.right = camera.top = taken.side / 2;
      camera.near = 0;
      camera.far = ABOVE + BELOW;
      camera.position.copy(taken.middle).sub(anchor);
      camera.position.y += ABOVE;
      camera.rotation.set(-Math.PI / 2, 0, 0);
      camera.layers.mask = layers;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      renderer.setRenderTarget(drawn);
      renderer.render(scene, camera);
      fresh = true;
    },
    /** Before a picture. @param {{ eye: THREE.Vector3 (area frame), anchor: THREE.Vector3, forward: THREE.Vector3, agl: number, ground: number (its y in the area frame, which the curve of the Earth takes away from its altitude) }} s */
    update({ eye, anchor, forward, agl, ground }) {
      if (fresh) {
        span.value = taken.side;
        pass.render(renderer, map);
        put(shown, taken);
        fresh = false;
      }
      age++;
      u.on.value = shown.side ? 1 - THREE.MathUtils.smoothstep(agl, 500, 900) : 0;
      if (agl > 900) {
        next.side = 0; // nothing of it would be seen
        return;
      }
      const side = cells * metres * 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, agl / 45))));
      const flat = Math.hypot(forward.x, forward.z) || 1;
      const ahead = Math.min(side * 0.3, agl * 4 + side * 0.16);
      const x = eye.x + (forward.x / flat) * ahead;
      const z = eye.z + (forward.z / flat) * ahead;
      if (side !== next.side || Math.hypot(x - next.middle.x, z - next.middle.z) > side * 0.07 || Math.abs(ground - next.middle.y) > 25) {
        // whole cells, or the edges of the houses would swim
        const cell = side / cells;
        next.middle.set(Math.round(x / cell) * cell, ground, Math.round(z / cell) * cell);
        next.side = side;
        age = Infinity;
      }
      u.middle.value.copy(shown.middle).sub(anchor);
      u.side.value = shown.side || 1;
    },
    dispose() {
      drawn.dispose();
      map.dispose();
      pass.dispose();
    },
  };
}
