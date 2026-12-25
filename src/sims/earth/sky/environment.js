/** Image-based light from the sky: the sky-view table on a small sphere, prefiltered for diffuse and glossy light. */
import * as THREE from 'three/webgpu';
import { Fn, float, vec3, uniform, max, mix, positionWorldDirection, smoothstep, dot, saturate } from 'three/tsl';
import { landColor, dayOfYear } from '../model/landColors.js';

/** where the ground that lights the surroundings is looked up: rings around the camera (m) */
const RINGS = [4, 12, 30];
const SPOKES = 8;

export function createEnvironment(ctx) {
  const { renderer, scene, env, atmosphere } = ctx;
  const generator = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  const ground = uniform(new THREE.Color(0.09, 0.11, 0.06));
  /** … and what lies around the camera, which lights walls, eaves and the undersides of leaves */
  const around = uniform(new THREE.Color(0.09, 0.11, 0.06));
  const goal = new THREE.Color().copy(around.value);
  const seen = { x: Infinity, z: Infinity, day: -1 };
  const extras = []; // (dir, color) → color, e.g. clouds
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  const build = () => Fn(() => {
    const dir = positionWorldDirection;
    const level = dot(dir, atmosphere.basis.up);
    const above = atmosphere.skyRadiance(vec3(dir.x, max(dir.y, 0.004), dir.z).normalize());
    let sky = above;
    for (const extra of extras) sky = extra(dir, sky);
    // light coming back from the ground
    const bounce = around.mul(env.lightColor.mul(max(dot(env.lightDir, atmosphere.basis.up), 0)).add(env.skyIrradiance)).div(Math.PI);
    return mix(bounce, sky, smoothstep(-0.03, 0.02, level)).add(vec3(0.00012, 0.00016, 0.00024).mul(env.exposure).mul(float(0.02))).mul(saturate(float(1)));
  })();
  material.colorNode = build();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material);
  skyScene.add(dome);
  let target = null;
  let last = '';
  let wait = 0;
  return {
    ground,
    addLayer(fn) {
      extras.push(fn);
      material.colorNode = build();
      material.needsUpdate = true;
      last = '';
    },
    /** What the layers show has changed: render again with the next frame. */
    refresh() { last = ''; },
    /** Looks up the land around the camera at x, z (area frame); from high above it is the mean of the wider land. */
    look({ x, z, agl, date, dt }) {
      const day = dayOfYear(date);
      if (Math.hypot(x - seen.x, z - seen.z) > 5 || Math.abs(day - seen.day) > 2 || seen.pending) {
        const sum = [0, 0, 0];
        const c = [];
        let n = 0;
        for (const r of RINGS) {
          for (let k = 0; k < SPOKES; k++) {
            const a = ((k + r * 0.37) / SPOKES) * 2 * Math.PI;
            const cls = ctx.terrain.coverAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
            if (cls <= 0) continue;
            landColor(cls, day, 0.5, ctx.areaId, c);
            for (let i = 0; i < 3; i++) sum[i] += c[i];
            n++;
          }
        }
        Object.assign(seen, { x, z, day, pending: n === 0 });
        if (n) goal.setRGB(sum[0] / n, sum[1] / n, sum[2] / n);
      }
      // half of the light comes from farther away; walls and plants take a part of it
      const near = (1 - THREE.MathUtils.smoothstep(agl, 30, 300)) * 0.7;
      const white = Math.min(1, env.snow.value * 14);
      const k = 1 - Math.exp(-dt * 1.5);
      for (const [i, name] of ['r', 'g', 'b'].entries()) {
        const land = ground.value[name] * (1 - near) + goal[name] * near;
        around.value[name] += (land * (1 - white) + [0.7, 0.73, 0.77][i] * white - around.value[name]) * k;
      }
    },
    /** Re-renders when the light has changed noticeably; `force` for cuts. */
    update(force = false) {
      const c = env.lightColor.value;
      const d = env.lightDir.value;
      const key = [d.x * 60, d.y * 60, d.z * 60, Math.log(env.sunE0.value + 1e-9) * 12, Math.log(env.moonE0.value + 1e-9) * 6, Math.log(c.g + 1e-9) * 8, around.value.r * 60, around.value.g * 60, around.value.b * 60, env.cloudCover.value.x * 12, env.haze.value * 4].map(Math.round).join();
      if (key === last || (wait-- > 0 && !force)) return;
      last = key;
      wait = 8;
      target = generator.fromScene(skyScene, 0, 0.1, 100, { size: 128, renderTarget: target ?? undefined });
      if (scene.environment !== target.texture) scene.environment = target.texture;
    },
    dispose() {
      target?.dispose();
      generator.dispose();
      dome.geometry.dispose();
      material.dispose();
    },
  };
}
