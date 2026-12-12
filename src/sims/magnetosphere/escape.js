import * as THREE from 'three';
import { trailGeometry } from './trails.js';

// Emission at the time each parcel left the planet. Advance the history in
// travelled distance, so even abrupt changes of speed keep the tail connected.
const SAMPLES = 64;
export function createEmissionHistory() {
  const values = new Float32Array(SAMPLES);
  let previous = 0;
  return {
    values,
    advance(phase, emission, snap = false) {
      const current = Math.floor(phase * SAMPLES);
      const n = Math.min(SAMPLES, current - previous);
      if (snap || current < previous) values.fill(emission);
      else if (n > 0) {
        values.copyWithin(n, 0, SAMPLES - n);
        values.fill(emission, 0, n);
      }
      values[0] = emission;
      previous = current;
    },
  };
}

// A schematic flight path in Earth radii. Gas lifts from the dayside, follows
// the limb to the terminator and accelerates downwind. The travelling folds
// depend on launch time (phase - age), so they move WITH the escaping ions.
export const ESCAPE_PATH = /* glsl */ `
  uniform float uEmission[${SAMPLES}];
  vec3 escapePosition(float age) {
    float a = aPhi;
    float launch = uPhase - age;
    float longitude = 6.2831853 * launch;
    float wave = sin(5.*a + 3.*longitude) + .55*sin(11.*a - 7.*longitude);
    float eddy = sin(9.*a + 4.*longitude + 1.7*wave);
    float lift = age * (1. - exp(-10.*age));
    float spread = .36 + .79*aDepth + .23*wave + .1*eddy;
    float bend = min(1.,age/.25);
    float theta = mix(aRho,1.57079633,bend);
    float radius = uAtmR + lift * (.66 + .21*uTail)*max(.12,spread);
    float t = max(0.,age-.25);
    // Match the arc's tangent at the terminator, then accelerate into the wake.
    float x = radius*cos(theta) - t*(radius*(1.57079633-aRho)*4. + t*(7.+3.*uTail));
    float rho = radius*sin(theta) + t*(.14*eddy + .13*sin(21.*a+5.*longitude));
    rho *= 1. - smoothstep(.10,.74,t)*(.22+.58*aDepth);
    a += lift * (.14*eddy + .18*wave);
    return vec3(x,rho*cos(a),rho*sin(a));
  }
  float escapeLight(float age) {
    float phi = 6.2831853*(uPhase-age);
    float knot = sin(4.*phi+5.*aPhi+.9*sin(9.*phi-3.*aPhi));
    float pos = clamp(age*${SAMPLES}. - fract(uPhase*${SAMPLES}.),0.,${SAMPLES-1}.);
    int bin = min(int(pos),${SAMPLES-2});
    float supply = mix(uEmission[bin],uEmission[bin+1],pos-float(bin));
    // Keep detail where many strands overlap at maximum wind pressure.
    float light = supply / (1. + .65*max(0.,supply-.4));
    return light * (.34+.66*smoothstep(-.8,.85,knot)) *
      smoothstep(.01,.19,age) * (1.-smoothstep(.24,1.,age));
  }
`;

// Each strip shares its point's launch site and phase. A soft cross section
// gives the stream depth without a full-screen volume integration.
export function addEscapeFilaments(system, count) {
  const { points, uniforms } = system;
  const geometry = trailGeometry(points, count, 96);
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute float aRho, aPhi, aSeed, aDepth;
      uniform float uPhase, uTail, uAtmR;
      varying vec3 vColor;
      varying float vLight, vSide;
      ${ESCAPE_PATH}
      void main() {
        float age = uv.x;
        vec3 p = escapePosition(age);
        vec3 tangent = escapePosition(age+.002)-p;
        vec3 eye = cameraPosition-p;
        vec3 side = normalize(cross(eye,tangent));
        float w = (.014 + .18*pow(aSeed,3.)) * (.19 + 2.8*age);
        vSide = uv.y*2.-1.;
        p += side * w * vSide;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
        float transverse = length(cross(normalize(tangent),normalize(eye)));
        float detail = sin(116.*(age-uPhase) + 71.*aSeed);
        float heat = smoothstep(.11,.47,age + .24*aDepth - .11);
        vec3 source = mix(vec3(.12,.48,1.),vec3(.25,1.,.96),aSeed);
        vec3 ions = mix(vec3(.53,.19,1.),vec3(1.,.32,.08),smoothstep(.16,.76,aDepth));
        vColor = mix(source,ions,heat);
        vLight = (.095 + .41*transverse) * escapeLight(age) *
          (.85+.15*detail) * (1.-.77*aSeed) * smoothstep(.18,1.,gl_Position.w);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vLight, vSide;
      void main() {
        float d = vSide*vSide;
        float core = exp(-48.*d);
        gl_FragColor = vec4(vColor, vLight*(.72*exp(-5.*d)+.6*core));
        #include <colorspace_fragment>
      }
    `,
  });
  const filaments = new THREE.Mesh(geometry, material);
  filaments.frustumCulled = false;
  filaments.renderOrder = 3.5;
  points.add(filaments);
}

// A brief vapour layer over exposed water during the "Remove the air"
// experiment. The day map supplies the same ocean mask as the globe shader.
export function addVapour(earth, uniforms, noise) {
  const count = 2800;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  // Equal-area spiral on the globe, in Three's SphereGeometry coordinates.
  for (let i = 0; i < count; i++) {
    const y = (2 * i + 1) / count - 1;
    const r = Math.sqrt(1 - y * y);
    const u = (i * 0.61803398875) % 1;
    const a = u * 2 * Math.PI;
    positions.set([-r * Math.cos(a), y, r * Math.sin(a)], 3 * i);
    uv.set([u, 1 - Math.acos(y) / Math.PI], 2 * i);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: uniforms.uMap, uSteam: uniforms.uSteam, uTime: uniforms.uTime,
      uNoise: { value: noise }, uHeight: { value: 1 },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uSteam, uTime, uHeight;
      varying float vDensity;
      varying vec2 vOffset;
      void main() {
        vec3 tex = textureLod(uMap, uv, 1.).rgb;
        float ocean = smoothstep(.15,.5,(tex.b-max(tex.r,tex.g))/(tex.b+.002));
        float age = fract(uv.x*31. + uv.y*13. + .53*uTime);
        float speed = fract(uv.y*102.1);
        vec3 n = mat3(modelMatrix)*position;
        float h = (.012+.14*speed)*age;
        vec4 mv = viewMatrix * vec4(n*(1.+h),1.);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((.03+.16*age)*uHeight*projectionMatrix[1][1]/max(.1,-mv.z),1.,128.);
        float limb = 1.-abs(dot(n,normalize(cameraPosition-n)));
        vDensity = ocean*uSteam*4.*age*(1.-age) * (.02+.34*limb*limb)
                   * smoothstep(-.4,.4,n.x);
        vOffset = uv*166. + vec2(0.,age*3.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      varying float vDensity;
      varying vec2 vOffset;
      void main() {
        vec2 p = gl_PointCoord-.5;
        float mist = texture2D(uNoise,(vOffset+p*6.)/256.).r;
        float detail = texture2D(uNoise,(vOffset+p*17.)/256.).r;
        float opacity = exp(-17.*dot(p,p))*smoothstep(.15,.96,.8*mist+.35*detail);
        gl_FragColor = vec4(.53,.78,1.,vDensity*opacity);
      }
    `,
  });
  const vapour = new THREE.Points(geometry, material);
  vapour.onBeforeRender = renderer => { material.uniforms.uHeight.value = renderer.domElement.height; };
  vapour.renderOrder = 3;
  earth.add(vapour);
  return vapour;
}
