/**
 * Quality tiers. `auto` picks by device and lets the engine lower the render scale when frames take too long.
 * Modules read their own figures in create(): another tier means another engine.
 */
export const QUALITY = Object.freeze({
  eco: {
    id: 'eco', renderScale: 0.8, maxPixels: 0.56e6, tileError: 2.45, tileSegments: 24,
    geoLayers: 96, orthoLayers: 72, classLayers: 62, anisotropy: 2, photoSize: 256,
    cascades: 3, shadowSize: 768, shadowTaps: 3, ao: false, aerialSteps: 5, cloudSteps: 28, cloudBlock: 4, cloudScale: 0.75,
    cloudPanorama: [160, 60], skySize: [192, 96], cloudLightSteps: 3, cloudShadow: 256, reflections: false,
    materialSize: 256, reliefSteps: 0, grassDistance: 17, treeDistance: 900, grass: 0.24, trees: 0.35, props: 0.4,
  },
  low: {
    id: 'low', renderScale: 0.75, maxPixels: 0.75e6, tileError: 2.2, tileSegments: 32,
    geoLayers: 128, orthoLayers: 80, classLayers: 62, anisotropy: 2,
    cascades: 3, shadowSize: 1024, shadowTaps: 4, ao: false, aerialSteps: 6, cloudSteps: 32, cloudBlock: 4, cloudPanorama: [160, 60], skySize: [224, 112], cloudLightSteps: 4, cloudShadow: 256, reflections: false,
    materialSize: 512, reliefSteps: 0, grassDistance: 22, treeDistance: 1200, grass: 0.35, trees: 0.45, props: 0.5,
  },
  medium: {
    id: 'medium', renderScale: 1, maxPixels: 1.15e6, tileError: 1.7, tileSegments: 32,
    geoLayers: 160, orthoLayers: 112, classLayers: 62, anisotropy: 4,
    cascades: 3, shadowSize: 1536, shadowTaps: 5, ao: true, aerialSteps: 8, cloudSteps: 48, cloudBlock: 3, cloudPanorama: [192, 72], skySize: [384, 192], cloudLightSteps: 5, cloudShadow: 384, reflections: true,
    materialSize: 512, reliefSteps: 3, grassDistance: 45, treeDistance: 2000, grass: 0.6, trees: 0.7, props: 0.8,
  },
  high: {
    id: 'high', renderScale: 1, maxPixels: 2.3e6, tileError: 1.3, tileSegments: 48,
    geoLayers: 224, orthoLayers: 128, classLayers: 64, anisotropy: 8,
    cascades: 4, shadowSize: 2048, shadowTaps: 8, ao: true, aerialSteps: 10, cloudSteps: 72, cloudBlock: 3, cloudPanorama: [320, 112], skySize: [512, 256], cloudLightSteps: 6, cloudShadow: 512, reflections: true,
    materialSize: 512, reliefSteps: 4, grassDistance: 80, treeDistance: 3200, grass: 1, trees: 1, props: 1,
  },
  ultra: {
    id: 'ultra', renderScale: 1, maxPixels: 8.3e6, tileError: 1, tileSegments: 64,
    geoLayers: 256, orthoLayers: 256, classLayers: 72, anisotropy: 16,
    cascades: 4, shadowSize: 3072, shadowTaps: 12, ao: true, aerialSteps: 14, cloudSteps: 110, cloudBlock: 2, cloudPanorama: [320, 112], skySize: [512, 256], cloudLightSteps: 7, cloudShadow: 768, reflections: true,
    materialSize: 1024, reliefSteps: 6, grassDistance: 120, treeDistance: 4500, grass: 1.6, trees: 1.5, props: 1,
  },
});
export const QUALITY_IDS = ['auto', 'eco', 'low', 'medium', 'high', 'ultra'];

/** The tier an id stands for on this device. */
export const tierOf = (id) => Object.hasOwn(QUALITY, id) ? QUALITY[id] : QUALITY[autoQuality()];

// Reuse the low-detail object tables for Eco unless a module has a
// separate budget. Keep the public id distinct for preferences and URLs.
export const detailTier = (quality) => quality.id === 'eco' ? 'low' : quality.id;

// High shares the 512 px scans and 2K orbital maps with Medium. Keep its
// finer shore grid, streaming concurrency and close-up paint independent.
export const highDetail = ({ id }) => id === 'high' || id === 'ultra';
export const globeWidth = ({ id }) => id === 'ultra' ? 4096 : 2048;

/** Albedo and normal arrays have the same size and layer indices. */
export function scanLayout(set, quality) {
  const size = Math.min(set.size ?? 1024, quality.materialSize);
  const names = set.layers.filter((name) => set.materials[name]);
  return { size, names };
}

/** Two mipmapped arrays. Keep all 64 viewing angles and all 24 tree slots on High. */
export function impostorLayout(quality) {
  if (highDetail(quality)) return { grid: 8, frame: quality.id === 'high' ? 80 : 128, layers: 24 };
  return { grid: 6, frame: quality.id === 'eco' ? 64 : 96, layers: 16 };
}

/** Use actual device hints when present. Safari doesn't report memory. */
export function autoQuality({
  coarse = globalThis.matchMedia?.('(pointer: coarse)').matches,
  memory = globalThis.navigator?.deviceMemory,
  cores = globalThis.navigator?.hardwareConcurrency,
} = {}) {
  if (memory <= 2 || cores <= 2 || (coarse && memory <= 4 && cores <= 4)) return 'eco';
  if (coarse) return memory >= 6 && cores > 4 ? 'medium' : 'low';
  return memory < 4 || cores <= 4 ? 'medium' : 'high';
}

/** In Auto, only resize after sustained pressure. Ignore loading, tab
 * switches and cuts. Recovery takes longer to avoid reallocating on a pan. */
export function createResolutionControl(capped = false) {
  let level = 0;
  let frames = 0;
  let elapsed = 0;
  let slow = 0;
  let fast = 0;
  return (ms, enabled) => {
    if (!enabled) level = 0;
    if (!enabled || !(ms > 0) || ms > 250) {
      frames = elapsed = slow = fast = 0;
    } else {
      elapsed += ms;
      frames++;
      if (elapsed >= 1000) {
        const pace = elapsed / frames;
        frames = elapsed = 0;
        slow = pace > 41 ? slow + 1 : 0;
        // A capped Eco loop cannot beat 33 ms even with spare capacity.
        fast = pace < (capped ? 36 : 24) ? fast + 1 : 0;
        if (slow >= 3 && level < 2) { level++; slow = 0; }
        if (fast >= 12 && level > 0) { level--; fast = 0; }
      }
    }
    return 1 - level * 0.14;
  };
}
