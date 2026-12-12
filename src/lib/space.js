import * as THREE from 'three';

const base = `${import.meta.env.BASE_URL}textures/`;

// Limit texture memory on small screens. All four layers share the same UV grid.
function resolution(sim) {
  return sim.renderer.capabilities.maxTextureSize >= 4096 && window.innerWidth >= 900 ? '4k' : '2k';
}

function load(sim, file, color = false) {
  const texture = new THREE.TextureLoader().load(base + file, sim.requestRender, undefined,
    () => console.warn(`Missing texture: ${file}`));
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(4, sim.renderer.capabilities.getMaxAnisotropy());
  return texture;
}

export function earthMaps(sim, material) {
  const maps = {
    uMap: load(sim, resolution(sim) + '_earth_daymap.jpg', true),
    uNightMap: load(sim, resolution(sim) + '_earth_nightmap.jpg', true),
    uCloudMap: load(sim, resolution(sim) + '_earth_clouds.jpg'),
    uTerrain: load(sim, '2k_earth_normal.jpg'),
  };
  for (const [key, texture] of Object.entries(maps)) {
    material.uniforms[key] = { value: texture };
  }
  material.uniforms.uLoaded = { value: false };
  material.onBeforeRender = () => {
    material.uniforms.uLoaded.value = !!maps.uMap.image;
  };
  material.addEventListener('dispose', () => Object.values(maps).forEach(tex => tex.dispose()));
}

// Keep a minimum horizontal field of view in portrait without moving the orbit
// target or undoing the user's zoom. The planet-follow camera has its own framing.
export function fitPortrait(sim, viewport, minAspect) {
  const half = Math.tan(THREE.MathUtils.degToRad(sim.camera.fov / 2));
  function resize() {
    const stretch = Math.max(1, minAspect / sim.camera.aspect);
    sim.camera.fov = Math.min(87, THREE.MathUtils.radToDeg(2 * Math.atan(half * stretch)));
    sim.camera.updateProjectionMatrix();
    sim.requestRender();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  resize();
  return () => observer.disconnect();
}

// Celestial sphere at infinity. Translation is deliberately excluded even on long camera flights.
// The extragalactic view has only faint points, never a second Milky Way.
export function addSky(sim, { brightness = 0.78, milkyWay = true } = {}) {
  const uniforms = {
    uBrightness: { value: brightness },
    uRatio: { value: sim.renderer.getPixelRatio() },
  };
  const vertex = /* glsl */ `
    vec4 toSky(vec3 p) {
      vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * mat3(modelMatrix) * p, 1.);
      return clip.xyww;
    }
  `;
  if (milkyWay) {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uSky: { value: load(sim, resolution(sim) + '_stars_milky_way.jpg') } },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: vertex + `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = toSky(position);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSky;
        uniform float uBrightness;
        varying vec2 vUv;
        void main() {
          // Display-referred sky photograph. Preserve faint blue dust against deep space.
          vec3 sky = texture2D(uSky, vUv).rgb;
          gl_FragColor = vec4(vec3(.006, .012, .036) + sky * vec3(1.35, 1.65, 2.15) * uBrightness, 1.);
        }`,
    }));
    sky.material.addEventListener('dispose', () => sky.material.uniforms.uSky.value.dispose());
    sky.rotation.set(0.25, 0.6, -0.52);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    sim.scene.add(sky);
  }

  const count = milkyWay ? 18000 : 4500;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const dir = new THREE.Vector3();
  let seed = 103;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    dir.setFromSphericalCoords(1, Math.acos(2 * random() - 1), 2 * Math.PI * random()).toArray(positions, 3 * i);
    seeds[i] = random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  const stars = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: vertex + `
      attribute float aSeed;
      uniform float uRatio;
      varying vec3 vTint;
      varying float vPower;
      void main() {
        gl_Position = toSky(position);
        vPower = pow(aSeed, 9.);
        vTint = mix(vec3(.51, .71, 1.), vec3(1., .81, .61), fract(aSeed*327.));
        gl_PointSize = (2.1 + 8.5 * vPower * vPower) * uRatio;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uBrightness;
      varying vec3 vTint;
      varying float vPower;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r2 = dot(p,p);
        float core = exp(-r2 * (3. + 27. * vPower));
        float glow = exp(-r2 * 4.) * vPower * .22;
        gl_FragColor = vec4(vTint, (core + glow) * (.28 + vPower) * uBrightness);
      }`,
  }));
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  sim.scene.add(stars);
}

// East and north rotate with the planet. Keep geometric normals for the terminator,
// climate and overlays. Only local daylight uses the terrain normal.
export const EARTH_LIGHT = /* glsl */ `
  uniform sampler2D uCloudMap;
  uniform sampler2D uTerrain;
  uniform bool uLoaded;
  varying vec3 vEast;

  vec3 lightEarth(vec3 albedo, vec3 N, vec3 L, vec3 V, vec3 sunlight,
                  float water, float air, float cover, vec3 haze, float cities) {
    vec3 east = normalize(vEast);
    vec3 north = cross(N, east);
    float mu = max(0., dot(N, V));
    float sun = dot(N, L);
    float day = smoothstep(-.004 - .095 * air, .012 + .14 * air, sun);
    vec3 terrain = texture2D(uTerrain, vUv).xyz;
    vec2 slope = (terrain.xy * 2. - 1.) * terrain.z * 1.65;
    vec3 normal = normalize(N + (east * slope.x + north * slope.y) * (1. - water));
    float diffuse = max(0., dot(normal, L)) * day;
    float rim = pow(max(1. - mu, 0.), 3.);
    vec3 sunset = mix(vec3(1.), vec3(1., .50, .24), air * (1. - smoothstep(.0, .24, sun)));
    vec3 direct = sunlight * sunset;
    vec3 ambient = mix(vec3(.006), vec3(.012, .024, .061), air);
    vec3 base = albedo * mix(vec3(1.), vec3(.45, .78, .82), water);
    vec3 ground = base * (ambient + direct * (diffuse + .065 * air * day));

    // Broad wave lobe around the specular image of the star.
    float spec = max(0., dot(N, normalize(L + V)));
    float glint = pow(spec, 390.) + .13 * pow(spec, 38.);
    ground += water * glint * (.55 + 1.9 * rim) * direct * smoothstep(0., .1, sun);

    // Advect the cloud atlas independently of the rotating ground. Project both
    // eye and sunlight onto a thin deck, with bounded offsets near the horizon.
    vec2 uv = vUv + vec2(uTime * .00068, 0.);
    vec2 scale = vec2(.00039 / max(.18, sin(vUv.y * 3.14159265)), .00078);
    vec2 eye = vec2(dot(east,V), dot(north,V)) / max(.16, mu);
    vec2 light = vec2(dot(east,L), dot(north,L)) / max(.14, sun);
    float cloud = texture2D(uCloudMap, uv + scale * eye).r * cover;
    float shadow = texture2D(uCloudMap, uv + scale * light).r * cover;
    ground *= 1. - shadow * .58 * day;
    vec3 night = texture2D(uNightMap, vUv).rgb;
    vec3 bloom = texture2D(uNightMap, vUv, 2.5).rgb;
    ground += (night * 1.85 + bloom * vec3(1., .55, .28)) * cities * (1. - day);
    vec3 cloudLight = direct * (.17 + .83 * max(sun, 0.)) * smoothstep(-.09,.09,sun)
                    + vec3(.002, .005, .015);
    ground = mix(ground, cloudLight, min(.94, cloud * (1. + rim * .55)));

    // Blue airlight increases with path length, warming close to the terminator.
    float limb = smoothstep(-.28, .32, sun);
    ground += air * haze * (.028 * day + rim * (.046 + .84 * limb));
    ground += air * rim * vec3(.75,.24,.055) * exp(-sun*sun*105.);
    return ground;
  }
`;

// For a back-face shell the cosine is zero at its OUTER edge. Optical
// depth grows toward the solid surface, falling exponentially with altitude.
export const LIMB = /* glsl */ `
  float atmosphereDepth(vec3 N, vec3 V, float radius) {
    float cosine = clamp(-dot(N,V), 0., 1.);
    float altitude = (radius * sqrt(1. - cosine*cosine) - 1.) / (radius - 1.);
    return exp(-4.3 * max(0., altitude)) * smoothstep(0., .06, cosine);
  }
`;
