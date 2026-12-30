/**
 * How the houses look: one material for all walls and roofs, one for the details that stick out.
 *
 * The openings are drawn by the fragment shader: it finds the cell of the façade grid, follows the ray into the reveal to the
 * frame, the glass and the room behind it, and works out the shadow of the reveal the same way.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, attribute, cameraPosition, cameraViewMatrix, clamp, cross, dFdx, dFdy, dot, exp, float, floor, fract, int, ivec2, length, log2, mat4, max, min, mix, mod,
  normalize, positionWorld, pow, reflect, saturate, select, sign, sin, smoothstep, sqrt, step, texture, uint, uniform, uniformArray, varying, vec2, vec3, vec4, atan,
} from 'three/tsl';
import { signNames, signColumns } from './names.js';
import { shadowNoise } from '../../core/noise.js';
import { CELLS_PER_PAGE, DOORS, DOOR_PICTURES, FACES_PER_PAGE, FACES_PER_ROW, FACE_TEXELS, FINISH, FRAMES, OPENING, PAGE, SIGNS, SIGN_ROWS, UNIT } from './format.js';

/** Scans with a laying pattern keep it; the others are shifted from place to place so that nothing repeats. */
const PATTERNED = /brick|tiles|slate|metal|planks|panel|windows|doors/;
/** Depth of the frames behind the wall by opening (m). */
const DEPTH = { window: 0.11, door: 0.14, garage: 0.16, gate: 0.17, shop: 0.16, french: 0.11, strip: 0.07, church: 0.26, roller: 0.14, round: 0.1, glass: 0.02 };

const linear = (hexColor) => {
  const c = new THREE.Color(hexColor);
  return new THREE.Vector3(c.r, c.g, c.b);
};
const toLinear = (c) => c.mul(c.mul(c.mul(0.305306011).add(0.682171111)).add(0.012522878));
const unpack = (v) => toLinear(vec3(mod(v, 256), mod(floor(v.div(256)), 256), floor(v.div(65536))).div(255));
/** `count` bits of an integer kept in a float, from bit `shift` on. */
const bits = (v, shift, count) => mod(floor(v.div(2 ** shift)), 2 ** count);
/** Eight numbers below eight in one. */
const octal = (list) => uint(list.reduce((sum, v, i) => sum + v * 8 ** i, 0));
const is = (type, id) => abs(type.sub(id)).lessThan(0.5);

/** Shop and house lettering, white on transparent. */
export function signTexture(areaId) {
  const canvas = document.createElement('canvas');
  // Keep the entire Fanø atlas within 4096 px and under 3 MiB on the GPU.
  const scale = areaId === 'fanoe' ? 0.5 : 1;
  const width = canvas.width = signColumns(areaId) * 512 * scale;
  const height = canvas.height = SIGN_ROWS * 64 * scale;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.scale(scale, scale);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const fonts = ['600 44px Georgia, "Times New Roman", serif', '700 42px "Helvetica Neue", Arial, sans-serif', 'italic 600 46px Georgia, serif', '500 42px "Trebuchet MS", "Segoe UI", sans-serif'];
  signNames(areaId).forEach((name, i) => {
    g.font = fonts[(i * 7) % 4];
    g.fillText(i < (SIGNS[areaId] ?? SIGNS.luebbecke).length && i % 5 === 1 ? name.toUpperCase() : name, 256 + Math.floor(i / SIGN_ROWS) * 512, (i % SIGN_ROWS) * 64 + 33, 496);
  });
  const { data } = g.getImageData(0, 0, width, height);
  const cover = new Uint8Array(width * height);
  for (let i = 0; i < cover.length; i++) cover[i] = data[i * 4 + 3];
  const tex = new THREE.DataTexture(cover, width, height, THREE.RedFormat);
  tex.name = 'shop and house names';
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createHouseMaterials(ctx, tables, survey) {
  const { env, surfaces: kit } = ctx;
  const fade = uniform(1).onObjectUpdate(({ object }) => object.userData.fade ?? 1);
  const scans = ctx.materials.get('facade');
  const signs = signTexture(ctx.areaId);
  const patterned = uniformArray(scans.names.map((n) => (PATTERNED.test(n) ? 1 : 0)), 'float');
  /** how much of the scan's own light and dark is kept: painted plaster is more even than the scanned one; 2: bricks keep their own colours; 3: reed */
  const smooth = uniformArray(scans.names.map((n) => (n === 'plaster_rough' ? 0.42 : n === 'plaster_smooth' ? 0.7 : /brick_(red|dark|yellow|old)/.test(n) ? 2 : /^thatch/.test(n) ? 3 : 1)), 'float');
  const frames = uniformArray(FRAMES.map(linear), 'vec3');
  const leaves = uniformArray(DOORS.map(linear), 'vec3');
  const depths = uniformArray(Array.from({ length: 16 }, (_, i) => DEPTH[Object.keys(OPENING)[i]] ?? 0), 'float');
  const rooms = uniformArray([[0.62, 0.55, 0.43], [0.55, 0.5, 0.42], [0.66, 0.62, 0.55], [0.42, 0.47, 0.4], [0.6, 0.45, 0.33], [0.5, 0.52, 0.56], [0.7, 0.66, 0.6], [0.45, 0.36, 0.3]].map((c) => new THREE.Vector3(...c)), 'vec3');
  /** colours of the lamps behind the windows */
  const bulbs = uniformArray([[1, 0.62, 0.3], [1, 0.72, 0.42], [1, 0.55, 0.24], [1, 0.84, 0.64]].map((c) => new THREE.Vector3(...c)), 'vec3');
  /** layers with windows and doors cut out of photos of Nordby and Sønderho */
  const photos = Object.fromEntries(['windows_framed', 'windows_small', 'windows_three', 'doors'].map((n) => [n, scans.index(n)]));
  const hasPhotos = Object.values(photos).every((i) => i >= 0);
  const hash = (a, b = 0) => fract(sin(a.mul(127.1).add(float(b).mul(311.7))).mul(43758.5453));

  /** Minutes since noon … the evening goes on after midnight. */
  const evening = select(env.localMinutes.lessThan(720), env.localMinutes.add(1440), env.localMinutes);

  function shell(reflected = false) {
    const coord = attribute('coord', 'vec3');
    const id = int(coord.z.add(0.5));
    const local = id.mod(FACES_PER_PAGE);
    const table = (k) => varying(texture(tables.faces).load(ivec2(local.mod(FACES_PER_ROW).mul(FACE_TEXELS).add(k), local.div(FACES_PER_ROW))).depth(id.div(FACES_PER_PAGE)), `vHouse${k}`).setInterpolation('flat');
    const faces = [table(0), table(1), table(2)];
    const vUv = varying(coord.xy, 'vHouseUv');
    const vNormal = varying(attribute('normal', 'vec3'), 'vHouseNormal');

    // Mirrors only need the surveyed colours and a few pixels per bay.
    // Share the actual face table, without sampling scans or tracing interiors.
    if (reflected) {
      const mirror = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      mirror.colorNode = Fn(() => {
        const [grid, layout, paint] = faces;
        const cell = vUv.sub(grid.zw).div(max(grid.xy, vec2(0.1))).toVar();
        const count = vec2(mod(layout.y, 256), floor(layout.y.div(256)));
        const pane = abs(fract(cell).sub(0.5)).lessThan(vec2(0.27, 0.26)).all()
          .and(cell.greaterThanEqual(vec2(0)).all()).and(cell.lessThan(count).all()).and(layout.x.greaterThanEqual(0));
        const surface = select(pane, vec3(0.041, 0.064, 0.085), unpack(paint.y));
        const sun = saturate(dot(normalize(vNormal), env.lightDir));
        return surface.mul(sun.mul(0.84).add(0.48)).mul(env.night.mul(-0.9).add(1));
      })();
      return mirror;
    }
    const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    material.name = 'houses';
    material.maskNode = kit.dither(6).lessThan(fade);
    material.maskShadowNode = shadowNoise().lessThan(fade);
    let projected;
    if (survey) {
      const uv = attribute('surveyUv', 'vec4');
      const page = int(uv.z.mul(65535).add(0.5));
      const slot = texture(survey.table).load(ivec2(page.mod(256), page.div(256))).xy;
      projected = varying(vec4(uv.xy, slot), 'vHousePhoto');
    }

    /** columns: colour and roughness · normal (drawing frame) and occlusion · own light and metalness · direct light */
    const shade = Fn(() => {
      const world = positionWorld;
      const f0 = faces[0].toVar();
      const f1 = faces[1].toVar();
      const f2 = faces[2].toVar();
      const uv = vUv.toVar();
      const N = normalize(vNormal).toVar();
      const T = select(abs(N.y).greaterThan(0.995), vec3(1, 0, 0), normalize(vec3(N.z, 0, N.x.negate().add(1e-5)))).toVar();
      const B = cross(N, T).toVar();
      const isWall = abs(N.y).lessThan(0.2);
      const toEye = cameraPosition.sub(world).toVar();
      const distance = length(toEye).toVar();
      const V = toEye.div(distance).toVar();
      const dx = dFdx(uv).toVar();
      const dy = dFdy(uv).toVar();
      const foot = max(abs(dx).add(abs(dy)), vec2(1e-4)).toVar();
      /** soft edge: 1 where d > 0, one pixel wide */
      const edgeX = (d) => saturate(d.div(foot.x).add(0.5));
      const edgeY = (d) => saturate(d.div(foot.y).add(0.5));

      // --- what the face is made of
      const packed = f2.w;
      const seed = mod(packed, 256).div(255).toVar();
      const plinth = mod(floor(packed.div(256)), 64).mul(0.05).toVar();
      const clad = floor(packed.div(16384)).mul(0.05).toVar();
      const flags = floor(f2.x.div(1024)).toVar();
      const boarded = clad.greaterThan(0).and(uv.y.greaterThan(clad)).toVar();
      const tint2 = unpack(f2.z).toVar();
      const tint = select(boarded, tint2, unpack(f2.y)).toVar();
      const layer = int(select(boarded, bits(f2.x, 5, 5), bits(f2.x, 0, 5))).toVar();
      const p = uv.add(vec2(seed.mul(53.7), floor(seed.mul(91)).mul(0.36))).toVar();
      const s = kit.sampleScan(scans, layer, vec2(p.x, p.y.negate()), { regular: patterned.element(layer), random: kit.dither(3), dx: vec2(dx.x, dx.y.negate()), dy: vec2(dy.x, dy.y.negate()) });
      const macro = kit.noiseAt(p, 16).toVar();
      const own = kit.selfShade(s, vec2(dot(env.lightDir, T), dot(env.lightDir, B).negate()), dot(env.lightDir, N)).toVar();
      const streaks = kit.noiseAt(vec2(p.x, p.y.mul(0.08)), 4).toVar();
      const smoothed = smooth.element(layer).toVar();
      const color = tint.mul(mix(vec3(1), clamp(s.ratio, 0.2, 2.6), min(smoothed, 1))).toVar();
      // tinting a brick wall as a whole would dye the mortar: it takes the brightness of the tint and little of its hue
      const grey = vec3(0.3, 0.59, 0.11);
      const fired = s.color.mul(clamp(dot(tint, grey).div(dot(s.color.div(max(s.ratio, 1e-3)), grey)), 0.65, 1.6));
      color.assign(mix(color, fired, select(is(smoothed, 2), 0.72, 0)));
      const bump = s.normal.toVar();
      const roughness = s.roughness.toVar();
      const ao = s.ao.toVar();
      const height = s.height.toVar();
      const metal = float(0).toVar();
      const direct = own.toVar();
      const glow = vec3(0).toVar();
      const keepSnow = float(1).toVar();
      const normal = vec3(0).toVar();

      const wx = uv.x.sub(f0.z).toVar();
      const wy = uv.y.sub(f0.w).toVar();
      const bays = mod(f1.y, 256).toVar();
      const upper = step(f1.z, wy).toVar();
      const col = floor(wx.div(f0.x)).toVar();
      const row = upper.mul(floor(wy.sub(f1.z).div(f0.y)).add(1)).toVar();
      const lx = wx.sub(col.add(0.5).mul(f0.x)).toVar();
      const ly = wy.sub(upper.mul(f1.z.add(row.sub(1).mul(f0.y)))).toVar();
      const storey = mix(f1.z, f0.y, upper).toVar();
      const inGrid = col.greaterThanEqual(0).and(col.lessThan(bays)).and(wy.greaterThanEqual(0)).and(row.lessThan(floor(f1.y.div(256)))).toVar();

      // --- the opening of this cell
      const a = vec4(0).toVar();
      const b = vec4(0).toVar();
      If(inGrid.and(f1.x.greaterThanEqual(0)), () => {
        const index = int(f1.x.add(row.mul(bays)).add(col).add(0.5)).toVar();
        const rest = index.mod(CELLS_PER_PAGE).toVar();
        const at = ivec2(rest.mod(PAGE / 2).mul(2), rest.div(PAGE / 2)).toVar();
        const page = index.div(CELLS_PER_PAGE).toVar();
        a.assign(floor(texture(tables.cells).load(at).depth(page).mul(255).add(0.5)));
        b.assign(floor(texture(tables.cells).load(at.add(ivec2(1, 0))).depth(page).mul(255).add(0.5)));
      });
      const type = a.x.toVar();
      const has = type.greaterThan(0.5).toVar();
      const hw = a.z.mul(UNIT.halfWidth).toVar();
      const hh = a.w.mul(UNIT.height / 2).toVar();
      const o = vec2(lx.sub(b.x.sub(128).mul(UNIT.shift)), ly.sub(b.y.mul(UNIT.sill)).sub(hh)).toVar();
      /** distance above, beside, below the opening */
      const above = o.y.sub(hh).toVar();
      const beside = abs(o.x).sub(hw).toVar();
      const below = o.y.negate().sub(hh).toVar();

      If(isWall, () => {
        color.mulAssign(macro.r.mul(0.2).add(0.86).add(streaks.b.mul(0.06)));
        // plaster and paint: clouded where they dry unevenly, dark runs where the rain comes down, algae on walls that never see the Sun
        If(min(smoothed, 1).lessThan(0.95).and(boarded.not()), () => {
          const age = hash(seed, 6).mul(0.65).add(0.35).toVar();
          const cloud = kit.noiseAt(p, 5).toVar();
          const runs = kit.noiseAt(vec2(p.x.add(cloud.r.mul(0.12)), p.y.mul(0.045)), 1.6).toVar();
          const run = smoothstep(0.52, 0.8, runs.r.mul(0.65).add(macro.g.mul(0.35))).mul(smoothstep(0.25, 0.6, cloud.b)).mul(age).toVar();
          color.mulAssign(cloud.b.mul(0.55).add(macro.b.mul(0.45)).sub(0.5).mul(age).mul(0.34).add(1));
          color.mulAssign(mix(vec3(1), vec3(0.7, 0.68, 0.62), run.mul(0.75)));
          const shaded = smoothstep(0.2, -0.7, N.z).mul(smoothstep(0.45, 0.72, macro.r.mul(0.6).add(runs.b.mul(0.4)))).mul(age);
          color.mulAssign(mix(vec3(1), vec3(0.76, 0.82, 0.68), shaded.mul(0.55)));
          bump.assign(normalize(bump.add(vec3(cloud.r.sub(0.5), cloud.g.sub(0.5), 0).mul(0.12))));
        });
        // --- masonry around the openings
        const lintel = bits(b.w, 3, 2).toVar();
        const windowLike = has.and(type.lessThan(1.5).or(is(type, OPENING.french)).or(is(type, OPENING.church)).or(is(type, OPENING.shop)).or(is(type, OPENING.strip)).or(is(type, OPENING.round))).toVar();
        If(has.and(boarded.not()), () => {
          const soldier = edgeX(float(0.09).sub(beside)).mul(edgeY(above)).mul(edgeY(float(0.24).sub(above))).mul(select(is(lintel, 1), 1, 0)).toVar();
          const joint = smoothstep(0.034, 0.03, abs(fract(o.x.div(0.077)).sub(0.5)).mul(0.077)).toVar();
          const course = mix(tint.mul(hash(floor(o.x.div(0.077)).add(a.y)).mul(0.4).add(0.72)), vec3(0.32, 0.3, 0.27), joint.oneMinus().mul(0.75)).mul(1.02);
          color.assign(mix(color, mix(tint, course, smoothstep(0.06, 0.02, foot.x)), soldier));
          // painted jambs, and a lintel that is white or has every other brick in the dark colour of the foot
          const whitened = vec3(0.7, 0.69, 0.65).mul(s.ratio.mul(0.35).add(0.65)).toVar();
          const jambs = bits(flags, 3, 1).toVar();
          const jamb = edgeX(float(0.1).sub(beside)).mul(edgeX(beside)).mul(edgeY(above.negate())).mul(edgeY(float(0.06).sub(below))).mul(jambs);
          color.assign(mix(color, whitened, jamb));
          const head = edgeX(float(0.115).sub(beside)).mul(edgeY(above)).mul(edgeY(float(0.2).sub(above))).mul(jambs).toVar();
          // the bricks lean outwards
          const brick = fract(o.x.div(above.mul(0.32).add(1)).div(0.128)).sub(0.5).abs();
          const dark = mix(0.5, smoothstep(foot.x.mul(4).add(0.02).negate(), foot.x.mul(4).add(0.02), brick.sub(0.25)), smoothstep(0.09, 0.03, foot.x)).mul(bits(flags, 4, 1));
          color.assign(mix(color, mix(whitened, vec3(0.03, 0.03, 0.032), dark), head));
          const ring = max(beside, max(above, below)).toVar();
          const surround = saturate(ring.div(max(foot.x, foot.y)).add(0.5)).mul(saturate(float(0.13).sub(ring).div(max(foot.x, foot.y)).add(0.5))).mul(select(lintel.greaterThan(1.5), 1, 0)).toVar();
          color.assign(mix(color, mix(tint2, vec3(0.62, 0.6, 0.55), select(lintel.greaterThan(2.5), 0.88, 0.35)).mul(s.ratio.mul(0.4).add(0.6)), surround));
          color.mulAssign(mix(1, 0.72, smoothstep(0.03, 0, abs(ring.sub(0.14))).mul(select(lintel.greaterThan(1.5), 1, 0)).mul(smoothstep(0.05, 0.02, foot.x))));
        });
        // windows in the boards of a gable have a white frame
        If(windowLike.and(boarded), () => {
          const ring = max(beside, max(above, below));
          color.assign(mix(color, vec3(0.7, 0.69, 0.65), saturate(ring.div(max(foot.x, foot.y)).add(0.5)).mul(saturate(float(0.075).sub(ring).div(max(foot.x, foot.y)).add(0.5)))));
        });
        If(windowLike, () => {
          const sill = edgeX(float(0.05).sub(beside)).mul(edgeY(below)).mul(edgeY(float(0.055).sub(below))).toVar();
          color.assign(mix(color, vec3(0.42, 0.41, 0.39), sill.mul(0.85)));
          // rain washes the dust off the sill and down its ends
          const run = smoothstep(0.05, 0.12, below).mul(exp(below.mul(-1.6))).mul(smoothstep(0.3, 0.02, abs(beside))).mul(saturate(streaks.r.mul(1.7).sub(0.35)));
          color.mulAssign(mix(1, 0.72, run.mul(0.6)));
          color.mulAssign(mix(1, 0.84, smoothstep(0.35, 0.05, below).mul(smoothstep(0, 0.04, below)).mul(step(beside, 0.05))));
        });

        // --- half-timbering: posts at the bays and beside the windows, rails, braces in the closed end bays
        If(bits(flags, 0, 1).greaterThan(0.5).and(boarded.not()), () => {
          const closed = windowLike.or(has).select(0, 1).toVar();
          const wide = float(0.085);
          const posts = max(edgeX(wide.sub(f0.x.mul(0.5).sub(abs(lx)))), mix(edgeX(wide.sub(abs(beside.sub(0.085)))), edgeX(wide.sub(abs(lx))), closed)).toVar();
          const ends = max(edgeX(float(0.17).sub(uv.x)), edgeX(uv.x.sub(f1.w).add(0.17)));
          const rails = max(max(edgeY(float(0.16).sub(ly)), edgeY(ly.sub(storey).add(0.17))), mix(max(edgeY(float(0.075).sub(abs(below.sub(0.075)))), edgeY(float(0.075).sub(abs(above.sub(0.075))))), edgeY(float(0.075).sub(abs(ly.sub(storey.mul(0.52))))), closed)).toVar();
          const lean = select(col.lessThan(0.5), -1, 1);
          const run = abs(lx.mul(lean).sub(ly.div(storey).sub(0.5).mul(f0.x.mul(0.86)))).mul(storey.div(sqrt(storey.mul(storey).add(f0.x.mul(f0.x).mul(0.74)))));
          const brace = saturate(float(0.08).sub(run).div(max(foot.x, foot.y)).add(0.5)).mul(closed).mul(select(col.lessThan(0.5).or(col.greaterThan(bays.sub(1.5))), 1, 0)).toVar();
          const upright = max(posts.mul(select(inGrid, 1, 0)), ends).toVar();
          const beam = max(max(upright, rails), brace).mul(step(plinth, uv.y)).toVar();
          const grain = kit.noiseAt(select(upright.greaterThan(rails), vec2(p.x.mul(7), p.y.mul(0.6)), vec2(p.y.mul(7), p.x.mul(0.6))), 4).toVar();
          const wood = tint2.mul(grain.b.mul(0.9).add(grain.a.mul(0.4)).add(0.45));
          color.assign(mix(color, wood, beam));
          roughness.assign(mix(roughness, 0.8, beam));
          bump.assign(normalize(mix(bump, vec3(grain.b.sub(0.5).mul(0.3), 0, 1), beam)));
          height.assign(mix(height, 0.7, beam));
          // the panels lie a little behind the beams
          const seam = beam.mul(beam.oneMinus()).mul(4);
          color.mulAssign(mix(1, 0.62, seam.mul(smoothstep(0.03, 0.008, foot.x))));
        });
        // --- band between the storeys, corner stones, base
        const trim = tint2.mul(s.ratio.mul(0.5).add(0.5)).toVar();
        const belt = bits(flags, 2, 1).mul(step(0.5, row)).mul(edgeY(float(0.1).sub(abs(ly)))).toVar();
        const fromCorner = min(uv.x, f1.w.sub(uv.x)).toVar();
        const block = floor(uv.y.div(0.36)).toVar();
        const quoin = bits(flags, 1, 1).mul(edgeX(mix(0.3, 0.48, mod(block, 2)).sub(fromCorner))).toVar();
        const upright = max(belt, quoin).mul(boarded.select(0, 1)).toVar();
        color.assign(mix(color, trim, upright));
        color.mulAssign(mix(1, 0.75, quoin.mul(smoothstep(0.025, 0.01, abs(fract(uv.y.div(0.36)).sub(0.5).abs().sub(0.5)).mul(0.36))).mul(smoothstep(0.05, 0.02, foot.y))));
        const base = edgeY(plinth.sub(uv.y)).mul(step(0.01, plinth)).toVar();
        const timbered = bits(flags, 0, 1);
        // (the second colour of a wall with a boarded gable is that of the boards)
        color.assign(mix(color, mix(select(clad.greaterThan(0), vec3(0.028, 0.026, 0.025), trim), vec3(0.2, 0.185, 0.16).mul(s.ratio), timbered), base));
        // splashed dirt and algae above the ground, where the wall stays damp
        const damp = smoothstep(0.75, 0, uv.y.sub(plinth.mul(0.5))).mul(macro.b.mul(0.7).add(0.45)).toVar();
        color.assign(mix(color, color.mul(vec3(0.6, 0.6, 0.5)), saturate(damp).mul(0.75)));
        // boards: every one has aged by itself
        const board = hash(floor(uv.x.div(0.125)), seed).mul(0.24).add(0.88);
        color.mulAssign(mix(1, board, select(boarded, smoothstep(0.1, 0.03, foot.x), 0)));
        // they stand a little in front of the wall
        color.mulAssign(mix(1, 0.5, select(clad.greaterThan(0), smoothstep(0.07, 0.01, clad.sub(uv.y)).mul(step(uv.y, clad)), 0)));
      }).Else(() => {
        // --- roof
        const old = hash(seed, 3).toVar();
        const north = N.z.negate().mul(0.2).add(0.08);
        const far = kit.noiseAt(p, 32).toVar();
        color.mulAssign(macro.b.mul(0.24).add(far.r.mul(0.24)).add(0.76));
        const flat = smoothstep(0.96, 0.99, N.y).toVar();
        color.mulAssign(mix(1, streaks.r.mul(0.5).add(0.74), flat.oneMinus().mul(0.7)));
        const moss = smoothstep(0.68, 0.92, macro.r.mul(0.55).add(macro.b.mul(0.3)).add(north).add(old.mul(0.24)).add(height.oneMinus().mul(0.12))).mul(flat.oneMinus()).toVar();
        color.assign(mix(color, vec3(0.05, 0.06, 0.026), moss.mul(select(is(smoothed, 3), 0.12, 0.5))));
        // old reed: bundles that have sunk in differently, grey where the sun bleached them, with cushions of moss and lichen
        If(is(smoothed, 3), () => {
          const lumps = kit.noiseAt(p, 8).toVar();
          const tufts = kit.noiseAt(p.add(lumps.rg.mul(0.3)), 2).toVar();
          const strands = kit.noiseAt(vec2(p.x.mul(5), p.y.mul(0.5)), 4).toVar();
          const straw = dot(s.ratio, grey).toVar();
          color.mulAssign(pow(clamp(straw, 0.25, 2.6), 0.75));
          color.mulAssign(mix(float(0.5), float(1.42), smoothstep(0.24, 0.76, strands.b.mul(0.42).add(tufts.b.mul(0.38)).add(lumps.b.mul(0.2)))));
          const bleached = smoothstep(0.42, 0.62, macro.g.mul(0.6).add(lumps.r.mul(0.4))).toVar();
          color.assign(mix(color, vec3(dot(color, grey)).mul(vec3(1.12, 1.04, 0.95)).mul(1.2), bleached.mul(0.6)));
          const cushion = smoothstep(0.5, 0.66, tufts.b.mul(0.45).add(lumps.b.mul(0.3)).add(macro.r.mul(0.25)).add(north.mul(0.4)).add(old.sub(0.5).mul(0.12))).toVar();
          color.assign(mix(color, mix(vec3(0.07, 0.07, 0.026), vec3(0.17, 0.14, 0.055), tufts.g).mul(tufts.r.mul(0.9).add(0.5)), cushion.mul(mix(float(0.75), float(0.35), smoothstep(0.03, 0.12, foot.x)))));
          const relief = vec2(tufts.r.sub(0.5), tufts.g.sub(0.5)).mul(1.1).add(vec2(strands.r.sub(0.5).mul(0.8), 0)).mul(smoothstep(0.05, 0.012, foot.x)).toVar();
          bump.assign(normalize(vec3(bump.xy.mul(1.5).add(relief), bump.z)));
          ao.mulAssign(smoothstep(0.2, 0.5, tufts.b.mul(0.5).add(strands.b.mul(0.5))).mul(0.45).add(0.55));
          roughness.assign(1);
        });
        // water stands on flat roofs and leaves its rings
        const pond = smoothstep(0.56, 0.6, far.r).mul(flat);
        color.mulAssign(mix(1, 0.8, pond));
      });

      // --- into the opening
      const coarse = max(foot.x.div(f0.x), foot.y.div(f0.y)).toVar();
      const vt = vec3(dot(V, T), dot(V, B), max(dot(V, N), 0.07)).toVar();
      const ray = vt.xy.div(vt.z).negate().toVar(); // sideways movement per metre of depth
      const sun = vec3(dot(env.lightDir, T), dot(env.lightDir, B), max(dot(env.lightDir, N), 0.03)).toVar();
      const arch = select(is(type, OPENING.church), 1.1, select(is(type, OPENING.gate), 0.35, 0)).toVar();
      const topAt = (x) => hh.sub(arch.mul(x).mul(x).div(max(hw, 0.05)));
      const cover = edgeX(beside.negate()).mul(edgeY(below.negate())).mul(edgeY(topAt(o.x).sub(o.y))).toVar();
      cover.assign(mix(cover, saturate(hw.mul(hh).mul(4).div(f0.x.mul(f0.y))), smoothstep(0.5, 1.6, coarse)).mul(select(has, 1, 0)));
      normal.assign(normalize(T.mul(bump.x).add(B.mul(bump.y)).add(N.mul(bump.z))));

      If(cover.greaterThan(0.003), () => {
        const timberFrame = bits(flags, 0, 1);
        const deep = depths.element(int(type)).mul(mix(1, 0.35, timberFrame)).toVar();
        const half = vec2(hw, hh).toVar();
        // where the ray meets the side of the reveal
        const dir = sign(ray).toVar();
        const reach = dir.mul(half).sub(o).div(select(abs(ray).lessThan(1e-3), vec2(1e-3).mul(dir.add(0.001)), ray)).toVar();
        const t = min(min(reach.x, reach.y), deep).toVar();
        const q = o.add(ray.mul(t)).toVar();
        const reveal = t.lessThan(deep.sub(0.001)).toVar();
        // shadow of the reveal
        const beam = q.add(sun.xy.div(sun.z).mul(t)).toVar();
        const lit = smoothstep(-0.012, 0.012, min(half.x.sub(abs(beam.x)), half.y.sub(abs(beam.y)))).toVar();
        const c = vec3(0).toVar();
        const rough = float(0.5).toVar();
        const shine = float(0).toVar();
        const n = vec3(N).toVar();
        const shadeAo = float(1).toVar();
        const light = vec3(0).toVar();
        const sx = max(foot.x, foot.y.mul(0.2)).toVar();
        const sy = foot.y;
        const line = (d, w) => smoothstep(w.add(sx), w.sub(sx), d); // 1 within w of a line
        const frame = frames.element(int(bits(b.w, 0, 3))).toVar();
        const leaf = leaves.element(int(bits(b.w, 5, 3))).toVar();
        const variant = b.z;
        const r1 = a.y.div(255).toVar();
        const r2 = hash(a.y, 1).toVar();
        const r3 = hash(a.y, 2).toVar();
        const glassy = float(0).toVar(); // 1: the pixel is a pane
        const behind = vec4(0).toVar(); // what a photo shows behind the pane, 1 if there is one
        /** One of columns × rows pictures of a layer, stretched over the opening; every other one is mirrored. */
        const picture = (index, number, columns, rows) => {
          const mirrored = step(0.5, hash(a.y, 31)).toVar();
          const size = half.mul(2).toVar();
          const cells = vec2(columns, rows);
          const u = q.x.div(size.x).add(0.5).toVar();
          // half a pixel away from the picture next to it
          const rim = foot.div(size).mul(0.5).min(0.5).toVar();
          const at = clamp(vec2(mix(u, u.oneMinus(), mirrored), float(0.5).sub(q.y.div(size.y))), rim, rim.oneMinus());
          const corner = vec2(mod(number, columns), floor(number.div(columns)));
          const slope = (d) => vec2(d.x, d.y.negate()).div(size).div(cells);
          const shot = scans.sample(index, at.add(corner).div(cells), [slope(dx), slope(dy)]);
          n.assign(normalize(T.mul(shot.normal.x.mul(mirrored.mul(-2).add(1))).add(B.mul(shot.normal.y)).add(N.mul(shot.normal.z))));
          rough.assign(shot.roughness);
          glassy.assign(shot.height);
          shadeAo.assign(0.95);
          behind.assign(vec4(shot.color, 1));
          return shot.color;
        };
        /** The blue paint of the photo in another colour. */
        const repaint = (shot, paint) => mix(shot, paint.mul(clamp(shot.b.div(0.17), 0.12, 1.5)), saturate(shot.b.sub(shot.r.mul(1.7)).sub(0.004).mul(40)).mul(glassy.oneMinus()));
        const pane = vec2(0).toVar(); // which one

        If(reveal, () => {
          const side = reach.x.lessThan(reach.y);
          n.assign(select(side, T.mul(dir.x.negate()), B.mul(dir.y.negate())));
          // from below comes the light of the paving, not that of the meadow in the environment map
          c.assign(mix(tint, vec3(0.6, 0.59, 0.56), 0.35).mul(select(side, vec3(1), select(dir.y.lessThan(0), vec3(0.85), vec3(0.6, 0.46, 0.66)))));
          shadeAo.assign(float(0.86).sub(t.mul(1.8)));
          rough.assign(0.85);
        }).ElseIf(is(type, OPENING.garage), () => {
          const ribs = mod(q.y.add(hh), 0.5).toVar();
          const boards = mod(q.x.add(hw), 0.1).toVar();
          const wooden = bits(b.w, 5, 3).greaterThan(6.5).or(is(bits(b.w, 5, 3), 1)).toVar();
          const groove = select(wooden, line(boards, float(0.008)), line(min(ribs, float(0.5).sub(ribs)), float(0.008)).add(line(abs(ribs.sub(0.25)), float(0.004)).mul(0.4))).toVar();
          c.assign(leaf.mul(groove.mul(-0.5).add(1)).mul(select(wooden, hash(floor(q.x.add(hw).div(0.1)), 5).mul(0.35).add(0.8), 1)));
          const rim = min(half.x.sub(abs(q.x)), half.y.sub(q.y));
          c.assign(mix(c, leaf.mul(0.82), line(rim, float(0.06))));
          rough.assign(0.42);
          shadeAo.assign(smoothstep(-0.02, 0.2, rim).mul(0.35).add(0.65));
        }).ElseIf(is(type, OPENING.roller), () => {
          const slat = mod(q.y.add(hh), 0.09).div(0.09);
          c.assign(leaf.mul(slat.mul(0.35).add(0.72)));
          n.assign(normalize(N.add(B.mul(slat.sub(0.5).mul(0.7).mul(smoothstep(0.05, 0.01, foot.y))))));
          rough.assign(0.4);
          shadeAo.assign(0.85);
        }).ElseIf(is(type, OPENING.gate), () => {
          const k = floor(q.x.add(hw).div(0.15)).toVar();
          const gap = mod(q.x.add(hw), 0.15).toVar();
          const cut = line(min(gap, float(0.15).sub(gap)), float(0.006)).toVar();
          const middle = line(abs(q.x), float(0.012));
          c.assign(leaf.mul(hash(k, 7).mul(0.4).add(0.7)).mul(streaks.b.mul(0.3).add(0.85)));
          const ledge = max(line(abs(q.y.sub(hh.mul(0.62))), float(0.09)), line(abs(q.y.add(hh.mul(0.62))), float(0.09))).toVar();
          c.assign(mix(c.mul(cut.mul(-0.7).add(1)), leaf.mul(0.95), ledge));
          c.mulAssign(middle.mul(-0.75).add(1));
          rough.assign(0.7);
          shadeAo.assign(0.85);
        }).ElseIf(is(type, OPENING.door), () => {
          const kind = bits(variant, 3, 2).toVar();
          const two = hw.greaterThan(0.75).toVar();
          const w = select(two, hw.sub(0.07).mul(0.5), hw.sub(0.07)).toVar();
          const x = select(two, abs(q.x).sub(w.add(0.01)), q.x).toVar();
          const rim = min(hw.sub(abs(q.x)), hh.sub(q.y)).toVar();
          c.assign(leaf);
          rough.assign(0.38);
          const inner = min(w.sub(0.12).sub(abs(x)), hh.sub(0.2).sub(abs(q.y.add(0.02)))).toVar();
          const strip = min(float(0.1).sub(abs(x.sub(w.mul(0.35)))), hh.sub(0.3).sub(abs(q.y))).toVar();
          const top = min(w.sub(0.17).sub(abs(x)), float(0.28).sub(abs(q.y.sub(hh.mul(0.48))))).toVar();
          const hole = select(kind.greaterThan(2.5), -1, select(kind.greaterThan(1.5), inner, select(kind.greaterThan(0.5), top, strip))).toVar();
          glassy.assign(smoothstep(sx.negate(), sx, hole));
          // panels and boards
          const lower = min(w.sub(0.17).sub(abs(x)), float(0.3).sub(abs(q.y.add(hh.mul(0.42))))).toVar();
          c.mulAssign(line(abs(lower), float(0.014)).mul(select(is(kind, 1), -0.45, 0)).add(1));
          const gap = mod(q.x.add(hw), 0.13);
          c.mulAssign(line(min(gap, float(0.13).sub(gap)), float(0.006)).mul(select(is(kind, 3), -0.6, 0)).add(1));
          c.mulAssign(line(abs(hole), float(0.015)).mul(select(kind.lessThan(2.5), -0.35, 0)).add(1));
          // handle
          const grip = max(abs(x.add(w.sub(0.1))).sub(0.018), abs(q.y.add(0.02)).sub(select(kind.greaterThan(1.5).and(kind.lessThan(2.5)), 0.42, 0.1)));
          const handle = line(grip, float(0.001));
          c.assign(mix(c, vec3(0.5), handle));
          shine.assign(handle.mul(0.8));
          const casing = line(rim, float(0.07)).toVar();
          c.assign(mix(c, frame.mul(0.92), casing));
          glassy.mulAssign(casing.oneMinus().mul(handle.oneMinus()));
          shadeAo.assign(0.88);
          if (hasPhotos) {
            If(is(kind, 1), () => {
              const table = select(two.or(hash(a.y, 33).greaterThan(0.72)), octal(DOOR_PICTURES.double), octal(DOOR_PICTURES.single));
              shine.assign(0);
              c.assign(picture(photos.doors, float(table.shiftRight(uint(bits(b.w, 5, 3).add(0.1)).mul(uint(3))).bitAnd(uint(7))), 4, 2));
            });
          }
        }).ElseIf(is(type, OPENING.solar), () => {
          const g = vec2(mod(q.x.add(hw), 1.05), mod(q.y.add(hh), 1.74)).toVar();
          const rim = min(min(g.x, float(1.05).sub(g.x)), min(g.y, float(1.74).sub(g.y))).toVar();
          const cell = vec2(mod(g.x, 0.17), mod(g.y, 0.17));
          const grid = line(min(cell.x, cell.y), float(0.003)).mul(smoothstep(0.03, 0.01, foot.x));
          c.assign(mix(vec3(0.02, 0.026, 0.05), vec3(0.09, 0.1, 0.12), grid.mul(0.6)));
          c.assign(mix(c, select(r1.lessThan(0.55), vec3(0.03), vec3(0.45)), line(rim, float(0.022))));
          rough.assign(0.14);
          shine.assign(0.35);
        }).Else(() => {
          // --- windows of all kinds
          const strip = is(type, OPENING.strip).or(is(type, OPENING.glass)).toVar();
          const shop = is(type, OPENING.shop).toVar();
          const hollow = is(type, OPENING.skylight).toVar();
          const bar = select(shop, 0.035, select(strip, 0.03, select(hollow, 0.075, 0.052))).toVar();
          const count = select(is(type, OPENING.glass), max(floor(hw.mul(2).div(0.62)), 1), bits(variant, 0, 2).add(1)).toVar();
          const width = hw.mul(2).div(count).toVar();
          const k = clamp(floor(q.x.add(hw).div(width)), 0, count.sub(1)).toVar();
          const x = q.x.add(hw).sub(k.add(0.5).mul(width)).toVar();
          // the light above the sashes
          const light0 = hh.sub(hh.mul(0.56)).toVar();
          const withTop = bits(variant, 2, 1).toVar();
          const isTop = withTop.mul(step(light0, q.y)).toVar();
          const lo = mix(hh.negate(), light0, isTop).toVar();
          const hi = mix(mix(hh, light0, withTop), hh, isTop).toVar();
          const d = min(width.mul(0.5).sub(abs(x)), min(q.y.sub(lo), hi.sub(q.y))).toVar();
          const outer = min(hw.sub(abs(q.x)), min(hh.sub(q.y), q.y.add(hh))).toVar();
          const solid = max(line(d, bar), line(outer, bar.add(0.025))).toVar();
          const cross0 = bits(variant, 3, 2).mul(isTop.oneMinus()).toVar();
          const tall = hi.sub(lo).toVar();
          const every = tall.div(cross0.add(1)).toVar();
          const horizontal = abs(mod(q.y.sub(lo).add(every.mul(0.5)), every).sub(every.mul(0.5)));
          const upright = select(width.greaterThan(0.62), abs(x), 1);
          const muntin = line(min(horizontal, upright), float(0.012)).mul(step(0.5, cross0)).mul(select(is(type, OPENING.church), 0.7, 1)).toVar();
          const bars = max(solid, muntin).toVar();
          c.assign(select(hollow, vec3(0.045, 0.047, 0.05), frame));
          rough.assign(0.42);
          // the edge of the frames catches the light, the glass next to them lies in their shade
          const bevel = smoothstep(0.012, 0, abs(d.sub(bar.mul(0.62)))).mul(smoothstep(0.012, 0.004, foot.x));
          c.mulAssign(bevel.mul(-0.22).add(1));
          shadeAo.assign(smoothstep(0, 0.09, outer).mul(0.25).add(0.75));
          glassy.assign(bars.oneMinus());
          pane.assign(vec2(k, isTop));
          if (hasPhotos) {
            // casements with bars: the old houses
            If(is(type, OPENING.window).and(isWall).and(is(count, 2)).and(withTop.add(cross0).greaterThan(0.5)), () => {
              const white = bits(b.w, 0, 3).lessThan(0.5).toVar();
              const framed = white.not().or(hash(seed, 21).lessThan(0.35)).toVar();
              const index = select(withTop.greaterThan(0.5), photos.windows_three, select(framed, photos.windows_framed, photos.windows_small));
              const shot = picture(index, floor(hash(a.y, 32).mul(3.99)), 2, 2).toVar();
              c.assign(repaint(shot, frame));
            });
          }

          // --- roller shutter
          const shutterOn = bits(variant, 5, 1).mul(select(is(type, OPENING.window).or(is(type, OPENING.french)), 1, 0));
          const closed = mix(select(r2.greaterThan(0.86), r3.mul(0.6), 0), select(r2.greaterThan(0.5), 1, r3.mul(0.2)), smoothstep(0.75, 1, env.night)).toVar();
          const curtainY = hh.sub(closed.mul(hh).mul(2)).toVar();
          const shut = shutterOn.mul(step(0.02, closed)).mul(smoothstep(sy.negate(), sy, q.y.sub(curtainY))).toVar();
          const slat = fract(q.y.div(0.052)).toVar();
          const slats = mix(0.93, slat.mul(0.4).add(0.72), smoothstep(0.03, 0.012, foot.y));
          c.assign(mix(c, mix(vec3(0.62, 0.6, 0.55), vec3(0.5, 0.5, 0.5), step(0.5, hash(seed, 9))).mul(slats), shut));
          glassy.mulAssign(shut.oneMinus());
        });

        If(glassy.greaterThan(0.01), () => {
          // --- the pane: a little out of true, each in its own way
          const wobble = kit.noiseAt(q.add(vec2(a.y, seed.mul(97))), 2).toVar();
          const wave = select(is(type, OPENING.shop), 0.003, mix(0.004, 0.02, bits(variant, 3, 2).mul(0.5)));
          const tiltX = hash(a.y.add(pane.x.mul(7)), 4).sub(0.5).mul(0.022).add(wobble.r.sub(0.5).mul(wave));
          const tiltY = hash(a.y.add(pane.x.mul(7)), 5).sub(0.5).mul(0.016).add(wobble.g.sub(0.5).mul(wave));
          const np = normalize(N.add(T.mul(tiltX)).add(B.mul(tiltY))).toVar();
          const shop = is(type, OPENING.shop).toVar();
          const isRoof = isWall.not();

          // --- the room behind it, a box as wide as the bay
          const from = vec3(q.x.add(lx.sub(o.x)), q.y, 0).toVar();
          const floorY = b.y.mul(UNIT.sill).add(hh).negate();
          const roomDeep = mix(3.2, 5.2, r2).toVar();
          const tx = f0.x.mul(0.5).mul(dir.x).sub(from.x).div(select(abs(ray.x).lessThan(1e-3), 1e-3, ray.x)).abs();
          const ty = select(dir.y.greaterThan(0), min(floorY.add(storey), 40), floorY).sub(from.y).div(select(abs(ray.y).lessThan(1e-3), 1e-3, ray.y)).abs();
          const far = min(min(tx, ty), roomDeep).toVar();
          const hit = vec3(from.xy.add(ray.mul(far)), far).toVar();
          const onFloor = ty.lessThan(tx).and(ty.lessThan(roomDeep)).and(dir.y.lessThan(0)).toVar();
          const onCeiling = ty.lessThan(tx).and(ty.lessThan(roomDeep)).and(dir.y.greaterThan(0)).toVar();
          const paint = rooms.element(int(hash(a.y, 6).mul(7.99))).toVar();
          const room = select(onFloor, vec3(0.2, 0.13, 0.08), select(onCeiling, vec3(0.7), paint)).toVar();
          // furniture against the back wall, a picture above it
          const back = far.greaterThan(roomDeep.sub(0.01)).toVar();
          const hx = hit.x.sub(r3.sub(0.5).mul(1.2)).toVar();
          const hy = hit.y.sub(floorY).toVar();
          const cupboard = step(abs(hx), mix(0.4, 0.9, r1)).mul(step(hy, mix(0.8, 2, step(0.6, r3))));
          const picture = step(abs(hx.add(0.2)), 0.35).mul(step(abs(hy.sub(1.6)), 0.25));
          room.mulAssign(mix(1, 0.4, max(cupboard, picture.mul(step(r3, 0.6))).mul(select(back, 1, 0))));
          // shelves with goods
          const shelf = vec2(floor(hit.x.div(0.24)), floor(hy.div(0.42))).toVar();
          const goods = vec3(hash(shelf.x.add(shelf.y.mul(17)), 1), hash(shelf.x.add(shelf.y.mul(17)), 2), hash(shelf.x.add(shelf.y.mul(17)), 3)).mul(0.45).add(0.18).toVar();
          goods.assign(mix(vec3(goods.g), goods, 0.45).mul(step(0.08, fract(hy.div(0.42)))).mul(select(hash(shelf.x.add(shelf.y.mul(17)), 7).lessThan(0.25), 0.35, 1)));
          room.assign(select(shop.and(hy.lessThan(2.1)).and(onFloor.not()), goods, room));

          // --- curtains
          const hang = bits(variant, 6, 2).toVar();
          const fold = sin(q.x.mul(46).add(wobble.r.mul(9))).mul(0.5).add(0.5).mul(smoothstep(0.03, 0.008, foot.x)).toVar();
          const net = select(is(hang, 1), 0.86, select(is(hang, 2), smoothstep(hw.mul(0.56), hw.mul(0.6), abs(q.x).add(fold.mul(0.03))).mul(0.96), select(is(hang, 3), step(hh.sub(hh.mul(2).mul(r3.mul(0.45).add(0.18))), q.y).mul(0.94), 0))).toVar();
          const cloth = mix(select(is(hang, 2), mix(vec3(0.5, 0.42, 0.32), rooms.element(int(r1.mul(7.99))), 0.6), vec3(0.62, 0.62, 0.6)), vec3(0.35), fold.mul(select(is(hang, 3), 0, 0.42))).toVar();
          // pots on the sill
          const pots = step(0.45, r2).mul(select(is(type, OPENING.window).and(isWall), 1, 0)).toVar();
          const at = vec2(abs(q.x.sub(r3.sub(0.5).mul(hw))).sub(hw.mul(0.32)), q.y.add(hh).sub(0.06)).toVar();
          const plant = max(step(abs(at.x), at.y.mul(0.12).add(0.05)).mul(step(at.y, 0.11)).mul(step(0, at.y)), step(length(at.sub(vec2(0, 0.25)).mul(vec2(1.25, 1))), r1.mul(0.08).add(0.08).add(wobble.b.sub(0.5).mul(0.12)))).mul(pots).mul(smoothstep(0.05, 0.02, foot.x)).toVar();

          // --- by day the room is dark, the cloth takes the daylight
          const depthFade = exp(hit.z.mul(-0.55)).mul(select(shop, 0.75, 0.1)).add(0.012);
          const inside = mix(mix(room.mul(depthFade), cloth.mul(0.42), net), mix(vec3(0.02, 0.045, 0.012), vec3(0.2, 0.08, 0.04), step(at.y, 0.11)), plant).toVar();
          inside.assign(select(isRoof, mix(vec3(0.03, 0.035, 0.04), vec3(0.4), step(1.5, hang).mul(0.8)), inside));
          inside.assign(select(is(type, OPENING.glass), vec3(0.16, 0.19, 0.16), inside));
          inside.assign(mix(inside, behind.rgb, behind.a));
          // reflectance of double glazing, and how to split it between the diffuse and the mirror term
          const spec = mix(0.12, 0.05, behind.a).toVar(); // photos have some of the mirror image in them
          const dull = inside.g;
          const share = dull.div(dull.add(spec)).toVar();
          const base = inside.div(max(share, 0.02)).toVar();
          c.assign(mix(c, mix(base, vec3(spec), share.oneMinus()), glassy));
          shine.assign(mix(shine, share.oneMinus(), glassy));
          rough.assign(mix(rough, 0.055, glassy));
          n.assign(normalize(mix(n, np, glassy)));
          // the houses across the street stand in the way of the sky
          const mirror = reflect(V.negate(), np).toVar();
          const around = atan(mirror.x, mirror.z).mul(5.5).add(seed.mul(31)).toVar();
          const house = floor(around).toVar();
          const gable = abs(fract(around).sub(0.5)).toVar();
          const skyline = hash(house, 3).mul(0.2).add(0.14).add(gable.oneMinus().sub(0.5).mul(step(0.4, hash(house, 4))).mul(0.32)).sub(step(0.44, gable).mul(0.2)).sub(uv.y.mul(0.016)).toVar();
          const blocked = smoothstep(0.012, -0.012, mirror.y.sub(skyline)).mul(select(isRoof, 0, 1)).mul(glassy).toVar();
          shadeAo.assign(mix(mix(shadeAo, 1, glassy), 0.45, blocked));
          const fresnel = pow(saturate(dot(V, np)).oneMinus(), 5).mul(0.88).add(0.12);
          const wallTone = mix(vec3(0.44, 0.42, 0.38), vec3(0.24, 0.15, 0.11), step(0.6, hash(house, 5)));
          // under the eaves one or two rows of windows, above them the roof; some of the houses are trees
          const under = hash(house, 3).mul(0.09).add(0.1).sub(uv.y.mul(0.016)).sub(mirror.y).div(0.085).toVar();
          const row = fract(under);
          const holes = step(0.62, fract(around.mul(4))).mul(step(0.28, row)).mul(step(row, 0.8)).mul(step(under, hash(house, 7).mul(1.6).add(0.6))).mul(0.7);
          const opposite = mix(mix(vec3(0.16, 0.085, 0.06), vec3(0.07, 0.065, 0.06), step(0.5, hash(house, 8))), wallTone.mul(holes.oneMinus()), smoothstep(-0.06, 0.06, under)).toVar();
          opposite.assign(select(hash(house, 6).greaterThan(0.6), vec3(0.055, 0.075, 0.03).mul(sin(around.mul(31)).mul(sin(mirror.y.mul(97))).mul(0.35).add(0.9)), opposite));
          light.addAssign(env.skyIrradiance.mul(0.4).add(env.lightColor.mul(0.16)).mul(opposite).div(Math.PI).mul(fresnel).mul(blocked));

          // --- the lamps of the evening: one household after the other, bed at ten to one, some up early
          If(env.night.greaterThan(0.02), () => {
            const bed = seed.mul(110).add(r2.mul(90)).add(1290);
            const early = seed.mul(100).add(330);
            const evenings = step(evening, bed).mul(step(960, evening)).mul(step(r1, 0.46));
            const mornings = step(early, env.localMinutes).mul(step(env.localMinutes, 720)).mul(step(r1, 0.3));
            const owl = step(0.975, r1);
            const home = max(max(evenings, mornings), owl).mul(step(r3.mul(0.7).add(0.05), env.night)).mul(select(isRoof, step(r2, 0.4), 1)).toVar();
            const open = step(evening, seed.mul(120).add(1290)).mul(step(420, evening)).mul(smoothstep(0.05, 0.4, env.night)).toVar();
            const on = select(shop, open, home).toVar();
            If(on.greaterThan(0), () => {
              const bulb = bulbs.element(int(r2.mul(3.99))).toVar();
              const level = select(shop, 0.03, pow(hash(a.y, 11), 2.5).mul(0.034).add(0.005)).toVar();
              const lamp = vec3(0, floorY.add(select(shop, 2.8, 1.9)), roomDeep.mul(0.45));
              const reachOf = hit.sub(lamp);
              const fall = float(1.9).div(dot(reachOf, reachOf).mul(0.75).add(0.9)).toVar();
              const bright = mix(room.mul(fall), cloth.mul(mix(1.15, 0.75, fold)).mul(smoothstep(-1.3, 0.8, q.y).mul(0.4).add(0.6)), net).toVar();
              bright.assign(mix(bright, vec3(0.012), plant));
              // a television instead of a lamp
              const tv = step(0.9, hash(a.y, 8)).mul(select(shop, 0, 1)).toVar();
              const flicker = sin(env.time.mul(2.3).add(a.y)).mul(sin(env.time.mul(5.1).add(a.y.mul(3)))).mul(0.3).add(0.6);
              light.addAssign(bright.mul(mix(bulb, vec3(0.36, 0.55, 1).mul(flicker).mul(0.4), tv)).mul(level).mul(on).mul(env.exposure).mul(glassy).mul(1.6));
            });
          });
        });

        color.assign(mix(color, c, cover));
        roughness.assign(mix(roughness, rough, cover));
        metal.assign(shine.mul(cover));
        normal.assign(normalize(mix(normal, n, cover)));
        ao.assign(mix(ao, shadeAo, cover));
        glow.assign(light.mul(cover));
        direct.assign(mix(own, lit, cover));
        keepSnow.assign(select(isWall, 1, mix(1, 0.15, cover)));
      });

      if (survey) {
        // Keep the 3D reveals and interior lighting at street level and after dark.
        // At aerial distances the actual openings, tiles and paint replace the generic grid.
        const weight = projected.w.mul(smoothstep(3, 14, distance)).mul(smoothstep(390, 240, distance)).mul(env.night.oneMinus()).toVar();
        const footprint = max(length(dFdx(projected.xy)), length(dFdy(projected.xy))).mul(survey.texture.image.width).toVar();
        If(weight.greaterThan(0.001), () => {
          // The original five-texel gutter halves at 512 px.
          const lod = clamp(log2(max(footprint, 1)), 0, 1);
          const sample = texture(survey.texture, projected.xy).depth(int(projected.z.add(0.5))).level(lod).toVar();
          const blend = weight.mul(sample.a).mul(0.96).toVar();
          color.assign(mix(color, sample.rgb.mul(clamp(s.ratio, 0.6, 1.5).mul(0.18).add(0.82)), blend));
          normal.assign(normalize(mix(normal, N, blend.mul(0.85))));
          roughness.assign(mix(roughness, s.roughness, blend));
          ao.assign(mix(ao, s.ao, blend));
          direct.assign(mix(direct, own, blend));
          metal.mulAssign(blend.oneMinus());
          glow.mulAssign(blend.oneMinus());
        });
      }
      const flatRoof = smoothstep(0.96, 0.99, N.y);
      const out = kit.weather({ color, normal, roughness, ao }, { p: world.xz.add(env.anchorXZ), height, porosity: float(0.45), puddles: flatRoof.mul(0.6), keepSnow, distance });
      return mat4(vec4(out.color, out.roughness), vec4(out.normal, out.ao), vec4(glow, metal), vec4(direct, 0, 0, 0));
    })().toVar();

    material.colorNode = shade.element(0).xyz;
    material.roughnessNode = shade.element(0).w;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
    material.aoNode = shade.element(1).w.mul(ctx.enclosure.at());
    material.emissiveNode = shade.element(2).xyz;
    material.metalnessNode = shade.element(2).w;
    material.receivedShadowNode = (shadow) => shadow.mul(shade.element(3).x);
    // the eaves are single sheets in the shell: their sunny side casts the shadow
    material.shadowSide = THREE.FrontSide;
    return material;
  }

  /** @param {{ value: number }} range distance (m) at which the details of the level end */
  function detail(range) {
    const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    material.name = 'house details';
    const vUv = varying(attribute('coord', 'vec2'), 'vDetailUv');
    const vNormal = varying(attribute('normal', 'vec3'), 'vDetailNormal');
    const vTint = varying(attribute('tint', 'vec4'), 'vDetailTint').setInterpolation('flat');
    const away = length(cameraPosition.sub(positionWorld));
    const letters = texture(signs, vUv).r.toVar();
    const isText = abs(vTint.w.mul(255).sub(FINISH.text)).lessThan(0.5);
    const coverage = smoothstep(range.mul(0.74), range, away).oneMinus().mul(fade);
    material.maskNode = kit.dither(6).lessThan(coverage.mul(select(isText, smoothstep(0.3, 0.6, letters), 1)));
    const shade = Fn(() => {
      const world = positionWorld;
      const uv = vUv.toVar();
      const N = normalize(vNormal).toVar();
      const dx = dFdx(uv).toVar();
      const dy = dFdy(uv).toVar();
      const code = floor(vTint.w.mul(255).add(0.5)).toVar();
      const color = toLinear(vTint.rgb).toVar();
      const normal = N.toVar();
      const roughness = float(0.6).toVar();
      const metal = float(0).toVar();
      const ao = float(1).toVar();
      const height = float(0.5).toVar();
      const glow = vec3(0).toVar();
      If(code.lessThan(31.5), () => {
        const layer = int(code).toVar();
        // the sods of a ridge start again with their coordinates one after the other: reed and turf take theirs from the place instead
        const reed = is(smooth.element(layer), 3).toVar();
        const g = world.xz.add(env.anchorXZ).toVar();
        const q = select(reed, vec2(g.x.add(g.y), world.y.mul(1.5).add(g.x.sub(g.y).mul(0.6))), vec2(uv.x, uv.y.negate())).toVar();
        const gx = dFdx(world).toVar();
        const gy = dFdy(world).toVar();
        const slope = (d, own) => select(reed, vec2(d.x.add(d.z), d.y.mul(1.5).add(d.x.sub(d.z).mul(0.6))), vec2(own.x, own.y.negate()));
        const s = kit.sampleScan(scans, layer, q, { regular: patterned.element(layer), random: kit.dither(3), dx: slope(gx, dx), dy: slope(gy, dy) });
        const T = select(abs(N.y).greaterThan(0.995), vec3(1, 0, 0), normalize(vec3(N.z, 0, N.x.negate().add(1e-5)))).toVar();
        normal.assign(normalize(T.mul(s.normal.x).add(cross(N, T).mul(s.normal.y)).add(N.mul(s.normal.z))));
        color.mulAssign(clamp(s.ratio, 0.2, 2.6));
        If(reed, () => {
          const tuft = kit.noiseAt(q, 2).toVar();
          const patch = kit.noiseAt(q, 8).toVar();
          color.mulAssign(smoothstep(0.25, 0.75, tuft.b.mul(0.6).add(patch.b.mul(0.4))).mul(0.95).add(0.45));
          color.assign(mix(color, color.mul(vec3(0.72, 0.95, 0.6)), smoothstep(0.45, 0.65, patch.r)));
          normal.assign(normalize(normal.add(vec3(tuft.r.sub(0.5), tuft.g.sub(0.5), patch.g.sub(0.5)).mul(0.9))));
        });
        roughness.assign(s.roughness);
        ao.assign(s.ao);
        height.assign(s.height);
      }).Else(() => {
        const grime = kit.noiseAt(uv.add(world.xz), 4).toVar();
        color.mulAssign(grime.b.mul(0.18).add(0.89));
        roughness.assign(select(is(code, FINISH.metal), 0.42, select(is(code, FINISH.gloss).or(is(code, FINISH.sign)), 0.38, select(is(code, FINISH.glass), 0.08, 0.85))).add(grime.r.sub(0.5).mul(0.12)));
        metal.assign(select(is(code, FINISH.metal), 0.65, select(is(code, FINISH.glass), 0.25, 0)));
        const late = step(evening, 1380);
        // Shop names precede the cottage names, sometimes sharing a column.
        const entry = floor(vUv.x.mul(signColumns(ctx.areaId))).mul(SIGN_ROWS).add(floor(vUv.y.mul(SIGN_ROWS)));
        const shopText = isText.and(entry.lessThan((SIGNS[ctx.areaId] ?? SIGNS.luebbecke).length));
        glow.assign(color.mul(select(is(code, FINISH.lamp), 0.2, select(shopText, late.mul(0.02).add(0.001), select(is(code, FINISH.sign), late.mul(0.003), 0)))).mul(env.night).mul(env.exposure));
      });
      // undersides see only the ground; beside a house that is rather paving than the meadow of the environment map
      const down = smoothstep(0.1, -0.6, N.y).toVar();
      ao.mulAssign(down.mul(-0.35).add(1));
      color.mulAssign(mix(vec3(1), vec3(1, 0.8, 1.02), down));
      const out = kit.weather({ color, normal, roughness, ao }, { p: world.xz.add(env.anchorXZ), height, porosity: float(0.4), distance: float(10) });
      return mat4(vec4(out.color, out.roughness), vec4(out.normal, out.ao), vec4(glow, metal), vec4(0));
    })().toVar();
    material.colorNode = shade.element(0).xyz;
    material.roughnessNode = shade.element(0).w;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
    material.aoNode = shade.element(1).w.mul(ctx.enclosure.at());
    material.emissiveNode = shade.element(2).xyz;
    material.metalnessNode = shade.element(2).w;
    return material;
  }

  const ranges = { middle: uniform(450), near: uniform(110) };
  return {
    ranges,
    shell: shell(),
    mirror: () => shell(true),
    middle: detail(ranges.middle),
    near: detail(ranges.near),
    dispose() {
      signs.dispose();
      for (const material of [this.shell, this.middle, this.near, this.shadow]) material.dispose();
    },
    shadow: Object.assign(new THREE.MeshBasicNodeMaterial(), {
      name: 'house detail shadows', shadowSide: THREE.DoubleSide,
      // Lettering is painted on the wall. Its transparent carrier must
      // not cast a rectangular shadow over the name.
      maskShadowNode: abs(attribute('tint', 'vec4').w.mul(255).sub(FINISH.text)).greaterThan(0.5),
    }),
  };
}
