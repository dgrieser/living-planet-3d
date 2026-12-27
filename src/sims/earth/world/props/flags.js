/** Flags and pennants in the wind: one draw for all that are near enough to be seen. */
import * as THREE from 'three/webgpu';
import {
  Fn, If, attribute, cos, cross, dot, float, length, max, mix, normalize, positionGeometry, renderGroup, saturate, select, sin, smoothstep, step, transformNormalToView, uniform, varyingProperty, vec2, vec3, vec4, abs,
} from 'three/tsl';

const REACH = 650;
const MOST = 96;
/** Kinds of cloth, `face` in the shader. */
export const CLOTH = Object.freeze({ dannebrog: 0, pennant: 1, german: 2, banner: 3, signal: 4, emblem: 5, coast: 6 });

export function createFlags(ctx, poles) {
  const { env, world } = ctx;
  if (!poles.length) return null;
  const [NX, NY] = [22, 7];
  const geometry = new THREE.InstancedBufferGeometry();
  const grid = [];
  const index = [];
  for (let y = 0; y <= NY; y++) for (let x = 0; x <= NX; x++) grid.push(x / NX, y / NY, 0);
  for (let y = 0; y < NY; y++) {
    for (let x = 0; x < NX; x++) {
      const o = y * (NX + 1) + x;
      index.push(o, o + 1, o + NX + 1, o + 1, o + NX + 2, o + NX + 1);
    }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(grid), 3));
  geometry.setIndex(index);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  const cloth = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  geometry.setAttribute('flagAt', at); // top of the hoist in the group's frame, random
  geometry.setAttribute('flagCloth', cloth); // length, height, kind, taper
  geometry.instanceCount = 0;
  const towards = uniform(new THREE.Vector2(1, 0)).setGroup(renderGroup);
  const force = uniform(4).setGroup(renderGroup);
  /** phase of the waves in the cloth: they run faster in stronger wind */
  const clock = uniform(0).setGroup(renderGroup);
  const vFlag = varyingProperty('vec4', 'vFlagUv');
  const vNormal = varyingProperty('vec3', 'vFlagNormal');

  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.85 });
  material.name = 'flags';
  material.positionNode = Fn(() => {
    const place = attribute('flagAt', 'vec4');
    const size = attribute('flagCloth', 'vec4');
    const seed = place.w;
    const gale = smoothstep(9, 22, force).toVar();
    const blow = smoothstep(0.6, 8.5, force.mul(sin(env.time.mul(0.31).add(seed.mul(60))).mul(0.18).add(1))).toVar();
    // in a gale the cloth stands out flat, snaps at its end and swings with the gusts
    const droop = mix(float(1.42), mix(float(0.1), float(-0.02), gale), blow).toVar();
    const t = clock.add(seed.mul(77)).toVar();
    const swing = sin(env.time.mul(1.9).add(seed.mul(40))).mul(0.5).add(sin(env.time.mul(4.3).add(seed.mul(90))).mul(0.3)).mul(gale).mul(0.24).toVar();
    const along = normalize(vec2(towards.x.sub(towards.y.mul(swing)), towards.y.add(towards.x.mul(swing)))).toVar();
    /** Point of the cloth: u along it from the pole, v down the hoist. */
    const shape = (u, v) => {
      const s = u.mul(size.x);
      const w = size.w.mul(u).oneMinus(); // pennants taper
      const amplitude = mix(float(0.05), mix(float(0.16), float(0.2), gale), blow).mul(size.y.min(1.6)).mul(smoothstep(0, 0.35, u)).mul(u.mul(0.6).add(0.4));
      const wave = sin(s.mul(2.9).sub(t.mul(1.7)).add(v.mul(0.9))).add(sin(s.mul(5.3).sub(t.mul(2.6)).add(v.mul(2.1)).add(seed.mul(9))).mul(0.42)).toVar();
      // short hard waves run out to the free end
      wave.addAssign(sin(s.mul(8.6).sub(t.mul(4.1)).add(v.mul(3.3)).add(seed.mul(31))).mul(0.45).mul(gale).mul(u));
      const angle = droop.add(sin(t.mul(0.6).add(s)).mul(0.07)).add(sin(s.mul(3.7).sub(t.mul(1.9))).mul(0.16).mul(gale).mul(u));
      // a hanging flag falls into folds along the pole
      const gather = mix(float(0.42), mix(float(1), float(0.93), gale), blow);
      const down = v.sub(0.5).mul(w).add(0.5).mul(size.y);
      return vec3(along.x, 0, along.y).mul(s.mul(cos(angle)).mul(gather).add(0.05)).add(vec3(along.y.negate(), 0, along.x).mul(wave.mul(amplitude))).sub(vec3(0, s.mul(sin(angle)).mul(0.9).add(down), 0));
    };
    const u = positionGeometry.x;
    const v = positionGeometry.y;
    const p = shape(u, v).toVar();
    const e = 0.02;
    vNormal.assign(normalize(cross(shape(u.add(e), v).sub(p), shape(u, v.add(e)).sub(p))));
    vFlag.assign(vec4(u, v, size.z, seed));
    return p.add(place.xyz);
  })();
  const paint = Fn(() => {
    const u = vFlag.x;
    const v = vFlag.y;
    const kind = vFlag.z.add(0.5).floor().toVar();
    const color = vec3(0.62, 0.012, 0.035).toVar(); // the red of the Dannebrog
    const white = vec3(0.78, 0.78, 0.76);
    If(kind.equal(CLOTH.dannebrog), () => {
      // 28 : 37, the cross 4 wide, its upright 12 from the pole
      const x = u.mul(37);
      const y = v.mul(28);
      color.assign(mix(color, white, max(step(abs(x.sub(14)), 2), step(abs(y.sub(14)), 2))));
    }).ElseIf(kind.equal(CLOTH.pennant), () => {
      color.assign(mix(color, white, max(step(abs(v.sub(0.5)), 0.09), step(abs(u.sub(0.1)), 0.012))));
    }).ElseIf(kind.equal(CLOTH.german), () => {
      color.assign(select(v.lessThan(1 / 3), vec3(0.012), select(v.lessThan(2 / 3), vec3(0.58, 0.012, 0.012), vec3(0.8, 0.5, 0.01))));
    }).ElseIf(kind.equal(CLOTH.banner), () => {
      const s = vFlag.w;
      const ground = select(s.lessThan(0.3), vec3(0.72, 0.73, 0.72), select(s.lessThan(0.55), vec3(0.03, 0.12, 0.32), select(s.lessThan(0.8), vec3(0.55, 0.05, 0.03), vec3(0.04, 0.25, 0.12))));
      const sign = select(s.lessThan(0.3), vec3(0.03, 0.12, 0.32), white);
      const ring = length(vec2(u.sub(0.5), v.sub(0.2).mul(2.6)));
      color.assign(mix(ground, sign, max(step(ring, 0.26).mul(step(0.15, ring)), step(abs(u.sub(0.5)), 0.3).mul(step(abs(v.sub(0.62)), 0.05)))));
    }).ElseIf(kind.equal(CLOTH.emblem), () => {
      // white with a shield
      const q = vec2(u.sub(0.5).mul(1.5), v.sub(0.48));
      const shield = max(abs(q.x).sub(0.24), max(abs(q.y).sub(0.3), abs(q.x).add(q.y).sub(0.34))).toVar();
      const inner = select(sin(q.x.mul(34)).mul(sin(q.y.mul(27).add(0.6))).greaterThan(0.05), vec3(0.16, 0.06, 0.14), vec3(0.6, 0.42, 0.3));
      color.assign(mix(white, inner, step(shield, 0).mul(0.8)));
    }).ElseIf(kind.equal(CLOTH.coast), () => {
      // sky, birds, sand and a dark sea
      const birds = step(0.86, sin(u.mul(21).add(sin(v.mul(17)).mul(0.9))).mul(sin(v.mul(29).add(u.mul(6))))).mul(step(v, 0.55));
      const bands = select(v.lessThan(0.62), vec3(0.42, 0.68, 0.56), select(v.lessThan(0.86).and(v.greaterThan(0.7)), vec3(0.75, 0.42, 0.08), vec3(0.09, 0.2, 0.13)));
      color.assign(mix(bands, vec3(0.03, 0.13, 0.09), birds));
    }).Else(() => { color.assign(select(u.lessThan(0.5), vec3(0.02, 0.07, 0.35), vec3(0.8, 0.62, 0.05))); });
    return color.mul(mix(float(1), float(0.6), env.wetness));
  })().toVar();
  const normal = normalize(vNormal);
  material.colorNode = paint;
  material.normalNode = transformNormalToView(normal);
  // the cloth lets light through
  material.emissiveNode = paint.mul(env.lightColor).mul(saturate(dot(normal, env.lightDir).abs())).mul(0.3 / Math.PI);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'flags';
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  world.add(mesh);
  const last = new THREE.Vector3(Infinity, 0, 0);
  let nightWas = null;

  return {
    update({ eye, dt }) {
      const { x, y } = env.wind.value;
      const speed = Math.hypot(x, y);
      force.value = speed;
      clock.value = (clock.value + dt * (1.6 + 5.5 * THREE.MathUtils.smoothstep(speed, 0.6, 8.5) + 6 * THREE.MathUtils.smoothstep(speed, 9, 22))) % 6283.185;
      if (speed > 0.3) towards.value.set(x / speed, y / speed);
      const night = env.night.value > 0.5;
      if (night !== nightWas || last.distanceToSquared(eye) > 900) {
        nightWas = night;
        last.copy(eye);
        mesh.position.set(Math.round(eye.x / 256) * 256, 0, Math.round(eye.z / 256) * 256);
        mesh.updateMatrix();
        const list = poles.filter((p) => Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z) < REACH && !(night && p.lowered));
        list.sort((a, b) => Math.hypot(a.x - eye.x, a.z - eye.z) - Math.hypot(b.x - eye.x, b.z - eye.z));
        const n = Math.min(MOST, list.length);
        for (let i = 0; i < n; i++) {
          const p = list[i];
          at.setXYZW(i, p.x - mesh.position.x, p.y, p.z - mesh.position.z, p.seed);
          cloth.setXYZW(i, p.length, p.height, p.cloth, p.cloth === CLOTH.pennant ? 0.85 : 0);
        }
        at.needsUpdate = true;
        cloth.needsUpdate = true;
        geometry.instanceCount = n;
      }
      mesh.visible = ctx.state.hero && geometry.instanceCount > 0;
    },
    dispose() {
      world.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
