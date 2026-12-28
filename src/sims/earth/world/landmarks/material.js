/**
 * The material of the landmarks: scanned stone, brick, slate and felt, paint, metal, leaded glass that glows in the evening, floodlight.
 * With a `sheet` (texture) also painted steel and plaster: RGB = albedo, alpha = glass (on railings and lettering: solid).
 */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, attribute, bool, cameraPosition, cameraViewMatrix, clamp, cross, dFdx, dFdy, dot, exp, float, floor, fract, int, length, mat4, max, min, sqrt, mix, modelWorldMatrix,
  normalLocal, normalize, positionLocal, positionWorld, saturate, select, sin, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { temporalNoise } from '../../core/noise.js';
import { KIND, LAYING } from './kit.js';

export function createLandmarkMaterial(ctx, sheet = null) {
  const { env, surfaces } = ctx;
  const scans = ctx.materials.get('facade');
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  material.name = 'landmarks';
  /** floodlight on the walls (klux at the foot), windows lit 0 … 1 */
  const flood = uniform(0).onObjectUpdate(({ object }) => object.userData.flood ?? 0);

  const uvl = varying(attribute('aUv', 'vec3'));
  const look = varying(attribute('aLook', 'vec4'));
  const local = varying(normalLocal);

  /** 1 while people are up: until about 23 h, from half past five (a new node for every use, the branches do not share variables) */
  const evening = () => smoothstep(1395, 1365, env.localMinutes).mul(step(720, env.localMinutes)).add(smoothstep(330, 345, env.localMinutes).mul(step(env.localMinutes, 720)));

  /** m – size of a pixel of the sheet */
  const SHEET_PIXEL = 1 / 80;

  const shade = Fn(() => {
    const n = normalize(local).toVar();
    // the face's own axes: along and up, as the kit lays the texture
    const flat = step(0.999, n.y.abs()).toVar();
    const right = normalize(mix(vec3(n.z, 0, n.x.negate()).add(vec3(1e-5, 0, 0)), vec3(1, 0, 0), flat)).toVar();
    const up = cross(n, right).toVar();
    const kind = floor(look.w.add(0.5)).toVar();
    const world = positionWorld;
    const p = world.xz.add(env.anchorXZ).toVar();
    const uv = uvl.xy.toVar();
    const distance = length(cameraPosition.sub(world)).toVar();
    const dx = dFdx(uv).toVar();
    const dy = dFdy(uv).toVar();

    const color = look.rgb.toVar();
    const rough = float(0.55).toVar();
    const metal = float(0).toVar();
    const ao = float(1).toVar();
    const height = float(0.5).toVar();
    const bump = vec3(0, 0, 1).toVar();
    const glow = vec3(0).toVar();
    const own = float(1).toVar();
    const porosity = float(0.15).toVar();
    // broad stains and the streaks that rain leaves on walls
    const stains = surfaces.noiseAt(uv.add(p.mul(0.13)), 16).toVar();
    const streaks = surfaces.noiseAt(vec2(uv.x.mul(6), uv.y.mul(0.5)), 8).toVar();

    If(kind.equal(KIND.scan), () => {
      const layer = int(uvl.z.add(0.5)).toVar();
      const tile = scans.tile.element(layer).toVar();
      const grad = [dx.div(tile), dy.div(tile)];
      const s = scans.sample(layer, uv.div(tile), grad);
      const toWorld = (v) => modelWorldMatrix.mul(vec4(v, 0)).xyz;
      own.assign(surfaces.selfShade({ ...s, lookup: { set: scans, index: layer, at: uv.div(tile), grad, tile } }, vec2(dot(env.lightDir, toWorld(right)), dot(env.lightDir, toWorld(up))), dot(env.lightDir, toWorld(n))));
      const ratio = s.color.div(max(scans.mean.element(layer), vec3(0.004)));
      color.assign(select(look.r.lessThan(0), s.color, look.rgb.mul(ratio)));
      color.mulAssign(stains.r.mul(0.3).add(streaks.g.mul(0.2)).add(0.76));
      rough.assign(s.roughness);
      ao.assign(s.ao);
      height.assign(s.height);
      bump.assign(s.normal);
      porosity.assign(0.6);
    }).ElseIf(kind.equal(KIND.carved), () => {
      // Continuous grain through a carved log, including the cut faces.
      // UV is measured across and along the fibres in metres.
      const grain = surfaces.noiseAt(uv.mul(vec2(12, 0.83)), 2.45).toVar();
      const pores = surfaces.noiseAt(uv.mul(vec2(3.2, 1)), 0.48).toVar();
      const split = smoothstep(0.69, 0.86, grain.r).mul(0.57);
      color.mulAssign(grain.b.mul(0.84).add(pores.b.mul(0.58)).add(stains.r.mul(0.43)).add(0.083).sub(split).max(0.16));
      height.assign(grain.b);
      rough.assign(0.8);
      bump.assign(normalize(vec3(grain.rg.sub(0.5).mul(0.37).add(pores.rg.sub(0.5).mul(0.3)), 1)));
      porosity.assign(0.64);
    }).ElseIf(kind.equal(KIND.paint), () => {
      color.mulAssign(stains.r.mul(0.14).add(streaks.b.mul(0.1)).add(0.88));
      rough.assign(stains.b.mul(0.2).add(0.45));
    }).ElseIf(kind.equal(KIND.metal), () => {
      metal.assign(0.9);
      rough.assign(stains.b.mul(0.2).add(0.28));
    }).ElseIf(kind.equal(KIND.glass), () => {
      // look: r = pane size (m) of leaded lights or 0, g = colour of the glass 0 clear … 1 stained, b = glow at night (kcd/m²)
      const pane = max(look.r, 0.05).toVar();
      const leaded = step(0.01, look.r).toVar();
      const q = vec2(uv.x.add(uv.y.mul(0.6)), uv.x.negate().add(uv.y.mul(0.6))).div(pane).toVar();
      const cell = floor(q).toVar();
      const h = fract(sin(vec3(dot(cell, vec2(12.99, 78.23)), dot(cell, vec2(39.35, 11.13)), dot(cell, vec2(73.16, 52.24)))).mul(43758.5453)).toVar();
      const e = fract(q).sub(0.5).abs();
      const blur = max(length(dx), length(dy)).div(pane).toVar();
      const lead = smoothstep(float(0.46).sub(blur), float(0.48), max(e.x, e.y)).mul(leaded).mul(saturate(float(1.2).sub(blur)));
      const tint = mix(vec3(1), mix(vec3(0.95, 0.42, 0.18), mix(vec3(0.2, 0.42, 0.95), vec3(0.35, 0.8, 0.4), step(0.72, h.x)), step(0.42, h.x)), look.g.mul(saturate(float(1.4).sub(blur.mul(0.8)))));
      color.assign(vec3(0.02, 0.024, 0.026).mul(tint).mul(float(1).sub(lead.mul(0.6))));
      rough.assign(mix(float(0.06), float(0.6), lead));
      bump.assign(normalize(vec3(h.xy.sub(0.5).mul(0.06).mul(leaded), 1)));
      glow.assign(tint.mul(vec3(1, 0.7, 0.42)).mul(look.b).mul(env.night).mul(evening()).mul(float(1).sub(lead.mul(0.9))).mul(h.y.mul(0.5).add(0.7)));
    }).ElseIf(kind.equal(KIND.picture), () => {
      // the scan's height tells the glass from the frame; look: r = glow of the room at night (kcd/m²), g = share of the sky in the panes that is kept
      const s = scans.sample(int(uvl.z.add(0.5)), uv, [dx, dy]);
      const glass = smoothstep(0.35, 0.65, s.height).toVar();
      color.assign(s.color.mul(mix(1, look.g, glass)));
      rough.assign(mix(s.roughness, 0.05, glass));
      bump.assign(normalize(mix(s.normal, vec3(0, 0, 1), glass)));
      ao.assign(0.95);
      porosity.assign(0.05);
      glow.assign(vec3(1, 0.74, 0.46).mul(look.r).mul(glass).mul(env.night).mul(evening()).mul(stains.g.mul(0.8).add(0.6)));
    }).ElseIf(kind.equal(KIND.paving), () => {
      const laying = floor(uvl.z.add(0.5)).toVar();
      const is = (which) => laying.equal(LAYING[which]);
      const footprint = max(length(dx), length(dy)).toVar();
      const size = select(is('square'), vec2(1.2, 1.2), select(is('oblong'), vec2(0.8, 0.4), select(is('grating'), vec2(0.1, 0.033), vec2(3, 40)))).toVar();
      const row = floor(uv.y.div(size.y)).toVar();
      const q = vec2(uv.x.div(size.x).add(select(is('oblong'), row.mod(2).mul(0.5), float(0))), uv.y.div(size.y)).toVar();
      const cell = floor(q).toVar();
      const inside = fract(q).toVar();
      const border = inside.sub(0.5).abs().oneMinus().sub(0.5).mul(size).toVar(); // m to the nearest joint in both directions
      const h = fract(sin(vec3(dot(cell, vec2(12.99, 78.23)), dot(cell, vec2(39.35, 11.13)), dot(cell, vec2(73.16, 52.24)))).mul(43758.5453)).toVar();
      const fine = surfaces.noiseAt(uv.add(h.xy), 0.7).toVar();
      const broad = surfaces.noiseAt(uv.yx, 5).toVar();
      const near = smoothstep(0.02, 0.003, footprint).toVar();
      const jointed = select(is('square').or(is('oblong')).or(is('cast')), float(1), float(0)).toVar();
      const width = float(0.013).toVar();
      // a joint is thinner than a pixel from a few metres on: it is drawn wider and paler then
      const seen = max(width, footprint.mul(0.6)).toVar();
      const joint = smoothstep(seen.mul(1.5), seen.mul(0.5), min(border.x, border.y)).mul(width.div(seen).pow(0.55)).mul(jointed).toVar();
      const grain = fine.r.sub(0.5).mul(0.45).add(fine.b.sub(0.5).mul(0.3)).mul(near).toVar();
      const wear = broad.r.mul(0.35).add(stains.r.mul(0.35)).add(0.65).toVar();
      rough.assign(0.82);
      porosity.assign(0.55);
      If(is('pebbles').or(is('asphalt')), () => {
        const pixel = sqrt(length(dx).mul(length(dy))).toVar(); // seen from the side they are narrow, not blurred
        // stones of many colours in grey cement; asphalt shows less of them
        const stone = surfaces.noiseAt(uv.add(vec2(0.31, 0.17)), 0.34).toVar();
        // from further away their clumps are what one sees
        const clump = surfaces.noiseAt(uv.yx.add(vec2(0.7, 0.2)), 1.15).toVar();
        const much = select(is('pebbles'), float(1), float(0.4)).toVar();
        const shine = smoothstep(0.22, 0.78, stone.b.mul(0.6).add(stone.r.mul(0.4))).sub(0.47).mul(1.05).mul(much).mul(smoothstep(0.05, 0.004, pixel)).add(clump.b.sub(0.5).mul(0.42).mul(much).mul(smoothstep(0.12, 0.012, pixel)));
        color.mulAssign(shine.add(1).add(grain.mul(0.6)).mul(wear));
        color.mulAssign(mix(vec3(1), mix(vec3(1.12, 0.98, 0.82), vec3(0.9, 1, 1.1), stone.g), much.mul(0.6).mul(near)));
        height.assign(stone.b);
        bump.assign(normalize(vec3(stone.rg.sub(0.5).mul(0.35).mul(near), 1)));
      }).ElseIf(is('grating'), () => {
        const bar = smoothstep(0.009, 0.005, min(border.y, border.x)).toVar();
        color.mulAssign(mix(float(0.8), mix(0.35, 1.5, bar), smoothstep(0.02, 0.004, footprint)));
        metal.assign(0.55);
        rough.assign(0.5);
        height.assign(bar);
      }).ElseIf(is('rock'), () => {
        const crystals = surfaces.noiseAt(uv.add(vec2(0.13, 0.41)), 0.23).toVar();
        color.mulAssign(fine.r.mul(0.45).add(broad.b.mul(0.4)).add(streaks.r.mul(0.3)).add(0.4));
        // grain of the stone, seams, lichen
        color.mulAssign(crystals.b.sub(0.5).mul(1.1).mul(near).add(1).mul(mix(float(0.55), float(1), smoothstep(0.02, 0.09, fine.g.sub(0.5).abs()))));
        color.assign(mix(color, vec3(0.34, 0.33, 0.25), smoothstep(0.62, 0.72, fine.b).mul(0.45)));
        color.mulAssign(mix(vec3(1.06, 1, 0.92), vec3(0.94, 1, 1.05), broad.g));
        bump.assign(normalize(vec3(fine.rg.sub(0.5).mul(0.7).add(broad.rg.sub(0.5).mul(0.5)), 1)));
      }).Else(() => {
        color.mulAssign(grain.add(1).mul(wear).mul(h.z.sub(0.5).mul(select(is('cast'), 0.06, 0.2)).add(1)));
        color.mulAssign(mix(vec3(1), vec3(0.3, 0.29, 0.23), joint));
        // slabs sink a little on one side
        bump.assign(normalize(vec3(h.xy.sub(0.5).mul(0.016).add(fine.rg.sub(0.5).mul(0.07).mul(near)), 1)));
        height.assign(joint.oneMinus().mul(0.6).add(h.x.mul(0.2)));
      });
    }).ElseIf(sheet ? kind.greaterThanEqual(KIND.sheet) : bool(false), () => {
      if (!sheet) return;
      const s = texture(sheet, uv).grad(dx, dy).toVar();
      const isRail = kind.equal(KIND.rail).toVar();
      Discard(isRail.and(s.a.lessThan(temporalNoise(env, 3).mul(0.86).add(0.07))));
      const glass = select(isRail, float(0), s.a).toVar();
      color.assign(s.rgb.mul(float(1).sub(glass.mul(0.25))));
      // look.r = the least roughness: about 0 for the plates of a ship, 0.8 for plaster
      const matt = smoothstep(0.3, 0.6, look.r).toVar();
      rough.assign(mix(max(stains.b.mul(0.22).add(streaks.g.mul(0.12)).add(0.26), look.r), float(0.04), glass));
      color.mulAssign(mix(1, stains.r.mul(0.16).add(streaks.g.mul(0.14)).add(0.85), matt.mul(float(1).sub(glass))));
      // plates between the frames are never quite flat
      const at = uv.mul(vec2(4096, 2048)).mul(SHEET_PIXEL).toVar();
      const plate = sin(at.mul(vec2(Math.PI * 2 / 0.75, Math.PI * 2 / 1.1))).mul(stains.rg.mul(1.4).sub(0.2)).mul(0.012);
      bump.assign(normalize(vec3(plate.mul(float(1).sub(matt)).add(stains.gb.sub(0.5).mul(0.02)).mul(float(1).sub(glass.mul(0.8))), 1)));
      porosity.assign(mix(0.02, 0.5, matt));
      // on board the lamps burn all night; look.b = 1: the room of a house, with one lamp left on and dark when people sleep
      const inside = smoothstep(0.5, 0.95, glass);
      glow.assign(s.rgb.mul(vec3(1, 0.84, 0.62)).mul(inside).mul(env.night).mul(mix(0.16, evening().mul(0.025), look.b)));
    }).Else(() => {
      // lamps: colour × radiance (kcd/m²)
      glow.assign(look.rgb.mul(env.night));
      color.assign(vec3(0.3));
    });

    const strength = saturate(float(1.6).sub(distance.div(400)));
    const bent = normalize(right.mul(bump.x.mul(strength)).add(up.mul(bump.y.mul(strength))).add(n.mul(bump.z))).toVar();
    const normal = normalize(modelWorldMatrix.mul(vec4(bent, 0)).xyz).toVar();
    const out = surfaces.weather({ color, normal, roughness: rough, ao }, { p, height, porosity, keepSnow: select(kind.equal(KIND.glass).or(kind.equal(KIND.rail)).or(kind.equal(KIND.picture)), 0, 1), distance });
    // floodlights at the foot shine up the walls
    const lit = flood.mul(env.night).mul(exp(positionLocal.y.negate().div(26))).mul(clamp(float(0.85).sub(normal.y.mul(0.8)), 0, 1)).mul(smoothstep(1410, 1380, env.localMinutes).mul(step(720, env.localMinutes)).add(step(env.localMinutes, 720).mul(smoothstep(300, 330, env.localMinutes))));
    glow.addAssign(out.color.mul(vec3(1, 0.76, 0.5)).mul(lit).mul(0.318));
    return mat4(vec4(out.color, clamp(out.roughness, 0.04, 1)), vec4(out.normal, out.ao), vec4(glow.mul(env.exposure), metal), vec4(own, 0, 0, 0));
  })().toVar();

  material.colorNode = shade.element(0).xyz;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
  material.roughnessNode = shade.element(0).w;
  material.aoNode = shade.element(1).w.mul(ctx.enclosure.at());
  material.metalnessNode = shade.element(2).w;
  material.receivedShadowNode = (shadow) => shadow.mul(shade.element(3).x);
  material.emissiveNode = shade.element(2).xyz;
  if (sheet) {
    material.maskShadowNode = Fn(() => look.w.sub(KIND.rail).abs().greaterThan(0.5).or(texture(sheet, uvl.xy).a.greaterThan(temporalNoise(env, 3).mul(0.86).add(0.07))))();
  }
  return material;
}
