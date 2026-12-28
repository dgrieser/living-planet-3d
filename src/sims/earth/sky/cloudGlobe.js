/**
 * The clouds of the whole Earth as one lit shell, for everything the volume around the camera does not reach: beyond its
 * edge, and from orbit alone.
 *
 * Where they are comes from the weather module's satellite picture (sky/globalClouds.js) or, without it, from a climatological
 * field drawn here once. A picture has some ten kilometres per pixel; what is smaller is made of the volumes' own noise,
 * sampled in three dimensions so that it knows no poles and no seams. Around the area the shell takes over the cover and the
 * very pattern of the local clouds as the camera comes down, so that every cloud is in its place when the volume appears.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, float, vec2, vec3, vec4, uniform, texture, screenUV, acos, atan, clamp, cos, cross, dot, exp, log2, max, min, mix, normalize, saturate, sin,
  smoothstep, sqrt, renderGroup,
} from 'three/tsl';
import { createPass, createTarget } from '../core/pass.js';
import { WGS84 } from '../model/geodesy.js';

const STRETCH = WGS84.a / WGS84.b;
const CIRCUMFERENCE = 2 * Math.PI * WGS84.a;
/** height of the shell (m) */
const HEIGHT = 6500;
/** the volume ends here (m), see clouds.js */
const REACH = [90000, 160000];
/** octaves of the detail: size of a tile of the shape volume (m), weight */
const DETAIL = [[1.9e6, 0.34], [430000, 0.3], [97000, 0.25], [23000, 0.2], [6100, 0.17]];
/** camera heights (m) between which the shell gives up the volume's own clouds */
const LOCAL = [60000, 170000];
/** distances from the area (m) over which the same happens on the ground … over which the weather becomes the satellite's */
const PATTERN = [140000, 280000];
const AROUND = [200000, 650000];
const FIELD = [1024, 512];

/** Storms of the middle latitudes (longitude, latitude in degrees, size as an angle in radians, turns): where cyclones like to be. */
const STORMS = [
  [-32, 56, 0.24, 2.6], [-62, 44, 0.17, 2.1], [8, 62, 0.16, 1.9], [172, 48, 0.24, 2.5], [-140, 52, 0.21, 2.3], [95, 58, 0.17, 1.6], [-102, 45, 0.14, 1.6],
  [-25, -54, 0.23, -2.5], [40, -52, 0.2, -2.2], [92, -56, 0.23, -2.6], [150, -50, 0.18, -2.1], [-150, -57, 0.24, -2.4], [-95, -52, 0.2, -2.2], [133, 21, 0.09, 3.2],
];

/** Cover r, height of the tops g by climate: the rains of the tropics, dry belts, fronts wound around the lows further north and south. */
function createField(shapeTex) {
  const target = createTarget('climate clouds', ...FIELD, { format: THREE.RGFormat, type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping });
  target.texture.generateMipmaps = true;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const direction = (lon, lat) => new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
  const pass = createPass('climate clouds', Fn(() => {
    const lon = screenUV.x.sub(0.5).mul(2 * Math.PI);
    const lat = float(0.5).sub(screenUV.y).mul(Math.PI).toVar();
    const p = vec3(cos(lat).mul(cos(lon)), cos(lat).mul(sin(lon)), sin(lat)).toVar();
    const wound = float(0).toVar();
    for (const [x, y, size, turns] of STORMS) {
      const c = direction((x * Math.PI) / 180, (y * Math.PI) / 180);
      const d = acos(clamp(dot(p, vec3(c.x, c.y, c.z)), -1, 1)).div(size).toVar();
      const k = exp(d.mul(d).mul(-1.1)).toVar();
      // turning the place around the low winds the fronts into spirals (Rodrigues)
      const angle = k.mul(turns);
      const axis = vec3(c.x, c.y, c.z);
      p.assign(p.mul(cos(angle)).add(cross(axis, p).mul(sin(angle))).add(axis.mul(dot(axis, p)).mul(float(1).sub(cos(angle)))));
      wound.addAssign(k);
    }
    const bands = vec3(p.x, p.y, p.z.mul(1.9)).toVar(); // fronts and trade winds draw the clouds out along the parallels
    const at = (f, o) => shapeTex.sample(bands.mul(f).add(o)).level(0).r;
    const n = at(0.31, 0.2).mul(0.5).add(at(0.73, 0.6).mul(0.3)).add(at(1.7, 0.1).mul(0.2)).toVar();
    const degrees = lat.mul(180 / Math.PI).toVar();
    const belt = (center, width) => exp(degrees.sub(center).div(width).pow2().negate());
    const cover = float(0.4).add(belt(6, 7).mul(0.22)).sub(belt(23, 10).mul(0.22)).sub(belt(-22, 9).mul(0.16)).add(belt(55, 14).mul(0.24)).add(belt(-56, 13).mul(0.36)).add(min(wound, 1).mul(0.14));
    const cloud = smoothstep(-0.04, 0.34, n.sub(float(0.78).sub(cover.mul(0.62)))).toVar();
    return vec4(cloud, cloud.mul(belt(6, 9).mul(0.6).add(min(wound, 1).mul(0.35)).add(0.25)), 0, 1);
  })());
  return { target, pass };
}

/**
 * @param {object} o  the parts of clouds.js the shell shares: uniforms, the camera, rays, the shape of the low deck, noise
 * @returns {Function & { update(tick): void, dispose(): void }} (color, info) for the composite pass
 */
export function createGlobe({ ctx, u, observer, rayFrame, crossings, column, broadAt, shapeTex, highTex }) {
  const { env, atmosphere, frame, renderer } = ctx;
  const shared = (value) => uniform(value).setGroup(renderGroup);
  const ecefX = shared(new THREE.Vector3(...frame.rotateEcef(1, 0, 0)));
  const ecefY = shared(new THREE.Vector3(...frame.rotateEcef(0, 1, 0)));
  const areaUp = shared(new THREE.Vector3(0, 1, 0));
  const pixel = shared(0.001);
  /** 0 … 1 the satellite's picture is there; 0 … 1 the local pattern counts */
  const real = shared(0);
  const local = shared(0);
  let field = null;
  let drawn = false;

  const layer = (color, info) => {
    const h0 = observer.height;
    const { scale, unit, mu, flat } = rayFrame(info.dir);
    const t = crossings(h0, mu, float(HEIGHT)).x.toVar();
    const share = float(1).sub(u.volume.mul(smoothstep(REACH[1], REACH[0], t))).mul(u.globe).toVar();
    If(mu.lessThan(0).and(t.greaterThan(0)).and(share.greaterThan(0.002)).and(info.isSky.or(info.distance.mul(scale).greaterThan(t))), () => {
      const radius = u.ground.add(HEIGHT);
      const n = u.up.mul(u.ground.add(h0)).add(unit.mul(t)).div(radius).toVar();
      const slant = max(dot(n, unit).negate(), 0.02).toVar();
      /** size of a pixel on the shell (m), between its two directions */
      const foot = t.mul(pixel).div(sqrt(slant)).toVar();
      const sun = normalize(env.sunDir.add(u.axis.mul(dot(env.sunDir, u.axis).mul(STRETCH - 1)))).toVar();
      const muSun = dot(n, sun).toVar();

      const uvOf = (p) => {
        const z = dot(p, u.axis);
        return vec2(atan(dot(p, ecefY), dot(p, ecefX)).div(2 * Math.PI).add(0.5), float(0.5).sub(atan(z.mul(STRETCH), sqrt(max(float(1).sub(z.mul(z)), 1e-8))).div(Math.PI)));
      };
      const satellite = ctx.modules?.weather?.globalClouds;
      const climate = texture(field.target.texture);
      const levelOf = (width) => log2(max(foot.div(CIRCUMFERENCE / width), 1));
      const cover = (p) => {
        const uv = uvOf(p).toVar();
        const c = climate.sample(uv).level(levelOf(FIELD[0])).rg;
        return satellite ? mix(c, satellite.sample(uv, levelOf(satellite.target.width)), real) : c;
      };
      const fades = DETAIL.map(([tile]) => smoothstep(tile / 26, tile / 110, foot).toVar());
      const detail = (p) => {
        let sum = float(0);
        DETAIL.forEach(([tile, weight], i) => {
          const s = shapeTex.sample(p.mul(WGS84.a / tile).add(0.17 * i)).level(0);
          sum = sum.add(s.r.mul(0.65).add(s.g.mul(0.35)).sub(0.47).mul(fades[i]).mul(weight));
        });
        return sum;
      };
      // the local weather has a ragged edge, not that of a disc
      const ragged = shapeTex.sample(n.mul(5.3)).level(0).r.sub(0.5).add(shapeTex.sample(n.mul(17).add(0.3)).level(0).r.sub(0.5).mul(0.5)).toVar();
      const away = acos(clamp(dot(n, areaUp), -1, 1)).mul(WGS84.a).toVar();
      const within = ([from, to], rough) => smoothstep(to, from, away.mul(ragged.mul(rough).add(1)));
      /** around the area the weather is that of the area, whatever the satellite saw */
      const here = within(AROUND, 1.6).toVar();
      const total = vec2(float(1).sub(u.cover.x.oneMinus().mul(u.cover.y.mul(0.85).oneMinus()).mul(u.cover.z.mul(0.4).oneMinus())), max(max(u.cover.x.mul(0.2), u.cover.y.mul(0.5)), u.cover.z.mul(0.7)));
      /** … and coming down, the clouds are those of the volume, seen flat */
      const near = local.mul(within(PATTERN, 0.8)).toVar();
      const q = observer.origin.xz.add(flat.mul(t)).toVar();
      /** pixels wider than a cloud see their mean */
      const blur = saturate(foot.div(900)).toVar();
      const pattern = (offset) => {
        const at = q.add(offset).toVar();
        const c = column(at, log2(max(foot.div(80), 1)), broadAt(at)).toVar();
        const warped = at.add(c.zw).toVar();
        const billow = shapeTex.sample(vec3(warped.x, u.base.sub(u.evolve), warped.y).div(5120)).level(0).rg.toVar();
        const swell = mix(billow.r, billow.g, 0.34).sub(0.5).mul(smoothstep(500, 90, foot)).mul(0.45);
        const body = smoothstep(blur.mul(-0.4).sub(0.045), blur.mul(0.4).add(0.54), c.x.mul(1.25).add(swell)).toVar();
        const low = float(1).sub(exp(body.mul(-4.5))).mul(step01(u.cover.x));
        const upper = highTex.sample(warped.div(61440)).level(log2(max(foot.div(60), 1)));
        const middle = smoothstep(0, 0.5, upper.b.sub(1).add(u.cover.y.mul(1.4)).mul(1.4).add(upper.g.sub(0.6).mul(0.5))).mul(step01(u.cover.y)).mul(0.85);
        const veil = smoothstep(-0.1, 0.7, upper.b.sub(1).add(u.cover.z.mul(1.2))).mul(upper.r.mul(0.9).add(0.1)).mul(step01(u.cover.z)).mul(0.6);
        return vec2(float(1).sub(low.oneMinus().mul(middle.oneMinus()).mul(veil.oneMinus())), max(sqrt(body).mul(c.y.mul(0.5).add(0.5)).mul(0.5), max(middle.mul(0.5), veil.mul(0.6))));
      };
      /** opacity, height of the top 0 … 1 */
      const cloudAt = (p, offset) => {
        const c = vec2(0).toVar();
        If(near.lessThan(0.999), () => {
          const wide = cover(p).toVar();
          // it takes the shapes of the wide weather around it, only denser or thinner
          const own = total.mul(clamp(ragged.mul(1.3).add(wide.x.mul(0.8)).add(0.5), 0.15, 1.35)).toVar();
          const s = mix(wide, own, here.mul(0.9)).toVar();
          const d = detail(p).toVar();
          // the noise eats into thin cloud and leaves thick cloud whole
          const body = saturate(s.x.add(d.mul(2.3).mul(saturate(s.x.mul(3.5))).mul(s.x.oneMinus().mul(0.8).add(0.2)))).toVar();
          c.assign(vec2(float(1).sub(exp(body.mul(body).mul(-4.2))), saturate(s.y.mul(0.75).add(d.mul(0.75)).add(0.25)).mul(body)));
        });
        If(near.greaterThan(0.001), () => { c.assign(mix(c, pattern(offset), near)); });
        return c;
      };
      const toSun = normalize(sun.sub(n.mul(muSun)).add(vec3(1e-6))).toVar();
      const reach = clamp(float(HEIGHT).div(max(muSun, 0.06)), HEIGHT * 0.4, 70000).max(foot.mul(1.3)).toVar();
      const c = cloudAt(n, vec2(0)).toVar();
      const ahead = cloudAt(normalize(n.add(toSun.mul(reach.div(WGS84.a)))), vec2(dot(toSun, u.east), dot(toSun, u.south)).mul(reach)).toVar();

      const day = smoothstep(-0.12, 0.05, muSun).toVar();
      // shadow of the clouds on the land and the sea
      const shadow = ahead.x.mul(share).mul(day).mul(smoothstep(0, 0.1, muSun)).mul(0.6);
      color.assign(color.sub(max(color.sub(info.air), 0).mul(shadow)));

      If(c.x.greaterThan(0.002), () => {
        // what rises above its surroundings is lit on the Sun's side and shades the other
        const relief = clamp(c.y.sub(ahead.y).mul(1.5).add(c.x.sub(ahead.x).mul(0.2)), -1, 1);
        const facing = saturate(max(muSun, 0).pow(0.8).add(0.03)).mul(float(1).add(relief.mul(mix(float(1.1), float(0.55), saturate(muSun)))));
        const incoming = (dir, e0) => atmosphere.transmittance(c.y.mul(8).add(3), dot(n, dir)).mul(e0);
        const direct = incoming(sun, env.sunE0).mul(facing).mul(vec3(0.255, 0.27, 0.29));
        const moon = incoming(env.moonDir, env.moonE0).mul(max(dot(n, env.moonDir), 0)).mul(0.25);
        const sky = env.sunE0.mul(vec3(0.0052, 0.0075, 0.0115)).mul(day).mul(max(muSun, 0).mul(1.4).add(0.12));
        // the air between the camera and the cloud, with the blue held back like over the land (post.js)
        const air = atmosphere.aerial(info.dir, t.div(scale), u.airSteps.add(4), info.noise);
        const veil = air.light.mul(mix(float(1), float(0.3), info.steep));
        const lit = direct.add(moon).add(sky).mul(mix(air.through, sqrt(air.through), info.steep)).add(veil);
        color.assign(mix(color, lit, c.x.mul(mix(float(0.96), float(1), smoothstep(0.5, 0.1, slant))).mul(share)));
      });
    });
  };
  const step01 = (c) => smoothstep(0.002, 0.04, c);

  return Object.assign((color, info) => {
    field ??= createField(shapeTex);
    layer(color, info);
  }, {
    update({ height }) {
      if (u.globe.value <= 0) return;
      const weather = ctx.modules?.weather?.globalClouds;
      real.value = weather?.status.ready ? 1 : 0;
      const smooth = (x) => x * x * (3 - 2 * x);
      local.value = 1 - smooth(Math.min(1, Math.max(0, Math.log(height / LOCAL[0]) / Math.log(LOCAL[1] / LOCAL[0]))));
      const { camera } = ctx;
      pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, ctx.post.size.height);
      if (!drawn && field && !real.value) {
        field.pass.render(renderer, field.target);
        drawn = true;
      }
    },
    dispose() {
      field?.pass.dispose();
      field?.target.dispose();
    },
  });
}
