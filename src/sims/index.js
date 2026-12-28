/**
 * Simulation registry. Each entry lazy-loads its module; the module's default
 * export is `mount(container) => dispose()` (may return a Promise).
 *
 * `nameKey` is the short name for the header and the switcher, `touchHintKey` what a phone shows on the first
 * visit (left out: the simulation explains its gestures itself). `preview` is the card's picture (908 × 604), `wide`
 * the large one behind the overview's headline: 1920 × 1200 with the subject at two thirds of the width, plus
 * `<name>-s.webp` (1200 × 750) for phones.
 *
 * `floatTargets: true` marks simulations that paint light into floating-point textures; a device that cannot do that
 * gets an explanation instead of a broken picture.
 *
 * `hidden: true` keeps an entry off the overview grid while it is being worked on.
 * Its route stays reachable (deep links keep working) and the header toggle lists it again.
 */
export const simulations = [
  {
    id: 'galactic-zone',
    preview: './previews/galactic-zone.webp',
    wide: './previews/galactic-zone-wide.webp',
    titleKey: 'sims.galacticZone.title',
    nameKey: 'app.names.galacticZone',
    touchHintKey: 'app.hints.galacticZone',
    descriptionKey: 'sims.galacticZone.description',
    icon: '🌌',
    load: () => import('./galactic-zone/index.js'),
    floatTargets: true,
  },
  {
    id: 'habitable-zone',
    preview: './previews/habitable-zone.webp',
    wide: './previews/habitable-zone-wide.webp',
    titleKey: 'sims.habitableZone.title',
    nameKey: 'app.names.habitableZone',
    touchHintKey: 'app.hints.habitableZone',
    descriptionKey: 'sims.habitableZone.description',
    icon: '🌡️',
    load: () => import('./habitable-zone/index.js'),
  },
  {
    id: 'solar-orbit',
    preview: './previews/solar-orbit.webp',
    wide: './previews/solar-orbit-wide.webp',
    titleKey: 'sims.solarOrbit.title',
    nameKey: 'app.names.solarOrbit',
    touchHintKey: 'app.hints.solarOrbit',
    descriptionKey: 'sims.solarOrbit.description',
    icon: '🪐',
    load: () => import('./solar-orbit/index.js'),
    hidden: true, // work in progress – only listed when the header toggle is on
  },
  {
    id: 'moon-tides',
    preview: './previews/moon-tides.webp',
    wide: './previews/moon-tides-wide.webp',
    titleKey: 'sims.moonTides.title',
    nameKey: 'app.names.moonTides',
    touchHintKey: 'app.hints.moonTides',
    descriptionKey: 'sims.moonTides.description',
    icon: '🌕',
    load: () => import('./moon-tides/index.js'),
    hidden: true, // work in progress – only listed when the header toggle is on
  },
  {
    id: 'axial-tilt',
    preview: './previews/axial-tilt.webp',
    wide: './previews/axial-tilt-wide.webp',
    titleKey: 'sims.axialTilt.title',
    nameKey: 'app.names.axialTilt',
    touchHintKey: 'app.hints.axialTilt',
    descriptionKey: 'sims.axialTilt.description',
    icon: '🌍',
    load: () => import('./axial-tilt/index.js'),
  },
  {
    id: 'magnetosphere',
    preview: './previews/magnetosphere.webp',
    wide: './previews/magnetosphere-wide.webp',
    titleKey: 'sims.magnetosphere.title',
    nameKey: 'app.names.magnetosphere',
    touchHintKey: 'app.hints.magnetosphere',
    descriptionKey: 'sims.magnetosphere.description',
    icon: '🧲',
    load: () => import('./magnetosphere/index.js'),
    floatTargets: true,
  },
  {
    id: 'earth',
    preview: './previews/earth.webp',
    wide: './previews/earth-wide.webp',
    titleKey: 'sims.earth.title',
    nameKey: 'app.names.earth',
    descriptionKey: 'sims.earth.description',
    icon: '🛰️',
    load: () => import('./earth/index.js'),
    hidden: true, // work in progress – only listed when the header toggle is on
  },
];

export function findSimulation(id) {
  return simulations.find((s) => s.id === id);
}

/** The overview list: finished simulations, plus the work-in-progress ones when they are toggled on. */
export function listSimulations({ includeHidden = false } = {}) {
  return includeHidden ? simulations : simulations.filter((s) => !s.hidden);
}
