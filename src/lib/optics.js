import * as THREE from 'three';

// Camera glare from the *visible* image. Capture after the scene's transparent
// light sources and extinction pass, before the screen-space labels. Working
// in display RGB here keeps the scenes' existing exposure and colour ramps.
const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const filterShader = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uStep;
  uniform bool uExtract;
  varying vec2 vUv;
  vec3 sampleLight(vec2 p) {
    vec3 rgb = texture2D(uSource, p).rgb;
    if (!uExtract) return rgb;
    // Soft threshold in energy space. Saturated emission (aurora, H II)
    // can glow even when only one wavelength is bright.
    float peak = max(rgb.r, max(rgb.g, rgb.b));
    return rgb * rgb * smoothstep(.29, .92, peak);
  }
  void main() {
    vec3 c = sampleLight(vUv) * 4.;
    c += sampleLight(vUv + uStep);
    c += sampleLight(vUv - uStep);
    c += sampleLight(vUv + vec2(uStep.x, -uStep.y));
    c += sampleLight(vUv - vec2(uStep.x, -uStep.y));
    gl_FragColor = vec4(c * .125, 1.);
  }
`;

const compositeShader = /* glsl */ `
  uniform sampler2D uImage;
  uniform sampler2D uNear;
  uniform sampler2D uMid;
  uniform sampler2D uFar;
  uniform float uGlow;
  uniform vec2 uCenter;
  varying vec2 vUv;

  vec3 spread(sampler2D level) {
    vec2 d = .76 / vec2(textureSize(level, 0));
    return .25 * (texture2D(level, vUv + d).rgb + texture2D(level, vUv - d).rgb
      + texture2D(level, vUv + vec2(-d.x,d.y)).rgb + texture2D(level, vUv + vec2(d.x,-d.y)).rgb);
  }
  void main() {
    vec3 image = texture2D(uImage, vUv).rgb;
    vec3 light = texture2D(uNear, vUv).rgb * .36 + spread(uMid) * .55 + spread(uFar) * .85;
    vec2 p = vUv - uCenter;
    float falloff = 1. - .32 * smoothstep(.075, .58, dot(p,p));
    // Screen blend rolls off into the bright parts of the source.
    vec3 color = image + (1. - image) * (1. - exp(-uGlow * light));
    float dither = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
    gl_FragColor = vec4(color * falloff + (dither - .5) / 255., 1.);
  }
`;

export function addOptics(sim, strength) {
  const size = new THREE.Vector2();
  const minSize = new THREE.Vector2(1, 1);
  const levels = Array.from({ length: 5 }, () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  const filter = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: filterShader, depthTest: false, depthWrite: false,
    uniforms: {
      uSource: { value: null },
      uStep: { value: new THREE.Vector2() },
      uExtract: { value: false },
    },
  });
  const composite = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: compositeShader, depthTest: false, depthWrite: false,
    transparent: true, blending: THREE.NoBlending,
    uniforms: {
      uImage: { value: null },
      uNear: { value: levels[1].texture },
      uMid: { value: levels[2].texture },
      uFar: { value: levels[4].texture },
      uCenter: { value: new THREE.Vector2() },
      uGlow: { value: strength },
    },
  });
  const plane = new THREE.PlaneGeometry(2, 2);
  const pass = new THREE.Mesh(plane, filter);
  const output = new THREE.Mesh(plane, composite);
  pass.frustumCulled = output.frustumCulled = false;
  output.renderOrder = 8.5;
  let image;
  output.onBeforeRender = (renderer, scene, camera) => {
    renderer.getDrawingBufferSize(size);
    if (!image || image.image.width !== size.x || image.image.height !== size.y) {
      image?.dispose();
      image = new THREE.FramebufferTexture(size.x, size.y);
      image.minFilter = image.magFilter = THREE.LinearFilter;
      composite.uniforms.uImage.value = image;
    }
    const projection = camera.projectionMatrix.elements;
    composite.uniforms.uCenter.value.set(.5 - .5 * projection[8], .5 - .5 * projection[9]);
    const target = renderer.getRenderTarget();
    renderer.copyFramebufferToTexture(image);
    let source = image;
    for (const level of levels) {
      filter.uniforms.uSource.value = source;
      filter.uniforms.uExtract.value = source === image;
      filter.uniforms.uStep.value.set(1 / size.x, 1 / size.y);
      size.multiplyScalar(.5).floor().max(minSize);
      level.setSize(size.x, size.y);
      renderer.setRenderTarget(level);
      renderer.render(pass, camera);
      source = level.texture;
    }
    renderer.setRenderTarget(target);
  };
  composite.addEventListener('dispose', () => {
    filter.dispose();
    image?.dispose();
    levels.forEach(level => level.dispose());
  });
  sim.scene.add(output);
}
