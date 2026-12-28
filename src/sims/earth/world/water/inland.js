/**
 * Inland waters from the baked mesh (water.bin.gz): canal, harbour basins, lakes, ponds, bog pools as level mirrors with a breath
 * of wind, streams and ditches with a running surface, in a hard winter under thin ice.
 */
import * as THREE from 'three/webgpu';
import { Fn, If, attribute, cameraPosition, cameraViewMatrix, clamp, dFdx, dFdy, float, fract, int, length, luminance, mat4, max, min, mix, normalize, positionLocal, saturate, smoothstep, sqrt, step, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import { loadBundle } from '../../core/bundle.js';

/**
 * By kind (order of the bake): wind = how freely it blows over the water, ice = how readily it freezes, body = albedo of deep
 * water, extinction = what a metre of it swallows (1/m, rgb).
 */
const KINDS = [
  { name: 'lake', wind: 0.6, ice: 0.8, body: [0.011, 0.019, 0.011], extinction: [1.3, 0.95, 1.7] },
  { name: 'pond', wind: 0.26, ice: 1, body: [0.012, 0.018, 0.008], extinction: [1.5, 1.1, 2.1] },
  { name: 'canal', wind: 0.55, ice: 0.35, body: [0.013, 0.023, 0.013], extinction: [1.6, 1.15, 1.9] },
  { name: 'stream', wind: 0.1, ice: 0, body: [0.012, 0.013, 0.007], extinction: [2.6, 2.3, 3.6] },
  { name: 'ditch', wind: 0.08, ice: 0.9, body: [0.01, 0.012, 0.005], extinction: [4, 3.7, 6] },
  { name: 'bog pool', wind: 0.2, ice: 1, body: [0.0035, 0.0022, 0.0011], extinction: [2.4, 4.2, 7.5] },
  { name: 'harbour basin', wind: 0.5, ice: 0.2, body: [0.022, 0.03, 0.019], extinction: [1.4, 1.0, 1.7] },
];
/** beyond this distance (m) the ground's photo shows the water */
const REACH = 14000;
/** side of the squares the mesh is drawn in (m) */
const CELL = 2048;

/** Cuts the mesh into squares of the area that can be left out one by one; brooks and ditches apart, they end sooner. */
function split(positions, index, kinds) {
  const lists = new Map();
  const cellKey = (v) => {
    const narrow = kinds[v] === 3 || kinds[v] === 4;
    return (Math.floor(positions[v * 3] / CELL) * 65536 + Math.floor(positions[v * 3 + 2] / CELL)) * 2 + Number(narrow);
  };
  // Count first, then write directly into the final index buffers. This
  // avoids growing JS arrays for two million indices during startup.
  for (let t = 0; t < index.length; t += 3) {
    const key = cellKey(index[t]);
    let cell = lists.get(key);
    if (!cell) {
      cell = { narrow: !!(key & 1), count: 0 };
      lists.set(key, cell);
    }
    cell.count += 3;
  }
  for (const cell of lists.values()) {
    cell.index = new Uint32Array(cell.count);
    cell.count = 0;
  }
  for (let t = 0; t < index.length; t += 3) {
    const cell = lists.get(cellKey(index[t]));
    cell.index[cell.count++] = index[t];
    cell.index[cell.count++] = index[t + 1];
    cell.index[cell.count++] = index[t + 2];
  }
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  return [...lists.values()].map(({ narrow, index }) => {
    box.makeEmpty();
    for (const v of index) box.expandByPoint(point.fromArray(positions, v * 3));
    return { narrow, index, sphere: box.getBoundingSphere(new THREE.Sphere()) };
  });
}

export async function createInland(ctx, { waves, foam, optics, signal }) {
  const { env, surfaces: kit, quality } = ctx;
  const bundle = await loadBundle(`${ctx.sources.base}water.bin.gz`, { signal });
  if (!bundle || signal?.aborted) return null;
  const { px, py, pz, index, wKind, wFlow, wDepth } = bundle.data;
  const count = px.length;
  const positions = new Float32Array(count * 3);
  const packed = new Int8Array(count * 4); // kind, flow x and z (127 = 1 m/s), depth in 0.1 m
  for (let i = 0; i < count; i++) {
    positions[i * 3] = px[i];
    positions[i * 3 + 1] = py[i];
    positions[i * 3 + 2] = pz[i];
    packed[i * 4] = wKind[i];
    packed[i * 4 + 1] = wFlow[i * 2];
    packed[i * 4 + 2] = wFlow[i * 2 + 1];
    packed[i * 4 + 3] = Math.min(127, wDepth[i]);
  }
  // Each reach in water.py has three vertices across and four triangles
  // per interval. Mark only its outer ends, before cutting into cells.
  // Opposite signs also give a short, single-interval reach a full middle.
  const ends = new Float32Array(count);
  for (let t = 0; t < index.length;) {
    const v = index[t];
    if (wKind[v] !== 3 && wKind[v] !== 4) {
      t += 3;
      continue;
    }
    ends.fill(-1, v, v + 3);
    while (t + 12 < index.length && index[t + 12] === index[t] + 3) t += 12;
    const last = index[t] + 3;
    ends.fill(1, last, last + 3);
    t += 12;
  }
  const attributes = {
    position: new THREE.BufferAttribute(positions, 3), water: new THREE.BufferAttribute(packed, 4, true),
    reachEnd: new THREE.BufferAttribute(ends, 1),
  };
  const cells = split(positions, index, wKind);

  // The mesh is cut into cells. Usually the next step stays in the same
  // triangle, so test it first and only scan nearby cells at an edge.
  // Keep the unclamped depth, without pinning the whole decompressed bundle.
  const depths = wDepth.slice();
  let previous = null;
  let triangle = 0;
  function sample(list, t, x, z) {
    const a = list[t], b = list[t + 1], c = list[t + 2];
    const bx = positions[b * 3] - positions[a * 3], bz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const cx = positions[c * 3] - positions[a * 3], cz = positions[c * 3 + 2] - positions[a * 3 + 2];
    const det = bx * cz - bz * cx;
    if (Math.abs(det) < 1e-8) return null;
    const u = ((x - positions[a * 3]) * cz - (z - positions[a * 3 + 2]) * cx) / det;
    const v = ((z - positions[a * 3 + 2]) * bx - (x - positions[a * 3]) * bz) / det;
    if (u < 0 || v < 0 || u + v > 1) return null;
    previous = list;
    triangle = t;
    const y = positions[a * 3 + 1] * (1 - u - v) + positions[b * 3 + 1] * u + positions[c * 3 + 1] * v;
    const depth = depths[a] * (1 - u - v) + depths[b] * u + depths[c] * v;
    return { level: ctx.frame.toLonLat(x, y, z).h, depth: depth * 0.1 };
  }
  function at(x, z) {
    const cached = previous && sample(previous, triangle, x, z);
    if (cached) return cached;
    for (const cell of cells) {
      const { center, radius } = cell.sphere;
      if ((x - center.x) ** 2 + (z - center.z) ** 2 > radius ** 2) continue;
      for (let t = 0; t < cell.index.length; t += 3) {
        const hit = sample(cell.index, t, x, z);
        if (hit) return hit;
      }
    }
    return null;
  }

  const traits = uniformArray(KINDS.map((k) => new THREE.Vector4(k.wind, k.ice, 0, 0)), 'vec4');
  const bodies = uniformArray(KINDS.map((k) => new THREE.Vector3(...k.body)), 'vec3');
  const extinctions = uniformArray(KINDS.map((k) => new THREE.Vector3(...k.extinction)), 'vec3');

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, ior: 1.333, transparent: true, depthWrite: true });
  material.name = 'inland water';
  material.envNode = vec3(0);
  const vSurface = varying(positionLocal.sub(env.anchor), 'vInland');
  // Running water stands a hand higher than surveyed: the ground's mesh is too coarse for the bed of a brook. And all water is a little
  // nearer to the eye than it is, so that banks and beds of coarser ground tiles stay below.
  const kindAt = attribute('water', 'vec4').x.mul(127);
  const raised = positionLocal.add(vec3(0, step(2.5, kindAt).mul(step(kindAt, 4.5)).mul(0.1), 0));
  material.positionNode = raised.add(cameraPosition.add(env.anchor).sub(raised).mul(0.0012));

  const shade = Fn(() => {
    const info = varying(attribute('water', 'vec4'), 'vInlandInfo').mul(vec4(127, 1, 1, 12.7)).toVar();
    const kind = int(info.x.add(0.5)).toVar();
    const trait = traits.element(kind).toVar();
    const place = vSurface.toVar();
    const xz = place.xz.toVar();
    const p = xz.add(env.anchorXZ).toVar();
    const toEye = cameraPosition.sub(place).toVar();
    const distance = length(toEye).toVar();
    const eye = toEye.div(distance).toVar();
    const up = vec3(0, 1, 0);
    const ax = length(dFdx(xz)).toVar();
    const ay = length(dFdy(xz)).toVar();
    const footprint = sqrt(max(min(ax, ay), max(ax, ay).div(quality.anisotropy)).mul(max(ax, ay))).toVar();
    const wavesAt = waves.coordinates(xz).toVar();

    // --- surface: puffs of wind run over it, between them it is a mirror
    const puffs = kit.noiseAt(p.sub(env.windOffset.mul(0.5)), 256).toVar();
    const breath = smoothstep(0.3, 0.75, puffs.r.mul(0.65).add(puffs.b.mul(0.35))).mul(0.9).add(0.1).mul(trait.x).toVar();
    const near = float(1).sub(smoothstep(0.01, 0.065, footprint)).toVar();
    const slope = vec2(0).toVar();
    const variance = waves.microVariance.mul(0.4).mul(breath.mul(breath)).mul(near.mul(near).mul(0.7).oneMinus()).add(0.00003).toVar();
    for (const i of [2, 3]) {
      const w = breath.mul(i === 2 ? 0.4 : 0.75);
      const visible = waves.visibility(i, footprint).toVar();
      slope.addAssign(waves.slope(i, wavesAt).xy.mul(w).mul(visible));
      variance.addAssign(waves.slopeVariance.element(i).mul(w).mul(w).mul(visible.mul(visible).oneMinus()));
    }
    const speed = length(info.yz).toVar();
    // the running water carries its ripples along: two copies take turns, so that they never stretch
    const turn = fract(env.time.mul(0.4)).toVar();
    const other = fract(turn.add(0.5)).toVar();
    const flow = info.yz.mul(2.5).toVar();
    const q = wavesAt.mul(1.6).toVar();
    const running = waves.detail(q.sub(flow.mul(turn))).mul(turn.sub(0.5).abs().mul(2).oneMinus())
      .add(waves.detail(q.add(vec2(3.7, 1.9)).sub(flow.mul(other))).mul(other.sub(0.5).abs().mul(2).oneMinus()));
    const lively = clamp(speed.mul(2.6), 0.12, 1.5).mul(smoothstep(0.02, 0.1, speed));
    slope.addAssign(running.mul(max(lively, breath.mul(0.9))).mul(near));
    slope.addAssign(kit.ripples(p).mul(saturate(env.rain.mul(0.4))).mul(saturate(float(1).sub(distance.div(30)))).mul(0.3));

    // --- ice: from the banks inwards, dusted with snow, open where the water is deep
    const ice = float(0).toVar();
    If(env.snow.greaterThan(0.02), () => {
      const n = kit.noiseAt(p, 32).toVar();
      const grown = smoothstep(0.02, 0.14, env.snow).mul(1.5).mul(trait.y);
      ice.assign(smoothstep(0, 0.12, grown.sub(n.r.mul(0.6)).sub(saturate(info.w.mul(0.12)))));
      slope.mulAssign(ice.oneMinus());
      variance.addAssign(ice.mul(0.006));
    });
    const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();

    const body = bodies.element(kind).mul(mix(float(1), float(1.5), env.grass.mul(smoothstep(0.5, 1, env.leaves)))).toVar();
    const dusted = ice.mul(smoothstep(0.35, 0.7, kit.noiseAt(p, 16).b)).mul(0.75).add(ice.mul(0.18));
    const light = optics.daylight(place, up);
    // whatever grows around: below the water lies mud
    const bed = (color) => luminance(color).mul(vec3(0.72, 0.6, 0.4));
    const crack = foam.at(p, 25.6).r;
    const out = optics.shade({
      light, position: place, eye, distance, up, normal, variance, depth: max(info.w, 0.04), extinction: extinctions.element(kind), body, foam: dusted,
      foamLight: mix(float(0.8), float(1.05), crack), bottomColor: vec3(0.07, 0.055, 0.035), measured: true, bed,
    });
    // Blend natural banks into the wet bed. Use both the depth taper
    // baked across a stream and the actual contact with the terrain.
    const end = varying(attribute('reachEnd', 'float'), 'vReachEnd').abs().oneMinus();
    const narrow = step(2.5, info.x).mul(step(info.x, 4.5));
    const rim = min(info.w, end.mul(0.35));
    const noise = kit.noiseAt(p, 4).r.sub(0.5).mul(0.035);
    const bank = smoothstep(0, 0.088, rim.add(noise)).mul(smoothstep(0, 0.035, rim));
    const contact = smoothstep(-0.02, 0.08, out.water.add(noise).add(narrow.mul(0.06)));
    const soft = mix(contact, bank.mul(contact), narrow);
    const opacity = mix(soft, float(1), max(step(5.5, info.x), step(1.5, info.x).mul(step(info.x, 2.5))));
    return mat4(vec4(out.foam, mix(out.roughness, 0.42, ice)), vec4(normal, dusted), vec4(out.emission, opacity), vec4(0));
  })().toVar();
  material.colorNode = shade.element(0).xyz;
  material.roughnessNode = shade.element(0).w;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
  material.specularIntensityNode = shade.element(1).w.oneMinus();
  material.emissiveNode = shade.element(2).xyz;
  material.opacityNode = shade.element(2).w;
  material.alphaTest = 0.005;

  const group = new THREE.Group();
  group.name = 'inland water';
  for (const cell of cells) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, buffer] of Object.entries(attributes)) geometry.setAttribute(name, buffer);
    geometry.setIndex(new THREE.BufferAttribute(cell.index, 1));
    geometry.boundingSphere = cell.sphere;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 8;
    mesh.userData.reach = cell.narrow ? quality.treeDistance * 0.25 : REACH; // a brook is thinner than a pixel beyond
    group.add(mesh);
  }
  ctx.world.add(group);
  return {
    group, at, meta: bundle.meta,
    update({ eye }) {
      for (const mesh of group.children) {
        const { center, radius } = mesh.geometry.boundingSphere;
        mesh.visible = center.distanceToSquared(eye) < (radius + mesh.userData.reach) ** 2;
      }
    },
    dispose() {
      ctx.world.remove(group);
      for (const mesh of group.children) mesh.geometry.dispose();
      material.dispose();
    },
  };
}
