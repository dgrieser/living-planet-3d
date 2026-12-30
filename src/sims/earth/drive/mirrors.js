import * as THREE from 'three/webgpu';
import { attribute, mix, positionWorldDirection, smoothstep, texture, vec3 } from 'three/tsl';
import { passage } from '../model/passage.js';
import { KIND } from '../world/landmarks/kit.js';

// One wide rear view shared by the two door mirrors. Reuse resident meshes,
// without another pass of shadows, weather, streaming or temporal history.
export function mirrors(ctx, car) {
  const target = new THREE.RenderTarget(156, 48);
  const scene = new THREE.Scene();
  const ambient = new THREE.HemisphereLight(0xfffaff, 0x807777, 1.65);
  const sun = new THREE.DirectionalLight(0xffedd5, 2.7);
  scene.add(ambient, sun);
  const horizon = mix(vec3(0.65, 0.76, 0.85), vec3(0.14, 0.37, 0.67), smoothstep(0, 0.45, positionWorldDirection.y));
  scene.backgroundNode = horizon.mul(ctx.env.night.mul(-0.96).add(1));
  scene.fog = new THREE.Fog(0xffffff, 32, 132);
  const camera = new THREE.PerspectiveCamera(42, target.width / target.height, 0.08, 146);
  const basic = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  const buildings = ctx.modules.buildings?.materials.mirror() ?? basic(0xb69b87);
  const road = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const paving = attribute('roadInfo', 'vec4').x.mul(255).greaterThan(1.5);
  road.colorNode = mix(vec3(0.16, 0.15, 0.14), vec3(0.36, 0.32, 0.27), paving.select(1, 0))
    .mul(ctx.env.night.mul(-0.94).add(1));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), basic(0x768057));
  const trees = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0x486734 }), 220);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.68, 1, 1, 5), basic(0x574538), 220);
  trees.frustumCulled = trunks.frustumCulled = false;
  scene.add(ground, trees, trunks);
  const shapes = new THREE.Group();
  scene.add(shapes);
  const proxies = new WeakMap();
  // Use the hull's existing paint and geometry. Copy the articulated gates
  // as well, so reversing down the ramp shows whether it is open.
  let ferry, paint;
  function reflectFerry(ship, sheet) {
    if (!ferry) {
      ferry = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      const look = attribute('aLook', 'vec4');
      paint = texture(sheet, attribute('aUv', 'vec3').xy);
      ferry.maskNode = look.w.lessThan(KIND.rail - 0.5).or(paint.a.greaterThan(0.5));
      ferry.colorNode = look.w.lessThan(KIND.sheet - 0.5).select(look.rgb, paint.rgb)
        .mul(ctx.env.night.mul(-0.88).add(1));
    }
    paint.value = sheet;
    let proxy = proxies.get(ship);
    if (!proxy) {
      proxy = new THREE.Mesh(ship.geometry, ferry);
      for (const ramp of ship.children) proxy.add(new THREE.Mesh(ramp.geometry, ferry));
      proxies.set(ship, proxy);
    }
    proxy.position.copy(ship.position);
    proxy.quaternion.copy(ship.quaternion);
    ship.children.forEach((ramp, i) => {
      const gate = proxy.children[i];
      gate.position.copy(ramp.position);
      gate.quaternion.copy(ramp.quaternion);
      gate.scale.copy(ramp.scale);
    });
    shapes.add(proxy);
  }
  const stamp = new THREE.Matrix4();
  let age = 1;
  function refresh(renderer) {
    shapes.clear();
    const { x, z, yaw } = car;
    const eye = ctx.view.position;
    for (const mesh of ctx.world.children) {
      if (mesh.name !== 'houses' && mesh.name !== 'roads') continue;
      const bounds = mesh.geometry.boundingSphere;
      if (Math.hypot(mesh.position.x + bounds.center.x - x, mesh.position.z + bounds.center.z - z) > bounds.radius + 150) continue;
      let proxy = proxies.get(mesh);
      if (!proxy) {
        proxy = new THREE.Mesh(mesh.geometry, mesh.name === 'houses' ? buildings : road);
        proxy.position.copy(mesh.position);
        proxies.set(mesh, proxy);
      }
      shapes.add(proxy);
    }
    const harbour = ctx.modules.landmarks;
    for (const ship of harbour?.ships ?? []) {
      if (ship?.visible && ship.position.distanceTo(eye) < 190) reflectFerry(ship, harbour.ferrySheet);
    }
    trees.count = trunks.count = 0;
    for (const tree of ctx.modules.trees?.treesNear(x, z, 90) ?? []) {
      if (trees.count === trees.instanceMatrix.count) break;
      if ((tree.x - x) * Math.sin(yaw) - (tree.z - z) * Math.cos(yaw) > 0) continue;
      const r = Math.min(0.44, tree.height * 0.018);
      stamp.makeScale(r, tree.height * 0.68, r);
      stamp.setPosition(tree.x, tree.y + tree.height * 0.32, tree.z);
      trunks.setMatrixAt(trunks.count++, stamp);
      stamp.makeScale(tree.radius, tree.height * 0.37, tree.radius);
      stamp.setPosition(tree.x, tree.y + tree.height * 0.64, tree.z);
      trees.setMatrixAt(trees.count++, stamp);
    }
    trees.instanceMatrix.needsUpdate = trunks.instanceMatrix.needsUpdate = true;
    const day = 1 - 0.91 * ctx.env.night.value;
    scene.fog.color.setHex(0xc0d9eb).multiplyScalar(day);
    sun.position.copy(ctx.env.sunDir.value);
    sun.intensity = 2.7 * day;
    ambient.intensity = 1.65 * day;
    const cover = ctx.terrain.coverAt(x, z);
    const base = cover >= 40 && cover < 50 ? 0xb9a68c : cover >= 50 && cover <= 52 ? 0x557483 : 0x788057;
    const aboard = passage(harbour?.decks, x, z);
    ground.material.color.setHex(aboard ? 0x557483 : base).multiplyScalar(day);
    trunks.material.color.setHex(0x574538).multiplyScalar(day);
    camera.position.copy(eye);
    camera.rotation.set(-0.09 - car.pitch, Math.PI - yaw, 0, 'YXZ');
    // A tilted ground proxy would cut through the deck when braking.
    const level = aboard ? ctx.env.seaLevel.value - (x * x + z * z) / 12742000 : eye.y - 1.53;
    ground.position.set(x, level, z);
    ground.rotation.set((aboard ? 0 : car.pitch) - Math.PI / 2, -yaw, 0, 'YXZ');
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(target);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
    age = 0;
  }
  return {
    texture: target.texture,
    update(dt) { age += dt; },
    render(renderer) { if (age >= (car.speed ? 0.16 : 0.6)) refresh(renderer); },
    dispose() {
      target.dispose();
      buildings.dispose();
      road.dispose();
      ferry?.dispose();
      trees.dispose();
      trunks.dispose();
      for (const mesh of [ground, trees, trunks]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
