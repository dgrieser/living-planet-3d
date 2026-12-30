/**
 * The ground: the aerial photo gives the pattern of the land, the land-cover map its season's colour, the scanned materials
 * what it is made of at your feet. One instanced material over the terrain's tiles.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, attribute, cameraPosition, cameraViewMatrix, clamp, cos, dFdx, dFdy, dot, float, floor, fract, fwidth, int, ivec2, length, luminance, mat4, max, mix, normalize,
  positionWorld, pow, select, sin, smoothstep, specularColor, specularColorBlended, specularF90, step, texture, uniform, uniformArray, varying, vec2, vec3, vec4, renderGroup,
} from 'three/tsl';
import classInfo from '../shared/classes.json';
import { landColor } from '../model/landColors.js';
import { DATA_URL } from '../data/sources.js';
import { FROM_ABOVE } from './cover/table.js';
import { CANOPY_BLEND } from './lod.js';
import { createGlobe } from './globe.js';
import { SATELLITE_ROWS, createSatelliteMatch } from './satellite.js';

const IDS = 64;
const TAU = Math.PI * 2;
const VARIANTS = 16;

/** Ground reflects as its surface allows: `shine` 0 … 1 scales what a smooth one of its roughness would reflect. */
class GroundMaterial extends THREE.MeshStandardNodeMaterial {
  static get type() { return 'GroundMaterial'; }
  setupSpecular() {
    super.setupSpecular();
    if (!this.shineNode) return;
    specularColor.mulAssign(this.shineNode);
    specularColorBlended.mulAssign(this.shineNode);
    specularF90.assign(this.shineNode);
  }
}

/**
 * Per class: photo = how much of the photo's own hue stays (0: only its light and dark), porosity (darkens when wet), puddles,
 * snow (1 stays, less where traffic clears it), regular = laying pattern, relief = strength of the scanned normal.
 */
const LOOK = {
  default: { photo: 0.5, porosity: 0.6, puddles: 0.3, snow: 1, regular: 0, relief: 1 },
  asphalt: { photo: 0.25, porosity: 0.55, puddles: 1, snow: 0.35, regular: 0, relief: 0.8 },
  asphalt_worn: { photo: 0.35, porosity: 0.6, puddles: 1, snow: 0.6, regular: 0, relief: 0.9 },
  paving_slabs: { photo: 0.35, porosity: 0.6, puddles: 0.8, snow: 0.5, regular: 1, relief: 1 },
  cobblestone: { photo: 0.3, porosity: 0.45, puddles: 0.8, snow: 0.55, regular: 1, relief: 1 },
  concrete: { photo: 0.4, porosity: 0.65, puddles: 0.8, snow: 0.7, regular: 0, relief: 0.8 },
  gravel: { photo: 0.5, porosity: 0.6, puddles: 0.9, snow: 0.8, regular: 0, relief: 1 },
  dirt: { photo: 0.5, porosity: 0.9, puddles: 1, snow: 0.8, regular: 0, relief: 1 },
  ballast: { photo: 0.4, porosity: 0.6, puddles: 0, snow: 0.7, regular: 0, relief: 1 },
  lawn: { photo: 0.45, porosity: 0.35, puddles: 0, snow: 1, regular: 0, relief: 0.8 },
  meadow: { photo: 0.55, porosity: 0.35, puddles: 0, snow: 1, regular: 0, relief: 1 },
  soil: { photo: 0.1, porosity: 0.9, puddles: 0.5, snow: 1, regular: 0, relief: 1 },
  ploughed: { photo: 0.3, porosity: 0.9, puddles: 0.4, snow: 1, regular: 0, relief: 1 },
  leaf_litter: { photo: 0, porosity: 0.6, puddles: 0.2, snow: 0.8, regular: 0, relief: 1 },
  needles: { photo: 0, porosity: 0.6, puddles: 0.1, snow: 0.6, regular: 0, relief: 1 },
  heath: { photo: 0.35, porosity: 0.4, puddles: 0.1, snow: 1, regular: 0, relief: 1 },
  sand_dry: { photo: 0.6, porosity: 0.8, puddles: 0, snow: 0.9, regular: 0, relief: 1 },
  sand_wet: { photo: 0.6, porosity: 0.3, puddles: 0.6, snow: 0.3, regular: 0, relief: 1 },
  mud: { photo: 0.6, porosity: 0.3, puddles: 0.7, snow: 0.3, regular: 0, relief: 1 },
  rock: { photo: 0.6, porosity: 0.5, puddles: 0.2, snow: 0.9, regular: 0, relief: 1 },
};
const FOREST = new Set([30, 31, 32]);
/** Plants in tufts, seen beyond the single ones: how strongly light and shade change from tuft to gap, and how much of the bare ground shows between them near by. */
const TUFTS = { 12: [0.45, 0], 33: [0.4, 0], 34: [0.5, 0], 40: [0.7, 0], 41: [1, 0.55], 42: [0.6, 0.1], 47: [0.4, 0], 48: [0.5, 0], 49: [0.6, 0] };
/** Share of the mirror-like reflection that is left: blades and grains of sand shade each other, only smooth ground shines at a flat angle. */
const SHINE = { asphalt: 0.7, asphalt_worn: 0.6, paving_slabs: 0.7, cobblestone: 0.8, concrete: 0.6, rock: 0.6, sand_wet: 1, mud: 1 };
/** Compass direction of the beach along which cars leave their tracks (rad). */
const BEACH = (-22 * Math.PI) / 180;

export async function create(ctx) {
  const { terrain, env, surfaces: kit, quality } = ctx;
  const scans = ctx.materials.get('ground');

  const globe = createGlobe(ctx);

  // --- tables by class --------------------------------------------------------------------------------------------
  const nameOf = (id) => classInfo.classes[id]?.ground ?? 'photo';
  const ids = Array.from({ length: IDS }, (_, i) => i);
  const looks = ids.map((id) => LOOK[nameOf(id)] ?? LOOK.default);
  // (every array is a uniform buffer of its own, and a shader may have twelve: hence the packing)
  /** x layer of the scan, y that of the plants from the air (−1 none), z shine, w wild plants that grow into each other */
  const layers = uniformArray(ids.map((id) => new THREE.Vector4(Math.max(0, scans?.index(nameOf(id) === 'photo' ? 'dirt' : nameOf(id)) ?? 0), scans?.index(FROM_ABOVE[id] ?? '') ?? -1, SHINE[nameOf(id)] ?? 0.12, id === 11 || TUFTS[id] ? 1 : 0)), 'vec4');
  const lookA = uniformArray(looks.map((l) => new THREE.Vector4(l.photo, l.porosity, l.puddles, l.snow)), 'vec4');
  // x laying pattern, y relief, z forest, w field with rows
  const lookB = uniformArray(ids.map((id, i) => new THREE.Vector4(looks[i].regular, looks[i].relief, FOREST.has(id) ? 1 : 0, id >= 20 && id < 30 && id !== 25 ? 1 : 0)), 'vec4');
  const tufts = uniformArray(ids.map((id) => new THREE.Vector2(...(TUFTS[id] ?? [0, 0]))), 'vec2');
  /** what the photo shows on average for a class (linear), measured by the pipeline; the season's colour is applied relative to it */
  const reference = ids.map((id) => new THREE.Vector3(...landColor(id, 105, 0.5, ctx.areaId).slice(0, 3)));
  const photoMean = uniformArray(reference, 'vec3');
  let seasonKey = '';
  fetch(`${DATA_URL}${ctx.areaId}/photo-means.json`).then((r) => (r.ok ? r.json() : null)).then((means) => {
    for (const [id, m] of Object.entries(means?.classes ?? {})) reference[id].set(...m);
    seasonKey = '';
  }).catch(() => {});

  const seasonData = new Float32Array((IDS + SATELLITE_ROWS) * VARIANTS * 4);
  const seasons = new THREE.DataTexture(seasonData, VARIANTS, IDS + SATELLITE_ROWS, THREE.RGBAFormat, THREE.FloatType);
  seasons.name = 'land colours';
  const satellite = createSatelliteMatch(ctx, seasons, IDS, () => { seasonKey = ''; });
  function refreshSeasons(day) {
    const key = `${Math.round(day * 2)}`;
    if (key === seasonKey) return;
    seasonKey = key;
    const c = [];
    for (let id = 0; id < IDS; id++) {
      for (let v = 0; v < VARIANTS; v++) seasonData.set(landColor(id, day, (v + 0.5) / VARIANTS, ctx.areaId, c), (id * VARIANTS + v) * 4);
    }
    satellite.refresh(day, reference);
    seasons.needsUpdate = true;
  }
  refreshSeasons(180);

  const treeRange = uniform(quality.treeDistance ?? 3000).setGroup(renderGroup);
  const grassRange = uniform(quality.grassDistance ?? 60).setGroup(renderGroup);

  /** fallen leaves: how many lie on the floor of the woods, how fresh their colours are */
  const litter = uniform(new THREE.Vector2(0, 0)).setGroup(renderGroup);
  /** Seasonal colour (rgb) and plant cover (a) of a class id and field id. */
  const seasonOf = (cls, field) => texture(seasons).load(ivec2(int(field.mul(7).add(5).mod(VARIANTS)), int(cls)));

  /** A lawn is no carpet: lush and thin places a hand to a metre wide, clover and moss between the grass. `lod` for the vertex stage. */
  const mottled = (cls, p, warp, color, amount, lod = null) => {
    const spot = kit.noiseAt(p.add(warp.rg.mul(0.4)), 4);
    const small = (lod === null ? spot : spot.level(lod)).toVar();
    const lush = smoothstep(0.28, 0.72, small.b.mul(0.6).add(warp.b.mul(0.4)));
    const grassy = select(cls.equal(10).or(cls.equal(11)), amount, float(0)).toVar();
    const clover = smoothstep(0.52, 0.66, small.r.mul(0.55).add(warp.g.mul(0.45))).mul(grassy);
    return mix(color.mul(mix(vec3(1), mix(vec3(1.26, 1.1, 0.94), vec3(0.68, 0.84, 0.76), lush), grassy.mul(0.85))), vec3(0.036, 0.078, 0.022).mul(small.b.add(0.5)), clover.mul(0.5));
  };

  /** The colour of the land under a plant, from its class and field id and the photo there: what `build` draws, without the detail. */
  const tint = (cls, field, photo, p) => {
    const season = seasonOf(cls, field).toVar();
    const mean = photoMean.element(int(cls)).toVar();
    const light = clamp(luminance(photo).div(max(luminance(mean), 0.01)), 0.25, 2.6);
    const color = mix(season.rgb.mul(pow(light, 0.6)), photo.mul(clamp(season.rgb.div(max(mean, 0.01)), 0.2, 4)), lookA.element(int(cls)).x);
    return mottled(int(cls), p, kit.noiseAt(p, 8).level(0).toVar(), color, float(1), 0);
  };

  function build(tile) {
    const material = new GroundMaterial({ metalness: 0 });
    material.name = 'ground';
    const vHeight = varying(tile.height, 'vGroundHeight');
    // Eco can reuse the vertex sample for normals and occlusion. This
    // keeps the fragment stage below the 16-texture limit on tablets.
    const surfaceMap = quality.id === 'eco' ? varying(tile.surfaceVertex, 'vGroundSurface') : tile.surface();
    // from the vertices: the fragments have used up their 16 textures
    const vOpen = varying(ctx.enclosure.at(tile.base.add(tile.up.mul(tile.height)), vec3(0, 1, 0)), 'vGroundOpen');
    // Beyond the range of the single trees the forest is a raised, rough canopy.
    const canopy = Fn(() => {
      const d = length(tile.base.sub(cameraPosition));
      const veg = tile.surfaceVertex.z.mul(63.75);
      // (while a tile waits for its own heights it may borrow those from around the area: their third byte is no vegetation)
      return veg.mul(smoothstep(treeRange.mul(CANOPY_BLEND), treeRange, d)).mul(tile.heroVertex).mul(tile.seaFloorVertex.oneMinus());
    })();
    material.positionNode = tile.base.add(tile.up.mul(tile.height.add(canopy.mul(0.85)).sub(tile.skirt.mul(tile.skirtDepth))));

    /** columns: colour and roughness, normal (drawing frame) and occlusion, own light */
    const shade = Fn(() => {
      const world = positionWorld;
      const p = world.xz.add(env.anchorXZ).toVar();
      const view = cameraPosition.sub(world).toVar();
      const distance = length(view).toVar();
      const dx = dFdx(p).toVar();
      const dy = dFdy(p).toVar();
      const surface = surfaceMap.toVar();
      const base = tile.orient(tile.unpackNormal(surface), world).toVar();
      const inArea = world.xz.add(env.anchor.xz).toVar();
      const photo = tile.photo(tile.uv, satellite.softer(inArea, distance).mul(tile.hero)).rgb.toVar();

      // The survey starts at z13. Blend in metres across both the fixed
      // border and the moving split, independent of the tile grid.
      const reach = terrain.surveyReach;
      const rim = satellite.rim(inArea, 820).mul(smoothstep(220, 1300, distance));
      const survey = smoothstep(reach, reach.mul(0.62), distance).mul(rim.oneMinus()).mul(tile.hero).toVar();
      const overlap = select(tile.hasRegion, survey.oneMinus(), float(0)).toVar();
      If(overlap.greaterThan(0.001), () => { photo.assign(mix(photo, tile.regionalPhoto(), overlap)); });
      const raw = photo.toVar();
      const color = photo.toVar();
      const normal = base.toVar();
      const roughness = float(0.92).toVar();
      const ao = surface.w.toVar();
      /** 1 on the floor of a wood */
      const woods = float(0).toVar();
      const height = float(0.5).toVar();
      /** direct light that the relief of the ground lets through */
      const own = float(1).toVar();
      const look = vec4(0.5, 0.6, 0.2, 1).toVar();
      const glow = vec3(0).toVar();
      const shore = float(0).toVar();
      const shine = float(0.2).toVar();

      const warp = kit.noiseAt(p, 8).toVar();
      const patches = kit.noiseAt(p, 128).toVar();
      const random = kit.dither(1).toVar();
      // The class map has 0.4 m pixels: a small warp and a per-pixel jitter turn its stairs into soft, natural edges.
      const jitter = warp.rg.sub(0.5).mul(0.9).add(vec2(random, kit.dither(2)).sub(0.5).mul(0.42));
      const cover = terrain.window.cover(world.xz.add(jitter)).toVar();
      // wild plants grow into each other where the map has a clean line between them
      If(layers.element(int(cover.x)).w.mul(cover.w).greaterThan(0.5), () => {
        const mingled = kit.noiseAt(p, 16).rg.sub(0.5).mul(7).add(patches.rg.sub(0.5).mul(9)).add(vec2(random, kit.dither(2)).sub(0.5).mul(1.6));
        const other = terrain.window.cover(world.xz.add(mingled)).toVar();
        If(layers.element(int(other.x)).w.mul(other.w).greaterThan(0.5), () => { cover.assign(other); });
      });
      // Keep the material transition inside the outer land-cover window,
      // including while a parent photo is all that has arrived.
      const coverShare = survey.mul(smoothstep(5400, 3400, length(view.xz))).mul(smoothstep(11, 13, tile.photoZoom)).toVar();
      const known = cover.w.mul(tile.hero).mul(step(0.001, coverShare)).toVar();
      // around the survey the satellite's colours are richer and darker than those of the aerial photos
      // (from high above the open sea is only a picture: calm and blue instead of the brownish squares of the compressed photo; not in the
      // polders of Holland, which lie as low)
      // (from space the corrected land would lie on the continent like a patch)
      const around = smoothstep(170000, 100000, length(inArea)).mul(smoothstep(450000, 90000, distance));
      const pictured = float(1).sub(env.seaShown).mul(around).mul(smoothstep(0.6, 0.1, vHeight)).mul(smoothstep(0.2, 0.09, luminance(photo))).mul(smoothstep(0.02, 0.006, photo.g.sub(max(photo.r, photo.b)))).toVar();
      photo.assign(mix(photo, vec3(0.013, 0.03, 0.043).add(photo.mul(0.12)), pictured.mul(0.85)));
      const tame = float(1).sub(known.mul(coverShare)).mul(tile.hero).mul(overlap.oneMinus()).mul(smoothstep(60000, 9000, distance)).mul(float(1).sub(pictured)).toVar();
      photo.assign(mix(photo, mix(vec3(luminance(photo)), photo, 0.62).mul(1.22).add(vec3(0.006, 0.005, 0.002)), tame));
      // the satellite's picture around the area: its colours are looked up among those of the area itself
      const pale = smoothstep(-0.006, 0.008, raw.b.sub(raw.r)).mul(smoothstep(0.12, 0.07, luminance(raw)));
      // Bright sand must not be classified as a town as the orthophoto gives way.
      const inland = ctx.areaId === 'fanoe' ? smoothstep(0.65, 2, vHeight) : float(1);
      const matched = max(max(float(1).sub(tile.hero), overlap), smoothstep(12, 13, tile.photoZoom).oneMinus()).mul(step(-0.5, tile.photoZoom)).mul(around).mul(satellite.ready).mul(inland).mul(float(1).sub(pale)).toVar();
      If(matched.greaterThan(0.003), () => { photo.assign(mix(photo, satellite.colorOf(raw, inArea, max(length(dx), length(dy))).mul(satellite.correction(inArea)), matched)); });
      color.assign(photo);
      // the tidal flats go on beyond the survey: the height tiles there know the sea floor (their third byte is its share), the satellite
      // only saw water over them. In the last metres of the survey the measured sand and mud already mix with them.
      const measured = ctx.areaId === 'fanoe' ? step(44.5, cover.x).mul(step(cover.x, 46.5).add(step(52.5, cover.x).mul(step(cover.x, 53.5)))).mul(known).mul(satellite.rim(inArea, 420)) : float(0);
      // When the wave mesh fades out, submerged banks should read as open water.
      const exposed = max(env.seaShown, smoothstep(-1, 0, vHeight));
      const flats = step(random.mul(0.98).add(0.01), max(smoothstep(0.35, 0.65, surface.z).mul(tile.seaFloor), measured).mul(smoothstep(60000, 25000, distance)).mul(step(vHeight, 3)).mul(exposed));
      If(flats.greaterThan(0.5), () => {
        const wide = kit.noiseAt(inArea.add(kit.noiseAt(inArea, 1700).rg.mul(500)), 5300).toVar();
        // the banks are of sand, sheltered and low places of mud
        const muddy = step(kit.dither(7), smoothstep(0.25, 0.65, wide.r.mul(0.7).add(wide.b.mul(0.3)).sub(vHeight.add(0.45).mul(0.35))));
        cover.assign(vec4(float(45).add(muddy), 0, 0.2, 0));
        photo.assign(photoMean.element(int(cover.x)).mul(mix(patches.r, wide.g, smoothstep(250, 1300, distance)).mul(0.5).add(0.75)));
        color.assign(photo);
        known.assign(1);
      });

      If(known.greaterThan(0.5), () => {
        const cls = int(cover.x).toVar();
        const a = lookA.element(cls).toVar();
        const b = lookB.element(cls).toVar();
        look.assign(a);
        const season = seasonOf(cover.x, cover.y).toVar();
        const mean = photoMean.element(cls).toVar();
        // forests: what lies on the floor near the camera, the crowns beyond the single trees
        const crowns = b.z.mul(smoothstep(treeRange.mul(CANOPY_BLEND), treeRange, distance)).toVar();
        const floorOnly = b.z.mul(float(1).sub(crowns)).toVar();
        woods.assign(floorOnly);
        const light = clamp(luminance(photo).div(max(luminance(mean), 0.01)), 0.25, 2.6).toVar();
        // sunlit paving is overexposed in the photo: it takes only a little of its light and dark
        const paved = step(cover.x, 9.5).add(step(59.5, cover.x).mul(step(cover.x, 60.5)));
        const calm = select(paved.greaterThan(0.5), clamp(pow(light, 0.4), 0.7, 1.2), light).toVar();
        const lively = photo.mul(calm.div(light)).mul(clamp(season.rgb.div(max(mean, 0.01)), 0.2, 4));
        const pure = season.rgb.mul(pow(calm, 0.75));
        color.assign(mix(pure, lively, a.x));

        // rows of the fields: tramlines every 24 m, drills and furrows along the field
        const angle = cover.z.mul(Math.PI);
        const along = kit.heading(angle).toVar();
        const across = vec2(along.y.negate(), along.x).toVar();
        const q = select(b.w.greaterThan(0.5), vec2(dot(p, across), dot(p, along).negate()), p).toVar();
        // the scan from the air has the size of whole plants: its share grows with the distance, and as you look down from above
        const down = view.y.div(distance).toVar();
        const scan = layers.element(cls).toVar();
        const aloft = scan.y;
        const over = step(-0.5, aloft).mul(max(smoothstep(grassRange.mul(0.4), grassRange.mul(0.95), distance), smoothstep(0.07, 0.2, down).mul(smoothstep(3, 7, view.y)))).toVar();
        const layer = select(kit.dither(5).lessThan(over), aloft, scan.x).toVar();
        shine.assign(scan.z);
        const s = kit.sampleScan(scans, layer, q, {
          regular: b.x, random: kit.dither(3), dx: select(b.w.greaterThan(0.5), vec2(dot(dx, across), dot(dx, along).negate()), dx), dy: select(b.w.greaterThan(0.5), vec2(dot(dy, across), dot(dy, along).negate()), dy),
        });
        height.assign(s.height);
        const sun = env.lightDir.xz;
        own.assign(kit.selfShade(s, select(b.w.greaterThan(0.5), vec2(dot(sun, across), dot(sun, along).negate()), sun), dot(env.lightDir, base)));
        // plants let a part of the light through
        own.assign(mix(own, own.mul(0.5).add(0.5), step(9.5, cover.x).mul(step(cover.x, 42.5).add(step(46.5, cover.x).mul(step(cover.x, 49.5))))));
        const litterColor = scans.mean.element(int(scan.x)).toVar();
        // (the scans are of fresh, red needles: those of last year have gone grey)
        const floorColor = mix(vec3(luminance(litterColor)).mul(vec3(1.12, 1, 0.74)), litterColor, 0.4).mul(patches.r.mul(0.5).add(0.72)).mul(0.86);
        color.assign(mix(color, floorColor, floorOnly));
        // moss and bare patches on the forest floor
        color.assign(mix(color, mix(vec3(0.035, 0.055, 0.014), vec3(0.062, 0.074, 0.026), patches.g), floorOnly.mul(smoothstep(0.4, 0.66, kit.noiseAt(p, 32).r.mul(0.7).add(warp.b.mul(0.3)))).mul(0.85)));

        // fallen leaves: single ones at your feet, from farther away their colour
        If(floorOnly.mul(litter.x).greaterThan(0.01).and(cls.equal(30).or(cls.equal(32))), () => {
          const amount = litter.x.mul(mix(float(0.55), float(1), step(cover.x, 30.5))).mul(smoothstep(0.1, 0.45, patches.g.mul(0.6).add(warp.b.mul(0.55)).add(litter.x.mul(0.25)))).toVar();
          const q = p.mul(11).add(warp.rg.mul(1.5)).toVar();
          const cell = floor(q).mod(1024).toVar();
          const h = fract(sin(dot(cell, vec2(12.9898, 78.233))).mul(43758.5453)).toVar();
          const turn = h.mul(39.7);
          const c = vec2(cos(turn), sin(turn)).toVar();
          const o = fract(q).sub(0.5).sub(vec2(fract(h.mul(71.7)), fract(h.mul(33.1))).sub(0.5).mul(0.35)).toVar();
          const leaf = smoothstep(0.42, 0.34, length(vec2(dot(o, c), dot(o, vec2(c.y.negate(), c.x)).mul(1.5)))).mul(step(fract(h.mul(13.7)), amount.mul(1.1))).toVar();
          const fresh = mix(vec3(0.17, 0.088, 0.04), vec3(0.42, 0.25, 0.05), pow(fract(h.mul(7.3)), 1.7));
          const old = mix(vec3(0.075, 0.046, 0.028), vec3(0.165, 0.098, 0.052), fract(h.mul(7.3)));
          const far = mix(vec3(0.096, 0.06, 0.036), vec3(0.22, 0.125, 0.045), litter.y);
          const single = float(1).sub(smoothstep(0.012, 0.05, max(length(dx), length(dy)))).toVar();
          color.assign(mix(color, mix(far, mix(old, fresh, litter.y), single), floorOnly.mul(mix(amount.mul(0.75), leaf, single))));
        });

        // between the plants of a field you see the soil
        const nearness = float(1).sub(smoothstep(grassRange.mul(0.45), grassRange.mul(0.95), distance));
        const soil = vec3(0.115, 0.08, 0.052).mul(patches.g.mul(0.5).add(0.75));
        color.assign(mix(color, soil, b.w.mul(max(nearness.mul(season.a).mul(0.7), float(1).sub(season.a).mul(0.0)))));
        const lane = dot(p, across).add(warp.r.sub(0.5).mul(0.3)).div(24).toVar();
        const offset = fract(lane).sub(0.5).mul(24).abs().sub(0.95).abs();
        const track = float(1).sub(smoothstep(0.16, max(0.3, fwidth(lane).mul(24)), offset)).mul(b.w).mul(season.a).mul(float(1).sub(smoothstep(0.02, 0.12, fwidth(lane))));
        color.assign(mix(color, soil.mul(0.85), track.mul(0.75)));

        // (plants of the season's colour: the scan gives light and dark and half of its hues)
        const detail = mix(vec3(1), mix(s.ratio, mix(vec3(luminance(s.ratio)), s.ratio, 0.6), over), mix(0.85, 1, a.x));
        color.mulAssign(clamp(detail, 0.15, 3));
        roughness.assign(s.roughness);
        ao.mulAssign(mix(1, s.ao, 0.85));

        If(cls.equal(1).or(cls.equal(2)), () => {
          color.assign(kit.tarmac({ color, ratio: s.ratio, p, footprint: max(length(dx), length(dy)), n2: kit.noiseAt(p, 2).toVar(), n8: warp, n64: kit.noiseAt(p, 64).toVar() }));
        });
        color.assign(mottled(cls, p, warp, color, float(1).sub(smoothstep(35, 160, distance))));
        // Sub-centimetre grain from the existing repeating noise. Fade it
        // before grazing angles or distance can turn it into shimmer.
        const micro = kit.noiseAt(p, 0.65).toVar();
        const fine = smoothstep(0.012, 0.002, max(length(dx), length(dy))).mul(b.y);
        color.mulAssign(micro.b.sub(0.5).mul(fine).mul(0.2).add(1));
        // blades and the gaps between them, where the scan is seen from too close to be sharp
        If(cls.equal(10).or(cls.equal(11)).or(cls.equal(13)).or(cls.equal(15)), () => {
          const pixel = max(length(dx), length(dy)).toVar();
          const slanted = vec2(p.x.add(p.y), p.x.sub(p.y));
          const blades = kit.noiseAt(slanted, 2).b.sub(0.5).mul(smoothstep(0.03, 0.005, pixel)).add(kit.noiseAt(p.yx, 1).b.sub(0.5).mul(smoothstep(0.03, 0.004, pixel)).mul(0.8));
          color.mulAssign(clamp(blades.mul(1.35).add(1), 0.35, 1.9));
        });

        // tufts: lit tops and dark gaps where the single plants are not drawn; at your feet the floor they stand on
        const tuft = tufts.element(cls).toVar();
        const swell = vec2(0).toVar();
        If(tuft.x.greaterThan(0.01), () => {
          const fine = kit.noiseAt(p.add(warp.rg.mul(0.8)), 16).toVar();
          const top = smoothstep(0.24, 0.72, fine.b.mul(0.65).add(warp.b.mul(0.35))).toVar();
          const single = float(1).sub(smoothstep(grassRange.mul(0.3), grassRange.mul(0.8), distance)).toVar();
          const strength = tuft.x.mul(float(1).sub(single.mul(0.6))).mul(mix(float(1), float(0.45), over)).toVar();
          const straw = mix(vec3(0.88, 1.03, 0.98), vec3(1.16, 1.0, 0.86), smoothstep(0.3, 0.7, patches.b.mul(0.5).add(fine.r.mul(0.5))));
          color.mulAssign(mix(vec3(1), straw.mul(mix(float(0.5), float(1.3), top)), strength));
          const sand = mix(vec3(0.42, 0.392, 0.325), vec3(0.24, 0.21, 0.155), smoothstep(0.3, 0.7, warp.b.mul(0.6).add(fine.r.mul(0.4)))).mul(clamp(detail, 0.6, 1.4));
          color.assign(mix(color, sand, tuft.y.mul(single).mul(over.oneMinus())));
          swell.assign(vec2(fine.r.sub(0.5), fine.g.sub(0.5)).mul(strength).mul(0.8));
        });

        // the sand of Fanø is paler and greyer than the aerial photo and the scan show it, most of all where it is dry
        const beach = ctx.areaId === 'fanoe' ? step(42.5, cover.x).mul(step(cover.x, 45.5)).toVar() : float(0);
        color.mulAssign(mix(vec3(1), mix(vec3(1.05, 1.22, 1.42), vec3(0.95, 1.02, 1.1), smoothstep(44.4, 44.6, cover.x)), beach));
        // the dry beach is trodden, and cars drive on it
        If(ctx.areaId === 'fanoe' ? beach.greaterThan(0.5).and(distance.lessThan(260)) : step(1, 0).greaterThan(0.5), () => {
          const dry = smoothstep(1.0, 1.5, vHeight).toVar();
          const near = float(1).sub(smoothstep(30, 90, distance));
          const steps = kit.noiseAt(p, 4).toVar();
          const trodden = smoothstep(0.35, 0.6, patches.g.mul(0.6).add(steps.r.mul(0.4))).mul(dry).mul(near).toVar();
          swell.addAssign(steps.rg.sub(0.5).add(kit.noiseAt(p, 2).gr.sub(0.5).mul(0.6)).mul(trodden).mul(0.55));
          color.mulAssign(mix(float(1), steps.b.mul(0.35).add(0.82), trodden));
          const along = kit.heading(float(BEACH)).toVar();
          // (without the finer octaves of the noise: a car draws long, calm curves)
          const bend = kit.noiseAt(inArea, 1700).level(5).toVar();
          const lane = dot(inArea, vec2(along.y.negate(), along.x)).add(bend.r.sub(0.5).mul(190)).add(kit.noiseAt(inArea, 700).level(5).g.sub(0.5).mul(60)).div(3.7).toVar();
          const id = floor(lane).toVar();
          const chance = fract(sin(id.mul(12.9898)).mul(43758.5453)).toVar();
          const used = step(0.74, chance.mul(0.75).add(kit.noiseAt(inArea.add(vec2(id.mul(37.7), id.mul(11.3))), 900).b.mul(0.5))).mul(step(43.5, cover.x)).toVar();
          const from = fract(lane).sub(0.5).add(chance.sub(0.5).mul(0.25)).mul(3.7).abs().sub(0.78).toVar();
          const thin = float(1).sub(smoothstep(0.03, 0.16, fwidth(lane)));
          const rut = float(1).sub(smoothstep(0.09, 0.16, from.abs())).mul(used).mul(thin).mul(smoothstep(0.75, 1.05, vHeight)).toVar();
          const tread = sin(dot(p, along).mul(TAU / 0.09)).mul(0.5).add(0.5).mul(float(1).sub(smoothstep(4, 14, distance)));
          color.mulAssign(mix(float(1), float(0.78).add(tread.mul(0.12)), rut));
          swell.addAssign(vec2(along.y.negate(), along.x).mul(from.sign()).mul(smoothstep(0.02, 0.12, from.abs())).mul(rut).mul(0.32));
        });
        swell.addAssign(micro.rg.sub(0.5).mul(fine).mul(0.1));
        shore.assign(step(43, cover.x).mul(step(cover.x, 53.5)).mul(step(cover.x, 47.5).add(step(52.5, cover.x))));
        const t = vec3(s.normal.xy, s.normal.z);
        const turned = select(b.w.greaterThan(0.5), vec2(dot(vec2(t.x, t.y), vec2(across.x, along.x)), dot(vec2(t.x, t.y), vec2(across.y, along.y)).negate()), t.xy);
        normal.assign(kit.layNormal(base, vec3(turned, t.z), b.y.mul(float(1).sub(crowns))));
        normal.assign(normalize(normal.add(vec3(swell.x, 0, swell.y))));

        // a pond or a ditch lies lower than the edge of its area on the map: the bank is damp earth with moss and grass, not shining mud
        const bank = step(49.5, cover.x).mul(step(cover.x, 52.5)).toVar();
        const turf = mix(vec3(0.085, 0.068, 0.045), vec3(0.062, 0.078, 0.03), smoothstep(0.3, 0.62, warp.g.mul(0.6).add(patches.r.mul(0.4)))).mul(clamp(detail, 0.5, 1.5));
        color.assign(mix(color, turf, bank.mul(0.8)));
        roughness.assign(mix(roughness, 0.95, bank));
        normal.assign(normalize(mix(normal, base, bank.mul(0.6))));

        // crowns from afar: bumps of single trees
        If(crowns.greaterThan(0.01), () => {
          const n = kit.noiseAt(p, 64).toVar();
          normal.assign(normalize(normal.add(vec3(n.r.sub(0.5), 0, n.g.sub(0.5)).mul(crowns).mul(1.5))));
          color.mulAssign(mix(1, n.b.mul(0.7).add(0.62), crowns));
        });
      }).Else(() => {
        // elsewhere the photo is all there is: some grain near the camera so that it does not look smeared
        const grain = kit.noiseAt(p, 4).b.sub(0.5).mul(float(1).sub(smoothstep(20, 300, distance)));
        color.mulAssign(grain.mul(0.7).add(1));
        normal.assign(normalize(base.add(vec3(warp.r.sub(0.5), 0, warp.g.sub(0.5)).mul(0.25).mul(float(1).sub(smoothstep(40, 500, distance))))));
        const footprint = max(length(dFdx(world)), length(dFdy(world))).toVar();
        // also while only a much coarser photo is there
        const coarse = smoothstep(2.5, 4, tile.zoom.sub(tile.photoZoom)).mul(smoothstep(60, 300, footprint));
        const wide = max(smoothstep(1500, 6000, footprint), coarse).mul(globe.ready).toVar();
        // open water on the photo: dark, bluish and at sea level
        const blue = smoothstep(0.0, 0.012, raw.b.sub(raw.r)).mul(smoothstep(0.09, 0.05, luminance(raw))).mul(smoothstep(3, 0.5, vHeight));
        const water = blue.toVar();
        If(globe.ready.greaterThan(0.5), () => {
          const uv = globe.coordinate(world).toVar();
          const m = globe.masks(uv, footprint).toVar();
          const marble = globe.day(uv, footprint).toVar();
          color.assign(mix(color, marble, wide));
          water.assign(mix(water, m.r, wide));
          if (ctx.areaId === 'fanoe') {
            // JPEG blocks and submarine relief mustn't break up the sun's reflection.
            // Trust the global water mask offshore, the depth chart closer to land.
            const ocean = smoothstep(0.78, 1, m.r).mul(smoothstep(1.2, 0.1, vHeight));
            const deep = tile.seaFloor.mul(smoothstep(-0.4, -3, vHeight));
            const offshore = max(ocean, deep).mul(around).mul(env.seaShown.oneMinus()).toVar();
            water.assign(mix(water, 1, offshore));
            color.assign(mix(color, vec3(0.013, 0.034, 0.055).add(color.mul(0.08)), offshore));
            normal.assign(normalize(mix(normal, tile.upAt(world), offshore)));
            ao.assign(mix(ao, 1, offshore));
          }
          color.assign(mix(color, vec3(0.62, 0.68, 0.74), m.g.mul(water).mul(smoothstep(100, 1500, footprint))));
          water.mulAssign(float(1).sub(m.g));
          glow.assign(vec3(1, 0.72, 0.4).mul(m.b.mul(m.b).mul(globe.nightAt(world)).mul(2.6)).mul(smoothstep(80, 900, footprint)));
        });
        color.assign(mix(color, color.mul(0.55).add(vec3(0.001, 0.005, 0.012)), water.mul(wide.mul(0.6).add(0.4))));
        roughness.assign(mix(roughness, 0.3, water));
        shine.assign(mix(shine, 1, water));
        look.assign(mix(look, vec4(0.5, 0, 0, 0), water));
      });

      // Material and aerial colour must fade together. Tidal flats have
      // their own treatment on both sides of the border.
      const materialShare = max(max(coverShare, flats), known.oneMinus()).toVar();
      color.assign(mix(photo, color, materialShare));
      roughness.assign(mix(0.92, roughness, materialShare));
      normal.assign(normalize(mix(base, normal, materialShare)));

      // shores: the photo shows the sea where the tide or the water control has laid the floor bare – sand and mud instead
      const top = max(photo.g, photo.b);
      // (outside the baked area the terrain has the sea as a plain at height 0; some of it stays wet at low tide)
      const plain = ctx.areaId === 'fanoe' ? max(tile.hero, tile.seaFloor).oneMinus().mul(step(vHeight.abs(), 0.03)).mul(smoothstep(70000, 40000, distance)) : float(0);
      const above = vHeight.sub(env.seaLevel).mul(mix(1, 0.25, plain)).toVar();
      const bare = max(max(survey, flats).mul(smoothstep(1.3, 0.5, vHeight)), plain).toVar();
      // water: at least as blue as red, but not green like plants; the land cover, where known, has the last word
      const notPlants = mix(float(1), step(42.5, cover.x).mul(step(cover.x, 53.5)).mul(step(cover.x, 46.5).add(step(49.5, cover.x))), step(0.5, known));
      const watery = bare.mul(smoothstep(-0.28, -0.04, photo.b.sub(photo.r).div(max(top, 0.01)))).mul(smoothstep(0.5, 0.3, photo.g.sub(photo.b).div(max(top, 0.01)))).max(smoothstep(-0.3, -0.9, vHeight).mul(max(tile.hero, smoothstep(70000, 40000, distance)))).mul(notPlants).max(plain).mul(env.seaShown).toVar();
      // seen from afar small patches would repeat like a wallpaper
      const afar = smoothstep(250, 1300, distance).toVar();
      const broad = mix(patches, kit.noiseAt(inArea.add(kit.noiseAt(inArea, 1700).rg.mul(500)), 5300), afar).toVar();
      const bed = mix(vec3(0.255, 0.222, 0.158), vec3(0.17, 0.153, 0.112), smoothstep(0.3, 0.9, broad.b.mul(0.55).add(mix(warp.b, broad.r, afar).mul(0.45)))).mul(mix(clamp(luminance(photo).mul(5).add(0.65), 0.75, 1.15), 0.85, plain));
      color.assign(mix(color, bed.mul(mix(1, height.add(0.5), 0.5)), watery));
      // the tide leaves the sand dark and shining, with a film of water in the hollows
      shore.assign(max(shore, watery));
      const damp = shore.mul(float(1).sub(smoothstep(0.15, 1.1, above.add(mix(warp.r, broad.b, afar).sub(0.5).mul(0.35))))).toVar();
      const film = shore.mul(float(1).sub(smoothstep(-0.02, 0.22, above.add(height.sub(0.5).mul(0.16)).add(broad.r.sub(0.5).mul(0.5))))).toVar();
      color.mulAssign(mix(1, 0.6, damp));
      roughness.assign(mix(roughness, 0.42, damp.mul(0.7)));
      roughness.assign(mix(roughness, 0.07, film));
      normal.assign(normalize(mix(normal, base, film.mul(0.85))));

      // no snow stays where the tide comes and goes
      const tidal = tile.hero.mul(step(44.5, cover.x)).mul(step(cover.x, 46.5).add(step(52.5, cover.x).mul(step(cover.x, 53.5)))).mul(known).mul(smoothstep(1.25, 0.85, vHeight)).toVar();
      const out = kit.weather({ color, normal, roughness, ao }, { p, height, porosity: look.y, puddles: look.z, keepSnow: look.w.mul(float(1).sub(max(tidal, flats))).mul(float(1).sub(smoothstep(60000, 200000, distance))), distance });
      // rain and the tide leave a skin of water that mirrors
      const mirror = max(max(shine, damp.mul(0.6)), max(film, smoothstep(0.75, 0.4, out.roughness)));
      return mat4(vec4(out.color, out.roughness), vec4(out.normal, out.ao), vec4(glow, mirror), vec4(mix(own, 1, film), woods, 0, 0));
    })().toVar();

    material.colorNode = shade.element(0).xyz;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
    material.roughnessNode = shade.element(0).w;
    // leaves let through what they take from the sky
    material.aoNode = shade.element(1).w.mul(mix(vOpen, 1.6, shade.element(3).y));
    material.emissiveNode = shade.element(2).xyz;
    material.shineNode = shade.element(2).w;
    material.receivedShadowNode = (shadow) => shadow.mul(shade.element(3).x);
    return material;
  }

  const mesh = terrain.addSurface({ name: 'ground', build });
  const casters = ctx.quality.cascades > 3 ? 32 : 16;
  const shadow = terrain.addSurface({
    name: 'ground shadow', segments: casters, shadowOnly: true,
    build(tile) {
      const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      // a little lower than the visible surface: the coarser mesh must not shade it
      const sink = attribute('tileD', 'vec4').w.mul(0.07 / casters).add(0.02);
      material.positionNode = tile.base.add(tile.up.mul(tile.height.sub(sink).sub(tile.skirt.mul(tile.skirtDepth))));
      return material;
    },
  });

  // Probe the walking surface first, then the path ahead and its sides.
  const nearby = [];
  let probeX = Infinity, probeZ = Infinity, revision = -1;
  function focus({ eye, lead, agl, dt }) {
    if (!scans.slots) return;
    if (!ctx.state.hero || agl > 45) {
      nearby.length = 0;
      revision = -1;
    } else if (revision !== terrain.revision || Math.hypot(eye.x - probeX, eye.z - probeZ) > 2) {
      probeX = eye.x;
      probeZ = eye.z;
      revision = terrain.revision;
      nearby.length = 0;
      const probe = (x, z) => {
        const cls = terrain.coverAt(eye.x + x, eye.z + z);
        if (cls < 0) return;
        const i = scans.index(nameOf(cls) === 'photo' ? 'dirt' : nameOf(cls));
        if (i >= 0 && !nearby.includes(i)) nearby.push(i);
      };
      probe(0, 0);
      probe(lead.x, lead.z);
      for (const d of [4, 12]) {
        probe(d, 0); probe(-d, 0); probe(0, d); probe(0, -d);
      }
    }
    scans.focus(nearby, dt);
  }

  return {
    mesh, shadow, seasonOf, tint, globe,
    get idle() { return globe.idle; },
    update(tick) {
      const { date } = tick;
      globe.update(tick);
      focus(tick);
      const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
      refreshSeasons(day);
      const ramp = (a, b) => Math.min(1, Math.max(0, (day - a) / (b - a)));
      const fallen = day > 200 ? ramp(272, 312) : 0.75 * (1 - ramp(60, 150));
      litter.value.set(fallen, day > 200 ? 1 - 0.8 * ramp(318, 360) : 0.2 * (1 - ramp(0, 60)));
    },
    dispose() {
      seasons.dispose();
      globe.dispose();
    },
  };
}
