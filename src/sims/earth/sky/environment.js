/** Image-based light from the sky: the sky-view table on a small sphere, prefiltered for diffuse and glossy light. */
import * as THREE from 'three/webgpu';
import { Fn, float, vec3, uniform, max, mix, positionWorldDirection, smoothstep, dot, saturate } from 'three/tsl';

export function createEnvironment(ctx) {
  const { renderer, scene, env, atmosphere } = ctx;
  const generator = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  const ground = uniform(new THREE.Color(0.09, 0.11, 0.06));
  const extras = []; // (dir, color) → color, e.g. clouds
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  const build = () => Fn(() => {
    const dir = positionWorldDirection;
    const level = dot(dir, atmosphere.basis.up);
    const above = atmosphere.skyRadiance(vec3(dir.x, max(dir.y, 0.004), dir.z).normalize());
    let sky = above;
    for (const extra of extras) sky = extra(dir, sky);
    // light coming back from the ground
    const bounce = ground.mul(env.lightColor.mul(max(dot(env.lightDir, atmosphere.basis.up), 0)).add(env.skyIrradiance)).div(Math.PI);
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
    /** Re-renders when the light has changed noticeably; `force` for cuts. */
    update(force = false) {
      const c = env.lightColor.value;
      const d = env.lightDir.value;
      const key = [d.x * 60, d.y * 60, d.z * 60, Math.log(env.sunE0.value + 1e-9) * 12, Math.log(env.moonE0.value + 1e-9) * 6, Math.log(c.g + 1e-9) * 8, env.cloudCover.value.x * 12, env.haze.value * 4].map(Math.round).join();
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
