/**
 * The plasma around Earth as light: one march through everything that is thin, soft and glowing.
 *
 *  - magnetosheath: solar wind that has been stopped at the bow shock. It shines the way soft X-ray
 *    imagers see it, plasma density × hydrogen of the geocorona, so the nose is bright and the flanks fade
 *  - plasma sheet, plasmasphere, radiation belts and cusps inside the magnetopause
 *  - the front of a coronal mass ejection sweeping in from the Sun
 *  - without a magnetic field: the small shock hugging the planet and the ion tail of the escaping air
 *
 * The march runs in a small buffer of fixed size, because nothing in here has an edge. Both boundaries
 * are paraboloids, so the places where a ray enters and leaves them are exact and no jitter is needed.
 * Light in front of Earth and behind it goes into two layers; the globe then covers the rear one at full
 * resolution.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SHAPE_GLSL } from './shape.js';
import { SAMPLES } from './escape.js';

const LONG_SIDE = 720; // pixels
const MIN_LONG_SIDE = 380;

const VERTEX = /* glsl */ `
  uniform mat4 uCameraWorld, uUnproject;
  varying vec3 vRay;
  void main() {
    vec4 v = uUnproject * vec4(position.xy, .5, 1.);
    vRay = mat3(uCameraWorld) * (v.xyz / v.w);
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  layout(location = 0) out vec4 outFront;
  layout(location = 1) out vec4 outBehind;
  uniform sampler3D uNoise;
  uniform vec3 uEye;
  uniform float uTime, uFlow;
  uniform vec3 uCut;        // direction across the drawn section, and how thick the section is
  uniform float uSheath;    // brightness of the shocked wind
  uniform float uInner;     // … of the plasma inside the shield
  uniform float uSolid;     // rays that pass Earth's centre closer than the root of this end at the ground
  uniform float uSheet;     // … of the plasma sheet, which reacts to a storm a little later
  uniform float uCmeX;      // where the front of the cloud has got to
  uniform float uCme;       // its brightness
  uniform float uPlume;     // escaping air
  uniform float uLean;      // 0 … 1 pressure of the wind on the unshielded air
  uniform float uEmission[${SAMPLES}];
  uniform float uEmissionShift;
  uniform float uPlumeReach;
  varying vec3 vRay;
  ${SHAPE_GLSL}

  const float FAINT = .07;   // from close by the plasma sheet has faded out and is not marched at all
  vec3 front = vec3(0.), behind = vec3(0.);
  float nearest; // where the ray passes Earth's centre plane
  // The step may straddle that plane: share its light between the two layers.
  void add(vec3 light, float from, float to) {
    float share = clamp((nearest - from) / max(1e-4, to - from), 0., 1.);
    front += light * share;
    behind += light * (1. - share);
  }

  // Entry and exit of a ray through ρ² = c (nose − x); c < 0 opens towards the Sun.
  vec2 paraboloid(vec3 o, vec3 d, float c, float nose) {
    float A = d.y * d.y + d.z * d.z;
    float B = 2. * (o.y * d.y + o.z * d.z) + c * d.x;
    float C = o.y * o.y + o.z * o.z - c * (nose - o.x);
    if (A < 1e-6) return B > 0. ? vec2(-1e5, -C / B) : vec2(-C / B, 1e5);
    float D = B * B - 4. * A * C;
    if (D < 0.) return vec2(1., -1.);
    D = sqrt(D);
    return vec2(-B - D, -B + D) / (2. * A);
  }

  vec2 noise(vec3 p, float lod) { return textureLod(uNoise, p, lod).rg; }
  float erfish(float x) { return tanh(1.2 * x); }

  // --- shocked solar wind ---------------------------------------------------------------------
  vec3 sheath(vec3 p) {
    float rho2 = dot(p.yz, p.yz), rho = sqrt(rho2);
    float pause = pauseSquare(p.x), shock = shockSquare(p.x);
    // distances from the two boundaries, 0 at the magnetopause … 1 at the shock
    float toPause = (rho2 - pause) / sqrt(uC * uC + 4. * rho2);
    float toShock = (shock - rho2) / sqrt(16. * uR0 * uR0 + 4. * rho2);
    float s = clamp(toPause / max(.001 * uR0, toPause + toShock), 0., 1.);
    float along = (uBs - p.x) / uR0;             // 0 at the nose, growing down the flanks
    float density = mix(1.1, 4., exp(-along / 1.1));
    // the shock is a jump, thin and bright; at the magnetopause the plasma has been squeezed out
    float profile = (.34 + .75 * s * s + .9 * exp((s - 1.) / .05)) * smoothstep(0., .16, s) * smoothstep(0., .02, 1. - s);
    float glow = pow(uR0 / length(p), 1.7);

    // Follow the parcel back to where it met the shock: its texture was there before, and is drawn
    // out along the flow since. Two rounds are enough.
    float up = rho * s;
    for (int i = 0; i < 2; i++) {
      float meet = uBs - up * up / (4. * uR0);
      float turn = pauseSquare(p.x - .28 * uR0) - max(0., pauseSquare(meet - .28 * uR0)) * exp(-max(0., meet - p.x) / (1.1 * uR0));
      up = mix(up, sqrt(max(0., rho2 - max(0., turn))), .8);
    }
    vec2 around = p.yz / max(1e-3, rho);
    float k = 10.9 / uR0;                        // the texture shrinks and grows with the boundary
    vec3 q = vec3(p.x * .022 * k + uFlow * .011, around * up * .055 * k);
    vec2 a = noise(q, 0.);
    vec2 b = noise(q * vec3(2.1, 2.7, 2.7) + vec3(0., .37, .11) + (a.y - .5) * .13, 0.);
    // at the nose, where the flow stands still, it churns
    vec2 c = noise(p * .042 * k + vec3(uTime * .012, (a.y - .5) * .3, 0.), 0.);
    float still = exp(-along * 1.6);
    float plasma = mix(a.x * .55 + b.x * .45, c.x * .55 + b.y * .45, still * .75);
    plasma = .12 + 2.1 * smoothstep(.32, .74, plasma);

    float heat = clamp(exp(-along / .85) * (.62 + .58 * s) + .06 * s, 0., 1.);
    vec3 cool = vec3(.17, .10, .34), warm = vec3(.92, .22, .09), hot = vec3(1.5, .62, .17);
    vec3 color = mix(cool, warm, smoothstep(.0, .40, heat));
    color = mix(color, hot, smoothstep(.30, .95, heat * (.70 + .30 * plasma)));
    float cut = dot(p.yz, uCut.xy) / uCut.z;
    return color * density * profile * glow * plasma * exp(-cut * cut)
         * smoothstep(-uTail, -.45 * uTail, p.x);
  }

  void marchSheath(vec3 o, vec3 d, float from, float to) {
    if (to <= from) return;
    float dt = (to - from) / float(SHEATH_STEPS);
    for (int i = 0; i < SHEATH_STEPS; i++) {
      float t = from + dt * float(i);
      add(sheath(o + d * (t + .5 * dt)) * uSheath * dt, t, t + dt);
    }
  }

  // --- the unshielded planet: ions torn off the flanks and drawn out behind it --------------------
  vec3 plume(vec3 p, float r, float rho2) {
    float down = -p.x;
    float rho = sqrt(rho2);
    float width = 1.02 + .055 * max(0., down) + .10 * uLean;
    float wake = exp(-pow(rho / width, 4.)) * smoothstep(-1.1, .5, down);
    // the gas that is here now left the planet a while ago
    float age = clamp(down / uPlumeReach, 0., 1.);
    float at = clamp(age * ${SAMPLES}. - uEmissionShift, 0., ${SAMPLES - 1}.);
    int bin = min(int(at), ${SAMPLES - 2});
    float supply = mix(uEmission[bin], uEmission[bin + 1], at - float(bin));
    if (supply < .001) return vec3(0.);
    // rays drawn out along the tail, fine ones over broad ones, and knots that travel with the wind
    vec2 around = p.yz / width;
    vec2 a = noise(vec3((p.x + uFlow) * .010, around * .31), 0.);
    vec2 b = noise(vec3((p.x + uFlow) * .021, around * .95 + (a.x - .5) * .22), 0.);
    float rays = smoothstep(.36, .70, a.x * .36 + b.x * .64);
    float flanks = smoothstep(.10, .85, rho / width);
    float fade = exp(-down / (uPlumeReach * .30)) * smoothstep(1., .55, age);
    vec3 fresh = vec3(.62, .50, 1.), old = vec3(1., .26, .66);
    return mix(fresh, old, smoothstep(.0, .16, age)) * wake * (.08 + 1.9 * rays * rays) * (.30 + 1.1 * flanks) * fade * supply * .55;
  }

  // --- inside the magnetopause ----------------------------------------------------------------
  void marchTail(vec3 o, vec3 d, float from, float to) {
    if (to <= from) return;
    float dt = (to - from) / float(TAIL_STEPS);
    for (int i = 0; i < TAIL_STEPS; i++) {
      float t = from + dt * float(i);
      vec3 p = o + d * (t + .5 * dt);
      float r = length(p);
      float rho2 = dot(p.yz, p.yz);
      float pause = max(.01, pauseSquare(p.x));
      float depth = 1. - rho2 / pause;           // 1 on the axis … 0 at the boundary
      if (depth <= 0.) continue;
      vec3 light = vec3(0.);
      if (uShield > .01) {
        // the plasma sheet is thin compared with a step, so each step takes its share of the exact
        // integral through the layer instead of a sample
        float thick = .80 + .020 * max(0., -p.x);
        float y0 = o.y + d.y * t, y1 = y0 + d.y * dt;
        float layer = abs(d.y * dt) > .02 * thick
          ? .8862 * thick * abs(erfish(y1 / thick) - erfish(y0 / thick)) / abs(d.y)
          : exp(-p.y * p.y / (thick * thick)) * dt;
        // it streams towards Earth in long, faint strands, drawn out far more than ten to one
        float run = p.x - uFlow * .16;
        vec2 broad = noise(vec3(run * .0016, p.y * .055, p.z * .036), 0.);
        vec2 fine = noise(vec3(run * .0030, p.y * .17 + broad.y * .05, p.z * .110 + broad.y * .06), 0.);
        float gust = .68 + .66 * smoothstep(.26, .78, broad.x * .45 + fine.x * .55);
        float down = -p.x / uR0;
        float sheet = smoothstep(.35, 1.9, down) * exp(-down * uR0 / (.42 * uTail)) * smoothstep(0., .5, depth)
                    * smoothstep(-uTail, -.5 * uTail, p.x) * gust;
        // edge on one looks along the hot layer; from above it is a thin, cooler veil
        float above = smoothstep(.10, .55, abs(d.y));
        vec3 tint = mix(vec3(.98, .33, .10), vec3(.44, .11, .14), smoothstep(.6, 3.8, down));
        tint = mix(tint, vec3(.36, .17, .27), .75 * above);
        // a viewer over the tail looks through the nearest stretch at the band beyond it
        light += tint * sheet * layer * mix(.075, .055, above) * uSheet * mix(.25, 1., smoothstep(4., 30., t));
        // sheath plasma gets in through the two cusps
        vec3 funnel = normalize(vec3(.34, sign(p.y), 0.));
        float off = acos(clamp(dot(p / r, funnel), -1., 1.)) / .10;
        light += vec3(.20, .34, .80) * exp(-off * off) * smoothstep(1.2, 2.4, r) * exp(-r * .17) * smoothstep(0., .12, depth) * .075 * dt;
        light *= uInner * smoothstep(FAINT, 2. * FAINT, uInner);
      }
      if (uPlume > .001) light += plume(p, r, rho2) * dt;
      add(light, t, t + dt);
    }
  }

  // Plasmasphere and radiation belts, on the shells of the dipole.
  vec3 belts(vec3 p) {
    float r2 = dot(p, p), r = sqrt(r2);
    float cos2 = dot(p.xz, p.xz) / r2;           // of the magnetic latitude
    float shell = r / max(.02, cos2);
    float outer = (shell - 4.7) / 1.0, inner = (shell - 1.7) / .36;
    vec3 light = vec3(.20, .24, .74) * exp(-outer * outer) * cos2 * .017
               + vec3(.50, .30, .62) * exp(-inner * inner) * cos2 * cos2 * .030
               + vec3(.09, .30, .72) * (1. - smoothstep(2.6, 4.9, shell)) * exp(-r * .75) * .16;
    return light * smoothstep(1., 1.12, r) * smoothstep(-.02, .12, 1. - dot(p.yz, p.yz) / max(.01, pauseSquare(p.x)));
  }
  vec3 marchBelts(vec3 o, vec3 d, float from, float to) {
    float dt = (to - from) / float(BELT_STEPS);
    vec3 sum = vec3(0.);
    if (dt > 0.) for (int i = 0; i < BELT_STEPS; i++) sum += belts(o + d * (from + dt * (float(i) + .5)));
    return sum * max(0., dt) * uInner;
  }
  // The near half ends at the ground, the far half is hidden there anyway: each gets its own exact stretch.
  void addBelts(vec3 o, vec3 d) {
    const float R = 7.;
    float miss2 = dot(o, o) - nearest * nearest;
    float reach = sqrt(max(0., R * R - miss2));
    if (reach <= 0.) return;
    float ground = sqrt(max(0., 1. - miss2));
    // before the planet's own face the glow would only be a veil
    front += marchBelts(o, d, max(0., nearest - reach), nearest - ground) * mix(.18, 1., smoothstep(.80, 1.35, miss2));
    behind += marchBelts(o, d, max(0., nearest + ground), nearest + reach);
  }

  // --- coronal mass ejection --------------------------------------------------------------------
  void marchCloud(vec3 o, vec3 d, float from, float to) {
    if (to <= from) return;
    float dt = (to - from) / float(CLOUD_STEPS);
    for (int i = 0; i < CLOUD_STEPS; i++) {
      float t = from + dt * float(i);
      vec3 p = o + d * (t + .5 * dt);
      float rho2 = dot(p.yz, p.yz);
      float since = p.x - uCmeX - rho2 / 150.;   // depth behind the front
      // a compressed front, then loops of plasma and field that were torn off the Sun, wound around the
      // axis of the cloud
      vec2 grain = noise(vec3(since * .010, p.yz * .014) + vec3(.2, uTime * .004, .0), 0.);
      vec2 fine = noise(vec3(since * .034 + grain.x * .30, p.yz * .017 + (grain.y - .5) * .35), 0.);
      float strands = smoothstep(.36, .74, grain.x * .4 + fine.x * .6);
      // a day of cloud follows the front, so it streams on past Earth for as long as the storm lasts
      float body = mix(.60, 1., exp(-since / 20.)) * (.07 + 1.41 * strands * strands);
      // the front is rippled, not a wall
      float ripple = noise(vec3(since * .05, p.yz * .046 + (fine - .5) * .2), 0.).g;
      float sheet = exp(-since / 1.6) * (.12 + 1.5 * smoothstep(.32, .72, fine.y * .45 + ripple * .55));
      vec3 light = (vec3(.95, .19, .065) * body + vec3(1.25, .48, .14) * sheet * .6) * smoothstep(0., .35, since)
                 * exp(-rho2 / 1500.) * smoothstep(1., 9., t);
      float cut = dot(p.yz, uCut.xy) / (1.7 * uCut.z);
      light *= exp(-cut * cut);
      add(light * uCme * dt, t, t + dt);
    }
  }

  // Only a slab around the section that faces the viewer is drawn, or the near side of the shocked wind
  // would hang like fog before everything else.
  vec2 slab(vec3 o, vec3 d, float reach) {
    float across = dot(d.yz, uCut.xy), offset = dot(o.yz, uCut.xy);
    if (abs(across) < 1e-5) return abs(offset) > reach ? vec2(0., -1.) : vec2(0., 1e5);
    vec2 C = vec2(-reach - offset, reach - offset) / across;
    return vec2(max(0., min(C.x, C.y)), max(C.x, C.y));
  }

  void main() {
    vec3 o = uEye, d = normalize(vRay);
    nearest = max(0., -dot(o, d));
    vec2 S = paraboloid(o, d, 4. * uR0, uBs);
    vec2 M = paraboloid(o, d, uC, uR0);
    // the drawing ends far down the tail
    vec2 X = vec2(0., 1e5);
    if (d.x < -1e-5) X.y = min(X.y, (-uTail - o.x) / d.x);
    else if (d.x > 1e-5) X.x = max(X.x, (-uTail - o.x) / d.x);
    S = vec2(max(X.x, S.x), min(X.y, S.y));
    // nobody sees what lies behind the globe
    float miss2 = dot(o, o) - nearest * nearest;
    float ground = nearest > 0. && miss2 < uSolid ? nearest - sqrt(1. - miss2) : 1e5;
    S.y = min(S.y, ground);

    if (S.y > S.x) {
      vec2 C = slab(o, d, 2.1 * uCut.z);
      vec2 A = vec2(max(S.x, C.x), min(S.y, C.y));
      bool through = M.y > M.x && M.y > S.x && M.x < S.y;
      if (uSheath > .0005) {
        if (!through) marchSheath(o, d, A.x, A.y);
        else {
          marchSheath(o, d, A.x, min(A.y, M.x));
          marchSheath(o, d, max(A.x, M.y), A.y);
        }
      }
      if (through && (uInner > FAINT || uPlume > .001)) marchTail(o, d, max(S.x, M.x), min(S.y, M.y));
    }
    if (uShield * uInner > .001) addBelts(o, d);
    if (uCme > .001) {
      vec2 F = paraboloid(o, d, -150., uCmeX);
      // it opens towards the Sun, and is followed until it has left the picture on that side
      float rear = max(uCmeX + 60., 70.);
      float far = d.x > 1e-5 ? (rear - o.x) / d.x : 1e5;
      float near = d.x < -1e-5 ? (rear - o.x) / d.x : 0.;
      vec2 C = slab(o, d, 3.6 * uCut.z);
      F = vec2(max(max(0., F.x), max(near, C.x)), min(min(F.y, C.y), min(min(far, ground), 260.)));
      if (F.y > F.x) {
        if (S.y <= S.x || S.x > F.y || S.y < F.x) marchCloud(o, d, F.x, F.y);
        else {
          marchCloud(o, d, F.x, min(F.y, S.x));
          marchCloud(o, d, max(F.x, S.y), F.y);
        }
      }
    }
    outFront = vec4(min(front, 40.), 1.);
    outBehind = vec4(min(behind, 40.), 1.);
  }
`;

const LAYER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 1., 1.); // on the far plane, so every body in the scene covers it
  }
`;
// A cubic B-spline in four bilinear taps: the coarse grid of the buffer never shows.
const LAYER_FRAGMENT = /* glsl */ `
  uniform sampler2D uLayer;
  varying vec2 vUv;
  void main() {
    vec2 size = vec2(textureSize(uLayer, 0));
    vec2 at = vUv * size - .5;
    vec2 f = fract(at);
    at -= f;
    vec2 f2 = f * f, f3 = f2 * f;
    vec2 w0 = (1. - 3. * f + 3. * f2 - f3) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6.;
    vec2 w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3;
    vec2 a = (at - .5 + w1 / g0) / size, b = (at + 1.5 + w3 / g1) / size;
    vec3 light = (texture2D(uLayer, vec2(a.x, a.y)).rgb * g0.x + texture2D(uLayer, vec2(b.x, a.y)).rgb * g1.x) * g0.y
               + (texture2D(uLayer, vec2(a.x, b.y)).rgb * g0.x + texture2D(uLayer, vec2(b.x, b.y)).rgb * g1.x) * g1.y;
    gl_FragColor = vec4(light, 1.);
  }
`;

export function createPlasma(sim, shape, { small = false } = {}) {
  const uniforms = {
    ...shape,
    uEye: { value: new THREE.Vector3() },
    uCameraWorld: { value: new THREE.Matrix4() },
    uUnproject: { value: new THREE.Matrix4() },
    uCut: { value: new THREE.Vector3(0, 1, 5) },
    uSheath: { value: 0 },
    uInner: { value: 1 },
    uSolid: { value: 0 },
    uSheet: { value: 1 },
    uCmeX: { value: 40 },
    uCme: { value: 0 },
    uPlume: { value: 0 },
    uLean: { value: 0 },
    uEmission: { value: new Float32Array(SAMPLES) },
    uEmissionShift: { value: 0 },
    uPlumeReach: { value: 30 },
  };
  const target = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
  const march = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    defines: small
      ? { SHEATH_STEPS: 6, TAIL_STEPS: 8, BELT_STEPS: 5, CLOUD_STEPS: 5 }
      : { SHEATH_STEPS: 8, TAIL_STEPS: 11, BELT_STEPS: 7, CLOUD_STEPS: 6 },
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
  });
  const quad = new FullScreenQuad(march);

  const group = new THREE.Group();
  const plane = new THREE.PlaneGeometry(2, 2);
  target.textures.forEach((texture, i) => {
    const layer = new THREE.Mesh(plane, new THREE.ShaderMaterial({
      uniforms: { uLayer: { value: texture } },
      vertexShader: LAYER_VERTEX, fragmentShader: LAYER_FRAGMENT,
      transparent: true, depthWrite: false, depthTest: i === 1,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    layer.frustumCulled = false;
    layer.renderOrder = i === 1 ? 1 : 5; // the rear layer before the air, the front one over all of it
    group.add(layer);
  });
  sim.scene.add(group);

  /** Draw the buffer for the camera as it stands. Call before each frame. */
  function render() {
    const { camera, renderer } = sim;
    const lit = uniforms.uSheath.value > 0.0005 || uniforms.uCme.value > 0.001 || uniforms.uPlume.value > 0.001 || uniforms.uInner.value > 0.01;
    group.visible = lit;
    if (!lit) return;
    camera.updateMatrixWorld();
    const { width, height } = renderer.domElement;
    // a GPU that cannot keep up gets a coarser volume along with the coarser scene
    const long = Math.max(MIN_LONG_SIDE, LONG_SIDE * Math.min(1, sim.pipeline.scale * 1.15));
    const k = Math.min(1, long / Math.max(width, height));
    const w = Math.max(1, Math.round(width * k));
    const h = Math.max(1, Math.round(height * k));
    if (target.width !== w || target.height !== h) target.setSize(w, h);
    const eye = uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    // … but its limb is smoothed over a few of these coarse pixels, so the rim keeps what is behind it
    const disc = (h / 2) * camera.projectionMatrix.elements[5] / eye.length();
    uniforms.uSolid.value = Math.max(0, 1 - 4 / disc) ** 2;
    uniforms.uCameraWorld.value.copy(camera.matrixWorld);
    uniforms.uUnproject.value.copy(camera.projectionMatrixInverse);
    // the section faces the viewer; seen along the axis there is none, and the slab opens up
    const off = Math.hypot(eye.y, eye.z);
    const side = THREE.MathUtils.smoothstep(off / Math.max(1e-3, eye.length()), 0.12, 0.72);
    uniforms.uCut.value.set(off > 1e-3 ? eye.y / off : 0, off > 1e-3 ? eye.z / off : 1, (shape.uR0.value * 0.30) / Math.max(0.03, side));
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(previous);
  }

  return {
    group, uniforms, render,
    dispose() {
      target.dispose();
      march.dispose();
      quad.dispose();
    },
  };
}
