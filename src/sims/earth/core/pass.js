/** Full-screen passes: a node material on a quad, rendered into a target. Fragment nodes use `screenUV`. */
import * as THREE from 'three/webgpu';

export function createPass(name, fragmentNode) {
  const material = new THREE.NodeMaterial();
  material.name = name;
  material.fragmentNode = fragmentNode;
  material.depthTest = false;
  material.depthWrite = false;
  material.toneMapped = false;
  const quad = new THREE.QuadMesh(material);
  quad.name = name;
  return {
    material,
    render(renderer, target, layer = 0) {
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target, layer);
      quad.render(renderer);
      renderer.setRenderTarget(previous);
    },
    dispose() {
      material.dispose();
    },
  };
}

/** A colour target, optionally with depth for 3D overlays. */
export function createTarget(name, width, height, { depthBuffer = false, type = THREE.HalfFloatType, filter = THREE.LinearFilter, format = THREE.RGBAFormat, wrapS = THREE.ClampToEdgeWrapping } = {}) {
  const target = new THREE.RenderTarget(width, height, { type, format, depthBuffer, magFilter: filter, minFilter: filter, wrapS, generateMipmaps: false });
  target.texture.name = name;
  return target;
}
