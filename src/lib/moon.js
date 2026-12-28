/**
 * The Moon for the HDR pipeline (pipeline.js): NASA's colour and height maps of the Lunar
 * Reconnaissance Orbiter, lit the way dust reflects light.
 *
 *   const moon = createMoon(sim, { sunDir, sunlight });   // a unit sphere: scale, place and turn it
 *   moon.uniforms.uEarthshine.value = .02;                // Earth's light on the night side
 *
 * Local +X is the mean direction to Earth (longitude 0), +Y the lunar north pole.
 * sunDir     { value: THREE.Vector3 } – world direction to the Sun, shared by reference
 * sunlight   THREE.Color, colour × strength of the sunlight (white paper facing it = 1)
 */
import * as THREE from 'three';

const base = `${import.meta.env.BASE_URL}textures/`;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vEast;
  varying vec3 vToEye;
  uniform vec3 uEye;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vEast = mat3(modelMatrix) * vec3(position.z, 0., -position.x);
    vToEye = mat3(modelMatrix) * (uEye - position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uRelief;
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  uniform vec3 uEarthDir;
  uniform float uEarthshine;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vEast;
  varying vec3 vToEye;
  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vToEye);
    vec3 east = normalize(vEast + vec3(1e-5, 0., 0.));
    vec3 north = cross(N, east);
    vec2 slope = (texture2D(uRelief, vUv).xy * 2. - 1.) * .84;
    vec3 n = normalize(N + east * slope.x + north * slope.y);
    float mu = max(.03, dot(n, V));
    float lit = max(0., dot(n, uSunDir)) * smoothstep(-.02, .05, dot(N, uSunDir));
    // Lommel and Seeliger: dust is as bright at the limb as in the middle of a full Moon
    float g = acos(clamp(dot(uSunDir, V), -1., 1.));
    float phase = mix(.42, 1., exp(-1.1 * g)) * (1. + .15 * exp(-g / .09));
    vec3 light = uSunlight * 2. * lit / (lit + mu) * phase;
    float home = max(0., dot(n, uEarthDir));
    light += vec3(.55, .78, 1.) * uEarthshine * 2. * home / (home + mu);
    gl_FragColor = vec4(texture2D(uMap, vUv).rgb * .95 * light, 1.);
  }
`;

export function createMoon(sim, { sunDir = { value: new THREE.Vector3(1, 0, 0) }, sunlight = new THREE.Color(1.2, 1.2, 1.2) } = {}) {
  const load = (file, color) => {
    const texture = new THREE.TextureLoader().load(base + file, sim.requestRender, undefined,
      () => console.warn(`Missing texture: ${file}`));
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    else texture.format = THREE.RGFormat;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(8, sim.renderer.capabilities.getMaxAnisotropy());
    return texture;
  };
  const uniforms = {
    uMap: { value: load('2k_moon.jpg', true) },
    uRelief: { value: load('2k_moon_relief.webp') },
    uSunDir: sunDir,
    uSunlight: { value: sunlight },
    uEarthDir: { value: new THREE.Vector3(1, 0, 0) },
    uEarthshine: { value: 0.02 },
    uEye: { value: new THREE.Vector3() },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), material);
  moon.name = 'moon';
  moon.uniforms = uniforms;
  const inverse = new THREE.Matrix4();
  moon.onBeforeRender = (renderer, scene, camera) => {
    inverse.copy(moon.matrixWorld).invert();
    uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
    uniforms.uEarthDir.value.set(1, 0, 0).transformDirection(moon.matrixWorld);
  };
  material.addEventListener('dispose', () => {
    uniforms.uMap.value.dispose();
    uniforms.uRelief.value.dispose();
  });
  return moon;
}
