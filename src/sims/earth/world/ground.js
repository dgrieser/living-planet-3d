/** The ground's material: photo, relief and – near the camera – the land cover's real surfaces. */
import * as THREE from 'three/webgpu';
import { Fn, attribute, float, positionWorld, cameraViewMatrix, vec4 } from 'three/tsl';

export function create(ctx) {
  const { terrain } = ctx;
  function build(tile) {
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    material.name = 'ground';
    const height = tile.height;
    material.positionNode = tile.base.add(tile.up.mul(height.sub(tile.skirt.mul(tile.skirtDepth))));
    const surface = tile.surface();
    const n = tile.orient(tile.unpackNormal(surface), positionWorld);
    material.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
    material.colorNode = Fn(() => tile.photo().rgb)();
    material.roughnessNode = float(0.95);
    material.aoNode = surface.w;
    return material;
  }
  const mesh = terrain.addSurface({ name: 'ground', build });
  const shadow = terrain.addSurface({
    name: 'ground shadow', segments: 32, shadowOnly: true,
    build(tile) {
      const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      // a little lower than the visible surface: the coarser mesh must not shade it
      const sink = attribute('tileD', 'vec4').w.mul(0.0022).add(0.02);
      material.positionNode = tile.base.add(tile.up.mul(tile.height.sub(sink).sub(tile.skirt.mul(tile.skirtDepth))));
      return material;
    },
  });
  return { mesh, shadow, update() {}, dispose() {} };
}
