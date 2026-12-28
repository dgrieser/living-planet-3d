/**
 * Light at a water surface, shared by the sea and the inland waters: the sky and the scene mirrored in it, the ground seen
 * through it, light scattered back by what floats in it, foam. The result is emission for a standard material that itself
 * only adds the glitter of the Sun and Moon, the lamps and the light on the foam.
 */
import * as THREE from 'three/webgpu';
import {
  Break, Fn, If, Loop, cameraPosition, clamp, dot, exp, float, int, max, mix, normalize, pmremTexture, pow, reflect, refract, screenUV, select, smoothstep, sqrt, vec2, vec3, vec4,
  viewportDepthTexture, viewportTexture,
} from 'three/tsl';
import { temporalNoise } from '../../core/noise.js';

const IOR = 1.333;
/** albedo of dense foam */
const FOAM = 0.82;

export function createOptics(ctx) {
  const { env, post, quality, scene } = ctx;
  const { cam } = post;
  /** Copies of the picture without the water, made when the first water surface is drawn. */
  const screen = quality.reflections;
  const colorCopy = new THREE.FramebufferTexture(1, 1);
  colorCopy.name = 'scene behind water';
  colorCopy.minFilter = THREE.LinearFilter;
  colorCopy.magFilter = THREE.LinearFilter;
  const depthCopy = new THREE.DepthTexture(1, 1, THREE.FloatType);
  depthCopy.name = 'depth behind water';
  const behind = viewportTexture(screenUV, null, colorCopy);
  const depthBehind = viewportDepthTexture(screenUV, null, depthCopy);
  const STEPS = { medium: 14, high: 24, ultra: 32 }[quality.id] ?? 14;

  /** camera-relative position → screen coordinate, view depth */
  const project = (p) => {
    const z = dot(p, cam.u.forward).toVar();
    const d = max(z, 0.01);
    const x = dot(p, cam.u.right).div(d.mul(cam.u.tan.x)).sub(cam.u.jitter.x);
    const y = dot(p, cam.u.up).div(d.mul(cam.u.tan.y)).sub(cam.u.jitter.y);
    return vec3(x.add(1).mul(0.5), float(1).sub(y).mul(0.5), z);
  };
  const depthAt = (uv) => cam.linear(depthBehind.sample(uv).r);

  /** Beyond the picture's sides the scene goes on as its mirror image, above it as its last row: a guess that hides where the picture ends. */
  const BEYOND = 0.3;
  const folded = (q) => vec2(float(1).sub(q.x.abs().oneMinus().abs()), max(q.y, 0.001));

  /** Follows a mirrored ray through the depth picture. @returns {Node<vec4>} colour, how certain the hit is */
  const trace = Fn(([start, dir, reach, steps]) => {
    const out = vec4(0).toVar();
    const noise = temporalNoise(env, 7).toVar();
    const before = float(0).toVar();
    Loop({ start: int(0), end: steps, type: 'int', condition: '<' }, ({ i }) => {
      const k = float(i).add(noise).div(float(steps));
      const t = k.mul(k).mul(reach).toVar();
      const q = project(start.add(dir.mul(t))).toVar();
      If(q.z.lessThan(0.1).or(q.x.sub(0.5).abs().greaterThan(0.5 + BEYOND)).or(q.y.lessThan(-BEYOND)).or(q.y.greaterThan(1)), () => { Break(); });
      const gap = q.z.sub(depthAt(folded(q))).toVar();
      If(gap.greaterThan(0).and(gap.lessThan(t.sub(before).mul(1.6).add(0.4).add(t.mul(0.03)))), () => {
        const lo = before.toVar();
        const hi = t.toVar();
        for (let r = 0; r < 4; r++) {
          const mid = lo.add(hi).mul(0.5).toVar();
          const m = project(start.add(dir.mul(mid))).toVar();
          const inside = m.z.greaterThan(depthAt(folded(m))).toVar();
          hi.assign(select(inside, mid, hi));
          lo.assign(select(inside, lo, mid));
        }
        const at = project(start.add(dir.mul(hi))).toVar();
        const over = max(at.x.sub(0.5).abs().sub(0.5), at.y.negate());
        out.assign(vec4(behind.sample(folded(at)).rgb, smoothstep(BEYOND, BEYOND * 0.3, over).mul(smoothstep(0, 0.06, at.y.oneMinus()))));
        Break();
      });
      before.assign(t);
    });
    return out;
  });

  /** Irradiance on level water: from the Sun or Moon as far as it enters the water, from the sky. */
  const daylight = (position, up) => {
    const cloud = ctx.shadow.cloud ? ctx.shadow.cloud(position) : float(1);
    const height = max(dot(env.lightDir, up), 0).toVar();
    // a low Sun is mirrored away instead of lighting the water
    return {
      sun: env.lightColor.mul(height).mul(float(1).sub(pow(height.oneMinus(), 5))).mul(cloud).toVar(),
      sky: pmremTexture(scene.environment, up, float(1)).rgb.mul(1.1 * Math.PI).toVar(),
    };
  };

  /**
   * @param {object} s nodes: light (of daylight()), position (drawing frame), eye (unit vector to the camera), distance, up, normal, variance (of the slopes
   *   too fine to see), depth (m of water below), extinction (1/m, rgb), body (albedo of deep water), foam 0 … 1, foamLight
   *   (brightness of its pattern), glow (extra light through the crests), caustics (factor),
   *   mirror: trace the scene?
   *   measured: take the depth from the picture of the ground instead, bed: recolours that picture, bottomColor: albedo of the ground for devices without that picture
   * @returns emission, foam colour for the lit material, roughness
   */
  function shade({ light, position, eye, distance, up, normal, variance, depth, extinction, body, foam, foamLight, glow = vec3(0), caustics = null, mirror = true, measured = false, bed = null, bottomColor }) {
    const sigma = sqrt(variance).toVar();
    const rough = sqrt(sqrt(variance.mul(2))).toVar();
    const level = max(dot(eye, up), 0.015).toVar();
    const flat = eye.sub(up.mul(level)).toVar();
    // at a grazing view only the sides of the ripples that face the eye are seen
    const steep = sigma.mul(sqrt(level.mul(level).oneMinus()).div(level)).toVar();
    const seen = normalize(normal.add(flat.mul(sigma.mul(steep).div(steep.add(1.2))))).toVar();
    const facing = max(dot(eye, normal), 0.02).toVar();
    // mean Fresnel reflectance of a rough sea (Bruneton et al. 2010)
    const fresnel = pow(facing.oneMinus(), exp(sigma.mul(-2.69)).mul(5)).div(pow(sigma, 1.5).mul(22.7).add(1)).mul(0.98).add(0.02).toVar();

    const mirrored = reflect(eye.negate(), seen).toVar();
    const rise = dot(mirrored, up).toVar();
    // rays that would go down hit another wave first and leave a little higher
    mirrored.assign(normalize(mirrored.add(up.mul(max(float(0.02).sub(rise), 0).mul(1.6)))));
    const sky = pmremTexture(scene.environment, mirrored, clamp(rough, 0, 0.6)).rgb.toVar();
    const reflection = sky.toVar();
    const relative = position.sub(cameraPosition).toVar();
    if (screen && mirror) {
      If(rough.lessThan(0.46).and(distance.lessThan(2500)), () => {
        // waves blur the picture: fewer steps do
        const steps = int(mix(float(STEPS), float(STEPS * 0.4), smoothstep(0.15, 0.34, rough))).toVar();
        const hit = trace(relative.add(up.mul(0.02)), mirrored, distance.mul(1.6).add(70), steps).toVar();
        reflection.assign(mix(sky, hit.rgb, hit.a.mul(smoothstep(0.46, 0.34, rough)).mul(smoothstep(2500, 1500, distance))));
      });
    }

    const scattered = body.mul(light.sun.add(light.sky)).div(Math.PI).add(glow).toVar();
    const down = refract(eye.negate(), normal, 1 / IOR).toVar();
    const inclination = max(dot(down, up).negate(), 0.35).toVar();
    const under = scattered.toVar();
    const water = depth.toVar();
    const ground = vec3(0).toVar();
    If(depth.lessThan(9), () => {
      if (screen) {
        const at = project(relative.add(down.mul(depth.div(inclination)))).toVar();
        const uv = at.xy.toVar();
        const point = cam.ray(uv).mul(depthAt(uv)).toVar();
        // something in front of the water, or the picture's edge: look straight through instead
        const wrong = dot(point.sub(relative), up).greaterThan(0.02).or(uv.x.lessThan(0)).or(uv.y.lessThan(0)).or(uv.x.greaterThan(1)).or(uv.y.greaterThan(1));
        uv.assign(select(wrong, screenUV, uv));
        ground.assign(bed ? bed(behind.sample(uv).rgb) : behind.sample(uv).rgb);
        if (measured) water.assign(clamp(dot(relative.sub(cam.ray(uv).mul(depthAt(uv))), up), 0, max(depth.mul(3), 0.3)));
      } else ground.assign(bottomColor.mul(light.sun.add(light.sky)).div(Math.PI));
      if (caustics) ground.mulAssign(caustics);
      const path = water.mul(float(1).div(inclination).add(1.15));
      under.assign(mix(scattered, ground, exp(extinction.mul(path).negate())));
    });
    const lit = light.sky.div(Math.PI).add(light.sun.mul(0.04)).mul(FOAM).mul(foamLight);
    const emission = under.mul(fresnel.oneMinus()).add(reflection.mul(fresnel));
    return {
      emission: mix(emission, lit, foam),
      foam: vec3(FOAM).mul(foamLight).mul(foam),
      roughness: mix(clamp(rough, 0.09, 0.62), float(0.9), foam),
      reflection, fresnel, water,
    };
  }

  return {
    shade, daylight,
    dispose() {
      colorCopy.dispose();
      depthCopy.dispose();
    },
  };
}
