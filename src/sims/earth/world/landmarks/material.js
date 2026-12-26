/**
 * The material of the landmarks: scanned stone, brick, slate and felt, paint, metal, leaded glass that glows in the evening, floodlight.
 * With a `sheet` (texture) also painted steel and plaster: RGB = albedo, alpha = glass (on railings and lettering: solid).
 */
import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, attribute, bool, cameraPosition, cameraViewMatrix, clamp, cross, dFdx, dFdy, dot, exp, float, floor, fract, int, length, mat4, max, mix, modelWorldMatrix,
  normalLocal, normalize, positionLocal, positionWorld, saturate, select, sin, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { temporalNoise } from '../../core/noise.js';
import { KIND } from './kit.js';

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
