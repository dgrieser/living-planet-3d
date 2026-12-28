/**
 * A pool of texture array layers that tiles are streamed into.
 *
 * three uploads whole layers through DataArrayTexture.addLayerUpdate(), but it regenerates the mip chain of the
 * entire array each time – far too slow for tile streaming. The pool therefore writes the levels a worker has
 * already computed straight into the GPU texture, on both backends.
 */
import * as THREE from 'three/webgpu';

const CHANNELS = { r: [THREE.RedFormat, 1], rg: [THREE.RGFormat, 2], rgba: [THREE.RGBAFormat, 4] };

export function createLayerPool(renderer, { name, size, layers, format = 'rgba', type = 'u8', srgb = false, deferred = false, mips = 1, filter = 'linear', anisotropy = 1, wrap = THREE.ClampToEdgeWrapping }) {
  const [threeFormat, channels] = CHANNELS[format];
  const TypedArray = type === 'f32' ? Float32Array : Uint8Array;
  const texture = new THREE.DataArrayTexture(new TypedArray(size * size * channels), size, size, layers);
  texture.name = name;
  texture.format = threeFormat;
  texture.type = type === 'f32' ? THREE.FloatType : THREE.UnsignedByteType;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.magFilter = filter === 'linear' ? THREE.LinearFilter : THREE.NearestFilter;
  texture.minFilter = filter === 'linear' ? (mips > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter) : THREE.NearestFilter;
  texture.wrapS = texture.wrapT = wrap; // WebGL reads it only here, when the texture is created
  texture.anisotropy = filter === 'linear' && mips > 1 ? anisotropy : 1;
  texture.generateMipmaps = mips > 1; // allocates the levels; their content comes from upload()
  texture.unpackAlignment = 1;
  texture.addLayerUpdate(0); // the first upload only needs the data of layer 0
  texture.needsUpdate = true;
  // No mip passes over the empty array. All subsequent writes go to the
  // backend directly, so the one-layer staging buffer can go immediately.
  texture.mipmapsAutoUpdate = false;
  function init() {
    if (!texture.image.data) return;
    renderer.initTexture(texture);
    texture.image.data = null;
  }
  if (!deferred) init();

  const free = Array.from({ length: layers }, (_, i) => layers - 1 - i);
  /** layer → { owner, used }: `used` is the frame it was last needed in, `evict` tells the owner. */
  const slots = Array.from({ length: layers }, () => null);
  const gpu = () => renderer.backend.get(texture);

  function write(layer, levels) {
    init();
    const backend = renderer.backend;
    if (backend.isWebGPUBackend) {
      const target = gpu().texture;
      levels.forEach((data, level) => {
        const s = Math.max(1, size >> level);
        backend.device.queue.writeTexture(
          { texture: target, mipLevel: level, origin: { x: 0, y: 0, z: layer } },
          data,
          { bytesPerRow: s * channels * data.BYTES_PER_ELEMENT, rowsPerImage: s },
          { width: s, height: s, depthOrArrayLayers: 1 },
        );
      });
      return;
    }
    const { gl, state } = backend;
    const { textureGPU, glFormat, glType } = gpu();
    state.bindTexture(gl.TEXTURE_2D_ARRAY, textureGPU);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    levels.forEach((data, level) => {
      const s = Math.max(1, size >> level);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, s, s, 1, glFormat, glType, data);
    });
    state.unbindTexture();
  }

  /** Copies an ImageBitmap (size × size) into level 0 of a layer; call buildMips() after the last one. */
  function writeImage(layer, image) {
    init();
    const backend = renderer.backend;
    if (backend.isWebGPUBackend) {
      backend.device.queue.copyExternalImageToTexture(
        { source: image }, { texture: gpu().texture, origin: { x: 0, y: 0, z: layer }, premultipliedAlpha: false }, { width: size, height: size, depthOrArrayLayers: 1 },
      );
      return;
    }
    const { gl, state } = backend;
    const { textureGPU, glFormat, glType } = gpu();
    state.bindTexture(gl.TEXTURE_2D_ARRAY, textureGPU);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, size, size, 1, glFormat, glType, image);
    state.unbindTexture();
  }

  return {
    writeImage,
    /** Regenerates the mip chain of all layers from level 0. */
    buildMips() { init(); renderer.backend.generateMipmaps(texture); },
    texture, size, capacity: layers,
    get used() { return layers - free.length; },
    /**
     * Stores the levels in a layer and returns its index, or −1 when every layer is needed in `frame`.
     * The layer that has not been used for the longest time makes room; its owner is told through `onEvict`.
     */
    put(levels, frame, onEvict) {
      let layer = free.pop();
      if (layer === undefined) {
        let oldest = frame - 1; // never evict what this or the previous frame draws
        for (let i = 0; i < layers; i++) if (slots[i] && slots[i].used < oldest) { oldest = slots[i].used; layer = i; }
        if (layer === undefined) return -1;
        slots[layer].onEvict();
      }
      slots[layer] = { used: frame, onEvict };
      write(layer, levels);
      return layer;
    },
    touch(layer, frame) {
      if (slots[layer]) slots[layer].used = frame;
    },
    release(layer) {
      if (!slots[layer]) return;
      slots[layer] = null;
      free.push(layer);
    },
    dispose() {
      texture.dispose();
    },
  };
}
