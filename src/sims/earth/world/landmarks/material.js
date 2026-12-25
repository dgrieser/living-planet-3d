/** One material for all landmarks: scanned stone, brick, slate and felt, paint, metal, leaded glass that glows in the evening, floodlight. */
import * as THREE from 'three/webgpu';
import {
  Fn, If, attribute, cameraPosition, cameraViewMatrix, clamp, cross, dFdx, dFdy, dot, exp, float, floor, fract, int, length, mat4, max, mix, modelWorldMatrix,
  normalLocal, normalize, positionLocal, positionWorld, saturate, select, sin, smoothstep, step, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { KIND } from './kit.js';

export function createLandmarkMaterial(ctx) {
  const { env, surfaces } = ctx;
  const scans = ctx.materials.get('facade');
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  material.name = 'landmarks';
  /** floodlight on the walls (klux at the foot), windows lit 0 … 1 */
  const flood = uniform(0).onObjectUpdate(({ object }) => object.userData.flood ?? 0);

  const uvl = varying(attribute('aUv', 'vec3'));
  const look = varying(attribute('aLook', 'vec4'));
  const local = varying(normalLocal);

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
    const porosity = float(0.15).toVar();
    // broad stains and the streaks that rain leaves on walls
    const stains = surfaces.noiseAt(uv.add(p.mul(0.13)), 16).toVar();
    const streaks = surfaces.noiseAt(vec2(uv.x.mul(6), uv.y.mul(0.5)), 8).toVar();

    If(kind.equal(KIND.scan), () => {
      const layer = int(uvl.z.add(0.5)).toVar();
      const tile = scans.tile.element(layer).toVar();
      const s = scans.sample(layer, uv.div(tile), [dx.div(tile), dy.div(tile)]);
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
      const evening = smoothstep(1395, 1365, env.localMinutes).mul(step(720, env.localMinutes)).add(smoothstep(330, 345, env.localMinutes).mul(step(env.localMinutes, 720)));
      glow.assign(tint.mul(vec3(1, 0.7, 0.42)).mul(look.b).mul(env.night).mul(evening).mul(float(1).sub(lead.mul(0.9))).mul(h.y.mul(0.5).add(0.7)));
    }).Else(() => {
      // lamps: colour × radiance (kcd/m²)
      glow.assign(look.rgb.mul(env.night));
      color.assign(vec3(0.3));
    });

    const strength = saturate(float(1.6).sub(distance.div(400)));
    const bent = normalize(right.mul(bump.x.mul(strength)).add(up.mul(bump.y.mul(strength))).add(n.mul(bump.z))).toVar();
    const normal = normalize(modelWorldMatrix.mul(vec4(bent, 0)).xyz).toVar();
    const out = surfaces.weather({ color, normal, roughness: rough, ao }, { p, height, porosity, keepSnow: select(kind.equal(KIND.glass), 0, 1), distance });
    // floodlights at the foot shine up the walls
    const lit = flood.mul(env.night).mul(exp(positionLocal.y.negate().div(26))).mul(clamp(float(0.85).sub(normal.y.mul(0.8)), 0, 1)).mul(smoothstep(1410, 1380, env.localMinutes).mul(step(720, env.localMinutes)).add(step(env.localMinutes, 720).mul(smoothstep(300, 330, env.localMinutes))));
    glow.addAssign(out.color.mul(vec3(1, 0.76, 0.5)).mul(lit).mul(0.318));
    return mat4(vec4(out.color, clamp(out.roughness, 0.04, 1)), vec4(out.normal, out.ao), vec4(glow.mul(env.exposure), metal), vec4(0));
  })().toVar();

  material.colorNode = shade.element(0).xyz;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(shade.element(1).xyz, 0)).xyz);
  material.roughnessNode = shade.element(0).w;
  material.aoNode = shade.element(1).w;
  material.metalnessNode = shade.element(2).w;
  material.emissiveNode = shade.element(2).xyz;
  return material;
}
