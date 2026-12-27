/**
 * Everything in the sky that is not air: the Sun's disc, the Moon with its real phase, orientation and earthshine, the
 * naked-eye stars, the planets, the Milky Way and the domes of light over the towns.
 *
 * The stars are small sprites drawn into a buffer of their own, over the Milky Way and behind the Moon; the composite pass adds
 * it (one texture: there is little room left) and the Sun to the sky pixels behind the clouds. All radiances are physical × exposure, so the day outshines the stars by itself; discs that
 * would only be white blobs are held back until their surface shows.
 */
import * as THREE from 'three/webgpu';
import * as Astronomy from 'astronomy-engine';
import {
  Fn, If, asin, atan, attribute, clamp, dot, exp, float, length, log2, max, min, mix, normalize, positionGeometry, renderGroup, saturate, screenUV, select, sin, smoothstep, sqrt, texture,
  uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { createTarget } from '../core/pass.js';
import { loadBundle } from '../core/bundle.js';
import { DATA_URL } from '../data/sources.js';

const RAD = Math.PI / 180;
/** illuminance of a star of magnitude 0 outside the atmosphere (klux) */
const STAR_KLUX = 2.54e-9;
const STAR_GAIN = 6;
const SUN_RADIANCE = 128 / 6.8e-5; // kcd/m²
const MOON_RADIANCE = 4.2; // kcd/m², full Moon
/** the disc is never exposed brighter than this, so that its seas can be seen */
const MOON_SHOWN = 2.4;
const MILKY_WAY_RADIANCE = 1.7e-5; // kcd/m² where the map is 1; generous, like the eye after half an hour in the dark
/** ambient light of a moonless night, in units of env.nightSky: more than there is, as the eye makes more of it than a camera */
const STARLIGHT = 3;
const STRIDE = 8;
const PLANETS = [
  // name, colour, radiance is taken from the magnitude of the day
  ['Venus', [1, 0.97, 0.88]], ['Jupiter', [1, 0.94, 0.84]], ['Mars', [1, 0.62, 0.38]], ['Saturn', [1, 0.89, 0.68]], ['Mercury', [1, 0.92, 0.84]],
];
/** Towns that light up the night sky: [latitude, longitude, inhabitants in thousands]. */
const TOWNS = {
  luebbecke: [[52.3066, 8.6205, 26], [52.377, 8.616, 25], [52.289, 8.917, 82], [52.19, 8.65, 160]],
  fanoe: [[55.476, 8.452, 72], [55.62, 8.48, 14], [55.33, 8.77, 8], [55.445, 8.405, 2]],
};

const clampNumber = (x, a, b) => Math.min(b, Math.max(a, x));

/** Linear colour of a star from its colour index B − V (temperature after Ballesteros 2012), brightest channel 1. */
export function starColor(bv, out = []) {
  const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const planck = (nm) => (1 / nm ** 5) / (Math.exp(1.4388e7 / (nm * t)) - 1);
  const white = (nm) => (1 / nm ** 5) / (Math.exp(1.4388e7 / (nm * 6500)) - 1);
  const c = [610, 550, 465].map((nm) => planck(nm) / white(nm));
  const m = Math.max(...c);
  for (let i = 0; i < 3; i++) out[i] = c[i] / m;
  return out;
}

/** Refraction near the horizon (degrees) for a geometric altitude in degrees (Bennett / Sæmundsson). */
export const refraction = (altitude) => (altitude < -2 ? 0 : 1.02 / Math.tan((altitude + 10.3 / (altitude + 5.11)) * RAD) / 60) * clampNumber((altitude + 2) / 1.2, 0, 1);

export async function create(ctx) {
  const { env, light, atmosphere, post, frame, view, renderer } = ctx;
  const vector = () => uniform(new THREE.Vector3()).setGroup(renderGroup);
  const disc = () => ({ dir: vector(), right: vector(), up: vector(), /** 1 / tan(radius), vertical stretch, radius in pixels */ shape: vector() });
  const sun = disc();
  const moon = disc();
  const u = {
    // EQJ axes in the drawing frame; dot products with them turn a direction into J2000
    x: vector(), y: vector(), z: vector(),
    moonX: vector(), moonY: vector(), moonZ: vector(),
    moonColor: vector(), earthshine: uniform(0).setGroup(renderGroup), moonGlow: uniform(0).setGroup(renderGroup),
    /** the Moon in front of the Sun: centre in units of the Sun's radius, its radius in the same units */
    eclipse: uniform(new THREE.Vector3(9, 9, 1)).setGroup(renderGroup),
    /** amount of air above the camera, 0 in space */
    air: uniform(1).setGroup(renderGroup),
    night: uniform(0).setGroup(renderGroup),
    starSize: uniform(new THREE.Vector2(1, 1)).setGroup(renderGroup),
    starScale: uniform(1).setGroup(renderGroup),
    pixel: uniform(0.001).setGroup(renderGroup),
  };
  const towns = uniformArray(Array.from({ length: 4 }, () => new THREE.Vector4(1, 0, 0, 1)), 'vec4').setGroup(renderGroup);

  // --- textures ------------------------------------------------------------------------------------------------------
  const blank = () => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; };
  const moonMap = texture(blank());
  const milkyWay = texture(blank());
  let loading = 0;
  function loadMap(node, file) {
    loading++;
    new THREE.ImageBitmapLoader().setOptions({ colorSpaceConversion: 'none' }).load(`${DATA_URL}global/${file}`, (bitmap) => {
      const t = new THREE.Texture(bitmap);
      t.name = file;
      t.colorSpace = THREE.SRGBColorSpace;
      t.flipY = false;
      t.wrapS = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.needsUpdate = true;
      node.value.dispose();
      node.value = t;
      loading--;
    }, undefined, () => { loading--; });
  }
  loadMap(moonMap, 'moon.webp');

  // --- stars and planets -----------------------------------------------------------------------------------------------
  const stars = new THREE.Scene();
  let starMesh = null;
  let starTarget = null;
  const starTexture = texture(blank());
  const starsOn = uniform(0).setGroup(renderGroup);
  let moonUp = false;

  async function loadStars() {
    const bundle = await loadBundle(`${DATA_URL}global/stars.bin.gz`).catch(() => null);
    const count = bundle?.data.mag.length ?? 0;
    const data = new Float32Array((PLANETS.length + count) * STRIDE);
    const color = [];
    PLANETS.forEach(([, c], i) => data.set([0, 0, 1, 0, ...c, -1], i * STRIDE));
    for (let i = 0; i < count; i++) {
      const o = (PLANETS.length + i) * STRIDE;
      const { dir, mag, bv } = bundle.data;
      starColor(Number.isFinite(bv[i]) ? bv[i] : 0.5, color);
      data.set([dir[i * 3], dir[i * 3 + 1], dir[i * 3 + 2], 10 ** (-0.4 * mag[i]), ...color, (i * 0.61803) % 1], o);
    }
    const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute('star', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute('tint', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
    geometry.instanceCount = data.length / STRIDE;

    const material = new THREE.NodeMaterial();
    material.name = 'stars';
    material.transparent = true;
    material.blending = THREE.AdditiveBlending;
    material.depthTest = material.depthWrite = false;
    const corner = varying(vec2(0), 'vStarCorner');
    const value = varying(vec3(0), 'vStarValue');
    const halo = varying(float(0), 'vStarHalo');
    material.vertexNode = Fn(() => {
      const star = attribute('star', 'vec4');
      const tint = attribute('tint', 'vec4');
      const d = u.x.mul(star.x).add(u.y.mul(star.y)).add(u.z.mul(star.z)).toVar();
      const mu = dot(d, atmosphere.basis.up).toVar();
      // the thicker the air the dimmer, the redder and the more restless
      const mass = float(1).div(max(mu, 0).add(exp(max(mu, 0).mul(-11)).mul(0.025))).mul(u.air).toVar();
      const through = exp(vec3(0.075, 0.12, 0.22).mul(env.haze.mul(0.35).add(0.65)).mul(mass).negate());
      const phase = tint.w.mul(97).toVar();
      const t = env.time;
      const wobble = (k) => sin(t.mul(11.3).add(phase.mul(7)).add(k)).mul(sin(t.mul(7.1).add(phase.mul(3)).add(k * 1.7))).add(sin(t.mul(17.9).add(phase)).mul(0.5));
      const restless = select(tint.w.lessThan(0), float(0.05), float(0.35)).mul(min(mass.mul(0.16), 1.1));
      const twinkle = max(vec3(1).add(vec3(wobble(0), wobble(0.7), wobble(1.4)).mul(restless)), 0.12);
      const flux = star.w.mul(u.starScale).toVar();
      value.assign(tint.rgb.mul(flux).mul(through).mul(twinkle));
      // bright stars spill over
      const spill = saturate(log2(max(flux, 1e-6)).add(1).div(7)).toVar();
      halo.assign(spill);
      const size = float(3.1).add(spill.mul(9)).toVar();
      corner.assign(positionGeometry.xy.mul(size));
      const z = dot(d, cam.u.forward).toVar();
      const ndc = vec2(dot(d, cam.u.right), dot(d, cam.u.up)).div(max(z, 1e-3)).div(cam.u.tan).sub(cam.u.jitter);
      return select(z.greaterThan(0.02).and(value.g.greaterThan(4e-4)), vec4(ndc.add(positionGeometry.xy.mul(size).mul(u.starSize)), 0.5, 1), vec4(3, 3, 0.5, 1));
    })();
    material.fragmentNode = Fn(() => {
      const r2 = dot(corner, corner);
      const core = exp(r2.mul(-1.05));
      const glow = exp(sqrt(r2).mul(-0.85)).mul(halo.mul(halo)).mul(0.06).mul(smoothstep(0, 1, float(1).sub(sqrt(r2).div(float(3.1).add(halo.mul(9))))));
      return vec4(value.mul(core.add(glow)), 1);
    })();
    starMesh = new THREE.Mesh(geometry, material);
    starMesh.frustumCulled = false;
    starMesh.name = 'stars';
    stars.add(starMesh);
  }

  let planetTime = NaN;
  /** Positions and brightness of the planets, every ten minutes of simulated time. */
  function updatePlanets(date) {
    if (Math.abs(+date - planetTime) < 600000) return;
    planetTime = +date;
    const { data } = starMesh.geometry.attributes.star;
    PLANETS.forEach(([name], i) => {
      const v = Astronomy.GeoVector(Astronomy.Body[name], date, true);
      const r = Math.hypot(v.x, v.y, v.z);
      data.array.set([v.x / r, v.y / r, v.z / r, 10 ** (-0.4 * Astronomy.Illumination(Astronomy.Body[name], date).mag)], i * STRIDE);
    });
    data.needsUpdate = true;
  }

  // --- Milky Way, town glow and Moon, in the same buffer --------------------------------------------------------------
  const { cam } = post;
  /** Position on a disc in units of its radius. */
  const onDisc = (body, dir) => vec2(dot(dir, body.right), dot(dir, body.up).mul(body.shape.y)).mul(body.shape.x);
  /** A quad in clip space whose fragments know their direction. */
  function skyQuad(name, vertexNode, radiance, blend) {
    const material = new THREE.NodeMaterial();
    material.name = name;
    material.depthTest = material.depthWrite = false;
    if (blend) {
      material.transparent = true;
      material.blending = THREE.CustomBlending;
      material.blendSrc = THREE.OneFactor;
      material.blendDst = THREE.OneMinusSrcAlphaFactor;
    }
    material.vertexNode = vertexNode;
    material.fragmentNode = Fn(() => radiance(normalize(cam.ray(screenUV)).toVar()))();
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.visible = false;
    stars.add(mesh);
    return mesh;
  }
  const background = skyQuad('milky way', vec4(positionGeometry.xy, 0.5, 1), (dir) => {
    const mu = dot(dir, atmosphere.basis.up).toVar();
    const e = vec3(dot(dir, u.x), dot(dir, u.y), dot(dir, u.z)).toVar();
    const map = vec2(float(0.5).sub(atan(e.y, e.x).div(2 * Math.PI)), float(0.5).sub(asin(clamp(e.z, -1, 1)).div(Math.PI)));
    // the photograph's brown dust looks cooler to the eye in the dark
    const photo = milkyWay.sample(map).level(0.6).rgb.toVar();
    const band = mix(photo, dot(photo, vec3(0.3, 0.5, 0.2)).mul(vec3(0.86, 1, 1.22)), 0.55);
    const mass = float(1).div(max(mu, 0).add(exp(max(mu, 0).mul(-11)).mul(0.025))).mul(u.air);
    const glow = band.mul(exp(vec3(0.09, 0.13, 0.22).mul(mass).negate())).mul(env.exposure.mul(MILKY_WAY_RADIANCE)).toVar();
    // town domes: warm light low above the horizon
    const flat = dir.xz.div(max(length(dir.xz), 1e-3)).toVar();
    for (let i = 0; i < 4; i++) {
      const town = towns.element(i);
      const across = float(1).sub(dot(flat, town.xy)).div(town.w);
      glow.addAssign(vec3(1, 0.7, 0.42).mul(town.z.mul(exp(across.negate())).mul(exp(max(mu, 0).mul(-7.5).div(town.w.add(0.55)))).mul(env.exposure).mul(u.air)));
    }
    return vec4(glow.mul(u.night), 0);
  });
  background.renderOrder = -1;
  const moonQuad = skyQuad('moon', Fn(() => {
    const z = dot(moon.dir, cam.u.forward).toVar();
    const centre = vec2(dot(moon.dir, cam.u.right), dot(moon.dir, cam.u.up)).div(max(z, 1e-3)).div(cam.u.tan).sub(cam.u.jitter);
    const size = float(1.15).div(moon.shape.x).div(max(z.mul(z), 1e-3)).div(cam.u.tan);
    return select(z.greaterThan(0.1), vec4(centre.add(positionGeometry.xy.mul(size)), 0.5, 1), vec4(3, 3, 0.5, 1));
  })(), (dir) => {
    const p = onDisc(moon, dir).toVar();
    const r2 = dot(p, p).toVar();
    const cover = saturate(float(1).sub(sqrt(r2)).mul(moon.shape.z).add(0.5));
    const toEye = sqrt(max(float(1).sub(r2), 0)).toVar();
    const n = moon.right.mul(p.x).add(moon.up.mul(p.y)).sub(moon.dir.mul(toEye)).toVar();
    const lon = atan(dot(n, u.moonY), dot(n, u.moonX));
    const lat = asin(clamp(dot(n, u.moonZ), -1, 1));
    const lod = max(log2(float(163).div(moon.shape.z)), 0);
    const ground = moonMap.sample(vec2(lon.div(2 * Math.PI).add(0.5), float(0.5).sub(lat.div(Math.PI)))).level(lod).rgb;
    // seas and highlands: more contrast than the eye would find on so small a disc
    const albedo = ground.mul(ground).mul(2.6).add(ground.mul(0.35)).toVar();
    // dusty ground scatters back: the full Moon is as bright at the rim as in the middle (Lommel–Seeliger)
    const toSun = dot(n, env.sunDir).toVar();
    const lit = max(toSun, 0).div(max(toSun, 0).add(toEye).add(0.02)).mul(2).mul(smoothstep(-0.02, 0.1, toSun));
    const surface = u.moonColor.mul(albedo).mul(lit).add(u.moonColor.mul(vec3(0.7, 0.9, 1.25)).mul(albedo.mul(u.earthshine)));
    return vec4(surface.mul(cover), cover);
  }, true);
  moonQuad.renderOrder = 1;

  // --- the layer in the composite pass --------------------------------------------------------------------------------
  post.addLayer({
    order: -100, // behind the clouds
    before() {
      const night = u.night.value > 0;
      if (starMesh) starMesh.visible = night;
      background.visible = night;
      moonQuad.visible = moonUp;
      starsOn.value = night || moonUp ? 1 : 0;
      if (!starsOn.value) return;
      const { width, height } = post.size;
      starTarget ??= createTarget('stars', width, height);
      if (starTarget.width !== width || starTarget.height !== height) starTarget.setSize(width, height);
      starTexture.value = starTarget.texture;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(starTarget);
      renderer.render(stars, ctx.camera);
      renderer.setRenderTarget(previous);
    },
    apply(color, { dir, isSky, uv, mu }) {
      If(isSky, () => {
        const add = vec3(0).toVar();
        const nearMoon = dot(dir, moon.dir).greaterThan(0.95).toVar();
        If(starsOn.greaterThan(0).and(u.night.greaterThan(0).or(nearMoon)), () => { add.assign(starTexture.sample(uv).rgb); });
        If(nearMoon, () => {
          const outside = max(length(onDisc(moon, dir)).sub(1), 0).toVar();
          add.addAssign(u.moonColor.mul(u.moonGlow).mul(exp(outside.mul(-0.42)).mul(0.03).add(exp(outside.mul(-0.09)).mul(0.0045))));
        });

        // the Sun
        const cosSun = dot(dir, sun.dir);
        If(cosSun.greaterThan(0.99), () => {
          const p = onDisc(sun, dir).toVar();
          const r = length(p).toVar();
          const cover = saturate(float(1).sub(r).mul(sun.shape.z).add(0.5)).toVar();
          If(cover.greaterThan(0), () => {
            // darker and redder towards the limb
            const height = sqrt(max(float(1).sub(r.mul(r)), 0));
            const limb = vec3(1).sub(vec3(0.42, 0.56, 0.72).mul(float(1).sub(height)));
            const shadow = saturate(length(p.sub(u.eclipse.xy)).sub(u.eclipse.z).mul(sun.shape.z).add(0.5));
            const air = atmosphere.transmittance(atmosphere.uniforms.height, mu).toVar();
            const strongest = max(air.r, 1e-6);
            // low in the haze the disc is dim enough to be looked at
            const cap = mix(float(7), float(420), smoothstep(0.02, 0.42, air.g));
            const value = cap.mul(float(1).sub(exp(strongest.mul(env.exposure).mul(SUN_RADIANCE).div(cap).negate())));
            add.addAssign(air.div(strongest).mul(limb).mul(value).mul(cover).mul(shadow));
          });
        });
        color.addAssign(add);
      });
    },
  });

  // the light of stars, Milky Way and towns on the land; without it a moonless night would be a black hole
  ctx.environment.addLayer((dir, color) => color.add(env.nightSky.mul(STARLIGHT)));

  // --- state of the instant -------------------------------------------------------------------------------------------------
  const up = new THREE.Vector3();
  const v = new THREE.Vector3();
  const north = new THREE.Vector3();
  const node = new THREE.Vector3();
  const mx = new THREE.Vector3();
  let moonTime = NaN;

  /** Shows a body where refraction lifts it to; the disc is `magnify` times larger. @returns altitude in degrees */
  function place(body, dir, radius, magnify, air) {
    const altitude = Math.asin(clampNumber(dir.dot(up), -1, 1)) / RAD;
    const lift = refraction(altitude) * air;
    body.up.value.copy(up).addScaledVector(dir, -up.dot(dir));
    if (body.up.value.lengthSq() < 1e-6) body.up.value.set(1, 0, 0).addScaledVector(dir, -dir.x);
    body.up.value.normalize();
    body.dir.value.copy(dir).multiplyScalar(Math.cos(lift * RAD)).addScaledVector(body.up.value, Math.sin(lift * RAD)).normalize();
    body.up.value.addScaledVector(body.dir.value, -body.up.value.dot(body.dir.value)).normalize();
    body.right.value.crossVectors(body.dir.value, body.up.value).normalize();
    // the lower limb is lifted more than the upper one
    const squash = 1 + ((refraction(altitude - 0.25) - refraction(altitude + 0.25)) / 0.53) * air;
    const pixels = (radius * magnify) / u.pixel.value;
    body.shape.value.set(1 / (radius * magnify), squash, Math.max(0.5, pixels));
    return altitude + lift;
  }

  /** Axes of the Moon's own frame (prime meridian, east, north) in J2000, then in the drawing frame. */
  function orientMoon(date) {
    if (Math.abs(+date - moonTime) > 60000) {
      moonTime = +date;
      const axis = Astronomy.RotationAxis(Astronomy.Body.Moon, date);
      north.set(axis.north.x, axis.north.y, axis.north.z).normalize();
      const ra = axis.ra * 15 * RAD;
      node.set(-Math.sin(ra), Math.cos(ra), 0);
      v.crossVectors(north, node);
      mx.copy(node).multiplyScalar(Math.cos(axis.spin * RAD)).addScaledVector(v, Math.sin(axis.spin * RAD));
    }
    u.moonX.value.copy(mx).transformDirection(light.starMatrix);
    u.moonZ.value.copy(north).transformDirection(light.starMatrix);
    u.moonY.value.crossVectors(u.moonZ.value, u.moonX.value);
  }

  const townPlaces = (TOWNS[ctx.areaId] ?? []).map(([lat, lon, people]) => ({ at: new THREE.Vector3(...frame.fromLonLat(lon, lat, 0)), people }));
  let requested = false;

  return {
    /** Direction in which Sun and Moon appear (refraction included, drawing frame) and the size they are drawn at (tangent of the radius). */
    sun, moon,
    get idle() { return loading === 0 && (!requested || starMesh !== null); },
    update(tick) {
      const { height, date, camera } = tick;
      const e = light.starMatrix.elements;
      u.x.value.set(e[0], e[1], e[2]);
      u.y.value.set(e[4], e[5], e[6]);
      u.z.value.set(e[8], e[9], e[10]);
      up.copy(view.position).sub(view.center).normalize();
      const air = Math.exp(-Math.max(0, height) / 8400);
      u.air.value = air;
      const { width, height: h } = post.size;
      u.pixel.value = (2 * Math.tan((camera.fov * RAD) / 2)) / h;

      // a screen shows 60° within a third of that angle of our own view: discs keep the size they have to the eye
      const sunSize = clampNumber(camera.fov / 45, 1, 1.35);
      const apart = light.sun.dir.angleTo(light.moon.dir) / RAD;
      const moonSize = apart < 3 ? sunSize + (clampNumber(camera.fov / 30, 1, 2) - sunSize) * clampNumber((apart - 1) / 2, 0, 1) : clampNumber(camera.fov / 30, 1, 2);
      const moonRadius = 0.004526; // rad, mean distance; ± 6 % over the month
      const sunAltitude = place(sun, light.sun.dir, 0.004654, sunSize, air);
      const moonAltitude = place(moon, light.moon.dir, moonRadius, moonSize, air);
      if (apart < 1.2) {
        v.copy(light.moon.dir).addScaledVector(light.sun.dir, -light.moon.dir.dot(light.sun.dir));
        u.eclipse.value.set(v.dot(sun.right.value) / 0.004654, v.dot(sun.up.value) / 0.004654, moonRadius / 0.004654);
      } else u.eclipse.value.set(9, 9, 1);

      moonUp = moonAltitude > -1 || air < 0.5;
      orientMoon(date);
      const exposure = env.exposure.value;
      const phase = light.moon.fraction;
      const t = light.moon.transmittance;
      const strongest = Math.max(t[0], 1e-5);
      const radiance = MOON_RADIANCE * (0.35 + 0.65 * phase) * exposure * (air > 0.5 ? strongest : 1);
      const shown = (radiance * MOON_SHOWN) / (radiance + MOON_SHOWN);
      u.moonColor.value.set(1, 0.4 + 0.6 * (t[1] / strongest), 0.15 + 0.85 * (t[2] / strongest)).multiplyScalar(shown);
      u.earthshine.value = 0.03 * (1 - phase) ** 1.5 * clampNumber((-sunAltitude + 2) / 8, 0, 1);
      u.moonGlow.value = phase * clampNumber(-sunAltitude / 6, 0, 1) * (0.5 + 0.5 * Math.min(3, env.haze.value)) * air;

      // stars come out as the exposure opens; from space they show faintly beside the bright Earth
      const dark = clampNumber((-sunAltitude - 1) / 5, 0, 1);
      const space = clampNumber((height - 60000) / 200000, 0, 1);
      u.night.value = Math.max(dark, space);
      if (u.night.value > 0) {
        if (!requested) {
          requested = true;
          loadStars();
          loadMap(milkyWay, 'milkyway.webp');
        }
        const px = clampNumber(h / 900, 0.8, 1.9) * 0.95; // radius of a star's image in pixels
        u.starSize.value.set((2 * px) / width, (2 * px) / h);
        const area = 3.0 * (px * u.pixel.value) ** 2;
        const bright = STAR_KLUX * STAR_GAIN * Math.max(exposure, space * 900);
        u.starScale.value = (u.night.value * bright) / Math.max(area, 1.6e-6);
        if (starMesh) updatePlanets(date);
        townPlaces.forEach(({ at, people }, i) => {
          v.copy(at).sub(view.position);
          const km = Math.max(2.2, Math.hypot(v.x, v.z) / 1000);
          const l = Math.hypot(v.x, v.z) || 1;
          towns.array[i].set(v.x / l, v.z / l, 2.4e-6 * people * km ** -2.1 * (1 + env.cloudCover.value.x), clampNumber(2.4 / km, 0.06, 0.9));
        });
      }
    },
    dispose() {
      starTarget?.dispose();
      starMesh?.geometry.dispose();
      starMesh?.material.dispose();
      for (const mesh of [background, moonQuad]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      moonMap.value.dispose();
      milkyWay.value.dispose();
    },
  };
}
