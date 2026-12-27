/**
 * Quality tiers. `auto` picks by device and lets the engine lower the render scale when frames take too long.
 * Modules read their own figures in create(): another tier means another engine.
 */
export const QUALITY = Object.freeze({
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
    geoLayers: 224, orthoLayers: 160, classLayers: 64, anisotropy: 8,
    cascades: 4, shadowSize: 2048, shadowTaps: 8, ao: true, aerialSteps: 10, cloudSteps: 72, cloudBlock: 3, cloudPanorama: [320, 112], skySize: [512, 256], cloudLightSteps: 6, cloudShadow: 512, reflections: true,
    materialSize: 1024, reliefSteps: 4, grassDistance: 80, treeDistance: 3200, grass: 1, trees: 1, props: 1,
  },
  ultra: {
    id: 'ultra', renderScale: 1, maxPixels: 8.3e6, tileError: 1, tileSegments: 64,
    geoLayers: 256, orthoLayers: 256, classLayers: 72, anisotropy: 16,
    cascades: 4, shadowSize: 3072, shadowTaps: 12, ao: true, aerialSteps: 14, cloudSteps: 110, cloudBlock: 2, cloudPanorama: [320, 112], skySize: [512, 256], cloudLightSteps: 7, cloudShadow: 768, reflections: true,
    materialSize: 1024, reliefSteps: 6, grassDistance: 120, treeDistance: 4500, grass: 1.6, trees: 1.5, props: 1,
  },
});
export const QUALITY_IDS = ['auto', 'low', 'medium', 'high', 'ultra'];

/** The tier an id stands for on this device. */
export const tierOf = (id) => QUALITY[id] ?? QUALITY[autoQuality()];

/** Tier for `auto`: phones and tablets get `medium`, small-memory devices `low`, desktops `high`. */
export function autoQuality() {
  const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
  const memory = navigator.deviceMemory ?? 8;
  if (coarse) return memory >= 6 ? 'medium' : 'low';
  return memory >= 4 ? 'high' : 'medium';
}
