/**
 * The planets as they look: measured albedo maps under the light law of each kind of surface, Saturn's
 * rings with both shadows, the dust in Mars' air, and Earth from the shared module.
 *
 * All light is worked out in the frame of the turning body (+y its north pole, +x its prime meridian,
 * unit = equatorial radius). Eye and Sun come from the CPU in doubles, so a globe of true size stays
 * perfectly still although it stands ten thousand radii from the origin of the scene.
 */
import * as THREE from 'three';
import { EARTH_GLSL, airUniforms, createAir, loadEarthMaps } from '../../lib/earth.js';
import { createTrail } from '../../lib/lines.js';
import { createMoon } from '../../lib/moon.js';
import { bodyAxes, spinAngle } from './orientation.js';

const TEXTURES = `${import.meta.env.BASE_URL}textures/`;
const HOOP = new Float32Array(Array.from({ length: 256 }, (_, i) => [Math.cos((i / 128) * Math.PI), 0, Math.sin((i / 128) * Math.PI)]).flat());
const SUNLIGHT = 1.5; // white paper in the sunlight of the picture; every planet gets the same exposure

const VERTEX = /* glsl */ `
  varying vec3 vP;
  varying vec2 vUv;
  void main() {
    vP = position;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const FRAME_GLSL = /* glsl */ `
  uniform vec3 uEye;     // camera, in equatorial radii
  uniform vec3 uSunDir;
  uniform float uPolar;  // polar ÷ equatorial radius
  varying vec3 vP;       // on the unit sphere, before it is flattened
  varying vec2 vUv;
`;

const RING_GLSL = /* glsl */ `
  uniform sampler2D uRing;
  uniform vec2 uRingSpan;   // inner and outer radius
  // rgb: colour of the ring particles · a: optical depth, looked at from straight above
  vec4 ringAt(float r, float blur) {
    float width = uRingSpan.y - uRingSpan.x;
    float u = (r - uRingSpan.x) / width;
    vec4 s = textureLod(uRing, vec2(u, .5), log2(max(blur / width * 2048., 1.)));
    return vec4(s.rgb, u <= 0. || u >= 1. ? 0. : -log(max(1. - s.a, .0035)));
  }
`;

const GLOBE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uFlat;       // mean colour, until the map has arrived
  uniform float uReady;
  uniform vec3 uGain;
  ${FRAME_GLSL}
  #ifdef CLOUDS
    uniform vec3 uLimb;     // Minnaert's exponent per channel
    uniform float uTwilight;
  #else
    uniform float uRelief;
    uniform vec2 uTexel;
  #endif
  #ifdef RINGED
    ${RING_GLSL}
  #endif
  #ifdef MOONS
    uniform vec4 uMoons[MOONS]; // place and radius
  #endif
  void main() {
    vec3 p = normalize(vP);
    vec3 at = vec3(p.x, p.y * uPolar, p.z);
    vec3 N = normalize(vec3(p.x, p.y / uPolar, p.z));
    vec3 V = normalize(uEye - at);
    vec3 albedo = mix(uFlat, texture2D(uMap, vUv).rgb, uReady) * uGain;
    float sun = dot(N, uSunDir);
    vec3 color;
    #ifdef CLOUDS
      // Minnaert's law, with a terminator softened by the depth of the haze
      float mu = max(dot(N, V), .045);
      float mu0 = max(0., (sun + uTwilight) / (1. + uTwilight));
      mu0 *= smoothstep(-uTwilight, uTwilight * .6, sun);
      color = albedo * pow(vec3(mu0), uLimb) * pow(vec3(mu), uLimb - 1.);
    #else
      // dust and rock throw the light back towards the Sun: a full disc is as bright at its edge as in
      // the middle (Lommel and Seeliger), the rest is diffuse
      vec3 east = normalize(vec3(p.z, 0., -p.x) + vec3(1e-5, 0., 0.));
      vec3 north = cross(N, east);
      // the maps have no heights: their brightness stands in for them, strongest where the light grazes
      vec2 px = max(uTexel, .75 * fwidth(vUv));
      vec3 w = vec3(.3, .5, .2);
      float e = dot(texture2D(uMap, vUv + vec2(px.x, 0.)).rgb - texture2D(uMap, vUv - vec2(px.x, 0.)).rgb, w);
      float n = dot(texture2D(uMap, vUv + vec2(0., px.y)).rgb - texture2D(uMap, vUv - vec2(0., px.y)).rgb, w);
      vec3 bumpy = normalize(N - (east * e + north * n) * uRelief * uReady * (uTexel.x / px.x) * smoothstep(1., .6, abs(p.y)));
      float mu = max(dot(bumpy, V), .02);
      float mu0 = max(dot(bumpy, uSunDir), 0.) * smoothstep(-.01, .02, sun);
      color = albedo * (.6 * 2. * mu0 / (mu0 + mu + 1e-4) + .4 * mu0);
    #endif
    #ifdef DUSTY
      // fine dust scatters forward: the Sun's glow is blue there, the opposite of Earth's
      color += vec3(.045, .075, .12) * pow(1. - max(dot(N, V), 0.), 3.) * smoothstep(-.12, .25, sun) * (1. - smoothstep(.2, .9, sun));
    #endif
    #ifdef MOONS
      for (int i = 0; i < MOONS; i++) {
        vec3 away = uMoons[i].xyz - at;
        float along = dot(away, uSunDir);
        if (along < 0. || uMoons[i].w == 0.) continue;
        float miss = length(away - uSunDir * along);
        float blur = max(along * .00089, fwidth(miss)); // the Sun is a disc: the farther the moon, the softer its shadow
        color *= smoothstep(uMoons[i].w - blur, uMoons[i].w + blur, miss);
      }
    #endif
    #ifdef RINGED
      float slope = abs(uSunDir.y) < 1e-4 ? 1e-4 : uSunDir.y;
      float t = -at.y / slope;
      float r = length((at + uSunDir * t).xz);
      float grain = fwidth(r);
      if (t > 0.) { // the ring plane lies between this point and the Sun, whose disc blurs the shadow
        float tau = ringAt(r, max(t * .00098, grain)).a;
        color *= exp(-tau / max(abs(slope), .02));
      }
      // sunlit rings light the hemisphere that sees their bright side
      color += albedo * vec3(.020, .015, .009) * smoothstep(-.05, .7, sign(slope) * N.y) * smoothstep(.02, .25, abs(slope));
    #endif
    gl_FragColor = vec4(color * ${SUNLIGHT.toFixed(2)}, 1.);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform float uLight;
  ${FRAME_GLSL}
  ${RING_GLSL}
  // sunlight that passes the globe: it is a unit sphere once the space around it is stretched
  float pastGlobe(vec3 p) {
    vec3 q = p / vec3(1., uPolar, 1.);
    vec3 l = normalize(uSunDir / vec3(1., uPolar, 1.));
    float b = dot(q, l);
    if (b > 0.) return 1.;
    float d = length(q - l * b);
    float w = max(-b * .00049, fwidth(d));
    return smoothstep(1. - w, 1. + w, d);
  }
  void main() {
    float r = length(vP.xz);
    vec4 k = ringAt(r, fwidth(r));
    vec3 V = normalize(uEye - vP);
    float mu = max(abs(V.y), .012), mu0 = max(abs(uSunDir.y), .012);
    float tau = k.a;
    float seen = 1. - exp(-tau / mu);
    float light;
    if (V.y * uSunDir.y > 0.) {
      light = mu0 / (mu + mu0) * (1. - exp(-tau * (1. / mu + 1. / mu0)));
    } else { // from behind only the thin parts glow, the B ring is dark
      float d = 1. / mu - 1. / mu0;
      light = abs(d) < .01 ? tau * exp(-tau / mu) / mu : mu0 / (mu0 - mu) * (exp(-tau / mu0) - exp(-tau / mu));
      light += .035 * (1. - exp(-tau)) * mu0;
    }
    float back = dot(V, uSunDir);
    float phase = 2. * (.75 + .25 * back + .35 * pow(max(back, 0.), 60.) + 1.1 * pow(max(-back, 0.), 9.) * exp(-tau));
    gl_FragColor = vec4(k.rgb * light * phase * uLight * pastGlobe(vP), seen);
  }
`;

const EARTH_VERTEX = /* glsl */ `
  varying vec3 vP;
  varying vec2 vUv;
  varying vec3 vEast;
  void main() {
    vP = position;
    vUv = uv;
    vEast = vec3(position.z, 0., -position.x);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const EARTH_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform vec3 uFlat;
  ${FRAME_GLSL}
  ${EARTH_GLSL}
  void main() {
    vec3 p = normalize(vP);
    vec3 N = normalize(vec3(p.x, p.y / uPolar, p.z));
    vec3 V = normalize(uEye - vec3(p.x, p.y * uPolar, p.z));
    if (!uLoaded) {
      gl_FragColor = vec4(uFlat * max(0., dot(N, uSunDir)), 1.);
      return;
    }
    vec3 ground = texture2D(uMap, vUv).rgb;
    float water = smoothstep(.15, .5, (ground.b - max(ground.r, ground.g)) / (ground.b + .002));
    gl_FragColor = vec4(lightEarth(ground, N, uSunDir, V, vec3(${SUNLIGHT.toFixed(2)}), water, 1., 1.), 1.);
  }
`;

/**
 * Planets whose disc is smaller than a pixel, as points of light with their real brightness: at true
 * scale Venus and Jupiter stand in Earth's sky as the brightest of the stars.
 */
export function createBeacons(count, pixels) {
  const places = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', places);
  geometry.setAttribute('color', colors);
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { uPixels: pixels },
    vertexShader: /* glsl */ `
      uniform float uPixels;
      attribute vec3 color;
      varying vec3 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = 3.4 * uPixels;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        gl_FragColor = vec4(vColor * exp(-dot(p, p) * 3.2), 1.);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.name = 'beacons';
  points.frustumCulled = false;
  points.raycast = () => {};
  const at = new THREE.Vector3();
  return {
    points,
    /** Places are kept relative to the camera: 32 bits are plenty for that, whatever the distance from the Sun. */
    moveTo(eye) {
      points.position.copy(eye);
    },
    set(index, position, eye, color, light) {
      at.copy(position).sub(eye);
      places.setXYZ(index, at.x, at.y, at.z);
      colors.setXYZ(index, color.r * light, color.g * light, color.b * light);
      places.needsUpdate = colors.needsUpdate = true;
    },
  };
}

const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;

/**
 * Creates the globes. Each one is `{ def, group, place(position, radius, jd, spinOffset, eye, sharp) }`;
 * `group` stands at the body's place and is never scaled.
 */
export function createGlobes(sim, { compact }) {
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, sim.renderer.capabilities.getMaxAnisotropy());
  const fine = new THREE.SphereGeometry(1, 192, 120);
  const coarse = new THREE.SphereGeometry(1, 48, 32);
  let disposed = false;

  function load(file, onLoad) {
    return loader.load(TEXTURES + file, (texture) => {
      if (disposed) {
        texture.dispose();
        return;
      }
      onLoad?.(texture);
      sim.requestRender();
    }, undefined, () => console.warn(`[solar-orbit] texture not available: ${file} – using flat colour`));
  }
  function prepare(texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
    return texture;
  }

  /** Orientation of a body: columns prime meridian, pole, and the third axis. */
  const basis = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  function orient(object, axes, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    X.set(axes.node[0] * c + axes.side[0] * s, axes.node[1] * c + axes.side[1] * s, axes.node[2] * c + axes.side[2] * s);
    Y.set(...axes.pole);
    Z.crossVectors(X, Y);
    object.quaternion.setFromRotationMatrix(basis.makeBasis(X, Y, Z));
  }

  const turn = new THREE.Quaternion();
  /** Camera and Sun in the turning frame of the body, in units of its equatorial radius. */
  function frame(uniforms, object, position, radius, eye) {
    turn.copy(object.quaternion).invert();
    uniforms.uEye.value.copy(eye).sub(position).divideScalar(radius).applyQuaternion(turn);
    uniforms.uSunDir.value.copy(position).negate().normalize().applyQuaternion(turn);
  }
  const frameUniforms = (def) => ({
    uEye: { value: new THREE.Vector3(0, 0, 10) },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uPolar: { value: def.polar ?? 1 },
    uFlat: { value: new THREE.Color(def.color) },
  });

  function createPlanet(def) {
    const uniforms = {
      ...frameUniforms(def),
      uMap: { value: white }, uReady: { value: 0 }, uGain: { value: new THREE.Vector3(...def.gain) },
    };
    const defines = {};
    if (def.kind === 'cloud') {
      defines.CLOUDS = '';
      uniforms.uLimb = { value: new THREE.Vector3(...def.k) };
      uniforms.uTwilight = { value: def.twilight };
    } else {
      uniforms.uRelief = { value: def.relief };
      uniforms.uTexel = { value: new THREE.Vector2(1 / 2048, 1 / 1024) };
    }
    if (def.dust) defines.DUSTY = '';
    if (def.ring) defines.RINGED = '';
    if (def.moons) {
      defines.MOONS = def.moons;
      uniforms.uMoons = { value: Array.from({ length: def.moons }, () => new THREE.Vector4()) };
    }

    const group = new THREE.Group();
    const material = new THREE.ShaderMaterial({ uniforms, defines, vertexShader: VERTEX, fragmentShader: GLOBE_FRAGMENT });
    const mesh = new THREE.Mesh(coarse, material);
    mesh.name = def.id;
    group.add(mesh);
    const place = (texture) => {
      const old = uniforms.uMap.value;
      uniforms.uMap.value = prepare(texture);
      uniforms.uReady.value = 1;
      if (uniforms.uTexel) uniforms.uTexel.value.set(1 / texture.image.width, 1 / texture.image.height);
      if (old !== white) old.dispose();
    };
    load(def.map, place);
    let wantsCloseUp = !!def.closeUp && !compact;
    material.addEventListener('dispose', () => {
      if (uniforms.uMap.value !== white) uniforms.uMap.value.dispose();
    });

    let ring = null;
    if (def.ring) {
      const inner = def.ring.innerKm / def.equatorKm;
      const outer = def.ring.outerKm / def.equatorKm;
      const strip = load(def.ring.map);
      strip.colorSpace = THREE.SRGBColorSpace; // the opacity in its alpha channel stays linear
      strip.anisotropy = anisotropy;
      uniforms.uRing = { value: strip };
      uniforms.uRingSpan = { value: new THREE.Vector2(inner, outer) };
      const geometry = new THREE.RingGeometry(inner, outer, 320, 1).rotateX(-Math.PI / 2);
      ring = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: { ...uniforms, uLight: { value: SUNLIGHT * 1.5 } },
        vertexShader: VERTEX, fragmentShader: RING_FRAGMENT,
        transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      }));
      ring.name = `${def.id} rings`;
      ring.material.addEventListener('dispose', () => strip.dispose());
      group.add(ring);
    }

    // Uranus: of its narrow rings only the brightest, a line even from near by – it shows which way the planet is tipped
    let hoop = null;
    if (def.hoopKm) {
      hoop = createTrail(HOOP, { color: 0xaebcc4, intensity: 0.16, width: 1, closed: true });
      group.add(hoop);
    }

    // Mars: a thin veil of dust, thickest over the limb
    let shell = null;
    if (def.dust) {
      const air = airUniforms({ density: 0.05, haze: 1.1 });
      air.uAirHeight.value = 0.0055;
      air.uAirTint.value.setRGB(1, 0.72, 0.46);
      shell = createAir(air, { sunDir: uniforms.uSunDir, sunlight: new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT) });
      shell.renderOrder = 1;
      group.add(shell);
    }

    const axes = bodyAxes(def);
    return {
      def, group, mesh, uniforms,
      place(position, radius, jd, spinOffset, eye, pixels) {
        group.position.copy(position);
        mesh.geometry = pixels > 60 ? fine : coarse;
        mesh.scale.set(radius, radius * def.polar, radius);
        orient(mesh, axes, spinAngle(def, jd) + spinOffset);
        frame(uniforms, mesh, position, radius, eye);
        if (ring) {
          ring.quaternion.copy(mesh.quaternion);
          ring.scale.setScalar(radius);
        }
        if (hoop) {
          hoop.visible = pixels > 24;
          hoop.quaternion.copy(mesh.quaternion);
          hoop.scale.setScalar((radius * def.hoopKm) / def.equatorKm);
        }
        if (shell) {
          shell.visible = pixels > 24;
          shell.fit(radius);
          shell.scale.y *= def.polar;
          shell.quaternion.copy(mesh.quaternion);
        }
        if (wantsCloseUp && pixels > 150) { // the sharper map only for somebody who takes a closer look
          wantsCloseUp = false;
          load(def.closeUp, place);
        }
      },
    };
  }

  function createEarth(def) {
    const air = airUniforms({ stretch: 1.6 });
    const uniforms = { ...air, ...frameUniforms(def), uTime: { value: 0 } };
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: EARTH_VERTEX, fragmentShader: EARTH_FRAGMENT });
    loadEarthMaps(sim, material);
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(coarse, material);
    mesh.name = def.id;
    const shell = createAir(air, { sunDir: uniforms.uSunDir, sunlight: new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT) });
    shell.renderOrder = 1;
    group.add(mesh, shell);
    const axes = bodyAxes(def);
    return {
      def, group, uniforms,
      place(position, radius, jd, spinOffset, eye, pixels) {
        group.position.copy(position);
        mesh.geometry = pixels > 60 ? fine : coarse;
        mesh.scale.set(radius, radius * def.polar, radius);
        orient(mesh, axes, spinAngle(def, jd) + spinOffset);
        frame(uniforms, mesh, position, radius, eye);
        shell.visible = pixels > 6;
        shell.fit(radius);
        shell.scale.y *= def.polar;
        shell.quaternion.copy(mesh.quaternion);
      },
    };
  }

  function createMoonGlobe(def) {
    const sunDir = { value: new THREE.Vector3(1, 0, 0) };
    const mesh = createMoon(sim, { sunDir, sunlight: new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT) });
    const group = new THREE.Group();
    group.add(mesh);
    const toEarth = new THREE.Vector3();
    const north = new THREE.Vector3();
    const side = new THREE.Vector3();
    return {
      def, group, uniforms: mesh.uniforms,
      place(position, radius, earth) {
        group.position.copy(position);
        mesh.scale.setScalar(radius);
        toEarth.copy(earth).sub(position).normalize();
        north.set(0, 1, 0).addScaledVector(toEarth, -toEarth.y).normalize();
        side.crossVectors(toEarth, north);
        mesh.quaternion.setFromRotationMatrix(basis.makeBasis(toEarth, north, side));
        sunDir.value.copy(position).negate().normalize();
      },
    };
  }

  return {
    create(def) {
      if (def.kind === 'earth') return createEarth(def);
      if (def.kind === 'moon') return createMoonGlobe(def);
      return createPlanet(def);
    },
    orient,
    dispose() {
      disposed = true;
      fine.dispose();
      coarse.dispose();
    },
  };
}
