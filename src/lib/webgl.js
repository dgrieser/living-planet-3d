/** Probe once for the shell. Don't leave a separate context alive on each navigation. */
let capabilities;
function probe() {
  if (capabilities) return capabilities;
  let gl;
  try {
    const canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2');
    const floats = !!(gl?.getExtension('EXT_color_buffer_float') || gl?.getExtension('EXT_color_buffer_half_float'));
    gl ??= canvas.getContext('webgl');
    if (gl) capabilities = { floats };
  } catch {
    // A temporary resource limit may allow a later retry.
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return capabilities;
}

export const isWebGLAvailable = () => !!probe();
export const canDrawFloats = () => !!probe()?.floats;
