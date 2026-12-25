/** WebGL feature detection – kept free of Three.js imports so the shell stays small. */
export function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')));
  } catch {
    return false;
  }
}

/** Can this device draw into textures of (half) floats? Practically all can; a few very old phones cannot. */
export function canDrawFloats() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const able = !!(gl?.getExtension('EXT_color_buffer_float') || gl?.getExtension('EXT_color_buffer_half_float'));
    gl?.getExtension('WEBGL_lose_context')?.loseContext(); // browsers keep only a few contexts alive
    return able;
  } catch {
    return false;
  }
}
