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
export function addSky(sim, { brightness = 0.78, milkyWay = true, skyRotation = [0.18, 0.2, -0.68] } = {}) {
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
          vec3 diffuse = texture2D(uSky, vUv, 3.).rgb;
          // Warm old populations in the bulge, cooler blue light along the plane.
          float core = smoothstep(.02, .10, diffuse.b);
          vec3 light = sky * mix(vec3(1.0,1.43,2.1), vec3(2.4,1.61,1.95), core);
          light += diffuse * vec3(.55,.17,.6);
          gl_FragColor = vec4(vec3(.004, .011, .028) + light * uBrightness, 1.);
        }`,
    }));
    sky.material.addEventListener('dispose', () => sky.material.uniforms.uSky.value.dispose());
    sky.rotation.set(...skyRotation);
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
        gl_PointSize = (2.1 + 7. * vPower * vPower + 16.*smoothstep(.96,1.,vPower)) * uRatio;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uBrightness;
      varying vec3 vTint;
      varying float vPower;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r2 = dot(p,p);
        float bright = smoothstep(.96,1.,vPower);
        float core = exp(-r2 * (3. + 25. * vPower + 110. * bright));
        float glow = exp(-r2 * 5.) * vPower * .18;
        glow += bright*.36*exp(-min(abs(p.x),abs(p.y))*38. - r2*4.);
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
    vec3 ambient = mix(vec3(.006), vec3(.009, .021, .055), air);
    vec3 base = albedo * mix(vec3(1.), vec3(.14, .56, .79), water);
    vec3 ground = base * (ambient + direct * (diffuse + .065 * air * day));

    // Scale wave reflection with the view angle. The narrow solar image sits
    // inside a broader lobe from wave facets tilted toward the observer.
    vec3 H = normalize(L+V);
    float spec = clamp(dot(N,H),0.,1.);
    float fresnel = .024 + .976 * pow(1. - clamp(dot(H,V),0.,1.),5.);
    float glitter = pow(spec,620.) * 15. + pow(spec,96.) * 2.8 + .5 * pow(spec,20.);
    ground += water * glitter * fresnel * direct * smoothstep(.0,.13,sun);

    // Low clouds and high cirrus have different advection rates. Offsets
    // are in tangent-space radians projected back to the equirectangular map.
    vec2 uv = vUv + vec2(uTime * .00068, 0.);
    vec2 scale = vec2(.00039 / max(.18, sin(vUv.y * 3.14159265)), .00078);
    vec2 eye = vec2(dot(east,V), dot(north,V)) / max(.16, mu);
    vec2 light = vec2(dot(east,L), dot(north,L)) / max(.14, sun);
    vec2 low = uv + scale * eye;
    vec2 high = uv + scale * (eye * 1.85 + vec2(3.*sin(uTime*.09+uv.y*23.),1.));
    float lowDeck = texture2D(uCloudMap, low).r;
    float highDeck = texture2D(uCloudMap, high).r;
    float cloud = cover * (lowDeck*.84 + .23*highDeck);
    float shadow = texture2D(uCloudMap, uv + scale * light).r * cover;
    float selfShadow = texture2D(uCloudMap, low + .85 * scale * light).r;
    float relief = clamp(.78 + .96*(lowDeck-selfShadow),.27,1.28);
    float slant = 1. / max(.44, mu);
    float opacity = 1. - exp(-1.75 * cloud * cloud * slant - .24*cloud);
    ground *= exp(-shadow * 1.45 * day);

    // Attenuate direct city lights through cloud and scatter a little
    // of their light into the low deck. The night atlas also contains terrain.
    vec3 night = texture2D(uNightMap,vUv).rgb;
    vec3 glow = texture2D(uNightMap,vUv,2.5).rgb;
    vec3 city = (night * vec3(2.8,1.98,1.37) + glow * vec3(2.,.95,.36))
              * cities * (1.-smoothstep(-.15,.04,sun));
    ground += city * (1.-.33*opacity);
    float dawn = smoothstep(-.078,.105,sun);
    vec3 skyLight = mix(vec3(.015,.042,.14), vec3(.13,.21,.38),mu);
    vec3 cloudLight = direct * (.095 + .92*max(sun,0.)) * relief * dawn
                    + skyLight * (.017 + .32*dawn);
    cloudLight += city * (.33 + .23*highDeck);
    ground = mix(ground,cloudLight,opacity);

    // Approximate optical path through a spherical atmosphere. Red sunlit
    // cloud tops persist a little beyond ground sunset. Blue twilight extends
    // further into darkness as the direct beam drops below the horizon.
    float daylight = smoothstep(-.19,.25,sun);
    float path = 1. / sqrt(.026 + mu*mu);
    float dusk = exp(-pow(abs(sun+.015)*13.,2.));
    float forward = pow(max(dot(-L,V),0.),6.);
    vec3 tau = vec3(.024,.058,.103)*air*path;
    ground *= exp(-tau);
    ground += air*haze * ((.012*path + .86*rim) * daylight + rim * .041);
    ground += air*vec3(.010,.060,.24) * exp(-pow(abs(sun+.105)*10.,2.)) * (.32+rim);
    ground += air*vec3(.9,.19,.031) * dusk * (.024 + .11*cloud + .62*rim);
    ground += air * sunlight * (.6+.4*sunset) * forward * rim * daylight * .68;
    return ground;
  }
`;

// For a back-face shell the cosine is zero at its OUTER edge. Optical
// depth grows toward the solid surface, falling exponentially with altitude.
export const LIMB = /* glsl */ `
  float atmosphereDepth(vec3 N, vec3 V, float radius) {
    float cosine = clamp(-dot(N,V), 0., 1.);
    float altitude = (radius * sqrt(1. - cosine*cosine) - 1.) / (radius - 1.);
    return exp(-5.1 * max(0., altitude)) * smoothstep(0., .06, cosine);
  }

  // Evaluate illumination on the tangent ray rather than the back of the shell.
  vec3 skyLimb(vec3 N, vec3 V, vec3 L, vec3 tint, float depth) {
    vec3 tangent = normalize(N - V*dot(N,V));
    float mu = dot(tangent,L);
    float sun = smoothstep(-.24,.23,mu);
    float twilight = exp(-mu*mu*94.);
    float scatter = .22 + 1.1 * sun;
    vec3 color = tint * scatter * mix(vec3(.56,.64,1.),vec3(1.),depth);
    color += vec3(.17,.49,.59) * depth*depth * sun;
    color += vec3(1.,.32,.048)*twilight*depth;
    return color;
  }
`;
