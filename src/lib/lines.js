/**
 * Thin lines for the HDR scene: orbits, trails, axes, field lines, the edges of a zone.
 *
 *   const orbit = createTrail(points, { color: 0x7cc4ff, width: 1.4, closed: true, fade: 'trail' });
 *   markGuide(orbit);  scene.add(orbit);
 *   orbit.head = phase / (2 * Math.PI);          // 0 … 1: the bright end, where the planet is
 *
 * WebGL draws its own lines one device pixel wide whatever the screen, with hard steps. These are camera-facing
 * ribbons with a constant width in CSS pixels and edges that are smoothed in the shader, so they look the same with
 * and without multisampling and at every resolution the governor picks. Lines thinner than a drawn pixel get
 * fainter instead of breaking up. Depth works as for any object: a planet in front hides them.
 *
 * Options (all but `closed` can be changed later through the returned mesh):
 *   color        colour, `intensity` its linear brightness (guide lines 0.08 … 0.5, see MIGRATE.md)
 *   width        CSS pixels
 *   opacity      0 … 1. `additive: true` adds light instead of covering what is behind (field lines, sparks)
 *   closed       joins the last point to the first
 *   fade         brightness along the line:
 *                  'trail'                     bright at `head`, fading backwards to `tail` (0 … 1, default .12)
 *                  'ends' | [a, b]             fades in over the first a and out over the last b (0 … 1, default .15)
 *                  (t, i) => 0 … 1 | number[]  per point
 *   distance     [from, to]: fades out between these distances from the camera (scene units)
 *   near         [from, to]: fades in between these distances, so a line does not cut across the lens
 *   clear        [{ position, radius }] up to 4 live bodies the line keeps clear of: gone at 1.15 radii, full at 2.6
 *   dash         { count, duty }: dashes per whole line, share that is drawn (default .55)
 *   ghost        0 … 1: how much of the line shows through bodies that cover it (drawn a second time)
 *   segments     number of points taken from a THREE.Curve (default 512)
 */
import * as THREE from 'three';

const MAX_CLEAR = 4;

const VERTEX = /* glsl */ `
  uniform vec2 uView;      // canvas in CSS pixels
  uniform float uPixels;   // drawn pixels per CSS pixel
  uniform float uWidth;
  uniform vec2 uDistance;
  uniform vec2 uNear;
  uniform vec4 uClear[${MAX_CLEAR}];
  uniform int uClearCount;
  attribute vec3 aPrevious;
  attribute vec3 aNext;
  attribute vec3 aAlong;   // side (−1, 1), place on the line 0 … 1, brightness
  varying float vSide;     // drawn pixels from the middle
  varying float vT;
  varying float vFade;

  // a point behind the camera has no place on the screen: pull it along the line to the near plane
  vec4 trim(vec4 p, vec4 towards) {
    float near = projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.);
    float limit = -near * 1.0001;
    if (p.z > limit && towards.z < limit) return mix(p, towards, (limit - p.z) / (towards.z - p.z));
    return p;
  }

  void main() {
    vec4 here = modelViewMatrix * vec4(position, 1.);
    vec4 before = modelViewMatrix * vec4(aPrevious, 1.);
    vec4 after = modelViewMatrix * vec4(aNext, 1.);
    vec4 view = trim(trim(here, before), after);
    vec4 p = projectionMatrix * view;
    vec4 a = projectionMatrix * trim(before, view), b = projectionMatrix * trim(after, view);
    vec2 screen = p.xy / p.w * uView * .5;
    vec2 into = screen - a.xy / a.w * uView * .5, out_ = b.xy / b.w * uView * .5 - screen;
    float li = length(into), lo = length(out_);
    into = li > 1e-4 ? into / li : (lo > 1e-4 ? out_ / lo : vec2(1., 0.));
    out_ = lo > 1e-4 ? out_ / lo : into;
    vec2 tangent = into + out_;
    float lt = length(tangent);
    tangent = lt > .2 ? tangent / lt : into;
    vec2 normal = vec2(-tangent.y, tangent.x);
    float stretch = 1. / max(abs(dot(normal, vec2(-into.y, into.x))), .5); // keeps the width in a bend

    float feather = .5 * uWidth + 1. / uPixels; // one drawn pixel for the soft edge
    vSide = aAlong.x * feather * uPixels;
    vT = aAlong.y;
    vFade = aAlong.z;
    float d = length(view.xyz);
    if (uDistance.y > uDistance.x) vFade *= 1. - smoothstep(uDistance.x, uDistance.y, d);
    if (uNear.y > uNear.x) vFade *= smoothstep(uNear.x, uNear.y, d);
    vec3 world = (modelMatrix * vec4(position, 1.)).xyz;
    for (int i = 0; i < uClearCount; i++) {
      vFade *= smoothstep(1.15, 2.6, distance(world, uClear[i].xyz) / max(uClear[i].w, 1e-12));
    }
    gl_Position = p;
    gl_Position.xy += normal * aAlong.x * feather * stretch * 2. / uView * p.w;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uOpacity;
  uniform float uPixels;
  uniform float uWidth;
  uniform float uHead;
  uniform float uTail;
  uniform bool uClosed;
  uniform vec2 uDash;
  varying float vSide;
  varying float vT;
  varying float vFade;
  void main() {
    // coverage of the pixel by the line; a line thinner than a pixel covers only that share of it
    float w = uWidth * uPixels;
    float cover = clamp(.5 * max(w, 1.) + .5 - abs(vSide), 0., 1.) * min(w, 1.);
    float alpha = cover * uOpacity * clamp(vFade, 0., 1.);
    if (uTail >= 0.) {
      float back = uClosed ? fract(uHead - vT) : uHead - vT; // 0 at the head, 1 at the far end of the tail
      float level = mix(uTail, 1., pow(clamp(1. - back, 0., 1.), 1.6));
      // the step at the head is one pixel wide on screen, not one vertex
      float ahead = (uClosed ? 1. - back : -back) / max(fwidth(vT), 1e-6);
      alpha *= uClosed ? mix(1., level, clamp(ahead, 0., 1.)) : level * clamp(1. - ahead, 0., 1.);
    }
    if (uDash.x > 0.) {
      float x = vT * uDash.x, soft = fwidth(x);
      float d = abs(fract(x) - .5) - .5 * uDash.y;
      float dashes = clamp(.5 - d / max(soft, 1e-6), 0., 1.);
      alpha *= mix(dashes, uDash.y, smoothstep(.25, .6, soft)); // too fine to tell apart: an even line
    }
    if (alpha < .002) discard;
    gl_FragColor = vec4(uColor * uIntensity, alpha);
  }
`;

const place = new THREE.Vector3();

function toFade(fade, count, closed) {
  if (Array.isArray(fade) && fade.length === 2 && count !== 2) fade = { ends: fade };
  if (fade === 'ends') fade = { ends: [0.15, 0.15] };
  if (fade?.ends) {
    const [a, b] = fade.ends;
    return (t) => THREE.MathUtils.smoothstep(t, 0, a || 1e-6) * (1 - THREE.MathUtils.smoothstep(t, 1 - (b || 1e-6), 1));
  }
  if (typeof fade === 'function') return fade;
  if (fade && typeof fade !== 'string' && fade.length) return (t, i) => fade[closed && i === fade.length ? 0 : i] ?? 1;
  return () => 1;
}

/** @param {THREE.Vector3[] | ArrayLike<number> | THREE.Curve} source  points, x y z triples or a curve */
export function createTrail(source, {
  color = 0x9fb8e0, intensity = 1, width = 1.4, opacity = 1, additive = false, closed = false, fade = null, tail = 0.12, head = 0,
  distance = null, near = null, clear = [], dash = null, ghost = 0, segments = 512,
} = {}) {
  const uniforms = {
    uView: { value: new THREE.Vector2(1, 1) }, uPixels: { value: 1 },
    uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity }, uOpacity: { value: opacity }, uWidth: { value: width },
    uHead: { value: head }, uTail: { value: fade === 'trail' ? tail : -1 }, uClosed: { value: closed },
    uDistance: { value: new THREE.Vector2(...(distance ?? [0, 0])) }, uNear: { value: new THREE.Vector2(...(near ?? [0, 0])) },
    uDash: { value: new THREE.Vector2(dash?.count ?? 0, dash?.duty ?? 0.55) },
    uClear: { value: Array.from({ length: MAX_CLEAR }, () => new THREE.Vector4()) }, uClearCount: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const geometry = new THREE.BufferGeometry();
  let capacity = 0;

  /** New points, e.g. for an orbit whose radius changes; reuses the buffers while the number stays the same. */
  function setPoints(next) {
    let points = next;
    if (typeof next.getPoints === 'function') {
      closed ||= next.closed === true;
      points = next.getPoints(segments);
      if (closed) points.pop(); // a closed curve ends where it began
    }
    if (points.length <= 8 && points[0].isVector3) { // a straight line needs points in between to fade along it
      const last = closed ? points.length : points.length - 1;
      const parts = Math.ceil(64 / Math.max(1, last));
      const corners = points;
      points = Array.from({ length: last * parts + (closed ? 0 : 1) }, (_, i) => {
        const k = Math.floor(i / parts);
        return corners[k].clone().lerp(corners[(k + 1) % corners.length], (i % parts) / parts);
      });
    }
    const flat = typeof points[0] === 'number';
    const given = flat ? points.length / 3 : points.length;
    const count = closed ? given + 1 : given; // the seam gets its own vertices: t runs from 0 to 1
    const at = (i, target) => {
      const j = closed ? (i + given) % given : THREE.MathUtils.clamp(i, 0, given - 1);
      return flat ? target.set(points[j * 3], points[j * 3 + 1], points[j * 3 + 2]) : target.set(points[j].x, points[j].y, points[j].z ?? 0);
    };
    if (count !== capacity) {
      capacity = count;
      geometry.dispose();
      for (const name of ['position', 'aPrevious', 'aNext', 'aAlong']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * 6), 3));
      const index = [];
      for (let i = 0; i < count - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
      geometry.setIndex(index);
    }
    const { position, aPrevious, aNext, aAlong } = geometry.attributes;
    const brightness = toFade(fade, given, closed);
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0;
      const b = brightness(t, i);
      for (let side = 0; side < 2; side++) {
        const v = 2 * i + side;
        at(i, place).toArray(position.array, v * 3);
        at(i - 1, place).toArray(aPrevious.array, v * 3);
        at(i + 1, place).toArray(aNext.array, v * 3);
        aAlong.setXYZ(v, side ? 1 : -1, t, b);
      }
    }
    for (const attribute of [position, aPrevious, aNext, aAlong]) attribute.needsUpdate = true;
    geometry.computeBoundingSphere();
  }
  setPoints(source);
  uniforms.uClosed.value = closed;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'trail';
  mesh.raycast = () => {};

  const canvas = new THREE.Vector2();
  function beforeRender(renderer) {
    renderer.getSize(canvas);
    const target = renderer.getRenderTarget();
    uniforms.uView.value.copy(canvas);
    uniforms.uPixels.value = (target ? target.width : renderer.domElement.width) / Math.max(1, canvas.x);
    const n = Math.min(MAX_CLEAR, clear.length);
    uniforms.uClearCount.value = n;
    for (let i = 0; i < n; i++) {
      const { position, radius } = clear[i];
      if (position.isObject3D) place.setFromMatrixPosition(position.matrixWorld);
      else place.copy(position);
      uniforms.uClear.value[i].set(place.x, place.y, place.z, typeof radius === 'function' ? radius() : radius);
    }
    this.material.uniformsNeedUpdate = true;
  }
  mesh.onBeforeRender = beforeRender;

  let shade = null;
  if (ghost > 0) { // the part behind a body, drawn faintly
    const faint = material.clone();
    faint.uniforms = { ...uniforms, uOpacity: { value: opacity * ghost } };
    faint.depthFunc = THREE.GreaterDepth;
    shade = new THREE.Mesh(geometry, faint);
    shade.name = 'trail behind bodies';
    shade.raycast = () => {};
    shade.onBeforeRender = beforeRender;
    mesh.add(shade);
  }

  Object.defineProperties(mesh, {
    /** 0 … 1 – the bright end of a 'trail' (wraps around on a closed line; an open one is not drawn beyond it). */
    head: { get: () => uniforms.uHead.value, set: (v) => { uniforms.uHead.value = closed ? v - Math.floor(v) : v; } },
    opacity: {
      get: () => uniforms.uOpacity.value,
      set: (v) => {
        uniforms.uOpacity.value = v;
        if (shade) shade.material.uniforms.uOpacity.value = v * ghost;
        mesh.visible = v > 0.002;
      },
    },
    intensity: { get: () => uniforms.uIntensity.value, set: (v) => { uniforms.uIntensity.value = v; } },
    width: { get: () => uniforms.uWidth.value, set: (v) => { uniforms.uWidth.value = v; } },
    color: { get: () => uniforms.uColor.value, set: (v) => { uniforms.uColor.value.set(v); } },
  });
  mesh.setPoints = setPoints;
  mesh.dispose = () => {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    shade?.material.dispose();
  };
  return mesh;
}
