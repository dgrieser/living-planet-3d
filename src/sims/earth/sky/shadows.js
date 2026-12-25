/**
 * Cascaded shadow maps for the one light that casts shadows (the Sun, at night the Moon): up to four cascades in the
 * layers of a depth array. Each cascade is a sphere around a slice of the view, snapped to its texels, so its content
 * does not depend on the direction of view; the far ones are redrawn only every few frames.
 *
 * Shadow casters outside the view: objects on layer SHADOW_LAYER are drawn into the cascades only.
 */
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec2, vec3, vec4, uniform, texture, mix, smoothstep, renderGroup, normalWorldGeometry, vogelDiskSample, positionWorld, positionView, saturate, dot } from 'three/tsl';
import { temporalNoise } from '../core/noise.js';

export const SHADOW_LAYER = 1;
/** Casters on layer CASCADE_LAYER + i are drawn into cascade i only: modules that pick the detail per cascade themselves. */
export const CASCADE_LAYER = 2;
const MAX = 4;
/** frames between two updates of a cascade */
const INTERVAL = [1, 2, 4, 8];
const FADE = 0.12;
const CASTER_HEIGHT = 900; // metres above the slice from which casters still count

const _m = new THREE.Matrix4();
const _light = new THREE.Matrix4();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _zero = new THREE.Vector3();
const _bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

class CascadeShadowNode extends THREE.ShadowNode {
  static get type() {
    return 'EarthCascadeShadowNode';
  }

  constructor(light, { cascades, size, taps, env }) {
    super(light, light.shadow);
    this.env = env;
    this.taps = taps;
    this.size = size;
    this.count = cascades;
    this.tick = 0;
    this.cascades = Array.from({ length: MAX }, () => ({
      camera: new THREE.OrthographicCamera(),
      /** area frame → shadow map; the anchor is added when it is read */
      matrix: new THREE.Matrix4(),
      anchor: new THREE.Vector3(),
      center: new THREE.Vector3(1e9, 0, 0),
      radius: 1,
      near: 0,
      far: 1,
      uMatrix: uniform(new THREE.Matrix4()).setGroup(renderGroup),
      /** x begin, y end, z fade start (view depth, m), w texel size (m) */
      uRange: uniform(new THREE.Vector4(0, -1, 0, 1)).setGroup(renderGroup),
    }));
    this.lastDir = new THREE.Vector3();
    /** view depth up to which shadows are drawn, set by the engine */
    this.distance = 600;
    this.nearSplit = 24;
    /** (position in the drawing frame) → light through the clouds relative to env.lightColor; set by the clouds before the first picture */
    this.cloud = null;
  }

  setupRenderTarget(shadow, builder) {
    const depthTexture = new THREE.DepthTexture(this.size, this.size, THREE.FloatType, undefined, undefined, undefined, undefined, undefined, undefined, undefined, this.count);
    depthTexture.name = 'cascade depth';
    depthTexture.compareFunction = builder.renderer.reversedDepthBuffer ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    depthTexture.minFilter = THREE.LinearFilter;
    depthTexture.magFilter = THREE.LinearFilter;
    const shadowMap = builder.createRenderTarget(this.size, this.size, { count: 0, format: THREE.RedFormat, depth: this.count, useArrayDepthTexture: true });
    shadowMap.depthTexture = depthTexture;
    return { shadowMap, depthTexture };
  }

  setupShadow(builder) {
    const { renderer, camera } = builder;
    if (!this.shadowMap) {
      const { depthTexture, shadowMap } = this.setupRenderTarget(this.shadow, builder);
      this.shadowMap = shadowMap;
      this.depthTexture = depthTexture;
      for (const c of this.cascades) {
        c.camera.coordinateSystem = camera.coordinateSystem;
        c.camera._reversedDepth = renderer.reversedDepthBuffer;
      }
    }
    const { depthTexture, cascades, env, taps, size, count } = this;
    builder.observer.hasNode = true;
    // plants look their shadow up along a direction of their own (leaves let light through)
    const normal = builder.material.shadowNormalNode ?? normalWorldGeometry;
    return Fn(() => {
      const depth = positionView.z.negate().toVar();
      const value = float(1).toVar();
      const slope = saturate(float(1).sub(dot(normal, env.lightDir)));
      const phi = temporalNoise(env).mul(Math.PI * 2).toVar();
      for (let i = count - 1; i >= 0; i--) {
        const { uMatrix, uRange } = cascades[i];
        If(depth.lessThan(uRange.y).and(depth.greaterThanEqual(uRange.x)), () => {
          const offset = normal.mul(uRange.w.mul(slope.mul(2.2).add(0.6)));
          const p = uMatrix.mul(vec4(positionWorld.add(offset), 1)).xyz.toVar();
          const uv = vec2(p.x, p.y.oneMinus());
          const n = i === 0 ? taps : Math.max(3, Math.ceil(taps * 0.6));
          // penumbra ≈ 3 cm near the camera, but at least 1.3 texels
          const spread = saturate(float(0.05).div(uRange.w)).mul(1.2).add(1.3).div(size);
          const sum = float(0).toVar();
          for (let s = 0; s < n; s++) sum.addAssign(texture(depthTexture, uv.add(vogelDiskSample(s, n, phi).mul(spread))).depth(i).compare(p.z));
          const lit = sum.div(n);
          const inside = p.xy.sub(0.5).abs().lessThan(vec2(0.499)).all();
          const cascade = inside.select(lit, value);
          value.assign(mix(cascade, value, smoothstep(uRange.z, uRange.y, depth)));
        });
      }
      if (this.cloud) value.mulAssign(this.cloud(positionWorld));
      return vec3(value);
    })().toVar();
  }

  /** Fits the cascades to the camera; returns the indices to redraw. */
  fit(camera, anchor) {
    _dir.copy(this.env.lightDir.value).negate(); // the way the light travels
    const turned = _dir.angleTo(this.lastDir) > 0.0015;
    if (turned) this.lastDir.copy(_dir);
    _up.set(0, 1, 0);
    if (Math.abs(_dir.y) > 0.99) _up.set(0, 0, 1);
    _light.lookAt(_zero, this.lastDir, _up);
    const inverse = _m.copy(_light).transpose();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const tan = Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect);
    const redraw = [];
    const n = this.count;
    this.tick++;
    const ratio = (this.distance / this.nearSplit) ** (1 / Math.max(1, n - 1));
    let begin = 0;
    for (let i = 0; i < n; i++) {
      const c = this.cascades[i];
      const end = this.nearSplit * ratio ** i;
      const fade = end - FADE * (end - begin);
      const near = i === 0 ? 0 : begin - 0.15 * begin;
      // smallest sphere around the frustum slice [near, end]
      const k = tan * tan;
      let mid = ((near + end) * (1 + k)) / 2;
      let radius;
      if (mid >= end) {
        mid = end;
        radius = end * tan;
      } else radius = Math.hypot(end - mid, end * tan);
      const due = turned || this.tick % INTERVAL[i] === i % INTERVAL[i] || Math.abs(c.radius / radius - 1) > 0.02;
      const world = new THREE.Vector3().copy(camera.position).addScaledVector(forward, mid).add(anchor);
      const drift = world.distanceTo(c.center);
      if (due || drift > radius * 0.1) {
        c.radius = radius;
        c.center.copy(world);
        const texel = (2 * radius) / this.size;
        const p = world.clone().applyMatrix4(inverse);
        p.x = Math.round(p.x / texel) * texel;
        p.y = Math.round(p.y / texel) * texel;
        const depth = radius + CASTER_HEIGHT;
        p.z += depth;
        p.applyMatrix4(_light);
        const cam = c.camera;
        cam.position.copy(p).sub(anchor);
        cam.quaternion.setFromRotationMatrix(_light);
        cam.left = -radius; cam.right = radius; cam.top = radius; cam.bottom = -radius;
        cam.near = 0; cam.far = depth + radius * 2 + 400;
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);
        cam.layers.mask = 1 | (1 << SHADOW_LAYER) | (1 << (CASCADE_LAYER + i));
        c.anchor.copy(anchor);
        // a reversed depth runs from 0 to 1 on WebGL2 as well
        const toUv = cam._reversedDepth || cam.coordinateSystem === THREE.WebGPUCoordinateSystem ? _bias.clone().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1) : _bias;
        c.matrix.copy(toUv).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
        redraw.push(i);
      }
      c.uRange.value.set(i === 0 ? -1e9 : near, end, fade, (2 * c.radius) / this.size);
      begin = end;
    }
    for (let i = 0; i < n; i++) {
      const c = this.cascades[i];
      c.uMatrix.value.copy(c.matrix).multiply(_m.makeTranslation(anchor.x - c.anchor.x, anchor.y - c.anchor.y, anchor.z - c.anchor.z));
    }
    return redraw;
  }

  renderShadow(frame) {
    const { renderer, scene, camera } = frame;
    const list = this.fit(camera, this.anchor);
    renderer.autoClear = true;
    for (const i of list) {
      renderer.setRenderTarget(this.shadowMap, i);
      renderer.render(scene, this.cascades[i].camera);
    }
  }

  vsmPass() {}
}

export function createSunLight({ env, quality }) {
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.name = 'sun or moon';
  light.castShadow = true;
  const node = new CascadeShadowNode(light, { env, cascades: quality.cascades, size: quality.shadowSize, taps: quality.shadowTaps });
  node.anchor = new THREE.Vector3();
  light.shadow.shadowNode = node;
  return { light, shadow: node };
}
