import * as THREE from 'three';
import { armAzimuth, barAngle, spiralK } from './model.js';

// Diffuse starlight and emission from gas below the point budget. Project the
// unresolved layer through the same logarithmic arms as the resolved stars.
// Its thin-sheet approximation fades away as the eye enters the disc.
export function createDisc(cfg, noise, fade) {
  const size = 2 * cfg.discRadiusKly;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise },
      uFade: fade,
      uExtent: { value: cfg.discRadiusKly },
      uStart: { value: cfg.armStartKly },
      uScale: { value: cfg.discScaleLengthKly },
      uPitch: { value: spiralK(cfg) },
      uBar: { value: new THREE.Vector2(Math.cos(barAngle(cfg)), Math.sin(barAngle(cfg))) },
      uArms: { value: cfg.arms.map(a => new THREE.Vector3(armAzimuth(cfg.armStartKly, a, cfg), a.widthKly, a.weight)) },
    },
    defines: { ARM_COUNT: cfg.arms.length },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vDisc;
      void main() {
        vDisc = vec2(position.x, -position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uStart, uExtent, uScale, uPitch, uFade;
      uniform vec2 uBar;
      uniform vec3 uArms[ARM_COUNT];
      varying vec2 vDisc;

      float grain(vec2 p) { return texture2D(uNoise, p/256.).r - .5; }
      void main() {
        float r = length(vDisc);
        if (r > uExtent || uFade < .13) discard;
        vec2 axis = vec2(dot(vDisc,uBar), dot(vDisc,vec2(-uBar.y,uBar.x)));
        float bar = length(axis * vec2(.15,.37));
        vec2 p = vDisc;
        // Turbulence at cloud-complex, cloud and filament scales. Stretch it
        // along the local spiral tangent via a radius-dependent rotation.
        float twist = .78 * log(1. + r) / uPitch;
        vec2 c = vec2(cos(twist),sin(twist));
        p = mat2(c,vec2(-c.y,c.x))*p;
        vec2 warp = vec2(grain(p*.35), grain(p*.35+71.)) * 1.65;
        p += warp;
        float gas = grain(p*.76) + .64*grain(p*2.2) + .43*grain(p*5.7) + .23*grain(p*14.);
        float cloud = smoothstep(-.30,.55,gas);
        float lane = 0.;
        float knot = 0.;
        float phase = atan(vDisc.y,vDisc.x) + log(max(r,1.) / uStart) / uPitch;
        for (int i=0; i<ARM_COUNT; ++i) {
          vec3 arm = uArms[i];
          // Chord distance is continuous at the angular seam.
          float d = 2.*sin(.5*(phase - arm.x + (warp.x + gas)*2./max(r,1.)));
          float off = d*r*uPitch/arm.y;
          lane += arm.z * exp(-.62*off*off);
          knot += arm.z * exp(-5.*off*off);
        }
        float taper = 1. - smoothstep(.72*uExtent,uExtent,r);
        float arms = smoothstep(uStart-2.,uStart+6.,r) * taper;
        float dust = 1. - .76 * smoothstep(.03,.46,abs(gas+.17));
        vec3 old = vec3(1.,.61,.3) * (.44*exp(-bar*bar) + .28*exp(-r/uScale));
        vec3 diffuse = mix(vec3(.86,.64,.53),vec3(.30,.39,.87),smoothstep(6.,30.,r));
        vec3 young = mix(vec3(.36,.40,1.),vec3(.44,.84,1.),cloud);
        vec3 hii = vec3(1.,.08,.32) * smoothstep(.36,.68,gas) * knot;
        vec3 rgb = old * (.72 + .60*dust)
          + diffuse * exp(-r/(2.1*uScale)) * (.13 + .22*dust) * taper
          + arms * (young * (.19*lane + .31*knot) * (.09+cloud*cloud) + .85*hii);
        gl_FragColor = vec4(rgb, smoothstep(.13, .96, uFade));
      }
    `,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  return mesh;
}

// Within the disc the thin sheet disappears. Integrate the unresolved light
// along the sightline instead, in the rotating galaxy's coordinate system.
// The existing dust pass absorbs this light along with the background stars.
export function createInterior(cfg, noise, fade) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noise },
      uFade: fade,
      uExtent: { value: cfg.discRadiusKly },
      uScale: { value: cfg.discScaleLengthKly },
      uHeight: { value: cfg.discScaleHeightKly },
      uFlare: { value: cfg.discFlarePerKly },
    },
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vRay, vOrigin;
      void main() {
        vRay = position;
        vOrigin = cameraPosition * mat3(modelMatrix);
        vec4 clip = projectionMatrix * vec4(mat3(modelViewMatrix)*position, 1.);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uScale, uHeight, uFlare, uExtent, uFade;
      varying vec3 vRay, vOrigin;
      void main() {
        vec3 ray = normalize(vRay);
        // Integrate over the chord through the stellar disc, stopping once
        // the ray has passed out through its top or bottom.
        float b = dot(vOrigin, ray);
        float delta = b*b + uExtent*uExtent - dot(vOrigin,vOrigin);
        if (delta <= 0.) discard;
        float start = max(0.,-b - sqrt(delta));
        float finish = -b + sqrt(delta);
        if (finish <= start) discard;
        float stepSize = (finish-start)/16.;
        vec3 light = vec3(0.);
        for (int i=0; i<16; i++) {
          vec3 q = vOrigin + ray*(start + (float(i)+.5)*stepSize);
          if (abs(q.y) > 5. && q.y*ray.y > 0.) break;
          float r = length(q.xz);
          float z = q.y / (uHeight*(1. + r*uFlare));
          float density = exp(-r/uScale - .5*z*z);
          vec3 tint = mix(vec3(1.,.51,.21),vec3(.31,.53,1.),smoothstep(3.,21.,r));
          vec2 uv = (q.xz + q.y*vec2(.57,2.1))/256.;
          float gas = textureLod(uNoise,uv*2.,0.).r + .55*textureLod(uNoise,uv*8.,0.).r;
          light += density * (tint * (.25 + .96*gas) + vec3(.8,.03,.24)*smoothstep(1.,1.4,gas));
        }
        vec3 color = 1. - exp(-.032 * stepSize * light);
        gl_FragColor = vec4(color,1. - smoothstep(.13,.96,uFade));
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
