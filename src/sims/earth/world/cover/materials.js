/** Materials of the ground cover: plant cards and single grass blades, placed by the vertex shader from the land-cover map. */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, attribute, cameraPosition, cos, cross, dFdx, dFdy, dot, float, floor, fract, hash, int, ivec2, length, log2, luminance, max, min, mix, normalize, positionWorld, pow, saturate, select,
  sin, smoothstep, sqrt, step, texture, uint, uniform, varyingProperty, vec2, vec3, vec4, renderGroup,
} from 'three/tsl';
import { PlantMaterial, createWind, surface } from '../flora/nodes.js';
import { ROW_TEXELS, SLOTS, SLOT_TEXELS, VARIANTS } from './table.js';

const TAU = Math.PI * 2;

/**
 * @param {object} o { table: DataTexture of table.js, cards: DataTexture (3 texels per card), set: the plant pictures, tint: ground.tint }
 */
export function createCoverMaterials(ctx, { table, cards, set, tint }) {
  const { env, terrain, surfaces } = ctx;
  const wind = createWind(ctx);
  /** size of a pixel at 1 m distance */
  const pixel = uniform(0.001).setGroup(renderGroup);

  const at = (x, row) => texture(table).load(ivec2(int(x), int(row)));

  /** Area frame height of the ground → drawing frame; the ground curves away below the tangent plane. */
  const drawn = (xz, height) => {
    const p = xz.add(env.anchor.xz);
    return height.sub(p.x.mul(p.x).div(2 * 6391500)).sub(p.y.mul(p.y).div(2 * 6375100)).sub(env.anchor.y);
  };

  /** What all plants need to know about their place. `cell`: x, z of its corner (drawing frame), edge, seed. */
  function place(cell, part, salt) {
    const seed = uint(cell.w).mul(uint(4099)).add(uint(part).mul(uint(7))).add(uint(salt)).toVar();
    const turn = vec2(hash(uint(cell.w).add(uint(salt))), hash(uint(cell.w).add(uint(salt + 11)))).toVar();
    // Jitter the low-discrepancy sequence without moving plants as density changes.
    const jitter = vec2(hash(seed), hash(seed.add(uint(5)))).mul(0.042);
    const spot = fract(turn.add(vec2(0.7548776662, 0.5698402911).mul(part.add(1))).add(jitter)).toVar();
    const xz = cell.xy.add(spot.mul(cell.z)).toVar();
    const p = xz.add(env.anchorXZ).toVar();
    // the same soft edges as on the ground
    const warp = surfaces.noiseAt(p, 8).level(0).toVar();
    const cover = terrain.window.cover(xz.add(warp.rg.sub(0.5).mul(0.9))).toVar();
    const cls = cover.x;
    const field = step(19.5, cls).mul(step(cls, 27.5));
    const variant = cover.y.mul(7).add(5).mod(VARIANTS);
    const row = select(field.greaterThan(0.5), cls.sub(20).mul(VARIANTS).add(64).add(variant), cls).mul(cover.w).toVar();
    const angle = cover.z.mul(Math.PI);
    const along = vec2(sin(angle), cos(angle).negate()).toVar();
    const across = vec2(along.y.negate(), along.x).toVar();
    // tramlines of the tractors, as in ground.js
    const lane = dot(p, across).add(warp.r.sub(0.5).mul(0.3)).div(24);
    const track = step(fract(lane).sub(0.5).mul(24).abs().sub(0.95).abs(), 0.24).mul(field);
    return { seed, xz, p, cover, row, along, across, track };
  }

  const vUv = varyingProperty('vec4', 'vCoverUv'); // uv, layer, share of its own colour
  const vTint = varyingProperty('vec4', 'vCoverTint'); // colour, height above the ground (relative)
  const vMean = varyingProperty('vec4', 'vCoverMean'); // mean colour and stable coverage threshold
  const vNormal = varyingProperty('vec4', 'vCoverNormal'); // normal of the ground, height of the plant (m)
  const vFace = varyingProperty('vec3', 'vCoverFace');
  const vAcross = varyingProperty('float', 'vCoverAcross');
  const vLow = varyingProperty('float', 'vCoverLow'); // 1 lawn … 0 knee-high
  const vKind = varyingProperty('vec2', 'vCoverKind'); // 1 dead bracken, 1 waxy leaves

  /**
   * Plant cards. `ring` { near, far: distances (m), density: cards per m², least: least height of the plants, wide: factor on the width }
   */
  function cardMaterial(ring) {
    const range = uniform(new THREE.Vector4(...ring.range)).setGroup(renderGroup);
    const material = new PlantMaterial(ctx, `cover ${ring.name}`, 0.5);
    material.side = THREE.DoubleSide;
    material.shadowNormalNode = vec3(0, 3, 0);
    material.positionNode = Fn(() => {
      const cell = attribute('iCell', 'vec4');
      const part = attribute('part', 'float');
      const corner = attribute('position', 'vec3').xy;
      const o = place(cell, part, ring.salt);
      const xz = o.xz;
      const out = vec3(0, -1e4, 0).toVar();
      const slot = floor(hash(o.seed.add(uint(1))).mul(SLOTS - 0.001)).mul(SLOT_TEXELS).add(ROW_TEXELS).toVar();
      const s0 = at(slot, o.row).toVar();
      const s1 = at(slot.add(1), o.row).toVar();
      const habit = at(1, o.row).toVar();
      const clump = habit.x;
      const bare = step(surfaces.noiseAt(o.p, 8).level(0).b.mul(0.55).add(surfaces.noiseAt(o.p, 32).level(0).g.mul(0.45)).sub(0.5).mul(1.6).add(0.5), clump.mul(0.8));
      If(s0.x.greaterThan(0.5).and(o.track.lessThan(0.5)).and(bare.lessThan(0.5)).and(s1.w.greaterThan(ring.least)), () => {
        // plants in rows stand on their drill line
        const inRow = step(0.01, s1.x);
        const a = dot(o.p, o.across).toVar();
        const b = dot(o.p, o.along).toVar();
        const line = floor(a.div(max(s1.x, 0.01))).add(0.5).mul(s1.x);
        const apart = max(s1.y, 0.01);
        const stand = select(s1.y.greaterThan(0.01), floor(b.div(apart)).add(0.5).mul(apart), b);
        xz.assign(mix(xz, o.across.mul(line).add(o.along.mul(stand)).sub(env.anchorXZ), inRow));
        const h = terrain.window.height(xz).toVar();
        const ground = vec3(xz.x, drawn(xz, h), xz.y).toVar();
        const distance = length(ground.sub(cameraPosition)).toVar();
        const r = hash(o.seed.add(uint(2))).toVar();
        // an upright card shows its edge from above: there the picture from the air on the ground takes over (ground.js), where there is one
        const above = cameraPosition.y.sub(ground.y).toVar();
        const steep = smoothstep(0.07, 0.2, above.div(distance)).mul(smoothstep(3, 7, above)).mul(habit.w);
        const present = smoothstep(range.x, range.y, distance).mul(float(1).sub(smoothstep(range.z, range.w, distance))).mul(steep.oneMinus());
        const grown = saturate(present.sub(r.mul(0.98)).mul(6)).toVar();
        const c0 = texture(cards).load(ivec2(0, int(s0.x.sub(0.5)))).toVar();
        const c1 = texture(cards).load(ivec2(1, int(s0.x.sub(0.5)))).toVar();
        const c2 = texture(cards).load(ivec2(2, int(s0.x.sub(0.5)))).toVar();
        If(grown.greaterThan(0.01).and(h.greaterThan(-900)), () => {
          const vary = hash(o.seed.add(uint(3))).toVar();
          const plantHeight = c1.y.mul(s0.y).mul(vary.mul(0.4).add(0.78)).mul(grown).mul(saturate(float(1).sub(env.snow.mul(0.8).div(s1.w)))).toVar();
          const low = float(1).sub(smoothstep(0.09, 0.3, s1.w)).toVar();
          const flat = low.mul(habit.y).toVar(); // the short tufts of a turf lie every way and cover the ground
          const spread = c1.x.mul(s0.z).mul(vary.mul(0.3).add(0.85)).mul(mix(float(ring.wide), float(1), inRow.mul(0.6))).mul(mix(float(1), float(0.62), flat));
          // Even the widest low turf should read as tufts, including during
          // growth at the ends of the rings. Keep the crop rows intact.
          const width = mix(spread.mul(grown), min(spread.mul(grown), plantHeight.mul(2.35)), low.mul(inRow.oneMinus())).toVar();
          vLow.assign(low.mul(habit.y.mul(0.6).add(0.4)));
          const turn = r.mul(37).add(vary.mul(11)).mul(TAU).toVar();
          const side = vec3(cos(turn), 0, sin(turn)).toVar();
          const face = vec3(side.z.negate(), 0, side.x).toVar();
          const n = terrain.window.normal(xz).xyz.toVar();
          // cards lean out a little; tall ones bend with the wind, gusts run over the field
          const y = corner.y;
          const lean = hash(o.seed.add(uint(4))).sub(0.5).mul(mix(float(0.5), float(3.2), flat));
          const force = saturate(length(env.wind).div(15)).toVar();
          const gust = wind.gust(o.p).toVar();
          const flutter = sin(env.time.mul(vary.mul(1.6).add(2.6)).add(r.mul(TAU)).add(o.p.x.mul(0.9))).mul(0.12).add(sin(env.time.mul(5.3).add(vary.mul(60))).mul(0.05));
          const push = force.mul(gust.mul(0.75).add(0.08).add(flutter.mul(gust.add(0.3)))).mul(s1.z).mul(pow(y, 1.7)).mul(plantHeight).mul(0.75).toVar();
          const direction = env.wind.div(max(length(env.wind), 0.01));
          const bent = face.mul(lean.mul(mix(y.mul(y), y, flat)).mul(plantHeight)).add(vec3(direction.x, 0, direction.y).mul(push)).toVar();
          // Fan the blades from a narrower root, curving around the tuft.
          // Fit the whole footprint to the hillside so neither side of the
          // plant floats free of, or disappears into, the hill.
          const wing = corner.x.mul(width).mul(y.mul(0.36).add(0.64)).toVar();
          const offset = side.mul(wing).add(face.mul(wing.abs().mul(0.52))).add(bent).toVar();
          const rise = dot(n, offset).negate().div(max(n.y, 0.4));
          const profile = float(1.09).sub(corner.x.abs().mul(0.48)).add(corner.x.mul(lean).mul(0.26));
          const top = y.mul(plantHeight).mul(profile).sub(push.mul(0.35)).sub(0.012);
          out.assign(ground.add(offset).add(vec3(0, top.add(rise), 0)));
          const mirrored = select(vary.greaterThan(0.5), corner.x, corner.x.negate()).mul(0.985).add(0.5);
          vUv.assign(vec4(c0.x.add(mirrored.mul(c0.z)), c0.y.add(float(1).sub(y.mul(0.985)).sub(0.004).mul(c0.w)), c1.w, s0.w));
          const photo = terrain.window.photo(xz, float(2));
          vTint.assign(vec4(tint(o.cover.x, o.cover.y, photo, o.p).mul(vary.mul(0.22).add(0.9)), y));
          // Use a separate seed from the one that decides which tufts survive at the edge of a ring.
          vMean.assign(vec4(c2.rgb, hash(o.seed.add(uint(6)))));
          vKind.assign(vec2(c2.w, habit.z));
          vNormal.assign(vec4(n, plantHeight));
          vAcross.assign(corner.x);
          vFace.assign(face.sub(side.mul(corner.x.mul(1.05))));
        });
      });
      return out;
    })();
    material.colorNode = Fn(() => {
      const uv = vUv.xy.toVar();
      const dx = dFdx(uv).toVar();
      const dy = dFdy(uv).toVar();
      const longest = max(length(dx), length(dy));
      const texel = max(sqrt(dx.x.mul(dy.y).sub(dx.y.mul(dy.x)).abs()), longest.mul(0.35)).mul(set.size);
      const level = min(max(log2(max(texel, 1e-4)).sub(0.55), 0), 5).toVar();
      const layer = int(vUv.z.add(0.5)).toVar();
      const a = texture(set.albedo, uv).depth(layer).level(level).toVar();
      // The threshold moves with the tuft. Keep it away from the extremes so
      // coarse mips neither fill in the gaps nor lose the entire spray.
      const threshold = vMean.w;
      const soft = saturate(level.sub(0.5).mul(0.4));
      // Fade the outer blades into the stand before the last mip can
      // resolve a row of solid rectangular edges.
      const fringe = smoothstep(0.26, 0.5, vAcross.abs()).mul(0.25).add(smoothstep(0.68, 1, vTint.w).mul(0.15));
      const cutoff = mix(mix(float(0.42), float(0.56), threshold), threshold.mul(0.45).add(0.26), soft);
      Discard(a.a.lessThan(cutoff.add(fringe.mul(soft.mul(0.8).add(0.2)))));
      // scanned leaves are fresher than a stand of them; petals keep their colour
      const green = saturate(a.g.sub(max(a.r, a.b)).mul(30));
      a.rgb.assign(mix(a.rgb, a.rgb.mul(vec3(1.14, 0.9, 1.15)).add(vec3(0.005, 0.003, 0.005)), green));
      // dead bracken is rust-brown, and rain darkens it
      a.rgb.mulAssign(mix(vec3(1), mix(vec3(0.4, 0.38, 0.4), vec3(0.27, 0.235, 0.23), env.wetness), vKind.x));
      const n = texture(set.normal, uv).depth(layer).level(level).toVar();
      const ratio = a.rgb.div(max(vMean.rgb, vec3(0.01))).toVar();
      // plants of the ground's own colour keep the light and dark of their picture and part of its hues
      const light = max(luminance(ratio), 0.05).toVar();
      const color = mix(vTint.rgb.mul(mix(vec3(light), ratio, 0.55)).mul(mix(float(1.3), float(0.94), vLow)), a.rgb, vUv.w).toVar();
      // scanned fronds and herbs are more colourful than a stand of them in the shade
      color.assign(mix(color, mix(vec3(luminance(color)), color, 0.78).mul(0.88), green.mul(vUv.w)));
      const y = vTint.w;
      const view = normalize(cameraPosition.sub(positionWorld)).toVar();
      const up = normalize(vNormal.xyz).toVar();
      const face = normalize(vFace).toVar();
      const flip = select(dot(face, view).lessThan(0), float(-1), float(1));
      const xy = n.rg.mul(2).sub(1);
      const side = cross(up, face);
      const detail = normalize(side.mul(xy.x).add(up.mul(xy.y.add(0.35))).add(face.mul(flip).mul(0.7)));
      surface.normal.assign(normalize(mix(detail, up, mix(float(0.4), float(0.8), vLow))));
      surface.outward.assign(up);
      // between the plants it gets darker towards the ground
      const depth = mix(mix(float(0.42), float(0.8), vLow), float(1), smoothstep(0, 0.75, y)).toVar();
      surface.sky.assign(depth.mul(n.a.mul(0.5).add(0.6)));
      surface.leafy.assign(1);
      surface.sun.assign(depth.mul(0.75).add(0.25));
      surface.gloss.assign(n.a.mul(0.55));
      surface.through.assign(color.mul(mix(vec3(1.05, 1.12, 0.5), vec3(0.42, 0.44, 0.27), vKind.y)).mul(n.b.mul(0.7).add(0.25)));
      color.mulAssign(mix(float(1), float(0.76), env.wetness));
      snowOn(color, y.mul(0.7).add(n.a.mul(0.3)));
      return vec4(color, 1);
    })();
    return { material, range };
  }

  function snowOn(color, up) {
    If(env.snow.greaterThan(0.002), () => {
      const cover = smoothstep(float(0.95).sub(saturate(env.snow.mul(12)).mul(0.6)), float(1.15).sub(saturate(env.snow.mul(12)).mul(0.5)), up);
      color.assign(mix(color, vec3(0.78, 0.81, 0.86), cover));
      surface.through.mulAssign(float(1).sub(cover));
    });
  }

  /** Single blades around the feet of the camera. */
  function bladeMaterial(ring) {
    const range = uniform(new THREE.Vector2(...ring.range)).setGroup(renderGroup);
    const material = new PlantMaterial(ctx, 'cover blades', 0.7);
    material.side = THREE.DoubleSide;
    material.shadowNormalNode = vec3(0, 3, 0);
    material.positionNode = Fn(() => {
      const cell = attribute('iCell', 'vec4');
      const part = attribute('part', 'float');
      const corner = attribute('position', 'vec3').xy;
      const o = place(cell, part, 5);
      const xz = o.xz;
      const out = vec3(0, -1e4, 0).toVar();
      const b = at(0, o.row).toVar(); // height, density, width, curl
      const habit = at(1, o.row).toVar();
      const clump = habit.x;
      const lump = surfaces.noiseAt(o.p, 8).level(0).b.mul(0.55).add(surfaces.noiseAt(o.p, 32).level(0).g.mul(0.45)).sub(0.5).mul(1.6).add(0.5).toVar();
      const r = hash(o.seed.add(uint(2))).toVar();
      If(r.lessThan(b.y).and(lump.greaterThan(clump.mul(0.8))).and(o.track.lessThan(0.5)), () => {
        // blades grow in tufts: they gather around a few centres
        const tuft = floor(o.p.mul(7)).toVar();
        const center = vec2(fract(sin(dot(tuft, vec2(12.9898, 78.233))).mul(43758.5453)), fract(sin(dot(tuft, vec2(39.346, 11.135))).mul(24634.6345))).toVar();
        xz.assign(mix(xz, tuft.add(center).div(7).sub(env.anchorXZ), 0.32));
        const h = terrain.window.height(xz).toVar();
        const ground = vec3(xz.x, drawn(xz, h), xz.y).toVar();
        const distance = length(ground.sub(cameraPosition)).toVar();
        const present = float(1).sub(smoothstep(range.x, range.y, distance)).toVar();
        const q = hash(o.seed.add(uint(3))).toVar();
        const grown = saturate(present.sub(q.mul(0.98)).mul(5)).toVar();
        If(grown.greaterThan(0.01).and(h.greaterThan(-900)), () => {
          const s = hash(o.seed.add(uint(4))).toVar();
          const y = corner.y;
          const tall = b.x.mul(s.mul(0.75).add(0.5)).mul(center.x.mul(0.4).add(0.8)).mul(grown).mul(saturate(float(1).sub(env.snow.div(max(b.x, 0.02))))).toVar();
          const turn = q.mul(TAU * 7).toVar();
          const dir = vec3(cos(turn), 0, sin(turn)).toVar();
          const side = vec3(dir.z.negate(), 0, dir.x).toVar();
          const force = saturate(length(env.wind).div(15)).toVar();
          const gust = wind.gust(o.p).toVar();
          const flutter = sin(env.time.mul(s.mul(3).add(3)).add(q.mul(TAU)).add(o.p.x.mul(1.7))).mul(0.18);
          const push = force.mul(gust.mul(0.8).add(0.1).add(flutter.mul(gust.add(0.3)))).mul(y).mul(y).mul(tall).toVar();
          const w = env.wind.div(max(length(env.wind), 0.01));
          // the blade is a parabola: it rises, leans over and hangs
          const lean = b.w.mul(s.mul(0.9).add(0.35)).toVar();
          const spine = dir.mul(lean.mul(y).mul(y).mul(tall).mul(0.85)).add(vec3(0, y.sub(lean.mul(y).mul(y).mul(y).mul(0.42)).mul(tall), 0)).add(vec3(w.x, -0.3, w.y).mul(push.mul(0.9))).toVar();
          const width = max(b.z.mul(s.mul(0.6).add(0.75)), distance.mul(pixel).mul(0.8)).mul(float(1).sub(y.mul(y)).mul(0.9).add(0.1));
          out.assign(ground.add(spine).add(side.mul(corner.x.mul(width))).sub(vec3(0, 0.008, 0)));
          const n = terrain.window.normal(xz).xyz.toVar();
          const photo = terrain.window.photo(xz, float(2));
          const base = tint(o.cover.x, o.cover.y, photo, o.p).toVar();
          // some blades are dry, the young ones are lighter
          const dry = step(mix(float(0.86), float(0.78), habit.z), fract(q.mul(17.3))).mul(0.75);
          vTint.assign(vec4(mix(base.mul(s.mul(0.5).add(1.05)), vec3(0.27, 0.22, 0.11), dry), y));
          vNormal.assign(vec4(n, tall));
          vKind.assign(vec2(0, habit.z));
          // bent across: the two halves of a blade face apart
          vFace.assign(normalize(vec3(0, lean.mul(y).mul(1.2).add(0.25), 0).sub(dir.mul(0.8)).add(side.mul(corner.x.mul(1.1)))));
        });
      });
      return out;
    })();
    material.colorNode = Fn(() => {
      const y = vTint.w;
      const view = normalize(cameraPosition.sub(positionWorld)).toVar();
      const up = normalize(vNormal.xyz).toVar();
      const face = normalize(vFace).toVar();
      const facing = face.mul(select(dot(face, view).lessThan(0), float(-1), float(1)));
      const color = vTint.rgb.mul(mix(float(0.8), float(1.35), y)).toVar();
      const depth = smoothstep(float(-0.25), 0.8, y).toVar();
      surface.normal.assign(normalize(mix(facing, up, 0.35)));
      surface.outward.assign(up);
      surface.sky.assign(depth.mul(0.85).add(0.12));
      surface.leafy.assign(1);
      surface.sun.assign(depth.mul(0.8).add(0.2));
      surface.gloss.assign(y.mul(0.9));
      surface.through.assign(color.mul(mix(vec3(1.05, 1.15, 0.45), vec3(0.45, 0.47, 0.28), vKind.y)).mul(0.75));
      color.mulAssign(mix(float(1), float(0.76), env.wetness));
      snowOn(color, y);
      return vec4(color, 1);
    })();
    return { material, range };
  }

  return { cardMaterial, bladeMaterial, pixel };
}

/** A central fold gives a tuft volume. At long range use just its outline. */
export function cardGeometry(count, rows, folded = true) {
  const columns = folded ? 3 : 2;
  const corners = [], triangles = [];
  for (let j = 0; j <= rows; j++) for (let k = 0; k < columns; k++) {
    const i = corners.length;
    corners.push([k / (columns - 1) - 0.5, j / rows]);
    if (j < rows && k < columns - 1) triangles.push(i, i + 1, i + columns, i + columns, i + 1, i + columns + 1);
  }
  return repeated(count, corners, triangles);
}

/** `count` blades of `rows` segments, the last one a point. */
export function bladeGeometry(count, rows) {
  const corners = [];
  for (let j = 0; j < rows; j++) corners.push([-0.5, j / rows], [0.5, j / rows]);
  corners.push([0, 1]);
  const triangles = [];
  for (let j = 0; j < rows - 1; j++) triangles.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 2, j * 2 + 1, j * 2 + 3);
  triangles.push(rows * 2 - 2, rows * 2 - 1, rows * 2);
  return repeated(count, corners, triangles);
}

function repeated(count, corners, triangles) {
  const n = corners.length;
  const position = new Float32Array(count * n * 3);
  const part = new Float32Array(count * n);
  const index = new Uint32Array(count * triangles.length);
  for (let i = 0, o = 0; i < count; i++) {
    for (let k = 0; k < n; k++) {
      position[(i * n + k) * 3] = corners[k][0];
      position[(i * n + k) * 3 + 1] = corners[k][1];
      part[i * n + k] = i;
    }
    for (const k of triangles) index[o++] = i * n + k;
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}
