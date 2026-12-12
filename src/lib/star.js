import * as THREE from 'three';

export const CORONA_EXTENT = 5; // billboard half-size in stellar radii

// Shared photosphere and corona. Both respond to the same star, flare cycle and simulation clock.
export function createStar(scene) {
  const uniforms = {
    uColor: { value: new THREE.Color(0xffedc4) },
    uTime: { value: 0 },
    uContrast: { value: 0.30 },
    uSpots: { value: 0.35 },
    uFlare: { value: 0 },
    uStarFrac: { value: 1 / CORONA_EXTENT },
  };
  const starMaterial = new THREE.ShaderMaterial({
    uniforms, vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT,
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 80), starMaterial);
  starMesh.name = 'star';
  const corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms, vertexShader: CORONA_VERTEX, fragmentShader: CORONA_FRAGMENT,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  corona.renderOrder = 2;
  scene.add(starMesh, corona);
  return { starMesh, starMaterial, corona };
}

export const NOISE_GLSL = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0, 0, 0)), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p, int octaves) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 6; i++) {
      if (i >= octaves) break;
      v += a * noise(p);
      p = p * 2.02 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return v;
  }
  vec3 rotateY(vec3 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  }
  // occasional short bursts (0 most of the time, spikes up to ≈ 1) – shared by the star surface and its corona
  float flareBurst(float time) {
    float clock = time * 0.35;
    return pow(max(0.0, noise(vec3(clock, 17.3, 4.2)) * 1.9 - 0.95), 3.0) * 1.2;
  }
`;

const STAR_VERTEX = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

/**
 * Photosphere: churning granulation (bright convection cells, dark intergranular lanes),
 * sunspots with umbra + penumbra in an activity belt, bright faculae near the limb,
 * limb darkening with a slight reddening, and – for cool stars – flares.
 */
const STAR_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uContrast;  // granulation contrast
  uniform float uSpots;     // 0…1 how spotted the star is (F ≈ 0.15, Sun ≈ 0.35, M dwarf ≈ 1)
  uniform float uFlare;     // 0…1 flare activity (M dwarfs)
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  ${NOISE_GLSL}
  void main() {
    vec3 p = rotateY(normalize(vPos), uTime * 0.02); // slow stellar rotation
    float mu = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);

    // granulation: a fine carpet of bright cells outlined by dark lanes (zero-crossings of a churning noise
    // field), plus a gentle large-scale brightness variation (supergranulation / faculae network)
    float g1 = fbm(p * 30.0 + vec3(uTime * 0.05, 0.0, -uTime * 0.04), 3);
    float g2 = fbm(p * 70.0 - vec3(0.0, uTime * 0.12, uTime * 0.07), 2);
    float big = fbm(p * 3.0 + vec3(0.0, uTime * 0.01, 0.0), 3);
    float lanes = 1.0 - smoothstep(0.0, 0.3, abs(g1 * 2.0 - 1.0));
    float granules = 1.0 - uContrast * (0.55 * lanes + 0.35 * (0.5 - g2)) + 0.08 * (big - 0.5);

    // sunspots: cool umbra with a lighter penumbra, kept away from the poles on Sun-like stars
    float spotField = fbm(p * 2.8 + vec3(5.0, 1.0, 2.0) - vec3(uTime * 0.006), 3);
    float belt = mix(1.0 - smoothstep(0.45, 0.75, abs(p.y)), 1.0, smoothstep(0.6, 1.0, uSpots));
    float threshold = mix(0.74, 0.58, uSpots);
    float penumbra = smoothstep(threshold - 0.07, threshold - 0.01, spotField) * belt;
    float umbra = smoothstep(threshold - 0.01, threshold + 0.03, spotField) * belt;
    float faculae = smoothstep(threshold - 0.18, threshold - 0.08, spotField) * (1.0 - penumbra) * belt * (1.0 - mu) * 0.45;

    // limb darkening (≈ 0.6 in the visible) with a slight reddening towards the edge
    float limb = 1.0 - 0.62 * (1.0 - pow(mu, 0.8));
    vec3 limbTint = mix(vec3(1.0), vec3(1.0, 0.82, 0.62), (1.0 - mu) * 0.5);

    // flare stars: brief white-hot brightenings of an active region
    float burst = flareBurst(uTime);
    float site = smoothstep(0.55, 0.7, fbm(p * 3.5 + vec3(floor(uTime * 0.35) * 7.1), 3));
    float flare = uFlare * burst * site;

    // Bright cell interiors, cooler intergranular lanes and a mottled chromosphere.
    float network = smoothstep(.40, .65, g1 + .2 * (big - .5));
    vec3 col = uColor * granules * mix(.91, 1.36, network);
    float warm = 1. - smoothstep(.60, .98, uColor.b);
    col *= mix(vec3(1.), vec3(1.,.72,.46), warm * (1. - smoothstep(.04,.96,mu)));
    col *= 1.0 - 0.28 * penumbra - 0.5 * umbra;
    col += uColor * faculae;
    col *= limb * limbTint;
    col += vec3(1.0, 0.96, 0.9) * flare * 1.2;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const CORONA_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** Corona billboard: a thin chromospheric rim at the limb, then streamers that fade steeply with distance. */
const CORONA_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uFlare;
  uniform float uStarFrac;  // star radius as a fraction of the quad's half-size
  varying vec2 vUv;
  ${NOISE_GLSL}
  void main() {
    vec2 q = vUv * 2.0 - 1.0;
    float r = length(q);
    if (r >= 1.0 || r < uStarFrac * 0.9) discard;
    float a = atan(q.y, q.x);
    float inner = smoothstep(uStarFrac - 0.015, uStarFrac + 0.005, r); // nothing inside the disc
    float rr = max(r - uStarFrac, 0.0) / (1.0 - uStarFrac);            // 0 at the limb, 1 at the quad edge
    // streamers: radial structure drifting slowly outward, plus fine filaments
    float streamers = fbm(vec3(cos(a) * 2.5, sin(a) * 2.5, rr * 3.0 - uTime * 0.05), 4);
    float fine = fbm(vec3(cos(a) * 7.0, sin(a) * 7.0, rr * 6.0 - uTime * 0.09), 3);
    vec2 dir = q / r;
    float rays = fbm(vec3(dir * 36., rr * 4. - uTime * .15), 3);
    float fan = smoothstep(.22, .76, streamers);
    float structure = (.20 + 1.7 * fan) * (.45 + fine) * (.4 + rays * 1.45);
    float burst = flareBurst(uTime) * uFlare;
    float glow = structure * exp(-rr * 6.) * (1. + 2. * burst);
    // Fine arching loops above active regions, in the same angular coordinates as the rays.
    float h = rr + .012 * (rays - .5);
    float arc = abs(sin(a * 12. + fine * 2. + uTime * .07));
    float loop = exp(-abs(length(vec2(arc, h * 15.)) - .64) * 19.) * fan;
    float rim = exp(-rr * 60.);
    vec3 col = uColor * mix(vec3(1.,.32,.09), vec3(1.,.77,.55), fan);
    col = mix(col, uColor * vec3(.68,.85,1.), smoothstep(.62,.98,uColor.b));
    col += vec3(.32,.08,.01) * (rim + loop);
    float power = (.42 * glow + .8 * rim + .8 * loop) * inner * (1. - smoothstep(.65,1.,rr));
    gl_FragColor = vec4(col, min(1., power));
    #include <colorspace_fragment>
  }
`;
