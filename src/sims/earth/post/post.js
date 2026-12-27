/**
 * From the rendered scene to the picture: ambient occlusion → air, fog, sky and clouds → temporal antialiasing →
 * bloom → tone mapping and grading. Everything before the tone mapping is pre-exposed linear light.
 */
import * as THREE from 'three/webgpu';
import { Fn, exp2, luminance, If, sqrt, cameraPosition, float, floor, int, vec2, vec3, vec4, uniform, texture, screenUV, screenCoordinate, interleavedGradientNoise, select, max, min, mix, exp, dot, abs, normalize, length, renderGroup, saturate, smoothstep, pow, log2, cos, sin, clamp, acos, cross, sign } from 'three/tsl';
import { temporalNoise } from '../core/noise.js';
import { createPass, createTarget } from '../core/pass.js';
import { createTaa } from './taa.js';

/** exposure at which night vision begins … is complete */
const NIGHT_VISION = [25, 700];

/** The camera as the full-screen passes see it: rays and depth without matrix inverses. */
function createCameraNodes(reversed) {
  const u = {
    right: uniform(new THREE.Vector3(1, 0, 0)).setGroup(renderGroup), up: uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup), forward: uniform(new THREE.Vector3(0, 0, -1)).setGroup(renderGroup),
    tan: uniform(new THREE.Vector2(1, 1)).setGroup(renderGroup), jitter: uniform(new THREE.Vector2()).setGroup(renderGroup),
    near: uniform(0.1).setGroup(renderGroup), far: uniform(1e8).setGroup(renderGroup),
  };
  return {
    u,
    /** direction through a pixel, scaled so that depth × ray is the camera-relative position */
    ray: (uv, offset = u.jitter) => u.forward.add(u.right.mul(uv.x.mul(2).sub(1).add(offset.x).mul(u.tan.x))).add(u.up.mul(float(1).sub(uv.y.mul(2)).add(offset.y).mul(u.tan.y))),
    linear: (d) => (reversed ? u.far.mul(u.near).div(d.mul(u.far.sub(u.near)).add(u.near)) : u.far.mul(u.near).div(u.far.sub(d.mul(u.far.sub(u.near))))),
    isFar: (d) => (reversed ? d.lessThanEqual(0) : d.greaterThanEqual(1)),
    nearer: (a, b) => (reversed ? a.greaterThan(b) : a.lessThan(b)),
  };
}

export function createPost(ctx) {
  const { renderer, env, atmosphere } = ctx;
  const { quality } = ctx;
  const reversed = renderer.reversedDepthBuffer === true;
  const cam = createCameraNodes(reversed);

  const scene = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0, generateMipmaps: false });
  scene.texture.name = 'scene';
  scene.depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
  scene.depthTexture.name = 'scene depth';
  const colorNode = texture(scene.texture);
  const depthNode = texture(scene.depthTexture);
  const composite = createTarget('composite', 1, 1);
  const aoTarget = createTarget('ambient occlusion', 1, 1, { type: THREE.UnsignedByteType });
  const taa = createTaa({ renderer, cam, depthNode, colorNode: texture(composite.texture) });
  const texel = uniform(new THREE.Vector2()).setGroup(renderGroup);
  const aoOn = uniform(1).setGroup(renderGroup);

  // --- ambient occlusion: horizon search in two directions, resolved by the temporal pass -------------------------
  const aoRadius = uniform(3).setGroup(renderGroup); // m
  const aoPass = createPass('ambient occlusion', Fn(() => {
    // Half-size pixels are centred between the depth buffer's: always read, and place, a full-size pixel's own centre.
    const centre = (p) => floor(p.div(texel).add(1e-3)).add(0.5).mul(texel);
    const uv = centre(screenUV).toVar();
    const depth = depthNode.sample(uv).r.toVar();
    const result = float(1).toVar();
    const z = cam.linear(depth).toVar();
    If(cam.isFar(depth).not().and(z.lessThan(900)), () => {
      const at = (q) => {
        const c = centre(q).toVar();
        return cam.ray(c).mul(cam.linear(depthNode.sample(c).r));
      };
      const p = cam.ray(uv).mul(z).toVar();
      // normal from the nearer neighbours on both axes
      const r = at(uv.add(vec2(texel.x, 0))).sub(p).toVar();
      const l = p.sub(at(uv.sub(vec2(texel.x, 0)))).toVar();
      const b = at(uv.add(vec2(0, texel.y))).sub(p).toVar();
      const t = p.sub(at(uv.sub(vec2(0, texel.y)))).toVar();
      const ddx = select(dot(r, r).lessThan(dot(l, l)), r, l);
      const ddy = select(dot(b, b).lessThan(dot(t, t)), b, t);
      const n = normalize(cross(ddy, ddx)).toVar();
      const view = normalize(p).negate().toVar();
      // Limit the reach of thin silhouettes across nearby hard surfaces. Within
      // foliage the wider horizon still accounts for the surrounding canopy.
      const solid = colorNode.sample(screenUV).level(0).a;
      const radius = max(z.mul(0.035), min(aoRadius, mix(aoRadius, z.mul(0.1), solid))).toVar();
      const pixels = radius.div(z).div(cam.u.tan.y.mul(2)).toVar();
      // Keep angle and step independent and fixed per AO pixel. Advancing both with
      // the frame swept dark bands sideways from narrow silhouettes.
      const noise = interleavedGradientNoise(screenCoordinate.xy).toVar();
      const noise2 = interleavedGradientNoise(screenCoordinate.yx).toVar();
      const visibility = float(0).toVar();
      for (let d = 0; d < 2; d++) {
        const phi = noise.add(d).mul(Math.PI / 2);
        const dir = vec2(cos(phi), sin(phi).negate());
        const horizon = vec2(-1).toVar();
        for (let side = 0; side < 2; side++) {
          for (let s = 0; s < 4; s++) {
            const k = noise2.add(s).div(4);
            const o = dir.mul(k.mul(k).mul(pixels).add(texel.y.mul(1.5))).mul(vec2(cam.u.tan.y.div(cam.u.tan.x), 1)).mul(side ? -1 : 1);
            const q = at(uv.add(o)).sub(p);
            const len = length(q);
            const c = mix(dot(q, view).div(max(len, 1e-4)), float(-1), saturate(len.div(radius).mul(1.4).sub(0.4)));
            if (side) horizon.y.assign(max(horizon.y, c));
            else horizon.x.assign(max(horizon.x, c));
          }
        }
        // slice through the view vector: project the normal and integrate the visible arc (Jimenez et al. 2016)
        const tangent = cam.u.right.mul(dir.x).add(cam.u.up.mul(dir.y.negate()));
        const ortho = tangent.sub(view.mul(dot(tangent, view)));
        const axis = normalize(cross(ortho, view));
        const projected = n.sub(axis.mul(dot(n, axis)));
        const lengthN = max(length(projected), 1e-4);
        const cosN = clamp(dot(projected, view).div(lengthN), -1, 1);
        const gamma = sign(dot(ortho, projected)).mul(acos(cosN));
        const h1 = gamma.add(max(acos(clamp(horizon.y, -1, 1)).negate().sub(gamma), -Math.PI / 2));
        const h2 = gamma.add(min(acos(clamp(horizon.x, -1, 1)).sub(gamma), Math.PI / 2));
        const arc = (h) => cos(h.mul(2).sub(gamma)).negate().add(cosN).add(h.mul(2).mul(sin(gamma)));
        visibility.addAssign(lengthN.mul(0.25).mul(arc(h1).add(arc(h2))));
      }
      result.assign(mix(saturate(visibility.div(2)), float(1), smoothstep(500, 900, z)));
    });
    return vec4(vec3(result), 1);
  })());

  // --- air, fog, sky ------------------------------------------------------------------------------------------------
  const layers = [];
  const steps = uniform(10, 'int');
  const phaseHg = (c, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(float(1 + g * g).sub(c.mul(2 * g)), 1.5));

  function buildComposite() {
    return Fn(() => {
      const uv = screenUV;
      const depth = depthNode.sample(uv).r.toVar();
      const isSky = cam.isFar(depth).toVar();
      const ray = cam.ray(uv).toVar();
      const scale = length(ray);
      const dir = ray.div(scale).toVar();
      const distance = select(isSky, float(1e9), cam.linear(depth).mul(scale)).toVar();
      const noise = temporalNoise(env).toVar();
      const pixel = colorNode.sample(uv).toVar();
      const color = pixel.rgb.toVar();
      const mu = dot(dir, atmosphere.basis.up).toVar();
      const info = { dir, distance, isSky, uv, noise, mu, depth };

      // occlusion darkens the ambient part; pixels in full sunlight keep most of their light
      const ao = float(1).toVar();
      // On thin blades the depth neighbours can be on unrelated surfaces. Resolve
      // their occlusion over the tuft, leaving fine detail to the plant material.
      If(isSky.not().and(aoOn.greaterThan(0.5)), () => {
        const h = texel.mul(mix(float(3), float(1), pixel.a));
        const a = texture(aoTarget.texture);
        ao.assign(a.sample(uv).r.add(a.sample(uv.add(h)).r).add(a.sample(uv.sub(h)).r).add(a.sample(uv.add(vec2(h.x, h.y.negate()))).r).add(a.sample(uv.add(vec2(h.x.negate(), h.y))).r).div(5));
        // in corners the light bounces from wall to wall and takes on their colour: red bricks shade to red, not to grey
        const luma = dot(color, vec3(0.3, 0.6, 0.1)).toVar();
        const tinted = pow(vec3(max(ao, 0.02)), clamp(vec3(1.4).sub(color.div(max(luma, 1e-5)).mul(0.4)), 0.55, 1.35));
        color.mulAssign(mix(tinted, vec3(1), saturate(luma.sub(0.4)).mul(0.5)));
      });

      const sky = atmosphere.uniforms.height;
      const inSpace = sky.greaterThan(40);
      const light = vec3(0).toVar();
      const through = vec3(1).toVar();
      If(isSky.and(inSpace.not()), () => {
        light.assign(atmosphere.skyRadiance(dir));
        through.assign(atmosphere.transmittance(sky, mu));
        color.assign(vec3(0));
      }).Else(() => {
        const air = atmosphere.aerial(dir, distance, select(inSpace, int(26), steps), noise);
        light.assign(air.light);
        through.assign(air.through);
        color.assign(select(isSky, vec3(0), color));
      });
      // Seen from high up the blue veil is held back where the view falls steeply: photographs from aircraft and orbit are
      // corrected for it, and without that the land looks flat and milky. The bright rim stays.
      const steep = float(0).toVar();
      If(sky.greaterThan(1.5).and(isSky.not()), () => {
        const n = normalize(dir.mul(distance).add(cameraPosition).sub(env.earthCenter));
        steep.assign(smoothstep(0.05, 0.6, dot(n, dir).negate()).mul(smoothstep(0.6, 5.5, log2(sky))));
        light.mulAssign(mix(float(1), float(0.24), steep));
        through.assign(mix(through, sqrt(through), steep));
      });
      for (const layer of layers) if (layer.sky) color.addAssign(select(isSky, layer.sky(info), vec3(0)));
      color.assign(color.mul(through).add(light));
      info.air = light;
      info.through = through;
      info.steep = steep;
      for (const layer of layers) if (layer.apply) layer.apply(color, info);

      // ground fog: exponential in height, integrated along the ray
      If(env.fogDensity.greaterThan(1e-6).and(inSpace.not()), () => {
        const k = mu.div(env.fogHeight);
        const start = env.fogDensity.mul(exp(max(env.cameraHeight.sub(env.fogBase), -50).negate().div(env.fogHeight)));
        const s = min(distance, 60000);
        const slope = k.mul(s);
        const tau = start.mul(s).mul(select(abs(slope).lessThan(1e-3), float(1), float(1).sub(exp(max(slope, -40).negate())).div(select(abs(slope).lessThan(1e-3), float(1), slope))));
        const t = exp(min(tau, 60).negate());
        const glow = env.lightColor.mul(phaseHg(dot(dir, env.lightDir), 0.72)).mul(0.55).add(env.skyIrradiance.div(Math.PI).mul(0.9)).add(env.lightColor.mul(max(env.lightDir.y, 0)).mul(0.05));
        color.assign(color.mul(t).add(glow.mul(float(1).sub(t))));
      });
      // In dim light the eye sees with its rods: moonlit things lose their hue and turn blue, lamps and what they shine on keep theirs.
      If(env.exposure.greaterThan(NIGHT_VISION[0]), () => {
        const seen = dot(color, vec3(0.16, 0.55, 0.29)).toVar();
        const rods = float(1).sub(smoothstep(Math.log2(6e-6), Math.log2(1e-3), log2(max(seen, 1e-6).div(env.exposure)))).mul(smoothstep(...NIGHT_VISION, env.exposure)).mul(0.8);
        color.assign(mix(color, seen.mul(vec3(0.6, 0.94, 1.7)), rods));
      });
      return vec4(min(max(color, 0), 6e4), select(isSky, float(1), pixel.a)); // alpha: flora/nodes.js, crisp()
    })();
  }
  let compositePass = null;

  // --- bloom ----------------------------------------------------------------------------------------------------------
  const LEVELS = 6;
  const down = Array.from({ length: LEVELS }, (_, i) => createTarget(`bloom down ${i}`, 1, 1));
  const upTargets = Array.from({ length: LEVELS - 1 }, (_, i) => createTarget(`bloom up ${i}`, 1, 1));
  const source = texture(composite.texture);
  const wide = texture(composite.texture);
  const step = uniform(new THREE.Vector2()).setGroup(renderGroup);
  /** the first pass puts the brightness into alpha, glints cut off: one spark of the Sun in a far window would darken the sky around it */
  const first = uniform(1).setGroup(renderGroup);
  const GLINT = 5;
  const downPass = createPass('bloom down', Fn(() => {
    const s = (x, y) => {
      const c = source.sample(screenUV.add(vec2(x, y).mul(step))).toVar();
      return vec4(c.rgb, mix(c.a, min(luminance(c.rgb), GLINT), first));
    };
    const a = s(-1, -1).add(s(1, -1)).add(s(-1, 1)).add(s(1, 1)).mul(0.125);
    const b = s(-2, -2).add(s(2, -2)).add(s(-2, 2)).add(s(2, 2)).mul(0.03125);
    const c = s(-2, 0).add(s(2, 0)).add(s(0, -2)).add(s(0, 2)).mul(0.0625);
    return min(a.add(b).add(c).add(s(0, 0).mul(0.125)), vec4(400));
  })());
  const upPass = createPass('bloom up', Fn(() => {
    const s = (x, y) => wide.sample(screenUV.add(vec2(x, y).mul(step)));
    const tent = s(-1, -1).add(s(1, -1)).add(s(-1, 1)).add(s(1, 1)).add(s(-1, 0).add(s(1, 0)).add(s(0, -1)).add(s(0, 1)).mul(2)).add(s(0, 0).mul(4)).div(16);
    return source.sample(screenUV).add(tent.mul(0.85));
  })());

  // --- things drawn over the antialiased picture ------------------------------------------------------------------------
  const overlays = [];
  let overlayTarget = null;
  let cabin = null;
  const under = texture(composite.texture);
  const copyPass = createPass('overlay ground', vec4(under.sample(screenUV).rgb, 1));
  /** The antialiased picture with the overlays that are active, or the picture itself. */
  function renderOverlays(resolved, camera) {
    let active = !!cabin;
    for (const o of overlays) if (o.active()) active = true;
    if (!active) return resolved;
    overlayTarget ??= createTarget('overlay', width, height, { depthBuffer: !!cabin });
    overlayTarget.setSize(width, height);
    under.value = resolved;
    copyPass.render(renderer, overlayTarget);
    const previous = renderer.getRenderTarget();
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(overlayTarget);
    for (const o of overlays) if (o.active()) renderer.render(o.scene, camera);
    cabin?.render(renderer, camera, under);
    renderer.setRenderTarget(previous);
    renderer.autoClear = autoClear;
    return overlayTarget.texture;
  }

  // --- picture --------------------------------------------------------------------------------------------------------
  const grade = {
    bloom: uniform(0.045), contrast: uniform(1.32), saturation: uniform(1.26), vignette: uniform(0.16), sharpen: uniform(0.24),
    /** how far bright and dark parts of the picture are brought together (local exposure), and the lift of the whole (EV) */
    local: uniform(0), lift: uniform(0),
    /** how much more than that the bright parts are held back, so that a sky around the Sun keeps its blue and its clouds */
    hold: uniform(0),
    fade: uniform(1), // 0 black … 1 picture, for cuts
    balance: uniform(new THREE.Vector3(1, 1, 1)), // white balance, set in render()
    /** stretch of the lights up to white, and how much stronger and lighter a camera shows the blue of sky and sea */
    white: uniform(0), blue: uniform(0),
    /** what sunlight adds: deep shadows and bright walls, like the picture of a camera */
    daylight: { contrast: 0.52, saturation: -0.12, local: 0.13, hold: 0.32, lift: 0.77, white: 0.33, blue: 0.48, cool: 0.015 },
  };
  const picture = texture(composite.texture);
  const bloomNode = texture(upTargets[0].texture);
  /** the picture without its details, for the local exposure */
  const broadNode = texture(upTargets[2].texture);
  const BROAD = 1 + 0.85 + 0.85 ** 2 + 0.85 ** 3;
  const pictureTexel = uniform(new THREE.Vector2()).setGroup(renderGroup);
  // rows written out: matrix constructors differ in their element order between the shading languages
  const rows = (m, c) => vec3(dot(vec3(...m[0]), c), dot(vec3(...m[1]), c), dot(vec3(...m[2]), c));
  const AGX_IN = [[0.842479062253094, 0.0784335999999992, 0.0792237451477643], [0.0423282422610123, 0.878468636469772, 0.0791661274605434], [0.0423756549057051, 0.0784336, 0.879142973793104]];
  const AGX_OUT = [[1.19687900512017, -0.0980208811401368, -0.0990297440797205], [-0.0528968517574562, 1.15190312990417, -0.0989611768448433], [-0.0529716355144438, -0.0980434501171241, 1.15107367264116]];
  /** AgX (Troy Sobotka; polynomial by Benjamin Wrensch) on linear Rec. 709 → display-linear */
  const agx = Fn(([color]) => {
    const c = rows(AGX_IN, max(color, vec3(1e-10))).toVar();
    const x = saturate(log2(max(c, 1e-10)).add(12.47393).div(16.5)).toVar();
    const x2 = x.mul(x).toVar();
    const x4 = x2.mul(x2).toVar();
    const y = x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232).toVar();
    // look: a little punch
    const luma = dot(y, vec3(0.2126, 0.7152, 0.0722));
    const punch = pow(max(luma.add(y.sub(luma).mul(grade.saturation)), 0), vec3(grade.contrast)).toVar();
    // the curve ends far above the brightest cloud: by day the lights go up to white, the middle stays
    const p2 = punch.mul(punch).toVar();
    punch.mulAssign(p2.mul(p2).mul(grade.white).add(1));
    const blue = saturate(punch.z.sub(punch.x).sub(0.02).mul(3.6)).mul(smoothstep(0, 0.05, punch.y.sub(punch.x))).mul(grade.blue).toVar();
    const grey = dot(punch, vec3(0.2126, 0.7152, 0.0722)).toVar();
    punch.assign(grey.mul(blue.mul(0.36).add(1)).add(punch.sub(grey).mul(vec3(0.62, 1.9, 0.72).mul(blue).add(1))));
    return pow(max(rows(AGX_OUT, punch), 0), vec3(2.2));
  });
  const toSrgb = (c) => select(c.lessThanEqual(vec3(0.0031308)), c.mul(12.92), pow(max(c, 1e-6), vec3(1 / 2.4)).mul(1.055).sub(0.055));
  const finalPass = createPass('picture', Fn(() => {
    const uv = screenUV;
    const s = (x, y) => picture.sample(uv.add(vec2(x, y).mul(pictureTexel))).rgb;
    const c = s(0, 0).toVar();
    // sharpening limited to the local range
    const n = s(0, -1).toVar();
    const w = s(-1, 0).toVar();
    const e = s(1, 0).toVar();
    const t = s(0, 1).toVar();
    const lo = min(c, min(min(n, w), min(e, t)));
    const hi = max(c, max(max(n, w), max(e, t)));
    c.assign(clamp(c.add(c.mul(4).sub(n).sub(w).sub(e).sub(t).mul(grade.sharpen.mul(0.5))), lo, hi));
    c.assign(mix(c, bloomNode.sample(uv).rgb.div(LEVELS * 0.62), grade.bloom));
    const around = log2(max(broadNode.sample(uv).a.div(BROAD), 1e-4)).toVar();
    const off = float(-2.2).sub(around).toVar();
    c.mulAssign(exp2(clamp(off.mul(grade.local).add(min(off.add(1.6), 0).mul(grade.hold)), -1.8, 1.1).add(grade.lift)));
    const q = uv.sub(0.5);
    c.mulAssign(float(1).sub(dot(q, q).mul(grade.vignette).mul(2)));
    const display = toSrgb(saturate(agx(c.mul(grade.balance)))).toVar();
    // one bit of noise hides the banding of dark skies
    const grain = temporalNoise(env, 2).sub(0.5).div(255);
    return vec4(display.add(grain).mul(grade.fade), 1);
  })());

  let width = 1;
  let height = 1;
  return {
    cam, grade, aoRadius, scene, taa, depthNode, colorNode, aoTarget,
    /** what a transparent object may read: the opaque scene is copied by viewportSharedTexture() / viewportDepthTexture() */
    get size() { return { width, height }; },
    /**
     * Hooks into the composite pass. sky(info) → radiance added behind the air on sky pixels;
     * apply(color, info) modifies `color` (a TSL var) after the air. info: { dir, distance (m), isSky, uv, noise, mu, depth };
     * in apply() also `air` and `through`, the light and transmittance of the air in front of the scene, and `steep`, 0 … 1 how far
     * the blue veil was held back in the view from space
     */
    addLayer(layer) {
      layers.push(layer);
      layers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      compositePass?.dispose();
      compositePass = null;
    },
    /**
     * A scene drawn over the picture after the temporal antialiasing (which would wipe out what is thin and fast) and before
     * the bloom: rain, snow, lightning. Its materials blend, bring their own soft edges and compare their depth with depthNode.
     * @param {{ scene: THREE.Scene, active: () => boolean }} overlay
     */
    addOverlay(overlay) { overlays.push(overlay); },
    setCabin(next) {
      cabin = next;
      overlayTarget?.dispose();
      overlayTarget = null;
    },
    setSize(w, h) {
      if (w === width && h === height) return;
      width = w;
      height = h;
      scene.setSize(w, h);
      composite.setSize(w, h);
      aoTarget.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
      texel.value.set(1 / w, 1 / h);
      pictureTexel.value.set(1 / w, 1 / h);
      taa.setSize(w, h);
      down.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
      upTargets.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    },
    /** Points the pass uniforms at the camera (unjittered projection); jitter in pixels. */
    setCamera(camera, jitter) {
      const e = camera.matrixWorld.elements;
      cam.u.right.value.set(e[0], e[1], e[2]);
      cam.u.up.value.set(e[4], e[5], e[6]);
      cam.u.forward.value.set(-e[8], -e[9], -e[10]);
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      cam.u.tan.value.set(tan * camera.aspect, tan);
      cam.u.near.value = camera.near;
      cam.u.far.value = camera.far;
      cam.u.jitter.value.set((2 * jitter[0]) / width, (-2 * jitter[1]) / height);
    },
    render(camera, eye) {
      // three wavelengths stand for the whole spectrum: in twilight, seen through the ozone, that turns the blue hour violet
      const sun = env.sunDir.value.y;
      const dusk = THREE.MathUtils.smoothstep(sun, -0.24, -0.08) * (1 - THREE.MathUtils.smoothstep(sun, -0.02, 0.09));
      const deep = THREE.MathUtils.smoothstep(sun, -0.2, -0.1) * (1 - THREE.MathUtils.smoothstep(sun, -0.06, -0.01));
      // only a clear sky turns violet; under clouds the dusk is a cold grey-blue
      const { x: low, y: mid } = env.cloudCover.value;
      const closed = THREE.MathUtils.smoothstep(1 - (1 - low) * (1 - mid * 0.85), 0.55, 0.95);
      const open = 1 - closed;
      // strong contrast suits daylight; at night it would swallow what the lamps leave in the dark
      const day = THREE.MathUtils.smoothstep(sun, 0, 0.2);
      const space = THREE.MathUtils.smoothstep(env.cameraHeight.value, 60000, 400000);
      const lit = day * (1 - space);
      // what holds a bright sky back near the ground only dulls the land seen from high above
      const near = 1 - THREE.MathUtils.smoothstep(env.cameraHeight.value, 400, 2500);
      const d = grade.daylight;
      grade.bloom.value = 0.045 - 0.023 * day;
      grade.contrast.value = 1.32 - 0.2 * env.night.value + d.contrast * lit * (1 - 0.32 * closed) + 0.12 * day * space;
      grade.saturation.value = 1.26 + d.saturation * lit * (0.55 + 0.45 * near);
      grade.local.value = d.local * lit;
      grade.hold.value = d.hold * lit * near;
      grade.lift.value = d.lift * lit + 0.55 * day * space; // clouds in full sunlight are white from out there
      // a low sun keeps its warm light, and from high above the blue would lie on the land as well, with the haze
      const noon = lit * THREE.MathUtils.smoothstep(sun, 0.1, 0.45);
      grade.white.value = d.white * noon;
      grade.blue.value = d.blue * noon * (1 - THREE.MathUtils.smoothstep(env.cameraHeight.value, 300, 4000));
      const cool = d.cool * noon;
      grade.balance.value.set(1 - cool * 0.6 - (0.09 * dusk + 0.34 * deep) * open - 0.08 * deep * closed, 1 + (0.1 * dusk + 0.09 * deep) * open, 1 + cool + (0.04 * deep - 0.07 * dusk) * open + 0.09 * deep * closed);
      compositePass ??= createPass('composite', buildComposite());
      steps.value = quality.aerialSteps;
      aoOn.value = quality.ao ? 1 : 0;
      if (quality.ao) aoPass.render(renderer, aoTarget);
      for (const layer of layers) layer.before?.(renderer);
      compositePass.render(renderer, composite);
      taa.render(camera, eye);
      const resolved = renderOverlays(taa.texture, camera);
      down.forEach((target, i) => {
        source.value = i ? down[i - 1].texture : resolved;
        step.value.set(1 / (i ? down[i - 1].width : width), 1 / (i ? down[i - 1].height : height));
        first.value = i ? 0 : 1;
        downPass.render(renderer, target);
      });
      for (let i = LEVELS - 2; i >= 0; i--) {
        const from = i === LEVELS - 2 ? down[LEVELS - 1] : upTargets[i + 1];
        source.value = down[i].texture;
        wide.value = from.texture;
        step.value.set(1 / from.width, 1 / from.height);
        upPass.render(renderer, upTargets[i]);
      }
      picture.value = resolved;
      finalPass.render(renderer, null);
    },
    dispose() {
      for (const p of [aoPass, compositePass, copyPass, downPass, upPass, finalPass]) p?.dispose();
      overlayTarget?.dispose();
      for (const t of [scene, composite, aoTarget, ...down, ...upTargets]) t.dispose();
      taa.dispose();
    },
  };
}
