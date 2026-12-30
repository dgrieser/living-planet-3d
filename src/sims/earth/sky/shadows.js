/**
 * Cascaded shadow maps for the one light that casts shadows (the Sun, at night the Moon): up to four cascades in the
 * layers of a depth array. Each cascade is a sphere around a slice of the view, snapped to its texels, so its content
 * does not depend on the direction of view; the far ones are redrawn only every few frames. A place takes its shadow from the finest
 * cascade that has it, whatever its distance: the spheres reach beyond their slices.
 *
 * Shadow casters outside the view: objects on layer SHADOW_LAYER are drawn into the cascades only.
 */
import * as THREE from 'three/webgpu';
import { Fn, If, float, vec2, vec3, vec4, uniform, texture, mix, smoothstep, max, renderGroup, normalWorldGeometry, vogelDiskSample, positionWorld, saturate, dot, cameraProjectionMatrix } from 'three/tsl';
import { temporalNoise } from '../core/noise.js';

export const SHADOW_LAYER = 1;
/** Casters on layer CASCADE_LAYER + i are drawn into cascade i only: modules that pick the detail per cascade themselves. */
export const CASCADE_LAYER = 2;
const MAX = 4;
/** frames between two updates of a cascade */
const INTERVAL = [1, 2, 4, 8];
// Stagger far updates so they never coincide during normal flight.
const PHASE = [0, 1, 2, 4];
/** rim of a cascade (share of its half side) in which more and more pixels take the next one */
const RIM = 0.14;
/** size of the spheres relative to those that hold their whole slice: the corners of the view can do with the next cascade */
const TIGHT = 0.78;
const CASTER_HEIGHT = 900; // metres above the slice from which casters still count

const _m = new THREE.Matrix4();
const _light = new THREE.Matrix4();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _zero = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _world = new THREE.Vector3();
const _position = new THREE.Vector3();
const _bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const _bias01 = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1);

/** Width (m) of a texel of the cascade that is being drawn; for `castShadowPositionNode`. */
export const shadowTexel = (size) => float(2 / size).div(cameraProjectionMatrix.element(0).x);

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
    this.redraw = [];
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
      /** x begin, y end (view depth, m), w texel size (m) */
      uRange: uniform(new THREE.Vector4(0, -1, 0, 1)).setGroup(renderGroup),
    }));
    this.lastDir = new THREE.Vector3();
    /** view depth up to which shadows are drawn, set by the engine */
    this.distance = 600;
    this.nearSplit = 24;
    /** height above the ground (m), set by the engine: seen from above, the first metres of the view are empty */
    this.agl = 0;
    /** (position in the drawing frame) → light through the clouds relative to env.lightColor; set by the clouds before the first picture */
    this.cloud = null;
    /** the map of the open sky (enclosure.js) is drawn with the material of the shadows */
    this.enclosure = null;
  }

  setupRenderTarget(shadow, builder) {
    // Three r187 omits the comparison sampler for FloatType depth maps
    // without float32-filterable, but still emits textureSampleCompare.
    // Use depth24plus for the cascades on those WebGPU devices.
    const { renderer } = builder;
    const type = renderer.backend.isWebGPUBackend && !renderer.hasFeature('float32-filterable') ? THREE.UnsignedIntType : THREE.FloatType;
    const depthTexture = new THREE.DepthTexture(this.size, this.size, type, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter, undefined, undefined, this.count);
    depthTexture.name = 'cascade depth';
    depthTexture.compareFunction = renderer.reversedDepthBuffer ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    const shadowMap = builder.createRenderTarget(this.size, this.size, { count: 0, format: THREE.RedFormat, depth: this.count, useArrayDepthTexture: true });
    shadowMap.depthTexture = depthTexture;
    return { shadowMap, depthTexture };
  }

  setupShadow(builder) {
    if (!this.shadowMap) {
      const { depthTexture, shadowMap } = this.setupRenderTarget(this.shadow, builder);
      this.shadowMap = shadowMap;
      this.depthTexture = depthTexture;
    }
    const { depthTexture, cascades, env, taps, size, count } = this;
    builder.observer.hasNode = true;
    // plants look their shadow up along a direction of their own (leaves let light through)
    const normal = builder.material.shadowNormalNode ?? normalWorldGeometry;
    return Fn(() => {
      const value = float(1).toVar();
      const open = float(1).toVar(); // 1 until a cascade has answered
      const slope = saturate(float(1).sub(dot(normal, env.lightDir)));
      const noise = temporalNoise(env).toVar();
      const phi = noise.mul(Math.PI * 2).toVar();
      const rim = float(1).sub(temporalNoise(env, 11).mul(RIM)).toVar();
      for (let i = 0; i < count; i++) {
        const { uMatrix, uRange } = cascades[i];
        const last = i === count - 1;
        If(open.greaterThan(0.5), () => {
          const offset = normal.mul(uRange.w.mul(slope.mul(2.2).add(0.6)));
          const p = uMatrix.mul(vec4(positionWorld.add(offset), 1)).xyz.toVar();
          const away = p.xy.sub(0.5).abs().mul(2).toVar();
          const edge = max(away.x, away.y).toVar();
          // under a low sun a place far ahead may lie beside the map's middle, but beyond its depth
          If(edge.lessThan(last ? float(0.996) : rim).and(p.z.greaterThan(0)).and(p.z.lessThan(1)), () => {
            const uv = vec2(p.x, p.y.oneMinus());
            const n = i === 0 ? taps : Math.max(3, Math.ceil(taps * 0.6));
            // penumbra ≈ 3 cm near the camera, but at least one texel
            const spread = saturate(float(0.05).div(uRange.w)).mul(1.2).add(1.05).div(size);
            const sum = float(0).toVar();
            for (let s = 0; s < n; s++) sum.addAssign(texture(depthTexture, uv.add(vogelDiskSample(s, n, phi).mul(spread))).depth(i).compare(p.z));
            value.assign(last ? mix(sum.div(n), 1, smoothstep(0.8, 0.99, edge)) : sum.div(n));
            open.assign(0);
          });
        });
      }
      if (this.cloud) value.mulAssign(this.cloud(positionWorld));
      return vec3(value);
    })().toVar();
  }

  /** Fit before vegetation chooses its casters, using the unjittered view. */
  fit(camera, anchor, cut) {
    this.anchor.copy(anchor);
    _dir.copy(this.env.lightDir.value).negate(); // the way the light travels
    const turned = _dir.angleTo(this.lastDir) > 0.0015;
    if (turned) this.lastDir.copy(_dir);
    _up.set(0, 1, 0);
    if (Math.abs(_dir.y) > 0.99) _up.set(0, 0, 1);
    _light.lookAt(_zero, this.lastDir, _up);
    const inverse = _m.copy(_light).transpose();
    const forward = _forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const tan = Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect);
    this.redraw.length = 0;
    const n = this.count;
    this.tick++;
    // seen from above, the nearest ground lies where the lowest ray of the view meets it
    const half = (camera.fov * Math.PI) / 360;
    const steep = Math.min(Math.PI / 2, Math.asin(Math.max(-1, Math.min(1, -forward.y))) + half);
    const clear = steep > 0.05 ? Math.min((Math.max(0, this.agl) / Math.sin(steep)) * Math.cos(half), this.distance * 0.3) : 0;
    const first = Math.max(this.nearSplit, clear * 1.45);
    const ratio = (this.distance / first) ** (1 / Math.max(1, n - 1));
    let begin = 0;
    for (let i = 0; i < n; i++) {
      const c = this.cascades[i];
      const end = first * ratio ** i;
      const near = i === 0 ? clear * 0.8 : begin;
      // smallest sphere around the frustum slice [near, end]
      const k = tan * tan;
      let mid = ((near + end) * (1 + k)) / 2;
      let radius;
      if (mid >= end) {
        mid = end;
        radius = end * tan;
      } else radius = Math.hypot(end - mid, end * tan);
      if (i < n - 1) {
        mid -= (radius * (1 - TIGHT)) / 2;
        radius *= TIGHT;
      }
      // Small changes of pitch or altitude should not rescale every shadow texel.
      if (Math.abs(c.radius / radius - 1) < 0.025) radius = c.radius;
      const due = cut || turned || this.tick % INTERVAL[i] === PHASE[i];
      const world = _world.copy(camera.position).addScaledVector(forward, mid).add(anchor);
      if (due || world.distanceToSquared(c.center) > (radius * 0.26) ** 2 || Math.abs(c.radius / radius - 1) > 0.2) {
        c.radius = radius;
        c.center.copy(world);
        const texel = (2 * radius) / this.size;
        const p = _position.copy(world).applyMatrix4(inverse);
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
        const toUv = cam._reversedDepth || cam.coordinateSystem === THREE.WebGPUCoordinateSystem ? _bias01 : _bias;
        c.matrix.copy(toUv).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
        this.redraw.push(i);
      }
      c.uRange.value.set(near, end, 0, (2 * c.radius) / this.size);
      begin = end;
    }
    for (let i = 0; i < n; i++) {
      const c = this.cascades[i];
      c.uMatrix.value.copy(c.matrix).multiply(_m.makeTranslation(anchor.x - c.anchor.x, anchor.y - c.anchor.y, anchor.z - c.anchor.z));
    }
  }

  renderShadow(frame) {
    const { renderer, scene } = frame;
    renderer.autoClear = true;
    for (const i of this.redraw) {
      renderer.setRenderTarget(this.shadowMap, i);
      renderer.render(scene, this.cascades[i].camera);
    }
    // of the trees the models of a middle cascade, which lie around the camera
    this.enclosure?.draw(scene, this.anchor, 1 | (1 << SHADOW_LAYER) | (1 << (CASCADE_LAYER + Math.min(2, this.count - 1))));
  }

  vsmPass() {}
}

export function createSunLight({ env, quality, renderer }) {
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.name = 'sun or moon';
  light.castShadow = true;
  const node = new CascadeShadowNode(light, { env, cascades: quality.cascades, size: quality.shadowSize, taps: quality.shadowTaps });
  for (const c of node.cascades) {
    c.camera.coordinateSystem = renderer.coordinateSystem;
    c.camera._reversedDepth = renderer.reversedDepthBuffer;
  }
  node.anchor = new THREE.Vector3();
  light.shadow.shadowNode = node;
  return { light, shadow: node };
}
