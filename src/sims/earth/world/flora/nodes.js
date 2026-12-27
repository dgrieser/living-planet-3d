/** What all plant materials share: wind, the sprays and the wood of the grown models in the vertex stage, light in foliage. */
import * as THREE from 'three/webgpu';
import {
  abs, cameraViewMatrix, cos, cross, diffuseColor, dot, float, floor, fract, int, length, max, mix, normalize, pmremTexture, pow, property, saturate, select, sin, smoothstep,
  sqrt, vec2, vec3, vec4, output, positionView, positionViewDirection, materialEnvIntensity,
} from 'three/tsl';
import { CARD_TEXELS, PATCH_TEXELS } from './grow.js';

export const TAU = Math.PI * 2;

/** Unit vector from octahedral coordinates (grow.js packs them). */
export function unpackOct(e) {
  const y = float(1).sub(abs(e.x)).sub(abs(e.y)).toVar();
  const t = saturate(y.negate()).toVar();
  return normalize(vec3(e.x.add(select(e.x.greaterThanEqual(0), t.negate(), t)), y, e.y.add(select(e.y.greaterThanEqual(0), t.negate(), t))));
}

/** Turns a vector of the model by the instance's yaw; `turn` = (cos, sin). */
export const turned = (v, turn) => vec3(v.x.mul(turn.x).add(v.z.mul(turn.y)), v.y, v.z.mul(turn.x).sub(v.x.mul(turn.y)));

/**
 * Wind: the whole tree leans and swings, branches follow with their own rhythm, gusts travel over the land with the wind field.
 */
export function createWind(ctx) {
  const { env } = ctx;
  /** Strength of the gusts 0 … 1 at a place (area frame xz modulo 8192 m). */
  const gust = (xz) => {
    const p = xz.sub(env.windOffset).mul(TAU / 8192);
    const a = sin(p.x.mul(131).add(p.y.mul(57)));
    const b = sin(p.x.mul(-83).add(p.y.mul(176)).add(1.3));
    const c = sin(p.x.mul(310).add(p.y.mul(-229)).add(a.mul(1.7)));
    return saturate(a.mul(0.22).add(b.mul(0.2)).add(c.mul(0.13)).add(0.48));
  };
  /**
   * Displacement (m) of a point of a plant.
   * @param {object} o { p: position relative to the foot, rotated and scaled (m), height, foot: stable xz of the foot, phase 0 … 1 }
   */
  function sway({ p, height, foot, phase }) {
    const strength = saturate(length(env.wind).div(16)).toVar();
    const dir = env.wind.div(max(length(env.wind), 0.01)).toVar();
    const g = gust(foot).toVar();
    const h = saturate(p.y.div(height)).toVar();
    const t = env.time;
    const slow = sin(t.mul(float(5.2).div(sqrt(height).add(1))).add(phase.mul(TAU)));
    const lean = pow(h, 1.6).mul(height).mul(strength).mul(g.mul(0.055).add(0.006).add(slow.mul(g.add(0.25)).mul(0.012)));
    // branches: further out and up they move more
    const out = length(p.xz);
    const at = p.x.mul(0.55).add(p.z.mul(0.62)).add(p.y.mul(0.41)).add(phase.mul(37));
    const branch = strength.mul(g.add(0.3)).mul(out.mul(0.035)).mul(h.add(0.2));
    const along = sin(t.mul(2.3).add(at)).mul(branch).add(lean);
    return {
      offset: vec3(dir.x.mul(along).add(dir.y.mul(branch).mul(sin(t.mul(1.7).add(at.mul(1.3))))), sin(t.mul(2.9).add(at.mul(0.8))).mul(branch).mul(0.7), dir.y.mul(along).sub(dir.x.mul(branch).mul(sin(t.mul(1.7).add(at.mul(1.3)))))),
      strength, gust: g,
    };
  }
  return { gust, sway };
}

/**
 * One corner of a spray.
 * @param {object} tables createPlantTables()
 * @param {object} o { layer, card: index, corner: vec2 (x −0.5 … 0.5, y 0 … 1), scale: vec3 of the tree, size: factor, count: sprays shown }
 */
export function sprayVertex(tables, { layer, card, corner, scale, size, count }) {
  const base = int(card).mul(CARD_TEXELS);
  const a = tables.model(layer, base).toVar();
  const b = tables.model(layer, base.add(1)).toVar();
  const c = tables.model(layer, base.add(2)).toVar();
  const dir = unpackOct(b.xy).toVar();
  const n = unpackOct(b.zw).toVar();
  const side = cross(dir, n).toVar();
  // the last sprays of the shown part shrink away: no popping when the count changes
  const shown = saturate(count.sub(card).div(count.mul(0.15).add(1)));
  const s = a.w.mul(size).mul(shown).toVar();
  const cup = corner.y.mul(corner.y).mul(0.2).add(corner.x.mul(corner.x).mul(0.5));
  const position = a.xyz.mul(scale).add(side.mul(corner.x.mul(s))).add(dir.mul(corner.y.mul(s))).sub(n.mul(cup.mul(s)));
  // the curve tilts the blade's normal towards the rim
  const normal = normalize(n.add(dir.mul(corner.y.mul(0.4))).add(side.mul(corner.x)));
  return { position, normal, side, dir, outward: unpackOct(c.xy), sky: c.z, cell: floor(c.w), random: fract(c.w), size: s };
}

/** Leaves that stay on the twigs through the winter. */
export const DEAD_LEAF = [0.15, 0.092, 0.052];

/**
 * State of a spray on the shown day: green, coloured, brown or bare.
 * @returns {{ leaf (1 leaves · 0 twigs), blossom, layer, cell, color (leaf albedo) }}
 */
export function sprayState(tables, { species, timing, random, cell }) {
  const early = tables.species(species, timing, 0).toVar();
  const late = tables.species(species, timing, 1).toVar();
  const codes = tables.species(species, timing, 2).toVar();
  const r1 = fract(random.mul(57.31)).toVar();
  const r2 = fract(random.mul(13.73));
  const bareForever = cell.greaterThan(3.5);
  const flowering = r1.lessThan(late.w).and(bareForever.not()).toVar();
  const green = r1.lessThan(early.w.mul(1.02)).and(bareForever.not()).toVar();
  const dry = r1.lessThan(codes.w).and(bareForever.not()).toVar();
  const leaf = green.or(dry).or(flowering).toVar();
  const cells = codes.x.mod(8);
  return {
    leaf: select(leaf, float(1), float(0)), flower: select(flowering, float(1), float(0)),
    layer: floor(select(leaf, codes.x, codes.y).div(8)),
    cell: select(leaf, cell.sub(floor(cell.div(cells)).mul(cells)), codes.y.mod(8)),
    color: select(green, mix(early.rgb, late.rgb, r2), vec3(...DEAD_LEAF)),
    through: codes.z,
  };
}

/**
 * One corner of a patch of wood: four quads around part of a branch.
 * @param {object} o { layer, patch: index, first: offset of the list in the table, corner: vec2 (x around 0 … 1, y 0 / 1 along), scale, girth, count }
 */
export function woodVertex(tables, { layer, patch, first, corner, scale, girth, count }) {
  const base = int(patch).mul(PATCH_TEXELS).add(first);
  const end = int(corner.y);
  const p = tables.model(layer, base.add(end)).toVar();
  const axes = tables.model(layer, base.add(2));
  const info = tables.model(layer, base.add(3)).toVar();
  const axis = unpackOct(select(corner.y.greaterThan(0.5), axes.zw, axes.xy)).toVar();
  // a frame that turns smoothly with the axis; its pole points straight down where no branch goes
  const k = float(-1).div(axis.y.add(1.0001)).toVar();
  const u = vec3(axis.x.mul(axis.x).mul(k).add(1), axis.x.negate(), axis.x.mul(axis.z).mul(k)).toVar();
  const w = vec3(axis.x.mul(axis.z).mul(k), axis.z.negate(), axis.z.mul(axis.z).mul(k).add(1)).toVar();
  const arcs = floor(info.x.div(8)).mod(8);
  const around = info.x.mod(8).add(corner.x).div(max(arcs, 1)).toVar();
  const angle = around.mul(TAU);
  const radial = u.mul(cos(angle)).add(w.mul(sin(angle))).toVar();
  const shown = saturate(count.sub(patch).mul(0.2));
  const center = p.xyz.mul(scale);
  // roots spread in ridges at the foot of the trunk
  const flare = pow(saturate(float(1.5).sub(center.y).div(1.9)), 3).mul(smoothstep(0.05, 0.12, p.w));
  const ridges = sin(angle.mul(5).add(sin(angle.mul(2)).mul(1.6))).mul(0.22).add(0.42);
  const radius = p.w.mul(girth).mul(shown).mul(flare.mul(ridges).add(1));
  return {
    position: center.add(radial.mul(radius)), normal: normalize(radial.add(vec3(0, flare.mul(0.35), 0))), axis,
    uv: vec2(around.mul(floor(info.x.div(64))), select(corner.y.greaterThan(0.5), info.z, info.y).mul(scale.y).div(1.4)), sky: info.w, radius: p.w,
  };
}

// --- light --------------------------------------------------------------------------------------------------------------------

/** The surface the fragment stage hands to the light: view-independent, drawing frame. */
export const surface = {
  /** normal of the blade / the bark, facing the viewer */
  normal: property('vec3', 'plantNormal'),
  /** direction out of the crown */
  outward: property('vec3', 'plantOutward'),
  /** light that passes the leaf (colour), 0 for wood */
  through: property('vec3', 'plantThrough'),
  /** share of the sky that is seen */
  sky: property('float', 'plantSky'),
  /** 0 bark … 1 foliage */
  leafy: property('float', 'plantLeafy'),
  gloss: property('float', 'plantGloss'),
  /** part of the direct light that arrives, where no shadow map says so */
  sun: property('float', 'plantSun'),
};

class PlantLighting extends THREE.LightingModel {
  /** @param {number} glow how much light the leaves pass on to each other: 1 in a crown, less among low plants */
  constructor(ctx, glow) {
    super();
    this.ctx = ctx;
    this.glow = glow;
  }

  direct({ lightDirection, lightColor, reflectedLight }) {
    const { env } = this.ctx;
    const { outward, through, leafy, gloss, sun } = surface;
    const view = positionViewDirection;
    const n = toView(surface.normal).toVar();
    const facing = dot(n, lightDirection).toVar();
    // foliage scatters: the shape of the crown shades softly, single leaves add the detail
    const round = saturate(dot(toView(outward), lightDirection).mul(0.6).add(0.5)).toVar();
    const lit = mix(saturate(facing), saturate(facing.mul(0.85).add(0.15)).mul(round), leafy);
    // a leaf lit from behind glows, most of all when one looks towards the light
    const ahead = saturate(dot(view, lightDirection).negate()).toVar();
    const glow = saturate(facing.negate().mul(0.85).add(0.15)).mul(round.mul(0.5).add(0.5)).mul(pow(ahead, 2).mul(1.5).add(0.75)).mul(this.glow);
    const arriving = lightColor.mul(sun).toVar();
    reflectedLight.directDiffuse.addAssign(arriving.mul(diffuseColor.rgb.mul(lit).add(through.mul(glow))).div(Math.PI));
    const h = normalize(lightDirection.add(view));
    const power = mix(float(26), float(120), env.wetness).toVar();
    const fresnel = pow(float(1).sub(saturate(dot(h, view))), 5).mul(0.96).add(0.04);
    reflectedLight.directSpecular.addAssign(arriving.mul(pow(saturate(dot(n, h)), power)).mul(power.add(8).div(25.13)).mul(fresnel).mul(saturate(facing)).mul(gloss));
  }

  indirect(builder) {
    const { reflectedLight } = builder.context;
    const { normal, outward, through, sky, leafy, gloss } = surface;
    const n = normalize(mix(normal, outward.add(normal.mul(0.5)), leafy));
    const above = pmremTexture(this.ctx.scene.environment, n, float(1)).rgb.mul(materialEnvIntensity);
    // light that reaches the inside of the crown has passed leaves: it turns green
    const open = mix(vec3(sky), pow(vec3(max(sky, 0.001)), vec3(1.12, 0.8, 1.35)), leafy);
    // sunlight that has passed one or two leaves fills the shade of the crown; the shadow maps know nothing of it
    const { env } = this.ctx;
    const passed = env.lightColor.mul(vec3(0.085, 0.108, 0.026).mul(this.glow)).mul(pow(max(sky, 0.001), 0.7)).mul(dot(outward, env.lightDir).mul(0.35).add(0.65)).mul(leafy);
    reflectedLight.indirectDiffuse.addAssign(above.mul(diffuseColor.rgb.add(through.mul(0.55))).mul(open).add(passed.mul(diffuseColor.rgb.add(through))));
    // the wax of the leaves mirrors a little of the bright sky, more at a flat angle
    const grazing = pow(float(1).sub(saturate(dot(toView(normal), positionViewDirection).abs())), 3).mul(0.34).add(0.045);
    reflectedLight.indirectSpecular.addAssign(above.mul(grazing).mul(gloss).mul(sky));
  }
}
const toView = (v) => cameraViewMatrix.mul(vec4(v, 0)).xyz;

/**
 * Output of a plant material: the alpha channel tells the temporal antialiasing (post/taa.js) how much of it the pixel can do without.
 * Leaves and blades close by move in the wind and are little wider than a pixel: averaged over many frames they would run into brush strokes.
 */
export const crisp = (near = 25, far = 110) => vec4(output.rgb, smoothstep(near, far, positionView.z.negate()));

/** Node material lit by PlantLighting; its colorNode fills in `surface`. Needs the environment map, so build it after the first frame. */
export class PlantMaterial extends THREE.NodeMaterial {
  static get type() { return 'EarthPlantMaterial'; }

  constructor(ctx, name, glow = 1) {
    super();
    this.name = name;
    this.glow = glow;
    this.lights = true;
    this.ctx = ctx;
    this.outputNode = crisp();
  }

  setupLightingModel() { return new PlantLighting(this.ctx, this.glow); }
}
