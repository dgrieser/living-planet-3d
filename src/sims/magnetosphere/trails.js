import * as THREE from 'three';

// Only the cross section and longitudinal resolution differ between the
// wind and escape strips. Reuse the seeded population in both cases.
export function trailGeometry(points, count, segments) {
  const strip = new THREE.PlaneGeometry(1, 1, segments, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = strip.index;
  geometry.setAttribute('uv', strip.attributes.uv);
  geometry.setAttribute('position', strip.attributes.position);
  for (const attr of ['aRho', 'aPhi', 'aSeed', 'aDepth']) {
    geometry.setAttribute(attr, new THREE.InstancedBufferAttribute(points.geometry.attributes[attr].array, 1));
  }
  geometry.instanceCount = count;
  return geometry;
}

// Trace selected particles back along the incoming flow. Their instanced
// attributes share the source arrays and integrated phase of the point cloud.
// Every ribbon follows the curved streamline instead of extending its tangent.
export function addTrails(system, count) {
  const { points, uniforms } = system;
  const geometry = trailGeometry(points, count, 28);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uViewport: { value: new THREE.Vector2() } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  const trails = new THREE.Mesh(geometry, material);
  trails.onBeforeRender = renderer => renderer.getSize(material.uniforms.uViewport.value);
  trails.frustumCulled = false;
  trails.renderOrder = 3.5;
  points.add(trails);
}

// The points and their trails share one streamline, shock boundary and
// turbulent displacement. With no shield, the wake closes behind the planet.
export const WIND_STREAM = /* glsl */ `
  float mpRadius(float x) {
    return x >= uR0 ? 0.0 : sqrt(uC * (uR0 - x));
  }
  float bsRadius(float x) {
    return x >= uBsNose ? 0.0 : sqrt(4.0 * uR0 * (uBsNose - x));
  }

  vec3 windPosition(float x, float time, out float sheath) {
    float rho = aRho;
    if (uFieldOn > .5) {
      // Round the sharp join of the upstream line and the parabola
      // within the shock layer. This only increases the clearance.
      float penetration = (1.+uOffset)*uR0 - x;
      float width = .12*uR0;
      float q = clamp(1.+penetration/width,0.,2.);
      float curved = max(penetration, .25*width*q*q);
      rho = sqrt(rho*rho + uC*curved);
    } else {
      rho = max(0.,rho - smoothstep(0.,14.,-x) * (1.-smoothstep(1.,3.,rho)));
    }
    float bs = bsRadius(x);
    float mp = mpRadius(x);
    float inside = bs > 0. ? 1.-smoothstep(.97,1.22,rho/bs) : 0.;
    float above = smoothstep(.98,1.2,rho/max(mp,.001));
    sheath = inside * above * smoothstep(-2.5*uR0,-.3*uR0,x) * step(.5,uFieldOn);
    float ph = aSeed * 43. + time * 2.3;
    vec3 wobble = vec3(sin(ph), sin(ph*1.7), cos(ph*1.3));
    return vec3(x,rho*cos(aPhi),rho*sin(aPhi)) + .385*sheath*wobble;
  }
`;

const VERTEX = /* glsl */ `
  attribute float aRho, aPhi, aSeed, aDepth;
  uniform float uBsNose, uTime, uStartX, uLength, uPhase, uSpeed, uR0, uOffset, uC, uFieldOn, uOpacity, uCmeX, uAtmR;
  uniform int uMode;
  uniform vec2 uViewport;
  varying float vLight;
  varying vec2 vUv;
  varying vec3 vTint;

  ${WIND_STREAM}
  void main() {
    float s = fract(aSeed + uPhase * (.85 + .3*aDepth));
    float head = uStartX - s*uLength;
    float fade = smoothstep(.0,.08,s)*(1.-smoothstep(.88,1.,s));
    if (uMode == 1) {
      float lag = aRho/20.;
      head = uCmeX - aDepth*14. - lag*lag*9.;
      fade = .8;
    }
    // Use depth for the exposure length. The seed also places the particle
    // along the stream, so using it here makes the whole wind pulse in sync.
    float tail = (2.1 + 6.2*aDepth) * min(1.45,sqrt(uSpeed));
    float x = head + tail*uv.x;
    float shock, unused;
    float time = uTime - .2*uv.x;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(windPosition(x,time,shock),1.);
    vec4 other = projectionMatrix * modelViewMatrix * vec4(windPosition(x+.08,time,unused),1.);
    vec2 delta = (other.xy*p.w - p.xy*other.w)*uViewport;
    vec2 normal = vec2(-delta.y,delta.x) / max(.0001,length(delta));
    vUv = uv*vec2(1.,2.) - vec2(0.,1.);
    float width = mix(2.2,8.,pow(aDepth,4.)) * (1. + .5*uv.x);
    p.xy += normal * vUv.y * width * p.w / uViewport;
    gl_Position = p;

    float hit = (1.-uFieldOn) * (1.-smoothstep(uAtmR,3.,length(vec2(x,aRho))));
    vTint = mix(vec3(.065,.29,1.),vec3(1.,.45,.065),max(shock,hit));
    if(uMode == 1) vTint = mix(vec3(1.,.087,.015),vec3(1.,.66,.25),shock);
    if (uFieldOn < .5 && aRho < uAtmR) {
      float stop = sqrt(uAtmR*uAtmR-aRho*aRho);
      fade *= smoothstep(stop-.03,stop+.05,x);
    }
    float variation = .24 + .95*pow(.5+.5*sin(aPhi*43.+aRho*6.),3.);
    vLight = uOpacity * fade * (.79 + .38*shock + 2.2*hit) * variation;
    vLight *= smoothstep(.6,5.,p.w) * clamp(projectionMatrix[1][1]/2.414,.42,1.);
    vLight /= max(1.,sqrt(uSpeed*.82));
  }
`;

const FRAGMENT = /* glsl */ `
  varying float vLight;
  varying vec2 vUv;
  varying vec3 vTint;
  void main(){
    float core = exp(-vUv.y*vUv.y*16.);
    float halo = exp(-vUv.y*vUv.y*3.);
    float taper = (1.-vUv.x)*(1.-vUv.x);
    gl_FragColor = vec4(vTint, vLight*taper*(1.15*core+.38*halo));
    #include <colorspace_fragment>
  }
`;
