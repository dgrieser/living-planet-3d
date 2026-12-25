/**
 * The ocean over the globe, drawn as what it is: a body of clear water. Its surface is the equilibrium tide
 * of physics.js, r(u) = 1 + depth + ½ ΣAᵢ + Σ Aᵢ·P₂(mᵢ·u) with Aᵢ = drawn height of a bulge and mᵢ = direction
 * to Moon / Sun, which is the unit sphere stretched by one symmetric matrix:
 *
 *   S = (1 + depth) · I + 1.5 · Σ Aᵢ mᵢmᵢᵀ
 *
 * The mean level is lifted by half the bulge so that the water never sinks into the ground at low tide. For
 * every pixel the shader works out how much water the line of sight crosses – up to the ground, or right
 * through beside the globe – and how much of it is in sunlight. The clouds float on this surface; the globe
 * underneath is drawn without them.
 */
import * as THREE from 'three';
import { AIR_GLSL } from '../../lib/earth.js';

const VERTEX = /* glsl */ `
  varying vec3 vShell;
  void main() {
    vShell = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform mat3 uShape;      // S, see above
  uniform mat3 uUnshape;    // its inverse
  uniform vec3 uEye;        // camera in the coordinates of the undeformed sphere
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  uniform float uOpacity;
  uniform float uGlow;      // a little light of its own, so the shape can be read on the night side
  uniform mat3 uTurn;       // world axes → those of the turning Earth
  uniform sampler2D uMap;   // the ground, as the globe shows it
  uniform sampler2D uCloudMap;
  uniform bool uLoaded;
  uniform float uTime;
  varying vec3 vShell;
  ${AIR_GLSL}

  /** Colour of a map of the whole Earth in this direction (Earth's axes). */
  vec3 onMap(sampler2D map, vec3 d, float drift) {
    float u = atan(d.z, -d.x) * .15915494;
    float other = fract(u + .5); // has its seam on the opposite side: near one of them the other is smooth
    float v = 1. - acos(clamp(d.y, -1., 1.)) * .31830989;
    float ux = dFdx(u), uy = dFdy(u), ox = dFdx(other), oy = dFdy(other);
    bool seam = abs(ux) + abs(uy) > abs(ox) + abs(oy);
    return textureGrad(map, vec2(u + drift, v), vec2(seam ? ox : ux, dFdx(v)), vec2(seam ? oy : uy, dFdy(v))).rgb;
  }

  const vec3 SCATTER = vec3(.02, .36, .80);  // light turned towards the eye, per Earth radius of water
  const vec3 ABSORB = vec3(3.2, 1.9, 1.3);  // light lost on the same way

  // 1 in the light, 0 in the shadow cylinder of the globe, soft like the edge of the night. The water that
  // stands far too high would catch the Sun deep in the night: its light ends soon behind the terminator.
  float sunlit(vec3 q) {
    float along = dot(q, uSunDir);
    float beside = length(q - along * uSunDir);
    if (along > 0.) return smoothstep(-.02, .3, along + max(0., beside - .97) * 5.);
    return smoothstep(.97, 1.06, beside) * smoothstep(-.34, 0., along);
  }

  void main() {
    vec3 u = normalize(vShell);
    vec3 p = uShape * u;
    vec3 away = u - uEye;
    vec3 rd = uShape * away;
    float unit = length(rd);
    rd /= unit;
    // the ray leaves the ellipsoid where it would leave the unit sphere it was made from
    float through = max(0., -2. * dot(u, away) / dot(away, away)) * unit;
    float b = dot(p, rd);
    float miss = sqrt(max(0., dot(p, p) - b * b)); // how far the ray passes the centre
    float toGround = -b - sqrt(max(0., 1. - miss * miss));
    float edge = max(fwidth(miss), 1e-5);
    float ground = b < 0. ? 1. - smoothstep(1. - .7 * edge, 1. + .7 * edge, miss) : 0.;
    float path = mix(through, clamp(toGround, 0., through), ground);
    // the model knows no coasts, but land is to be recognised: the water is drawn thinner over it
    vec3 bottom = onMap(uMap, uTurn * normalize(p + rd * path), 0.);
    float land = uLoaded ? 1. - smoothstep(-.012, .03, bottom.b - max(bottom.r, bottom.g)) : 0.;
    path *= 1. - .65 * land * ground;

    const int STEPS = 6;
    vec3 light = vec3(0.);
    for (int i = 0; i < STEPS; i++) {
      float s = (float(i) + .5) / float(STEPS) * path;
      light += exp(-ABSORB * s) * (sunlit(p + rd * s) * uSunlight + uGlow);
    }
    vec3 color = light * (path / float(STEPS)) * SCATTER * .3;
    float alpha = 1. - exp(-1.1 * path);

    // the surface: a bright rim where it is seen edge-on, and the Sun mirrored by its waves
    vec3 N = normalize(uUnshape * u);
    vec3 V = -rd;
    float mu = max(.001, dot(N, V));
    float day = sunlit(p);
    float rim = pow(1. - mu, 6.) * smoothstep(0., .05, mu);
    color += rim * vec3(.13, .34, .46) * (day * uSunlight + 2. * uGlow);
    vec3 H = normalize(uSunDir + V);
    float nh = max(1e-3, dot(N, H));
    float slope2 = (1. - nh * nh) / (nh * nh);
    float fresnel = .021 + .979 * pow(1. - clamp(dot(H, V), 0., 1.), 5.);
    const float WAVES = .006;
    float glint = exp(-slope2 / WAVES) / (WAVES * nh * nh * nh * nh) * fresnel / (4. * max(.1, mu)) * smoothstep(-.01, .08, dot(N, uSunDir)) * smoothstep(0., .35, mu);
    color += uSunlight * .2 * glint / (1. + .4 * glint); // foam and swell cap it

    // the clouds on it, lit like those of the globe in lib/earth.js
    if (uLoaded) {
      vec3 up = normalize(p);
      float sun = dot(up, uSunDir);
      vec3 toSun = (uSunDir - sun * up) / max(.16, abs(sun));
      float drift = uTime * .00045;
      float cloud = onMap(uCloudMap, uTurn * up, drift).r;
      float toward = onMap(uCloudMap, uTurn * normalize(up + toSun * .012), drift).r;
      float cover = 1. - exp(-(1.1 * cloud + 5.2 * cloud * cloud) / max(.35, mu));
      float lit = .24 * smoothstep(-.03, .12, sun) + .86 * max(0., (sun + .06) / 1.06);
      vec3 cloudColor = (.30 + .62 * smoothstep(.1, .8, cloud)) * lit * clamp(1. + 1.9 * (cloud - toward), .4, 1.5) * uSunlight * airTransmittance(1.05, sun)
        + vec3(.037, .066, .119) * smoothstep(-.1, .55, sun) * uSunlight + vec3(.0011, .0014, .0021);
      color = mix(color, cloudColor * airTransmittance(1.05, mu), cover);
      alpha = 1. - (1. - alpha) * (1. - cover);
    }

    gl_FragColor = vec4(color, alpha) * uOpacity;
  }
`;

/**
 * @param {{ sunDir: { value: THREE.Vector3 }, sunlight: THREE.Color, globe: THREE.Mesh, airLight: object }} opts
 *   globe: the turning Earth underneath, whose maps are used here too; airLight: from airUniforms()
 * @returns a mesh of the unit sphere; `mesh.shape(S)` stretches it
 */
export function createWater({ sunDir, sunlight, globe, airLight }) {
  const { uMap, uCloudMap, uLoaded, uTime } = globe.material.uniforms;
  const uniforms = {
    ...airLight,
    uShape: { value: new THREE.Matrix3() },
    uUnshape: { value: new THREE.Matrix3() },
    uEye: { value: new THREE.Vector3() },
    uSunDir: sunDir,
    uSunlight: { value: sunlight },
    uOpacity: { value: 1 },
    uGlow: { value: 0.06 },
    uTurn: { value: new THREE.Matrix3() },
    uMap, uCloudMap, uLoaded, uTime,
  };
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
    // the colour is light added by the water, the alpha what it takes away from behind
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.name = 'ocean';
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 4; // over the ground, the air and the foot of the tide staff
  mesh.frustumCulled = false;
  const inverse = new THREE.Matrix4();
  mesh.onBeforeRender = (renderer, scene, camera) => {
    inverse.copy(mesh.matrixWorld).invert();
    uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
    uniforms.uTurn.value.setFromMatrix4(globe.matrixWorld).transpose(); // a pure rotation
  };
  return Object.assign(mesh, {
    uniforms,
    /** @param {THREE.Matrix4} matrix  S */
    shape(matrix) {
      mesh.matrix.copy(matrix);
      mesh.matrixWorldNeedsUpdate = true;
      uniforms.uShape.value.setFromMatrix4(matrix);
      uniforms.uUnshape.value.copy(uniforms.uShape.value).invert();
    },
  });
}
