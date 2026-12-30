import { LoadingManager, RGBAFormat } from 'three/webgpu';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import wrapper from 'three/addons/libs/basis/basis_transcoder.js?url';
import binary from 'three/addons/libs/basis/basis_transcoder.wasm?url';

// Vite hashes both files in production. Resolve them explicitly in dev too,
// where the loader itself can live in the pre-bundled dependency directory.
export function createDecoder(renderer) {
  const files = { 'basis_transcoder.js': wrapper, 'basis_transcoder.wasm': binary };
  const manager = new LoadingManager().setURLModifier((url) => files[url.split('/').pop()] ?? url);
  const loader = new KTX2Loader(manager).setWorkerLimit(1).detectSupport(renderer);
  return {
    async load(url, [width, height]) {
      const sheet = await loader.loadAsync(url);
      if (sheet.format === RGBAFormat || sheet.image.width !== width || sheet.image.height !== height) {
        sheet.dispose();
        throw new Error('Unexpected texture format or dimensions');
      }
      return sheet;
    },
    dispose() { loader.dispose(); },
  };
}
