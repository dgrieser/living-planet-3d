import * as THREE from 'three/webgpu';

// One wide rear view shared by the three mirrors. Reuse resident meshes,
// without another pass of shadows, weather, streaming or temporal history.
export function mirrors(ctx, car) {
  const target = new THREE.RenderTarget(416, 128);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0xffffff, 32, 132);
  const camera = new THREE.PerspectiveCamera(42, 416 / 128, 0.08, 146);
  const basic = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  const buildings = basic(0xb69b87);
  const road = basic(0x706f6c);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), basic(0x768057));
  const trees = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1), basic(0x3e5b35), 220);
  trees.frustumCulled = false;
  scene.add(ground, trees);
  const shapes = new THREE.Group();
  scene.add(shapes);
  const proxies = new WeakMap();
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
    trees.count = 0;
    for (const tree of ctx.modules.trees?.treesNear(x, z, 90) ?? []) {
      if (trees.count === trees.instanceMatrix.count) break;
      if ((tree.x - x) * Math.sin(yaw) - (tree.z - z) * Math.cos(yaw) > 0) continue;
      stamp.makeScale(tree.radius, tree.height * 0.52, tree.radius);
      stamp.setPosition(tree.x, tree.y + tree.height * 0.55, tree.z);
      trees.setMatrixAt(trees.count++, stamp);
    }
    trees.instanceMatrix.needsUpdate = true;
    const day = 1 - 0.91 * ctx.env.night.value;
    scene.background.setHex(0xc0d9eb).multiplyScalar(day);
    scene.fog.color.copy(scene.background);
    buildings.color.setHex(0xb69b87).multiplyScalar(day);
    road.color.setHex(0x706f6c).multiplyScalar(day);
    ground.material.color.setHex(0x768057).multiplyScalar(day);
    trees.material.color.setHex(0x3e5b35).multiplyScalar(day);
    camera.position.copy(eye);
    camera.rotation.set(-0.09 - car.pitch, Math.PI - yaw, 0, 'YXZ');
    ground.position.set(x, eye.y - 1.53, z);
    ground.rotation.set(car.pitch - Math.PI / 2, -yaw, 0, 'YXZ');
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = false;
    renderer.setRenderTarget(previous);
    age = 0;
  }
  return {
    texture: target.texture,
    update(dt) { age += dt; },
    render(renderer) { if (age >= (car.speed ? 0.11 : 0.5)) refresh(renderer); },
    dispose() {
      target.dispose();
      buildings.dispose();
      road.dispose();
      trees.dispose();
      for (const mesh of [ground, trees]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
