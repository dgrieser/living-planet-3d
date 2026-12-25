/** Wind turbines: they turn into the wind, faster in more of it, and stop in a calm and in a storm. */
import * as THREE from 'three/webgpu';
import { Fn, attribute, cos, float, mix, normalLocal, positionLocal, renderGroup, select, sin, smoothstep, transformNormalToView, uniform, varyingProperty, vec2, vec3 } from 'three/tsl';
import { M, Shape } from './shape.js';

/** Tower of height 1 (hub), radii for a height of 80; nacelle in metres around the hub, both in `position`; uv.x tells the parts apart. */
function towerGeometry() {
  const s = new Shape();
  s.use(M.paint, [255, 255, 255]).lathe(0, 0, [[2.1, 0], [1.75, 0.33], [1.45, 0.66], [1.15, 0.985], [0, 0.985]], 20);
  const split = s.count;
  s.box(0, -1.6, 1.4, 3.3, 3.4, 9.2, 0.7);
  const cone = s.count;
  s.lathe(0, 0, [[0, -2.1], [0.9, -1.9], [1.5, -1.1], [1.65, 0], [1.65, 0.8]], 18);
  // the hub's cone points forwards (−z)
  s.map(cone, (x, y, z) => [x, z, y - 3.4], (x, y, z) => [x, z, y]);
  return finish(s, (i) => (i < split ? 0 : 1));
}

/** Rotor of radius 1 in the x-y plane: twisted, tapering blades. */
function rotorGeometry() {
  const s = new Shape();
  const stations = [[0.02, 0.022, 0.022, 0.2], [0.06, 0.024, 0.02, 0.2], [0.16, 0.05, 0.012, 0.28], [0.3, 0.043, 0.008, 0.18], [0.55, 0.03, 0.005, 0.08], [0.8, 0.019, 0.003, 0.03], [0.95, 0.011, 0.002, 0.01], [1, 0.003, 0.001, 0]];
  const sides = 8;
  for (let b = 0; b < 3; b++) {
    const from = s.count;
    const first = s.count;
    stations.forEach(([r, chord, thick, twist]) => {
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const x = Math.cos(a) * chord * 0.5 + chord * 0.18;
        const z = Math.sin(a) * thick * 0.5;
        const c = Math.cos(twist);
        const t = Math.sin(twist);
        const nx = Math.cos(a) * thick;
        const nz = Math.sin(a) * chord;
        const l = Math.hypot(nx, nz);
        s.vertex(x * c - z * t, r, x * t + z * c, (nx * c - nz * t) / l, 0, (nx * t + nz * c) / l, k / sides, r);
      }
    });
    for (let i = 0; i + 1 < stations.length; i++) {
      for (let k = 0; k < sides; k++) {
        const o = first + i * (sides + 1) + k;
        s.index.push(o, o + sides + 1, o + 1, o + 1, o + sides + 1, o + sides + 2);
      }
    }
    const a = (b / 3) * Math.PI * 2;
    const turn = (x, y, z) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
    s.map(from, turn, turn);
  }
  return finish(s, () => 2);
}

function finish(shape, part) {
  const t = shape.done();
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(t.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(t.normal, 3));
  g.setAttribute('part', new THREE.BufferAttribute(Float32Array.from({ length: t.count }, (_, i) => part(i)), 1));
  g.setIndex(new THREE.BufferAttribute(t.index, 1));
  return g;
}

/** @param {{ x, y, z, hub, diameter, seed }[]} list */
export function createTurbines(ctx, list) {
  const { env, world } = ctx;
  if (!list.length) return null;
  const yaw = uniform(0).setGroup(renderGroup); // the way the rotor looks, clockwise from north
  const at = new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((t) => [t.x, t.y, t.z, t.hub])), 4);
  const turn = new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((t) => [t.diameter / 2, t.seed * 6.28])), 2);
  turn.setUsage(THREE.DynamicDrawUsage);
  const vPart = varyingProperty('vec2', 'vTurbinePart');

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide });
  material.name = 'wind turbines';
  material.positionNode = Fn(() => {
    const place = attribute('turbineAt', 'vec4');
    const own = attribute('turbineTurn', 'vec2');
    const part = attribute('part', 'float');
    const p = positionLocal.toVar();
    const n = normalLocal.toVar();
    const k = place.w.div(80).toVar();
    const c = cos(own.y).toVar();
    const s = sin(own.y).toVar();
    const spin = (v) => vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z);
    const cy = cos(yaw).toVar();
    const sy = sin(yaw).toVar();
    const head = (v) => vec3(v.x.mul(cy).sub(v.z.mul(sy)), v.y, v.x.mul(sy).add(v.z.mul(cy)));
    const rotor = part.greaterThan(1.5);
    const tower = part.lessThan(0.5);
    const scale = mix(k, float(1), 0.35);
    // the blades stand clear of the tower
    const blade = spin(p).mul(own.x).sub(vec3(0, 0, scale.mul(4.6)));
    const local = select(tower, vec3(p.x.mul(scale), p.y.mul(place.w), p.z.mul(scale)), head(select(rotor, blade, p.mul(scale))).add(vec3(0, place.w, 0))).toVar();
    normalLocal.assign(select(tower, n, head(select(rotor, spin(n), n))));
    vPart.assign(vec2(part, local.y.div(place.w)));
    return local.add(place.xyz);
  })();
  material.normalNode = transformNormalToView(normalLocal);
  // off-white; the foot of many towers is green so that it blends with the fields
  material.colorNode = mix(vec3(0.68, 0.69, 0.69), vec3(0.14, 0.24, 0.12), float(1).sub(smoothstep(0.02, 0.12, vPart.y)).mul(float(1).sub(vPart.x.min(1))).mul(0.8));
  material.roughnessNode = mix(float(0.42), float(0.2), env.wetness);

  const meshes = [towerGeometry(), rotorGeometry()].map((geometry) => {
    geometry.setAttribute('turbineAt', at);
    geometry.setAttribute('turbineTurn', turn);
    geometry.instanceCount = list.length;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'wind turbines';
    mesh.frustumCulled = false;
    // the moving shadows of the blades are worth their triangles only on fast machines
    mesh.castShadow = ctx.quality.cascades > 3;
    mesh.receiveShadow = true;
    world.add(mesh);
    return mesh;
  });
  let heading = Math.atan2(-env.wind.value.x, env.wind.value.y);

  return {
    /** Places of the red lights: on the nacelles. */
    beacons: list.filter((t) => t.hub + t.diameter / 2 > 95).map((t) => ({ x: t.x, y: t.y + t.hub + 2.6, z: t.z })),
    update({ dt }) {
      const near = ctx.state.hero;
      for (const mesh of meshes) mesh.visible = near;
      if (!near) return;
      const { x, y } = env.wind.value;
      const speed = Math.hypot(x, y);
      if (speed > 1) {
        // the rotor looks to where the wind comes from
        const want = Math.atan2(-x, y);
        const d = Math.atan2(Math.sin(want - heading), Math.cos(want - heading));
        heading += Math.sign(d) * Math.min(Math.abs(d), Math.max(0.01, Math.abs(d) * 0.2) * dt);
      }
      yaw.value = heading;
      const tip = speed < 2.2 || speed > 25 ? 0 : Math.min(76, 14 + speed * 5.6);
      const step = dt * Math.min(ctx.state.timeScale ?? 1, 4);
      for (let i = 0; i < list.length; i++) {
        const o = i * 2;
        turn.array[o + 1] = (turn.array[o + 1] + (tip * (0.85 + 0.15 * list[i].seed) * step) / turn.array[o]) % (Math.PI * 2);
      }
      if (tip) turn.needsUpdate = true;
    },
    dispose() {
      for (const mesh of meshes) {
        world.remove(mesh);
        mesh.geometry.dispose();
      }
      material.dispose();
    },
  };
}
