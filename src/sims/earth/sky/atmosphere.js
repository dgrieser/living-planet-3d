/**
 * The atmosphere after Hillaire 2020 ("A Scalable and Production Ready Sky and Atmosphere Rendering Technique"),
 * in TSL fragment passes so that it runs on WebGPU and WebGL2 alike: transmittance and multiple-scattering lookup
 * tables, a sky-view table for the camera's position with the Sun and the Moon as sources, and a ray march for the
 * air between the camera and what it sees (and for the whole view from space).
 *
 * Lengths are kilometres here. The Earth is an ellipsoid: positions and directions are stretched along its axis so
 * that it becomes a sphere of the equatorial radius scaled to the local one (toSphere below).
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, texture, screenUV, max, min, abs, sqrt, exp, clamp, mix, dot, normalize,
  cos, sin, acos, atan, select, saturate, smoothstep, renderGroup, PI,
} from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';
import { WGS84 } from '../model/geodesy.js';

/** Scattering coefficients (1/km) at sea level, scale heights (km). */
export const AIR = Object.freeze({
  rayleigh: [0.005802, 0.013558, 0.0331], rayleighHeight: 8,
  mieScattering: 0.054, mieExtinction: 0.06, // optical depth 0.07: a clear day in northern Europe
  mieHeight: 1.2, mieG: 0.8,
  ozone: [0.00065, 0.001881, 0.000085], ozoneCenter: 25, ozoneWidth: 15,
  top: 100,
});
const STRETCH = WGS84.a / WGS84.b;
const TRANSMITTANCE_SIZE = [256, 64];
const MULTI_SIZE = 32;

const v3 = (a) => vec3(a[0], a[1], a[2]);

export function createAtmosphere({ renderer, env, quality }) {
  const u = {
    /** radius of the sphere that stands for the ground here (km) */
    ground: uniform(6365).setGroup(renderGroup),
    /** camera position relative to the Earth's centre (km, stretched) and its height above the sphere (km) */
    camera: uniform(new THREE.Vector3(0, 6365, 0)).setGroup(renderGroup),
    height: uniform(0.002).setGroup(renderGroup),
    axis: uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup),
    sun: uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup),
    moon: uniform(new THREE.Vector3(0, -1, 0)).setGroup(renderGroup),
    albedo: uniform(0.2).setGroup(renderGroup),
  };
  const topRadius = u.ground.add(AIR.top);

  const transmittanceTarget = createTarget('atmosphere transmittance', ...TRANSMITTANCE_SIZE);
  const multiTarget = createTarget('atmosphere multiple scattering', MULTI_SIZE, MULTI_SIZE);
  const skySize = quality.id === 'low' ? [192, 96] : [320, 160];
  const skyTarget = createTarget('sky view', ...skySize);
  skyTarget.texture.wrapS = THREE.RepeatWrapping;

  // --- medium ----------------------------------------------------------------------------------------------------
  /** Densities at height h (km): x Rayleigh, y Mie, z ozone. */
  const density = Fn(([h]) => vec3(
    exp(h.div(-AIR.rayleighHeight)),
    exp(h.div(-AIR.mieHeight)).mul(env.haze),
    max(0, float(1).sub(abs(h.sub(AIR.ozoneCenter)).div(AIR.ozoneWidth))),
  ));
  const extinctionOf = (d) => v3(AIR.rayleigh).mul(d.x).add(d.y.mul(AIR.mieExtinction)).add(v3(AIR.ozone).mul(d.z));

  /** Distance to the outer sphere from height h along a ray with cos(zenith) mu; h-based, so exact near the ground. */
  const exitDistance = (r, h, mu) => {
    const c = h.sub(AIR.top).mul(u.ground.mul(2).add(h).add(AIR.top)); // r² − top²
    const b = r.mul(mu);
    return b.negate().add(sqrt(max(0, b.mul(b).sub(c))));
  };
  /** Distance to the ground, or −1. */
  const groundDistance = (r, h, mu) => {
    const c = h.mul(u.ground.mul(2).add(h)); // r² − ground²
    const b = r.mul(mu);
    const disc = b.mul(b).sub(c);
    return select(mu.lessThan(0).and(disc.greaterThan(0)), max(0, b.negate().sub(sqrt(max(0, disc)))), float(-1));
  };

  // --- transmittance -----------------------------------------------------------------------------------------------
  const transmittancePass = createPass('atmosphere transmittance', Fn(() => {
    const H = sqrt(topRadius.mul(topRadius).sub(u.ground.mul(u.ground)));
    const rho = H.mul(screenUV.y);
    const r = sqrt(rho.mul(rho).add(u.ground.mul(u.ground)));
    const h = max(0, r.sub(u.ground));
    const dMin = topRadius.sub(r);
    const dMax = rho.add(H);
    const d = dMin.add(screenUV.x.mul(dMax.sub(dMin)));
    const mu = clamp(select(d.lessThan(0.001), float(1), H.mul(H).sub(rho.mul(rho)).sub(d.mul(d)).div(r.mul(d).mul(2))), -1, 1);
    const length = exitDistance(r, h, mu);
    const depth = vec3(0).toVar();
    const steps = 40;
    Loop(steps, ({ i }) => {
      const s = float(i).add(0.5).div(steps).mul(length);
      const hi = sqrt(r.mul(r).add(s.mul(s)).add(r.mul(mu).mul(s).mul(2))).sub(u.ground);
      depth.addAssign(extinctionOf(density(max(0, hi))).mul(length.div(steps)));
    });
    return vec4(exp(depth.negate()), 1);
  })());

  /** Transmittance from height h (km) to the top of the air along cos(zenith) mu; 0 when the Earth is in the way. */
  const transmittance = Fn(([h, mu]) => {
    const height = clamp(h, 0, AIR.top);
    const r = u.ground.add(height);
    const H = sqrt(topRadius.mul(topRadius).sub(u.ground.mul(u.ground)));
    const rho = sqrt(max(0, height.mul(u.ground.mul(2).add(height))));
    const horizon = rho.div(r).negate(); // cos of the horizon's zenith angle
    const m = max(mu, horizon);
    const d = exitDistance(r, height, m);
    const dMin = topRadius.sub(r);
    const dMax = rho.add(H);
    const uv = vec2(d.sub(dMin).div(max(1e-4, dMax.sub(dMin))), rho.div(H));
    const size = vec2(...TRANSMITTANCE_SIZE);
    const t = texture(transmittanceTarget.texture, clamp(uv, vec2(0.5).div(size), vec2(1).sub(vec2(0.5).div(size)))).level(0).rgb;
    // the light's disc (≈ 0.5° wide) sinks below the horizon
    return t.mul(smoothstep(-0.0046, 0.0046, mu.sub(horizon)));
  });

  // --- multiple scattering ----------------------------------------------------------------------------------------
  const multiPass = createPass('atmosphere multiple scattering', Fn(() => {
    const muSun = screenUV.x.mul(2).sub(1);
    const h0 = screenUV.y.mul(screenUV.y).mul(AIR.top).add(0.01);
    const r0 = u.ground.add(h0);
    const sun = vec3(sqrt(max(0, float(1).sub(muSun.mul(muSun)))), muSun, 0);
    const second = vec3(0).toVar();
    const transfer = vec3(0).toVar();
    const directions = 48;
    const steps = 18;
    Loop(directions, ({ i }) => {
      const y = float(1).sub(float(i).add(0.5).mul(2 / directions));
      const phi = float(i).mul(2.399963);
      const rho = sqrt(max(0, float(1).sub(y.mul(y))));
      const dir = vec3(cos(phi).mul(rho), y, sin(phi).mul(rho));
      const ground = groundDistance(r0, h0, y);
      const length = select(ground.greaterThan(0), ground, exitDistance(r0, h0, y));
      const through = vec3(1).toVar();
      const dt = length.div(steps);
      Loop({ start: int(0), end: int(steps), type: 'int', name: 'j' }, ({ j }) => {
        const p = vec3(0, r0, 0).add(dir.mul(float(j).add(0.5).mul(dt)));
        const r = p.length();
        const d = density(max(0, r.sub(u.ground)));
        const scattering = v3(AIR.rayleigh).mul(d.x).add(d.y.mul(AIR.mieScattering));
        const extinction = max(vec3(1e-7), extinctionOf(d));
        const stepT = exp(extinction.mul(dt).negate());
        const muS = dot(p, sun).div(r);
        const light = transmittance(r.sub(u.ground), muS).mul(scattering).div(4 * Math.PI);
        second.addAssign(through.mul(light.sub(light.mul(stepT)).div(extinction)));
        transfer.addAssign(through.mul(scattering.sub(scattering.mul(stepT)).div(extinction)));
        through.mulAssign(stepT);
      });
      If(ground.greaterThan(0), () => {
        const p = vec3(0, r0, 0).add(dir.mul(ground));
        const muS = dot(normalize(p), sun);
        second.addAssign(through.mul(transmittance(float(0), muS)).mul(max(0, muS)).mul(u.albedo).div(Math.PI));
      });
    });
    const f = transfer.div(directions);
    return vec4(second.div(directions).div(vec3(1).sub(min(f, vec3(0.99)))), 1);
  })());
  const multiScattering = (h, muSun) => {
    const uv = vec2(muSun.mul(0.5).add(0.5), sqrt(saturate(h.div(AIR.top))));
    return texture(multiTarget.texture, clamp(uv, 0.5 / MULTI_SIZE, 1 - 0.5 / MULTI_SIZE)).level(0).rgb;
  };

  // --- scattering along a ray -------------------------------------------------------------------------------------
  const rayleighPhase = (c) => c.mul(c).add(1).mul(3 / (16 * Math.PI));
  /** Cornette–Shanks */
  const miePhase = (c) => {
    const g = AIR.mieG;
    const k = (3 / (8 * Math.PI)) * ((1 - g * g) / (2 + g * g));
    return c.mul(c).add(1).mul(k).div(float(1 + g * g).sub(c.mul(2 * g)).pow(1.5));
  };

  /**
   * In-scattered light (pre-exposed) and transmittance between `from` and `to` (km) along a ray from the camera.
   * `dir` is stretched, not normalised: distances along it are true distances. @returns {{ light, through }}
   */
  function march(origin, height, dir, from, to, steps, jitter, { quadratic = true } = {}) {
    const light = vec3(0).toVar();
    const through = vec3(1).toVar();
    const span = to.sub(from);
    const unit = normalize(dir);
    const cSun = dot(unit, u.sun);
    const cMoon = dot(unit, u.moon);
    const pr = vec2(rayleighPhase(cSun), rayleighPhase(cMoon)).toVar();
    // the Moon's aureole is flattened: the eye, unlike a long exposure, hardly sees it
    const moonLobe = miePhase(cMoon);
    const pm = vec2(miePhase(cSun), moonLobe.div(moonLobe.div(0.26).add(1))).toVar();
    const previous = float(0).toVar();
    const originR = u.ground.add(height);
    const upDot = dot(origin, dir).div(originR);
    Loop({ start: int(0), end: int(steps), type: 'int', name: 'k' }, ({ i, k }) => {
      const index = float(k ?? i);
      const s1 = index.add(1).div(float(steps));
      const next = quadratic ? s1.mul(s1) : s1;
      const mid = mix(previous, next, jitter).toVar(); // before `previous` changes
      const dt = next.sub(previous).mul(span).toVar();
      const t = from.add(mid.mul(span));
      previous.assign(next);
      const p = origin.add(dir.mul(t));
      // height without cancellation: h' = (r'² − ground²) / (r' + ground)
      const c = height.mul(u.ground.mul(2).add(height)).add(t.mul(originR.mul(upDot).mul(2).add(t.mul(dot(dir, dir)))));
      const r = p.length();
      const h = max(0, c.div(r.add(u.ground)));
      const d = density(h).toVar();
      const extinction = max(vec3(1e-7), extinctionOf(d)).toVar();
      const stepT = exp(extinction.mul(dt).negate()).toVar();
      const scatterR = v3(AIR.rayleigh).mul(d.x);
      const scatterM = vec3(d.y.mul(AIR.mieScattering));
      const muSun = dot(p, u.sun).div(r);
      const muMoon = dot(p, u.moon).div(r);
      const both = scatterR.add(scatterM);
      const source = transmittance(h, muSun).mul(scatterR.mul(pr.x).add(scatterM.mul(pm.x))).add(multiScattering(h, muSun).mul(both)).mul(env.sunE0).toVar();
      If(env.moonE0.greaterThan(0), () => {
        source.addAssign(transmittance(h, muMoon).mul(scatterR.mul(pr.y).add(scatterM.mul(pm.y))).add(multiScattering(h, muMoon).mul(both)).mul(env.moonE0));
      });
      light.addAssign(through.mul(source.sub(source.mul(stepT)).div(extinction)));
      through.mulAssign(stepT);
    });
    return { light, through };
  }

  // --- sky view ---------------------------------------------------------------------------------------------------
  // u: azimuth around the local up; v: zenith angle, dense at the horizon (0.5)
  const basis = { up: uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup), east: uniform(new THREE.Vector3(1, 0, 0)).setGroup(renderGroup), south: uniform(new THREE.Vector3(0, 0, 1)).setGroup(renderGroup) };
  const horizonAngle = Fn(() => {
    const r = u.ground.add(u.height);
    const cosBeta = sqrt(max(0, u.height.mul(u.ground.mul(2).add(u.height)))).div(r);
    return PI.sub(acos(min(1, cosBeta))); // zenith angle of the horizon
  })();
  const skyPass = createPass('sky view', Fn(() => {
    const azimuth = screenUV.x.mul(2 * Math.PI).toVar();
    const horizon = horizonAngle.toVar();
    const v = screenUV.y;
    const above = float(0.5).sub(v).mul(2);
    const below = v.sub(0.5).mul(2);
    const zenith = select(v.lessThan(0.5), horizon.mul(float(1).sub(above.mul(above))), horizon.add(PI.sub(horizon).mul(below.mul(below)))).toVar();
    const s = sin(zenith);
    const mu = cos(zenith).toVar();
    const dir = basis.east.mul(cos(azimuth).mul(s)).add(basis.south.mul(sin(azimuth).mul(s))).add(basis.up.mul(mu)).toVar();
    const r = u.ground.add(u.height);
    const hit = groundDistance(r, u.height, mu);
    const end = select(hit.greaterThan(0), hit, exitDistance(r, u.height, mu)).toVar();
    const { light, through } = march(u.camera, u.height, dir, float(0), end, 32, float(0.5));
    return vec4(light, through.g);
  })());

  /** Sky radiance (pre-exposed, without disc and stars) towards a unit direction, from the camera's position in the air. */
  const skyRadiance = Fn(([dir]) => {
    const mu = dot(dir, basis.up);
    const zenith = acos(clamp(mu, -1, 1));
    const horizon = horizonAngle;
    const azimuth = atan(dot(dir, basis.south), dot(dir, basis.east)).div(2 * Math.PI);
    const above = float(0.5).sub(sqrt(saturate(float(1).sub(zenith.div(horizon)))).mul(0.5));
    const below = sqrt(saturate(zenith.sub(horizon).div(PI.sub(horizon)))).mul(0.5).add(0.5);
    const v = select(zenith.lessThan(horizon), min(above, 0.5 - 0.5 / skySize[1]), max(below, 0.5 + 0.5 / skySize[1]));
    const scattered = texture(skyTarget.texture, vec2(azimuth, clamp(v, 0.5 / skySize[1], 1 - 0.5 / skySize[1]))).level(0).rgb;
    // the night sky's own light: brighter and warmer towards the horizon, where more air and the towns shine
    const low = exp(max(mu, 0).mul(-5));
    return scattered.add(env.nightSky.mul(vec3(1).add(vec3(2.2, 1.5, 0.9).mul(low))));
  });

  /** Stretches an Earth-centred vector along the axis so that the ellipsoid becomes a sphere. */
  const toSphere = (p) => p.add(u.axis.mul(dot(p, u.axis).mul(STRETCH - 1)));

  /**
   * Air between the camera and a point `distance` metres away along the unit direction `dir`; pass a huge distance for the sky.
   * @returns {{ light, through }} pre-exposed in-scattered light and transmittance
   */
  function aerial(dir, distance, steps, jitter) {
    const d = toSphere(dir).toVar();
    const l = d.length().toVar();
    const unit = d.div(l).toVar();
    const r = u.ground.add(u.height);
    const mu = dot(u.camera, unit).div(r).toVar();
    // from space the ray first has to reach the air
    const c = u.height.sub(AIR.top).mul(u.ground.mul(2).add(u.height).add(AIR.top));
    const b = r.mul(mu);
    const disc = b.mul(b).sub(c);
    const outside = u.height.greaterThan(AIR.top);
    const miss = outside.and(disc.lessThanEqual(0).or(mu.greaterThan(0)));
    const enter = select(outside, max(0, b.negate().sub(sqrt(max(0, disc)))), float(0));
    const exit = b.negate().add(sqrt(max(0, disc)));
    const hit = groundDistance(r, u.height, mu);
    const end = min(select(hit.greaterThan(0), min(hit.mul(1.002), exit), exit), distance.div(1000).mul(l));
    const span = max(0, end.sub(enter));
    const result = march(u.camera, u.height, unit, enter, enter.add(select(miss, float(0), span)), steps, jitter, { quadratic: false });
    return result;
  }

  // --- CPU side ---------------------------------------------------------------------------------------------------
  let lutKey = '';
  let skyKey = '';
  const camKm = new THREE.Vector3();
  const stretched = (v, out) => out.copy(v).addScaledVector(u.axis.value, v.dot(u.axis.value) * (STRETCH - 1));

  return {
    uniforms: u, basis, transmittance, skyRadiance, aerial, march, multiScattering, toSphere, horizonAngle,
    skyTexture: skyTarget.texture, targets: { transmittance: transmittanceTarget, multi: multiTarget, sky: skyTarget },
    /** @param {{ cameraFromCenter: THREE.Vector3 (m), up: THREE.Vector3 }} view */
    update({ cameraFromCenter, height, groundRadius }) {
      u.axis.value.copy(env.earthAxis.value);
      stretched(cameraFromCenter, camKm).divideScalar(1000);
      const h = Math.max(0.0005, height / 1000);
      u.ground.value = groundRadius / 1000;
      camKm.setLength(u.ground.value + h);
      u.camera.value.copy(camKm);
      u.height.value = h;
      stretched(env.sunDir.value, u.sun.value).normalize();
      stretched(env.moonDir.value, u.moon.value).normalize();
      const { up, east, south } = basis;
      up.value.copy(camKm).normalize();
      east.value.crossVectors(u.axis.value, up.value).normalize();
      south.value.crossVectors(east.value, up.value).normalize();
      const key = `${env.haze.value.toFixed(3)}|${Math.round(u.ground.value)}`;
      if (key !== lutKey) {
        lutKey = key;
        skyKey = '';
        transmittancePass.render(renderer, transmittanceTarget);
        multiPass.render(renderer, multiTarget);
      }
      const s = (v, k) => `${Math.round(v.x * k)},${Math.round(v.y * k)},${Math.round(v.z * k)}`;
      const next = `${s(u.sun.value, 4000)}|${s(u.moon.value, 1000)}|${s(up.value, 20000)}|${Math.round(Math.log(h) * 40)}|${env.sunE0.value.toPrecision(3)}|${env.moonE0.value.toPrecision(3)}`;
      if (next !== skyKey) {
        skyKey = next;
        skyPass.render(renderer, skyTarget);
        return true;
      }
      return false;
    },
    dispose() {
      for (const p of [transmittancePass, multiPass, skyPass]) p.dispose();
      for (const rt of [transmittanceTarget, multiTarget, skyTarget]) rt.dispose();
    },
  };
}

/**
 * Transmittance (r, g, b) from height h (km) to space towards cos(zenith) mu, on the CPU: the colour of the sunlight.
 * Same medium as above.
 */
export function transmittanceToSpace(h, mu, haze = 1, ground = 6365) {
  const r = ground + h;
  const horizon = -Math.sqrt(Math.max(0, h * (2 * ground + h))) / r;
  const m = Math.max(mu, horizon);
  const c = (h - AIR.top) * (2 * ground + h + AIR.top);
  const b = r * m;
  const length = -b + Math.sqrt(Math.max(0, b * b - c));
  const depth = [0, 0, 0];
  const n = 48;
  let previous = 0;
  for (let i = 0; i < n; i++) {
    const next = ((i + 1) / n) ** 2;
    const s = ((previous + next) / 2) * length;
    const dt = (next - previous) * length;
    previous = next;
    const hi = Math.max(0, Math.sqrt(r * r + s * s + 2 * r * m * s) - ground);
    const dr = Math.exp(-hi / AIR.rayleighHeight);
    const dm = Math.exp(-hi / AIR.mieHeight) * haze;
    const dz = Math.max(0, 1 - Math.abs(hi - AIR.ozoneCenter) / AIR.ozoneWidth);
    for (let k = 0; k < 3; k++) depth[k] += (AIR.rayleigh[k] * dr + AIR.mieExtinction * dm + AIR.ozone[k] * dz) * dt;
  }
  const x = Math.min(1, Math.max(0, (mu - horizon + 0.0046) / 0.0092));
  const disc = x * x * (3 - 2 * x);
  return depth.map((d) => Math.exp(-d) * disc);
}
