/**
 * The glow of the lamps: one sprite per lamp, drawn over the finished picture (post.addOverlay). From afar it is the point of
 * light that carries a town at night; in fog and rain it is the light the drops scatter around the lamp, integrated along the view.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, atan, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, dot, exp, float, fract, length, max, normalize, positionGeometry, renderGroup, saturate, screenUV,
  select, sin, smoothstep, uniform, varyingProperty, vec3, vec4, mix,
} from 'three/tsl';

/** Metres around a lamp within which scattered light is drawn. */
const AUREOLE = 11;

/** What a lamp does in the course of the night. */
export const BURN = Object.freeze({ always: 0, blink: 1, untilOne: 2 });

export function createGlow(ctx) {
  const { env, post } = ctx;
  const { cam } = post;
  const pixel = uniform(0.001).setGroup(renderGroup); // angle of a pixel
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('glowAt', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
  geometry.setAttribute('glowColor', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
  geometry.instanceCount = 0;

  const vPlace = varyingProperty('vec4', 'vGlowPlace'); // metres from the lamp on its plane, view depth, size of the core
  const vLight = varyingProperty('vec4', 'vGlowLight'); // colour × intensity, scattering (1/m)

  const material = new THREE.NodeMaterial();
  material.name = 'lamp glow';
  material.transparent = true;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneFactor;
  material.depthTest = false;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.vertexNode = Fn(() => {
    const at = attribute('glowAt', 'vec4'); // area frame, luminous intensity (kcd)
    const tone = attribute('glowColor', 'vec4'); // colour, BURN + share that goes upwards
    const lamp = at.xyz.sub(env.anchor).toVar();
    const to = lamp.sub(cameraPosition).toVar();
    const d = length(to).toVar();
    const depth = dot(to, cam.u.forward).toVar();
    const burn = tone.w.floor().toVar();
    const seed = fract(at.x.mul(0.7371).add(at.z.mul(0.3917))).toVar();
    const on = float(1).toVar();
    If(burn.equal(BURN.blink), () => { on.assign(smoothstep(-0.1, 0.25, sin(env.time.mul(4.2)))); });
    If(burn.equal(BURN.untilOne), () => { on.assign(select(env.localMinutes.greaterThan(60).and(env.localMinutes.lessThan(300)), float(0), float(1))); });
    // seen from above the housing hides most of the light; what is left comes back from the ground
    const above = smoothstep(0.05, 0.5, to.y.negate().div(max(d, 1)));
    const intensity = at.w.mul(mix(float(1), tone.w.fract(), above)).mul(on).toVar();
    // the air twinkles
    intensity.mulAssign(sin(env.time.mul(seed.mul(5).add(7)).add(seed.mul(400))).mul(smoothstep(1500, 9000, d)).mul(0.35).add(1));
    const fog = env.fogDensity.mul(exp(max(at.y.sub(env.fogBase), 0).negate().div(env.fogHeight))).toVar();
    const scatter = fog.add(env.rain.mul(0.00035)).add(env.snowfall.mul(0.0012)).add(0.00002).toVar();
    const core = max(float(0.11), d.mul(pixel).mul(0.62)).toVar();
    const wide = scatter.greaterThan(0.0007).and(d.lessThan(420)).toVar();
    const size = max(core.mul(3), select(wide, float(AUREOLE), float(0))).toVar();
    vPlace.assign(vec4(positionGeometry.xy.mul(size), depth, core));
    const through = exp(d.mul(scatter.add(env.haze.mul(0.000022))).negate());
    // near by the lamp itself shines
    const share = smoothstep(14, 70, d);
    vLight.assign(vec4(tone.rgb.mul(intensity).mul(env.exposure).mul(env.night).mul(through), select(wide, scatter, float(0))));
    vPlace.w.assign(select(share.greaterThan(0.001), core, float(-1)));
    const place = lamp.add(cam.u.right.mul(positionGeometry.x.mul(size))).add(cam.u.up.mul(positionGeometry.y.mul(size)));
    const visible = depth.greaterThan(0.3).and(on.greaterThan(0.01)).and(vLight.x.add(vLight.y).div(core.mul(core)).greaterThan(0.004).or(wide));
    return select(visible, cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(place, 1)), vec4(0, 0, -1, 0));
  })();
  material.fragmentNode = Fn(() => {
    const r = length(vPlace.xy).toVar();
    const scene = cam.linear(post.depthNode.sample(screenUV).r).toVar();
    const behind = scene.sub(vPlace.z).toVar();
    const light = vec3(0).toVar();
    const s = max(vPlace.w, 0.01);
    const core = exp(r.mul(r).div(s.mul(s).mul(2)).negate()).div(s.mul(s).mul(2 * Math.PI)).mul(smoothstep(0, 1, vPlace.w.mul(100)));
    light.addAssign(vLight.xyz.mul(core).mul(saturate(behind.div(0.6).add(1))));
    If(vLight.w.greaterThan(0), () => {
      // light of a point source scattered into the view ray: the distance along the ray enters as an angle
      const h = max(r, 0.12).toVar();
      const angle = atan(max(behind, vPlace.z.negate()).div(h)).add(atan(vPlace.z.div(h)));
      const edge = saturate(float(1).sub(r.div(AUREOLE))).toVar();
      // luminaires shine downwards: a cone below, a faint glow above
      const cone = smoothstep(-0.45, 0.35, vPlace.y.negate().div(h)).mul(0.85).add(0.15);
      const down = mix(cone, float(0.6), smoothstep(0.35, 0.9, abs(normalize(cam.u.forward).y)));
      light.addAssign(vLight.xyz.mul(vLight.w).mul(angle).div(h).mul(edge.mul(edge)).mul(down).mul(1 / (4 * Math.PI)));
    });
    // a point of light keeps its hue: what is far brighter than the screen would only turn white
    return vec4(light.div(max(light.x, light.y).div(26).add(1)), 0);
  })();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'lamp glow';
  mesh.frustumCulled = false;
  mesh.visible = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  post.addOverlay({ scene, active: () => mesh.visible });

  return {
    /** @param {{ x, y, z, kcd, color: [r, g, b], up: 0 … 1, burn }[]} list area frame */
    set(list) {
      const at = new Float32Array(list.length * 4);
      const tone = new Float32Array(list.length * 4);
      list.forEach((l, i) => {
        at.set([l.x, l.y, l.z, l.kcd], i * 4);
        tone.set([...l.color, (l.burn ?? BURN.always) + Math.min(0.99, l.up ?? 0.4)], i * 4);
      });
      geometry.setAttribute('glowAt', new THREE.InstancedBufferAttribute(at, 4));
      geometry.setAttribute('glowColor', new THREE.InstancedBufferAttribute(tone, 4));
      geometry.instanceCount = list.length;
    },
    update({ camera }) {
      mesh.visible = ctx.state.hero && env.night.value > 0.01 && geometry.instanceCount > 0;
      pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / post.size.height;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.visible = false;
    },
  };
}
