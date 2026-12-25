# Living Planet 3D

Educational, bilingual (English / German) interactive 3D astronomy simulations built with [Vite](https://vite.dev) and [Three.js](https://threejs.org).

**Live demo:** <https://dgrieser.github.io/living-planet-3d/>

Every simulation has two switches beside the camera button: the **ruler** changes between the readable
drawing and **true scale** – sizes and distances as they really are – and **expand** opens the
**Cinema view**, the picture alone in full screen. Leave it with **Esc**, the corner button or, on a phone,
the back gesture.

The pictures are computed in linear light with the brightness range of the real thing: a star is tens of
times brighter than the ground it lights, its glare is scattered in the lens, and a film curve brings the
result to the screen. Earth has an atmosphere that scatters light the way air does, relief, cloud shadows,
sun glint and city lights. The sky holds some 9,000 catalogued stars and the Milky Way where they really
stand. The resolution of the scene follows what the graphics chip can do; labels always stay sharp.
Plasma, the auroral curtains, the star's surface and the galaxy seen from outside are illustrations built on
measured values, not measurements, and nothing here is fit for weather forecasts or navigation.

## Getting started

```bash
npm install
npm run dev        # start dev server (http://localhost:5173)
npm run build      # production build into dist/
npm run preview    # serve the production build
npm run lint       # ESLint
npm run check:i18n # verify de.json mirrors en.json 1:1
npm run check:prefs # verify the remembered view toggles (src/lib/prefs.js)
npm run check:axial  # validate axial-tilt physics (declination, day length, insolation, calendar mapping) and climate module (habitable fraction vs. tilt, seasonal extremes, verdict tiers)
npm run check:orbits # validate planet-position algorithm against known events
npm run check:hz     # validate habitable-zone physics (Kopparapu flux limits, zone edges, T_eq, stellar evolution, true sizes)
npm run check:tides   # validate moon-tides physics (2GMR/r³, 1/r³ scaling, spring/neap, periods, tilt models)
npm run check:mag     # validate magnetosphere physics (ram pressure, standoff, boundary fits, field-line deformation, Kp, aurora, air budget + climate + airless world)
npm run check:galaxy  # validate galactic-zone model (Sun's orbit, zone edges, metallicity gradient, spiral geometry, point cloud statistics, "life on Earth" scalings, haze/dust/globular generators)
npm run check:earth   # validate the Living Earth's pure-JS modules: geodesy against PROJ (ECEF, UTM32, ETRF2020, geoid grids ≤ 1 mm, global EGM2008 grid, national hero grids), Sun & Moon against JPL Horizons (≤ 1′, sunrise ±30 s), the simulation clock, the GRIB2 decoder against ecCodes, the terrain/sea-floor, global-layer and hero-region plumbing
npm run check         # every check above in one go (what CI runs)
```

## Project structure

```
src/
  main.js            router / page loader (hash routes: #/ and #/sim/<id>)
  style.css          global "space" theme, UI kit styles, responsive rules
  i18n/en.json       all English UI strings
  i18n/de.json       all German UI strings (1:1 mirror of en.json)
  lib/i18n.js        t(), tList(), setLanguage(), getLanguage(), onLanguageChange(),
                     applyTranslations(), bindText(), bindAttr(), formatNumber()
  lib/ui.js          UI kit: createPanel, createPanelShift, createSlider, createToggle,
                     createStateToggle, createViewToggles, createButton, createResetButton,
                     createInfoCard, createNotice, createMessage, createSection,
                     createCollapsibleSection, createControlRow,
                     createIcon() / ICONS (line icons), el()
  lib/prefs.js       createViewPrefs(): remembers a simulation's display toggles
                     (legends, labels, helper lines, overlays) in localStorage
  lib/scene.js       scene bootstrap: renderer (DPR ≤ 2), camera, OrbitControls, resize, delta-time loop,
                     tab-hidden pause, prefers-reduced-motion handling, setViewShift() (fits the picture into
                     the part of the canvas an overlaying panel leaves free)
  lib/pipeline.js    linear HDR pipeline: glare pyramid, exposure, film curve, labels on top; the governor
                     that trades scene resolution for fluid motion
  lib/earth.js       Earth's shader: scattering atmosphere, terminator, glint, clouds, city lights; its maps
  lib/moon.js        the Moon with measured colour and relief
  lib/sun.js         star close-up: granulation, spots, prominences, corona, glare
  lib/sky.js         the real sky: catalogued stars and the Milky Way in the right orientation
  lib/labels.js      labels and marker rings that avoid each other, the panel and the bodies
  lib/lines.js       smooth lines of constant screen width: orbits, trails, axes
  lib/scale.js       createTrueScale(): glides between the readable drawing and true scale, with caption
  lib/gestures.js    dragging objects with mouse and finger, double-tap zoom
  lib/device.js      layout (sheet, side sheet, floating panel), touch, haptics
  lib/cinema.js      Cinema view
  lib/webgl.js       WebGL availability check (no Three.js import)
  sims/index.js      simulation registry (lazy-loaded modules)
  sims/<name>/       one folder per simulation
  sims/axial-tilt/   physics.js (declination, day length, insolation, energy-balance temperature – pure JS), climate.js
                     (seasonal extremes, livable bands, verdict tiers, colour ramp – pure JS), surface.js (Earth's
                     climate shader), camera.js, guides.js, cards.js, index.js
  sims/solar-orbit/  kepler.js (JPL approximate elements), orientation.js (poles, Moon) and planets.js (data) – pure JS;
                     globes.js (planets, rings, moons), orbits.js, belts.js, flight.js, poses.js, controls.js, index.js
  sims/habitable-zone/ physics.js (Kopparapu flux limits & zone edges, T_eq, stellar evolution, star relations,
                     surface-state ramps, true radii – pure JS; solar-orbit takes the Sun's zone edges from here),
                     planet.js + patterns.js (the world and its climates), zone.js, camera.js, cards.js, index.js
  sims/moon-tides/   physics.js (tidal acceleration, equilibrium bulge, spring/neap, Kepler periods, tilt models – pure JS),
                     stage.js, globe.js (Earth and its ocean shell), rig.js, precession.js, views.js, chart.js, cards.js, index.js
  sims/magnetosphere/ physics.js (ram pressure, magnetopause standoff, Shue boundary, dipole lines and their deformation,
                     streamlines, Kp-style index, aurora oval, and the world on the geological clock – pure JS),
                     shape.js, plasma.js, wind.js, lines.js, aurora.js, globe.js, guides.js, stage.js, camera.js,
                     escape.js, readouts.js, index.js
  sims/galactic-zone/ model.js (zone edges, the Sun's orbit, metallicity gradient, spiral arms, neighbourhood
                     scalings – pure JS), bake.js + volume.js (light and dust as a volume), starfield.js,
                     surroundings.js (neighbour galaxies), homesky.js (the measured sky from the Sun's place),
                     overlays.js, camera.js, cards.js, index.js
  sims/earth/        Living Earth (work in progress, see below): clock.js (simTime, rate, derived mode,
                     local time – pure JS), ephemeris.js (Sun & Moon topocentric and in ECEF, rise/set, phase;
                     wraps astronomy-engine – pure JS), geodesy.js (WGS84 ↔ ECEF, ENU, UTM 32N, ETRF2020 ↔
                     ITRF2020, geoid grids – pure JS), places.js, sources.js (data sources with licence and
                     attribution), data/ (gebco.js – sea floor from GEBCO, geoid.js – EGM2008, globalLayers.js –
                     Blue Marble months, snow, sea ice, night lights from NASA, gfs.js + gfsWorker.js + grib2.js
                     – GFS weather, satellite.js – Meteosat cloud mask and tops, weatherCodes.js – encodings,
                     fusion, read-back), render/ (viewport.js – WebGPURenderer + loop, globe.js – streamed land+sea
                     terrain and imagery, surface.js – the ground and water shader, atmosphere.js – TSL sky,
                     aerial perspective, fog, clouds.js + cloudNoise.js – volumetric clouds, shells and shadows,
                     precipitation.js – rain and snow around the camera, exposure.js – exposure that follows
                     the ground light, terrainNormals.js – per-texel relief normals, resample.js – seamless
                     enlargement and colour calibration of imagery tiles, sky.js – stars and Moon,
                     camera.js – geodetic poses and flights, walk.js – first-person walking, buildings.js –
                     LoD2 tiles and generated buildings, trees.js – instanced trees), data/osmBuildings.js
                     (footprints → roofs), data/trees.js + treeWorker.js (tree tops in canopy heights), data/tides.js +
                     tideConstants.js (harmonic tides), data/water.js (Fanø water level from DMI), regions.js
                     (hero boxes, depth limits, NRW orthophoto coverage), index.js
public/earth/        small derived data for the Living Earth: EGM2008 geoid 0.5°, GEBCO_2026 sea floor 16′,
                     national hero geoids, Fanø's OSM building footprints (ODbL)
tools/earth-pipeline/ scripts that build them (build-geoid.mjs, build-gebco-base.mjs, build-hero-geoids.mjs,
                     build-osm-buildings.mjs, fit-tides.mjs, weather-testdays.mjs)
                     and verify_hero_heights.py (hero terrain vs NRW DGM1) – not shipped
public/textures/     maps of planets, Moon and sky, the star catalogue – sources under *Licence*
public/previews/     pictures of the simulations for the overview
tools/texture-pipeline/, tools/sky-pipeline/ scripts that build the maps and the star catalogue from their sources – not shipped
scripts/
  check-i18n.mjs     key-parity check for locale files
  check-prefs.mjs    validates the remembered view toggles (npm run check:prefs)
  check-axial-tilt-physics.mjs validates the axial-tilt physics against textbook values (npm run check:axial)
  check-axial-tilt-climate.mjs validates the axial-tilt climate module (npm run check:axial)
  check-orbits.mjs   validates kepler.js against equinoxes, oppositions, transits (npm run check:orbits)
  check-habitable-zone.mjs validates physics.js against reference values (npm run check:hz)
  check-moon-tides.mjs validates the moon-tides physics (npm run check:tides)
  check-magnetosphere.mjs validates the magnetosphere physics (npm run check:mag)
  check-galactic-zone.mjs validates the galactic-zone model (npm run check:galaxy)
  check-sky.mjs      validates the star catalogue and the orientation of the sky (npm run check:sky)
  check-earth-geodesy.mjs validates the Living Earth geodesy against PROJ (npm run check:earth)
  check-earth-ephemeris.mjs validates the Living Earth ephemeris against JPL Horizons (npm run check:earth)
  check-earth-clock.mjs validates the Living Earth simulation clock (npm run check:earth)
  check-earth-grib.mjs validates the GRIB2 decoder against ecCodes on GFS fixtures (npm run check:earth)
  check-earth-layers.mjs checks the sea-floor merge and the date-driven global layers (npm run check:earth)
  check-earth-hero.mjs checks the hero regions, depth limits and national height grids (npm run check:earth)
  check-earth-buildings.mjs checks the OSM footprints and the generated walls and roofs (npm run check:earth)
  check-earth-trees.mjs checks the single-tree detection on a synthetic canopy (npm run check:earth)
  check-earth-tides.mjs checks the tide model against DMI's predictions and the water-level plumbing (npm run check:earth)
  check-earth-weather.mjs checks the weather encodings, satellite read-back and fusion, and scores clouds, rain and wind against stations, radar and satellite on test days (npm run check:earth)
  fixtures/          GFS messages (check-earth-grib.mjs), DMI's high/low waters of Nov 2026 (check-earth-tides.mjs),
                     the weather test days (check-earth-weather.mjs)
```

## App header

A narrow bar floats over the top of the canvas. On the overview it holds the brand, the EN/DE language pill
and the lab flask that lists the work-in-progress simulations. On a simulation page it names the
simulation; a tap on the name opens the switcher, a dialog with all simulations, and the house leads back
to the overview. The buttons are stroked line icons from `ICONS` in `lib/ui.js` (`createIcon('home')`),
drawn on a 24 grid. The circle arrow is every reset in the UI, the panel header's and the small ones beside
the sliders alike (`createResetButton()`). Every icon carries its name as `aria-label` and `title`,
translated like every other string.

## Panel layout

Every simulation's control panel follows the same order, so a visitor who learns one
finds their way around the next:

1. **The headline controls**, visible as soon as the panel opens – the slider, switch
   or preset row the simulation is actually about (habitable-zone keeps three: the
   planet's distance, the star's temperature and its radius). **Every slider carries an
   action inline on its right**, as a small icon-sized button (`createControlRow()` plus
   `compact: true`): a slider that runs a clock gets play/pause, every other slider gets
   the circle arrow that puts it back to its default (`createResetButton()`, labelled
   "Reset to default" unless the simulation can say something better – "back to
   27,000 ly", "back to the main sequence", "back to today"). A slider may carry a second
   action beside it where one earns its place ("remove the Moon", "today"). A full-width
   action gets `slim: true` so it stays one line tall, and a preset row that has to hold
   four labels up top uses `lp-presets--tight` (tiny type, small swatch, four-up even on
   a phone).
2. **One collapsible section** with every remaining control – secondary sliders,
   preset rows, the camera presets on one line and the display toggles – folded away by
   default on small screens (`createCollapsibleSection()`). The overall reset is not in
   here: it lives in the panel header (below).
3. **The readouts**: the status box, then its follow-up stats – one `lp-facts` listing,
   not a stack of boxes. A control whose readout is only readable beside it (moon-tides'
   tide gauge) travels with that readout as one block instead of moving up into the fold.
4. **The legend**, then the essay card, and last the physics / model card, which opens
   with the schematic caveats that qualify the numbers above it. Live warnings – the
   magnetic field is off, the Moon is gone, the date is out of range – stay next to the
   control or readout they describe.

### The buttons in the panel header

Reset, camera, ruler, Cinema view and the chevron stay in reach when the panel is folded. They share the
`.lp-panel__action` style and are wired up by options of `createPanel()`:

```js
const CAMERA_VIEWS = Object.freeze([
  { id: 'overview', labelKey: `${KEYS}.controls.cameraOverview` },
  { id: 'sun', labelKey: `${KEYS}.controls.cameraSun` },
]);
const panel = createPanel({
  onToggle: () => viewShift.sync(),
  onReset: reset,                                        // may return a function: it is offered as "Undo"
  camera: { views: CAMERA_VIEWS, onSelect: (id) => setCamera(id) },
  scale: { active: state.trueScale, onChange: setTrueScale },
});
panel.setCameraView(cameraMode, { announce });           // whenever the simulation changes its own camera
panel.setStatus({ value: '5 °C', note: 'Habitable' });   // the live result, shown in the header of the sheet
disposers.push(addCinema(sim, panel, viewShift, guides));
```

- **Reset** puts *everything* back: the parameters and the remembered display settings alike.
- **Camera** steps to the next view of the list and names it for a moment on the canvas. The same list builds
  the preset row inside the panel. Views that are not a step of the cycle keep their own button: axial-tilt's
  "pinned place" only exists while a place is pinned.
- **Ruler** switches between the readable drawing and true scale. `createTrueScale()` in `lib/scale.js` glides
  between the two with logarithmic steps and writes a caption at the lower edge of the canvas that says what is
  enlarged, by how much, and what is real. The choice is remembered like every display toggle. A body too small
  to be seen at its true size gets a marker ring from `lib/labels.js`.
- **Cinema view** hides panel, header, labels and guide lines and asks for full screen. The simulation goes on;
  the two buttons left in the corner fade after three seconds.

### The panel on phones, tablets and desktops

`lib/device.js` decides between three shapes:

| Screen | Shape |
|---|---|
| portrait phone (≤ 720 px) | a bottom sheet with four stops: header only, resting height with the headline control, half, full |
| landscape phone (≤ 500 px high) | a sheet on the right that folds into a rail of buttons |
| tablet, desktop | a card over the top-right corner, folded away with its chevron |

The sheet follows the finger on its header and on its content, can be flicked, and a tap on the header steps
it. A vertical swipe that starts on a slider scrolls and leaves the value alone (`guardRange()`). Its height is
kept from one simulation to the next; it never opens at full height, because that hides the picture.
`panel.setHeadline(control)` picks the control that stays visible at the resting height.

The picture always moves out from under the controls: `createPanelShift()` slides it into the free part of the
canvas and shrinks it where it has to. It is a change of the projection, not a camera move – camera, target and
picking stay where they are. `span` tells how much of the canvas height a composition needs.

```js
const viewShift = createPanelShift({ sim, viewport, span: 0.62 });
container.append(panel.el);
viewShift.attach(panel);                                 // measures from here on
disposers.push(viewShift.dispose);
```

## Simulations

| id | Module | Content |
|----|--------|---------|
| `axial-tilt` | Axial tilt, seasons & day length | Earth with an adjustable tilt (0–90°) and day (6–300 h) on its orbit. An energy-balance model per latitude drives the picture itself: snow, sea ice, withered and baked land. Day and night temperatures beside the globe, a pinned place with its own live value, livable region, heat map and temperature bands, season stops and calendar. |
| `solar-orbit` | Earth's orbit & the habitable zone | The Sun, the eight planets, our Moon and Jupiter's four big moons where they really are on any date from 1800 to 2050, with measured maps, real poles and rotation. Fly to any body; Jupiter's moons cast shadows and are eclipsed. Habitable zone (0.95–1.68 AU) and a hypothetical orbit with e = 0.3 for comparison. |
| `moon-tides` | The Moon & the tides | (A) The tide of Moon and Sun as a bulge of Earth's ocean, spring and neap, Moon distance 0.5–2× with the 1/r³ law, tide-gauge chart; (B) Earth's axis with the Moon that steadies it, and a clearly flagged schematic wobble (0–60°) after "Remove Moon". Table of moon sizes. |
| `magnetosphere` | Earth's magnetosphere | Solar wind of adjustable density and speed on Earth's magnetic field: Shue magnetopause, bow shock, plasma flowing around them, field lines, auroral ovals that follow a Kp-style index, a coronal mass ejection with its storm phases. "Magnetic field off", loss of the atmosphere, a scrubber over 4 billion years and a slice view that names every part. |
| `galactic-zone` | The galactic habitable zone | A barred spiral Milky Way as a volume of light and dust, seen from outside or from the Sun's place with the measured sky. Habitable ring (13,000–33,000 ly, adjustable), hostile core and metal-poor rim, and a slider that moves the Sun: supernova rate, metals and stellar density follow. |
| `habitable-zone` | The habitable zone | A star set by temperature (2600–7200 K) and radius, with granulation, spots, flares and corona; a planet anywhere between 0.1 and 5 AU that freezes, turns green, steams or melts according to the Kopparapu limits; the zone moves with the star and with its age. |

### axial-tilt notes

- Modules: `index.js` (model, labels, panel), `surface.js` (the globe), `camera.js` (poses and flights), `guides.js`
  (orbit, ray, tilt arc, calendar), `callouts.js` (the numbers beside the globe), `cards.js` (panel parts), and the pure
  `physics.js` and `climate.js`.
- Scene: Sun at the origin, ecliptic plane y = 0, Earth orbits counter-clockwise. One unit is one Earth radius.
  The rotation axis leans towards −x, so orbit angle θ = 0° is the June solstice, 90° the September equinox,
  180° the December solstice and 270° the March equinox. Declination `δ = arcsin(sin ε · cos θ)`.
- Scale: drawn, the orbit has a radius of 9 and the Sun one of 1.5; the ruler button glides both to their true values
  (23,481 and 109.2 Earth radii), Earth stays the unit. Orbit, ray and Earth-bound camera poses are kept relative to
  Earth, so nothing shakes at that distance. The first switch from the Earth view flies to the sunrise view, where the
  Sun shrinks to its real 0.53°. Zoom limits follow view and scale and are lifted during a flight.
- The orbit is treated as circular; the day-of-year slider maps to θ piecewise-linearly between the real
  equinox/solstice dates (20 Mar, 21 Jun, 22 Sep, 21 Dec) so the season stops land on the right calendar dates.
- Day length uses the geometric horizon: `cos H₀ = −tan φ · tan δ`, day = (H₀/180°) · P. The "polar circle"
  quick button follows the tilt (90° − ε) so it always shows a full polar day/night at the solstices.
- Daily mean insolation `Q̄ = (S₀/π)(H₀ sin φ sin δ + cos φ cos δ sin H₀)` with S₀ = 1361 W/m² drives the
  heat map (computed per fragment) and the readout.
- Temperatures are a deliberately simple energy-balance estimate (North 1975 constants A = 203.3 W/m²,
  B = 2.09, C = 3.8 W/m²/K; albedo 0.31 → 0.62 where the annual mean would drop below 0 °C; seasonal excursion
  damped to 60 %). The day–night swing scales with √(P/24 h) and vanishes during polar day/night.
- The globe is the shared Earth of `lib/earth.js` (scattering atmosphere, terminator, clouds, glint, city lights by
  Solar System Scope, CC BY 4.0) with the climate applied to its ground before it is lit. The air is stretched 1.6-fold
  in the drawing and has its real height at true scale; its own ground lies 0.8 px under the globe's, or the
  partly covered pixels of the outline dot the night limb. The sky is the real one, oriented so that the axis points at
  Polaris at 23.4°.
- The temperature bands take the seasonal mean of 128 latitude rows at the current declination, as a place on a
  −40 … +60 °C ramp that matches the legend; annual-mean insolation per row is cached per tilt. Heat map and bands
  are painted on a grey, cloudless globe with contours every tenth of the ramp. They exclude each other (same ramp,
  different meaning) and are off by default – the surface itself tells the climate story.
- The surface conditions come from a 1 × 128 `DataTexture`: R = the row's seasonal mean encoded on −60 … +100 °C,
  G = permanent ice (the model's own albedo ramp, `iceCoverFraction()`: annual mean 0 → −5 °C), B = year-round
  livability (`lightsFactor()`, fading out 8 K past a LIVABLE limit), A = the annual mean (same encoding). The CPU
  eases every row towards the model with a 0.45 s time constant (snapped under reduced motion, when paused and at
  start-up), so a tilt drag flows instead of popping. The shader reads it at a latitude jittered by baked noise, adds
  local weather and the height of the ground (4 K/km above 500 m), and applies the ramps of `C.SURFACE`:
  - dormant vegetation 8 → −4 °C, snow on land 2 → −8 °C, sea ice −2 → −12 °C (seawater freezes at −1.8 °C, the
    seasonal mean is already ocean-damped; in polar night the pack closes at −5 °C already);
  - parched land 30 → 45 °C (complete at the livable limit), baked land 45 → 75 °C (red earth, playas, salt in the low
    ground), seas falling dry 45 → 80 °C (shelves first, deep basins only half – schematic; only high-tilt polar
    summers get there), with a cloud deck over the hot seas and dust over the baked land;
  - the ice the map itself paints melts away where the *annual* mean sits at 2 → 10 °C and leaves rock and tundra.
    Coasts and depths under it come from `2k_earth_heights.webp`. Today's Earth keeps its caps (annual means ≤ 3 °C
    there); 45° of tilt clears them.
  - perennial green needs year-round livability: where a latitude fails it, bare soil is left in every season, with an
    ephemeral flush of annuals while the seasonal mean sits between 5 and 40 °C.

  The "Surface conditions" toggle (default on) blends it all in; off, Earth is the plain map.
- `climate.js` derives the headline numbers: seasonal extremes are the solstice means; a latitude band counts
  as livable when its winter mean stays above −25 °C and its summer mean between 0 and 45 °C; the habitable
  fraction is the area-weighted share of livable bands. The model peaks near Earth's tilt (~100 % livable at
  20–35°), drops to ~87 % at 0° (permanently frozen poles) and ~45 % at 90° (Uranus-like extremes; the equator
  even ices over because its annual insolation minimises while ice albedo kicks in). Verdict tiers are
  pedagogical labels over fixed tilt ranges (≤10° / ≤35° / ≤55° / >55°); all displayed numbers come from the model.
  The readout also shows the summer/winter means and the livable verdict for the selected latitude.
- Text on sunlit cloud cannot be read, so the temperatures stand beside the globe (`callouts.js`): a mast upright on
  the place, just long enough to end outside the disc, carries the number. Where the place faces the camera the number
  floats over it on a dark plate; far behind the limb it is hidden. There are three: the day value of the selected
  latitude at its local noon, its night value at local midnight (both from the same `temperatureEstimate()` as the
  "day / night" row) and, on the ray of the Sun, the local-noon value of the declination latitude, where the Sun
  stands in the zenith. When noon and zenith nearly coincide (around the equinoxes at the equator) the zenith speaks
  for both. Two toggles ("Temperatures on Earth", "Temperature where the sun ray lands") switch them, "Labels" all.
- A pinned place takes the pair's place with a single live label on the pin: one place has one temperature,
  the one it has at this hour, so the pair would only repeat what the hour already decides. The value is
  `temperatureAtHour()` – the day–night swing as a cosine over the rotation, so it walks from the place's
  night value up to its day value and back as Earth turns, landing exactly on the readout's two figures at
  local midnight and local noon (no thermal lag is modelled: the warmest hour is noon, not mid-afternoon).
  The hour itself is the angle between the pin's meridian, i.e. its direction turned by the visual spin, and
  the Sun's; over a pole, where a meridian means nothing, the swing is zero anyway. The label carries the
  temperature alone and goes back to the day/night pair on unpin.
- The livable-region view passes `livableBands()` (contiguous livable latitude ranges, edges refined by bisection so
  they move smoothly with the tilt slider) to the shader, which darkens every latitude outside them and draws their
  edges as green circles. The displayed fraction is the exact band area `Δsin φ / 2`, which the check script keeps
  within 3 % of the sampled area-weighted fraction. All circles on the globe are drawn by the surface shader, so they
  lie exactly on it and keep their width in CSS pixels. Off by default, like the two colour overlays.
- Panel: the tilt and the date up front (on a phone the resting sheet shows the tilt with a second play/pause button,
  as the date runs on behind it), everything else folded away – rotation period, the what-if presets, the
  year & orbit group and, under "Readout for one latitude", the latitude slider with its four presets, which
  pick the latitude every per-latitude figure describes. The readouts are one verdict box plus one table: the
  box carries the year-round livable surface fraction with its verdict tier and, under a hairline, what the
  chosen latitude makes of that tilt (climate zone with its hint, livable year-round); the table lists every
  figure in reading order – the year for the planet as a whole (season, subsolar latitude, tropics, polar
  circles), then the chosen latitude (pinned place, day length, midnight sun, polar night, insolation,
  temperature, day/night, seasonal means). Two rows carry more than a number: the pinned place its release
  button, the day length its polar-day / polar-night pill.
- Camera modes: "Earth" follows Earth in its co-rotating frame, so the Sun keeps its place on screen while the tilt
  geometry changes through the year – the planet-centric view in which the Sun appears to circle Earth once a year.
  "Sunrise" does the same from behind Earth, with the Sun over its limb; "overview" and "top" look at the whole
  orbit, with the months and season stops around it. Flights run on the logarithm of the distance, which also works
  across the 23,000 Earth radii of true scale. Dragging Earth along the orbit belongs to the two orbit views only: in
  the close-ups the same gesture turns the camera, and there only the click – pin a place – is Earth's. The cursor and
  the hint line follow the camera mode.
- Clicking or tapping Earth raycasts the surface and pins that place: a marker in the
  spinning group, the latitude slider and every per-latitude figure jump to it, and the camera mode
  "pinned place" holds the camera above the point every frame (zoom preserved, orbit rotation disabled, no orbit
  drag – the date is scrubbed from the slider or an orbit-wide view, never by dragging the place away). The latitude slider and presets slide the pin along its meridian; a click on
  the sky, the Unpin button or Reset release it and return to the previous camera mode.
- Earth's visual spin (one turn in ≈ 6.7 s at 24 h, scaled by 24 h/P, capped at 30°/s while the camera rides on
  a pin) is decoupled from the annual animation.
- The former `seasons` simulation was merged into this one; `#/sim/seasons` redirects to `#/sim/axial-tilt`.

### solar-orbit notes

- Modules: `index.js` (sizes, camera, labels, panel), `planets.js` (data), `globes.js` (the lit bodies, Saturn's rings),
  `moons.js` (Jupiter's moons), `orbits.js` (trails, habitable zone), `belts.js`, `poses.js` and `flight.js` (camera),
  `controls.js` (date, picker, card), and the pure `kepler.js` and `orientation.js`.
- Positions use the JPL "Keplerian Elements for Approximate Positions of the Major Planets" (Table 1, 1800–2050). Earth
  uses the Earth–Moon barycenter row. Scene: 1 AU = 1000 units, ecliptic (x, y, z) → scene (x, z, −y). Poles, prime
  meridians and rotation are the real ones, so seasons and the opening of Saturn's rings fit the date.
- Scale: distances are always true. Sizes are enlarged by a power law that keeps their order (Sun 31×, Jupiter 160×,
  Earth 940×) until the ruler button shows them 1×; bodies below a few pixels then get marker rings. The Moon keeps its
  real direction and its size relative to Earth, but is drawn seven Earth radii away until then.
- Jupiter's four big moons stand at their real places (Lieske's theory in `astronomy-engine`), at true distances and sizes
  relative to Jupiter, with their shadows on its clouds and their eclipses. Zoom out from Jupiter to see them. Its view
  turns to the side on which a shadow falls, if there is one at that date. Maps are fetched on the first visit.
- Every view is composed for the date: `poses.js` tries a number of directions and takes the one with the most to see.
  A place under the panel, the card or the header counts as not seen. Flights follow van Wijk and Nuij's zoom-and-pan
  path; a hand on the picture turns and zooms at once, also during a flight.
- The habitable zone (0.95–1.68 AU, conservative limits) is drawn as a glow without hard edges. Asteroids, Trojans and the
  Kuiper belt are drawn at random from the measured distributions, not from a catalogue; each moves on its own orbit.
- Planet maps: NASA, ESA, STScI and [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0) – credited
  in the home footer and inside the simulation. Of the rings of Uranus only the brightest (ε, 51,149 km) is drawn, as a line.

### habitable-zone notes

- Modules: `index.js` (state, drag gestures, labels, panel), `planet.js` (the globe and its climates), `patterns.js` (ice, floe and
  lava patterns, drawn once into a cube map), `zone.js` (band, orbit and grid in the orbital plane), `camera.js` (poses and
  flights), `cards.js` (panel parts and the distance scale shown while dragging) and the pure `physics.js`.
- Zone edges (conservative limits, Kopparapu et al. 2014, Table 1, 1 M⊕): `d = √(L / S_eff) AU` with the
  flux limit itself a quartic in the star's temperature, `S_eff = S_☉ + a·T* + b·T*² + c·T*³ + d·T*⁴`,
  `T* = T_eff − 5780 K` — runaway greenhouse (inner) and maximum greenhouse (outer), 1.107 and 0.356 S☉ for
  the Sun, i.e. **0.95–1.68 AU**. The fit is valid for 2600–7200 K, which is also the range of the temperature
  slider. Because a planet absorbs a red star's light more readily, both limits fall for cooler stars: an M
  dwarf's zone sits 10–20 % farther out than a plain √L scaling of the solar values gives.
- Equilibrium temperature `T_eq = 278 K · L^¼ / √d`, for albedo 0 and no greenhouse effect — a radiative
  balance, not a surface temperature (Earth's albedo of 0.3 puts its equilibrium temperature at 255 K, and
  its greenhouse effect lifts the surface to 288 K). The surface state is derived from T_eq thresholds that
  coincide with the zone edges (215 K and 285 K around the Sun, 10–20 K lower around an M dwarf), so state
  and zone always agree whatever the star.
- Stellar evolution uses Gough (1981): `L(t) = L☉ / (1 + 0.4 (1 − t/4.57 Gyr))` – Earth reaches the inner
  edge at ≈ 5.7 Gyr (≈ 1 Gyr from now).
- The star is described by the two quantities the visitor sets, its effective temperature and its
  radius; its luminosity follows from the Stefan–Boltzmann law, `L/L☉ = (R/R☉)² (T_eff/T☉)⁴`, exactly
  rather than by a fit. That is what lets it leave the main sequence: at one temperature a larger star
  is a brighter one, and the radius relative to the main-sequence radius of the same temperature gives
  the luminosity class shown in the readouts (< 0.7 below the main sequence, ≤ 1.4 dwarf V, ≤ 4 subgiant
  IV, above that giant III — a schematic reading of an ordering that is really taken from a spectrum).
  The main-sequence relations `T_eff ≈ 5778 K · L^0.13`, `M ≈ L^(1/3.5)`, `R = √L (5778/T_eff)²` remain
  the reference for the presets, for that class and for the mass.
- **Mass is an assumption off the main sequence**, and the readout marks it as one: temperature and radius do not
  determine it (a star swells at constant mass). A dwarf gets the mass of its temperature, a giant at least one solar
  mass, as lighter stars have not had the time to swell up yet; in between, for the subgiants, the assumption changes over
  smoothly (`assumedMass()`). It enters only Kepler's third law.
- The radius runs from half the main-sequence radius (nothing real sits between the main sequence and the
  white dwarfs) up to whatever keeps `L ≤ 10 L☉` — beyond that the zone would lie outside the farthest orbit
  the planet can be dragged to. The ceiling depends on the temperature, so the slider's own bounds move with
  it: a red star reaches ≈ 10 R☉ (a giant), a 7200 K one only ≈ 2 R☉.
- **Scale.** Distances are always to scale (1 AU = 10 units). The bodies are their true radii (`1 R☉ = 0.00465 AU`,
  `1 R⊕ = 4.26·10⁻⁵ AU`) times a factor that the caption on the canvas states: 375× for the planet, 11× for the star, or
  whatever the "Star size" slider says (1–60×), but never more than 0.6 of the planet's orbit. The ruler button glides both to 1×;
  every pose is worked out from the drawn sizes, so each view stays composed on the way. Nothing here touches the physics.
  At 1× in the "Star & planet" view the caption says how many star radii the planet stands *behind* the star, because the
  telescope makes it seem to hang right beside the limb.
- **The temperature is always named.** Where it stands without its label – beside the planet, in the header of a closed
  sheet – it carries "without greenhouse effect", or 5 °C would pass for the weather on Earth.
- The views (`camera.js`, remembered as `cameraMode`):
  - **Star & planet** (`pair`): a telescope three orbit radii behind the star looks past it at the planet, so
    both show their bright side. Any place near the planet would lose the star or face the night, as the two are drawn sixty
    planet radii apart. The planet keeps its size in the picture until the star is about four times larger; from there on the
    two share the difference, up to a wall of light with a dot beside it at true scale. Landscape puts the star on the left,
    portrait above. Only the part of the orbit around the planet is drawn, as the rest would cross the star.
  - **Planet** (`follow`, the opening view – the planet is what the simulation is about): the same telescope, turned to the
    planet. Its whole day side is large in the picture and the edge of the star glows on the left (portrait: above). The planet gives way
    a little beside a star that is drawn much larger, as at true scale. A camera close to the planet cannot do this: with the star in
    its picture it would face the night, as the view below does.
  - **Night side** (`night`): city lights, a crescent of day, and the star beside it (portrait: above). The camera's place is
    found by a few Newton steps, so that both bodies land where the composition wants them with the horizon level.
  - **Zone** (`fit`) keeps star, orbit and zone framed. It re-frames when a gesture *ends*, never while one runs, so the view
    cannot pump under a finger; a 6 % tolerance (30 % while evolution plays) suppresses pointless flights.
  - **Star**: the planet is left out while it passes on the far side of its orbit, where it would be a burnt-out dot beside
    the disc. It comes and goes outside the picture; orbits smaller than the camera's distance keep it. And **Overview** (out to 5 AU, afterwards the camera is the visitor's: `free`).
  - In the first three the camera rides along with the planet. Once the visitor has taken hold of it, it keeps their angle
    and distance, and zooming in brings the planet to the middle of the picture.
- The zone is off by default. The Zone and Overview views switch it on, and the grid in the overview, only for as long as they
  are open; this is not stored as the visitor's preference. In Cinema view the band and the orbit through it stay, as they
  are the picture there; the grid goes, and so does the orbit line wherever the zone is off.
- Flights follow van Wijk and Nuij: out until both places are in the picture, across, and in again, which is the only way
  from a planet to its star when one is ten thousand times smaller than the distance.
- **Dragging the planet.** Seen from above it stays under the pointer. In the riding views only the way from the star
  outwards counts, on a logarithmic scale: 0.1–5 AU always take 1.4 canvas heights, a little slower near an edge of
  the zone so the edge can be found by hand (with a short vibration on phones). A second finger cancels the drag and becomes a pinch.
  In the two close-ups (Planet, Night side) a planet wider than a quarter of the free picture's shorter side is where a
  finger lands to turn the view, so there the drag turns it; zoomed out, the planet can be moved again. The hint line
  follows the view (`hints.*`); phones show the one for the opening view once, as a message.
- **Dragging the star** up and down moves the whole star along the main sequence: up towards hotter, larger and
  brighter. It keeps its ratio to the main-sequence radius, so a giant stays a giant while its type changes. Dragging leaves
  evolution mode. A tap on a body flies to it. Bodies can be grabbed within at least 26 px on touch screens, 16 px with a mouse.
- **The climates are one world, not five pictures.** `physics.stateMix()` says how far the planet is past an edge, `climateFor()`
  in `planet.js` turns that into an ice line, a sea level, clouds, a cloud deck and a melt; all of it is drawn over the real Earth and
  the real relief of its continents and sea floor (NOAA ETOPO 2022), and it eases there with a time constant of 0.32 s.
  - *Cold:* inside the zone the caps grow to about 30° at its outer edge. There the ice reflects so much light that nothing holds it any
    more, and within some ten kelvin (around the Sun 1.68 → 1.85 AU) it closes over the equator. The sea freezes floe by floe, old ice cracks.
  - *Hot:* vapour and clouds thicken right behind the edge and the green goes, then the sea falls down the slopes of the real
    sea floor and leaves salt (0.95 → 0.75 AU around the Sun). The heights come from `2k_earth_heights.webp`: a third colour
    channel of the relief map comes out of the JPEG in blocks, and a falling sea draws a shoreline around each of them. A
    Venus-like deck closes at about Venus's own distance and stays shut until the ground below it glows.
  - *Lava:* follows the temperature, not the distance from the zone. Without air the ground under the star reaches √2 · T_eq;
    rock glows visibly from about 800 K and basalt is molten at about 1250 K (around the Sun 0.24 and 0.10 AU). Magma fills
    the ocean basins, the continents stay as dark crust; hottest under the star, cooler through the night.
  - City lights go out within 8 K of either edge.
- Light: ground, clouds and air come from `lib/earth.js`; the light takes on part of the star's colour, and the exposure follows the
  insolation only slightly. A planet seen full-face is drawn with thinner air and a little more light, as through a haze filter.
- The orbital plane is one quad shaded per pixel relative to the planet, so edges are exact at any zoom and nothing shakes at true scale.
- One "overall speed" slider (0–5×) scales scene time: the spin (one turn in 40 s), the orbit (1 year in 60 s, at most 0.11 rad/s
  while the camera rides along), evolution (0.4 Gyr/s) and everything that moves on star and planet. At 0× the scene freezes; camera
  flights and the change of climate run on real time, and once nothing moves any more the frame loop rests until something does.

### moon-tides notes

- Modules: `index.js` (state, clocks, panel, dragging), `stage.js` (everything in the picture and its labels), `globe.js`
  (Earth, sea level, tide staff), `water.js` (the ocean), `precession.js` (axis, cone, trace, pole stars), `views.js` and
  `rig.js` (camera poses and flights), `cards.js` and `chart.js` (panel parts), and the pure `physics.js`.
- Tidal acceleration `a = 2GMR/r³`; equilibrium bulge height `h₀ = a·R/(2g) = (M/M_E)(R/r)³·R` (Moon today ≈ 0.36 m,
  Sun ≈ 0.16 m, ratio 0.46 – computed from the masses and distances, not hard-coded). The surface is
  `h₀ₘ·P₂(n̂·m̂) + h₀ₛ·P₂(n̂·ŝ)` with `P₂(c) = (3c² − 1)/2`.
- The ocean is a transparent ellipsoid around a rigid globe: the unit sphere stretched by one symmetric matrix. Its mean
  level is lifted by half the bulge, so the water never sinks into the ground. The shader works out the length of the
  line of sight through the water and how much of it is sunlit. The water is drawn thinner over land, although the model
  knows no coasts, and the clouds are drawn on its surface instead of on the globe. The slider exaggerates the height 10⁵ to 10⁷ times
  (2·10⁶ to begin with): the real 0.36 m are 5.6·10⁻⁸ Earth radii. What is drawn is capped at 0.4 Earth radii for the sum
  of the bulges, and the slider and the caption then name the factor in use. Readouts and labels always show real metres.
- Frame: Sun direction fixed at +x, Moon and Sun in the equatorial plane. Earth spins once per 24 h solar day; the Moon
  moves once per synodic month (Kepler III for other distances: `P_sid = 27.32 d·k^{3/2}`, `1/P_syn = 1/P_sid − 1/yr`),
  so the tide gauge on the equator sees two highs per lunar day (24 h 50 min today). Spring/neap range along the equator:
  `1.5·√(h₀ₘ² + h₀ₛ² + 2h₀ₘh₀ₛ cos 2ε)`.
- Scale: one unit is one Earth radius, and the sizes of Earth and Moon are always true. The Moon stands 6 radii away
  until the ruler button moves it to its real 60.3 and flattens the tide to its real height. A dashed ruler then
  measures the gap in Earth diameters.
- The camera follows the pose of its view while the Moon travels, and belongs to the visitor as soon as they turn,
  zoom or drag the Moon. After a drag it only steps back if Earth or Moon would be lost from the picture. Dragging changes
  the Moon's distance and its phase (from low angles the distance only); a tap on Earth places the gauge.
- Axis view: ecliptic pole = +y. With the Moon the tilt follows `23.3° + 1.2°·sin(2πt/41 kyr)` and the axis precesses once
  per 25,772 yr past the real pole stars. "Remove Moon" hands over (30 kyr smoothstep) to a **schematic** sum of
  incommensurate sinusoids that wanders between 0° and 60° with a 60 kyr time scale, precession slowed 3×; the UI flags it
  as simplified. Real chaos (Laskar et al. 1993) unfolds over millions of years.
- Removing the Moon also takes away the lunar tide in the tides view; the solar one stays if it is switched on.

### magnetosphere notes

- Modules: `physics.js` holds every number, `index.js` the state, the clocks and the controls, `readouts.js` the texts of
  the panel, `camera.js` the views and flights. `stage.js` eases the picture towards the model and owns the parts:
  `shape.js` (boundaries, streamlines and noise as GLSL shared by all shaders), `plasma.js`, `lines.js`, `wind.js`,
  `aurora.js`, `globe.js`, `guides.js` (hairlines, orbits, Moon, Sun) and `escape.js` (history of the ion tail).
- Frame: +x points at the Sun (the wind flows towards −x), +y is the dipole axis, +z is dusk. One scene unit is one
  Earth radius; Earth has radius 1 in both scales. The dipole is drawn along +y and the globe is turned so that its real
  magnetic pole lies there; the daily wobble of that axis is left out. There is no interplanetary magnetic field, no
  reconnection and no ring current, and the physics card says so.
- Views: side, polar, tail and atmosphere, all around the origin, so dragging turns the planet instead of swinging it out
  of frame. Portrait screens have poses of their own, seen more from the tail, so that the nose of the bow shock stays in
  the picture. The tail view looks along the plasma sheet from just above it. Switching off the field or removing the air from the untouched overview flies to the atmosphere, restoring
  both flies back; choosing a view, orbiting or zooming takes control of the framing until reset. Reduced motion
  switches views at once.
- Scale: the readable drawing enlarges the atmosphere 1.6×, the Sun's disc 3× and cuts the tail at 60 R⊕. True to scale
  draws the tail to 220 R⊕ and adds the Moon at 60.3 R⊕ (a day before full, inside the tail), the orbits of the ISS and
  GPS and a ruler; the side and tail views step back for the Moon's orbit. The Sun stands at infinity in both.
- Dynamic pressure `P = ρv² = n·m_p·v²` (5 cm⁻³ / 400 km/s → 1.34 nPa). Two standoff distances are computed:
  the pressure-balance result `r₀ = [2B₀²/(μ₀·k·P)]^(1/6)` with k = 0.88 (10.5 R⊕ for the quiet wind, quoted in
  the physics card) and the empirical Shue et al. (1997) `r₀ = 11.4·P^(−1/6.6)`, `α = 0.58·(1 + 0.01·P)`, which
  drives the scene (10.9 R⊕ quiet, 4.3 R⊕ at 100 cm⁻³ / 2000 km/s). Bow shock at 1.3·r₀. Both sliders reach
  zero and there is no pressure floor: the nose can come no closer than 3 R⊕, but outwards it recedes without
  bound (≈ 32 R⊕ for 1 cm⁻³ at 25 km/s) and at P = 0 the standoff is Infinity – no boundary, no bow shock, no
  Kp, no aurora, no transit time, and the readouts say "no wind – undisturbed dipole". The drawn
  boundary fades out as the nose recedes from 18 to 45 R⊕, and a wind with zero density or speed draws nothing.
- Both boundaries are paraboloids of revolution fitted to the Shue boundary at the nose and the terminator
  (`ρ² = r₀·4^α·(r₀ − x)`, within 11 % on the dayside). Down the tail a paraboloid flares too much, so there the
  magnetopause levels off near 30 R⊕. Every shader reads the same few uniforms, so a changing wind rebuilds no geometry
  and the picture moves as one piece.
- The hairlines along the boundaries are outlines as the current eye sees them, not sections (`guides.js`). For a surface
  `ρ² = f(x)` and an eye `e` the edge lies `h = (f(x) − ½f′(x)(x − eₓ)) / |e⊥|` off the axis towards the viewer and
  `±√(ρ² − h²)` to the sides; for the paraboloids that is `h = c(2n − eₓ − x) / (2|e⊥|)`. The outline of the shock is held
  at the edge of the drawn slab of shocked wind. From inside a boundary there is no outline and the line fades out.
  `contourPoint()` is the same curve in JavaScript, for the labels.
- Field lines start as ideal dipole curves `r = L·cos²λ` and are bent by `deformPoint()` (the shader rounds its
  clamps): the radius is mapped through `r ↦ r_b·u/(1+u³)^(1/3)` with `u = r/r_b(θ)`, which is the identity near Earth
  and saturates below the boundary, so no line can cross the magnetopause (on the day side the shader takes `r_b` from the
  drawn paraboloid, which lies up to 11 % inside the Shue curve); on the night side x is scaled up and y
  pressed towards the current sheet (lobes) in proportion to `(r − 0.2·r₀)/r₀`, so the whole deformation is
  self-similar in the standoff: a weak wind leaves a large, nearly dipolar magnetosphere, and no wind (r₀ = ∞) is the
  identity. Both effects are also faded out below r = 2 R⊕ so the footpoints stay planted on the surface. Rising
  pressure moves the noon apex of the L = 10 shell from 8.3 to 4.2 R⊕ and the tail from ≈ −19 to ≈ −40 R⊕. Open lines
  start in the polar caps and run through the two lobes down the tail. Where the lines meet at the poles each one
  gives up light according to the room it has on the screen, otherwise they melt into a glaring knot.
- The plasma is one ray march (`plasma.js`) into a buffer of at most 720 px, split into light before and behind Earth:
  magnetosheath, plasma sheet, plasmasphere, radiation belts, cusps, the CME cloud and the ion tail of the unshielded
  planet. The sheath shines the way soft X-ray imagers see it, density × hydrogen of the geocorona, so its nose is
  bright and its flanks fade. Only a slab around the section that faces the viewer is drawn, or the near side would hang
  like fog before everything else; rays end at the globe, and from close by the plasma sheet fades out and is not marched
  at all. Colours and brightness are illustrative.
- The solar wind is drawn as streaks, each the path of a parcel during a short exposure. They run straight to the bow
  shock, are slowed to about a third at the nose and follow `ρ(x) = √(ρ∞² + ρ_mp(x − 0.28·r₀)²)` around it – adding the
  obstacle's cross-section can never take a parcel inside the magnetopause. The distance the wind has travelled is
  *integrated* (`travel += dt·speed`), not `time × speed`: with the latter a falling speed would make the stream run
  backwards.
- Aurora: a map of thin folded arcs around the oval, whose latitude and width come from the model, and above it a short
  march through the emitting layers: nitrogen at 97 km in storms, green oxygen from 100 to 200 km, red up to 400 km.
- "Launch CME": the cloud flies at one constant speed, that of the storm's own wind, straight through and out down the
  tail – a shock front does not slow down for the magnetosphere, the boundary is what gives way. The storm begins the
  moment its leading edge reaches the bow shock, 2.8 s after the launch (the quiet-time shock at 14.2 R⊕ stands in when
  there is no wind), and the button names the phase. The cloud keeps streaming past for the whole plateau and thins out
  during the decay. From there a
  sheath envelope (0.6 s rise, 5.5 s plateau, 8 s decay) multiplies the wind to `n·(1 + 9e) + 6e` and
  `v·(1 + 1.25e)`, with the cloud's own ≈ 900 km/s as the floor. Everything
  else – standoff, Kp, aurora radius and brightness – follows from that single effective wind, so on the quiet
  wind a CME pushes the nose to 5.9 R⊕ (inside geostationary orbit) and the index to Kp 8.6 (G5) within 0.6 s.
- Kp-style index `Kp ≈ 1.5 + 5.8·log₁₀[√(n/5)·(v/400)²]`, capped at 9, bucketed into the NOAA G-scale. The slope is set to
  known winds: quiet 5 cm⁻³ / 400 km/s → 1.5, a fast stream at 800 km/s → 5, the ≈ 1900 km/s of Halloween 2003 → 9. The
  sheath of May 2024 (54 cm⁻³, 714 km/s, Hajra et al. 2024) gives 7.4 although that storm reached 9: the formula knows
  nothing of the magnetic field in the wind, and the physics card says so. The oval's equatorward edge follows the NOAA viewline `λ ≈ 66.5° − 2.1·Kp`. Both are labelled as schematic in the UI.
- Labels come from `src/lib/labels.js`; those of the two boundaries ride on the outlines and give the live distance
  of the nose. The Sun is named only while it is in the picture.
- The panel: three switches in one row (launch a CME, field off, remove the air), the wind sliders, the clock's scrub
  and time-lapse sliders once there is a history, and the current conditions – Kp with G-scale and storm phase above
  the air that is left, plus a notice. Its text follows the air there is, not the switch: no air, new volcanic CO₂ air (frozen or thawed), or
  today's air without a field; from 1 Gyr on it adds that only the air is modelled and the brighter Sun would have ended
  the oceans. Views, layers and the carbon cycle, all
  numbers, the legend and the physics fold away below.
- The geological clock runs whenever today's steady state is left: field off or atmosphere removed. It runs at a
  chosen time lapse (10 kyr … 1 Gyr per second of scene time, default 100 Myr/s; removing the air slows it to 50
  kyr/s, since that story plays in thousands to millions of years) and can be scrubbed (0, then 1 kyr … 100 Gyr, log scale; the reading is the true elapsed time;
  scrubbing re-runs the world from today under the settings set now, held constant). Each frame `physics.stepWorld`
  integrates the budget in substeps of ≤ 20 kyr (≤ 200 per frame). Switching things back stops the clock but nothing
  comes back; the scrub slider's "back to today" – and the panel's overall reset – does.
- "Magnetic field off" hides the field lines and the aurora and lets the boundary fall onto the ionosphere at 1.1 R⊕,
  with a small shock at 1.45 R⊕ and an ion tail of the escaping air behind the planet, pale violet where it leaves and pink further
  down (the colours are illustrative). Stripping is energy-limited: `Ṃ
  = ε·½ρv³·πR²/(GM/R)` with R the 500-km exobase and ε = 0.25 %, calibrated so the quiet wind gives 1.7 kg/s – the ≈
  1–2 kg/s measured today at Venus, Earth and Mars alike (Gunell et al. 2018). That is ≈ 95 Gyr for the 5.15 × 10¹⁸ kg
  of air; the rate grows as n·v³, so 100 cm⁻³ at 2000 km/s strips 4.3 t/s. Only the steady slider wind is integrated –
  a CME sheath lasts a day, nothing on this clock – and the plume's brightness still follows the effective wind. The
  wind strips N₂/O₂ and CO₂ in proportion. The tail keeps a history of what was emitted, so it thins out from the
  planet downwards when the supply dwindles; it never feeds the mass budget.
- "Remove the atmosphere" takes every last bit of gas away at once (and everything that breathed it – the vegetation
  dies, the lights stay out for good). The oceans boil at the surface (a scene-time steam flash of 2.5 s, with vapour
  drawn over the ocean mask) and freeze over within minutes – sea ice everywhere, but no snow on land, since there is
  no weather – and the sky goes black. Then the clock decides between the two paths below.
- The air is a budget of two reservoirs. The N₂/O₂ background is stripped and returns only through volcanic
  N₂ at 5 × 10⁹ kg/yr, up to today's inventory (so today's shielded Earth stays a steady state, and a robbed
  one gets its nitrogen back in ≈ 1 Gyr). CO₂ is outgassed at 10¹² kg/yr (≈ 0.3 Gt C/yr ≈ 32 t/s, subaerial +
  ridges) and consumed by silicate weathering `W = V·e^((T−T₀)/13.7 K)·(pCO₂/pCO₂₀)^0.3 × ice-free area`
  (Walker, Hays & Kasting 1981) – zero on a frozen or airless world, because it needs rain on rock. While the
  ocean is liquid its dissolved carbon (≈ 45× the air's) damps atmospheric CO₂ changes 15-fold. Today
  weathering balances outgassing exactly. The "carbon cycle" toggle takes the whole cycle – outgassing,
  weathering, N₂ return, the ocean buffer – out of the model, leaving the air as a fixed inventory that only the
  wind can touch (the model as it was before the cycle existed). Consequences the checks pin down: with the
  cycle, a strong wind cannot outrun the volcanoes (4.3 t/s vs 32 t/s) and ends in a cold CO₂ world (≈ 70 hPa,
  −4 °C, ice to 44°) rather than a vacuum, and the quiet wind never gets more than ≈ 1 % of the air because
  volcanic N₂ refills it; without it, the strong wind strips everything in ≈ 40 Myr and a robbed Earth stays
  airless. (Volcanoes alone dying while weathering continues would freeze Earth within ≈ 1 Myr – a real result,
  but not a state the toggle offers.)
- Climate: a grey atmosphere `T_s⁴ = T_e⁴·(1 + ¾τ)` with `τ = 0.48·(P/P₀)^½ + 0.0975·ln(1 + pCO₂/0.01 hPa)·(P/P₀)^¼`
  – the first term water vapour, clouds and pressure broadening (Goldblatt et al. 2009: doubling N₂ ≈ +4.4 K),
  the second CO₂ at ≈ 3 K per doubling incl. its water-vapour feedback, fading in thin air where nothing
  broadens its lines (Mars-like 6 hPa CO₂ ≈ +9 K, a bar ≈ +60 K) – coupled to the Budyko/North ice line
  `T(φ) = T_m − 28 K·P₂(sin φ)`, ice where T < −10 °C, planetary albedo 0.288 → 0.608 with the frozen area.
  The fixed point is iterated from the run's previous temperature, so the two branches show their hysteresis:
  freezing over once ≈ 35 % of the air is left, thawing only once ≈ 0.15–0.2 bar of CO₂ have built up
  (Pierrehumbert 2004). 288 K / 73° today, ≈ −2 °C and 46° at half the air, snowball ≈ −36 °C, bare 221 K.
- Below the triple point (6.1 hPa) the ice sublimates in the sunlit low latitudes and freezes out at the
  poles: `migration` runs 0 → 1 over 100 kyr of airless time (and back over 20 kyr once a greenhouse has thawed
  the world – the caps melt into the basins again), the caps end at 55° while the ocean is all there and
  retreat towards 84° as the inventory goes (`capLatitudeDeg`). The bare ground space-weathers with an
  e-folding time of 1.2 Gyr under the field (micrometeorites) and 0.4 Gyr without it (the solar wind sputters
  and implants the regolith too, as on the Moon). The airless readout quotes the bare-rock world: A = 0.2
  ground / 0.6 caps, ≈ −16 °C mean, equatorial noon ≈ 62 °C and night ≈ −39 °C. Water is lost to space only
  while the ice sublimates into vacuum: hydrogen escapes at ≥ 3 kg/s whatever the field, the oxygen is picked
  up by the wind at the energy-limited rate without it – the ocean goes only under the strongest wind, over
  ≈ 10 Gyr.
- Radiation at the ground: `D ≈ 500 mSv/yr · e^(−m/140 g cm⁻²) · (0.6 with the field)` – the Moon's
  galactic-cosmic-ray dose (Chang'e-4 / LRO, ≈ 1.4 mSv/day) with nothing above you, today's 1033 g/cm² of air
  cutting it to ≈ 0.3 mSv/yr, the geomagnetic cutoff removing ≈ 40 % averaged over the globe. Below a tenth of
  the air the readout adds the field's clearest job: solar storms confined to the polar caps with it, lethal
  everywhere without. The aurora needs air to glow, so it fades with the last 2 % of it whatever the field
  does.
- With no air at all the wind reaches the ground: streaks aimed at the planet end on the dayside, and the empty wake
  closes over ≈ 13 R⊕, as behind the Moon.
- `globe.js` paints the state of the world over the shared Earth (`src/lib/earth.js`) from eased uniforms (time
  constant 0.45 s, snapped on reset and under reduced motion): `uVeg` browns the vegetation (CO₂ starvation below 65 %
  of the air, cold below 8 °C, or a sterilised world); `uIceEdge` / `uDeep` lay sea ice with leads and snow over the
  map from the poles down (remapped so today's ice line adds nothing and a snowball reaches the equator), `uLandSnow`
  keeps the land bare when the freeze is airless; `uLights` fades the cities out between 60 % and 32 % of the air;
  `uSteam` is the boiling oceans of the first minutes; `uMigrate` / `uCapEdge` clear the ice between the caps to dry
  basins and bare soil, shaded from the map of heights and depths, which is only loaded for this; `uRust` reddens and darkens it. The density of the drawn air follows the mass that is left,
  and CO₂ tints it.

### galactic-zone notes

- Scene: one unit is 1 000 light-years, the galactic plane is y = 0 and +y is the north galactic pole.
  Azimuth is measured from +x towards +z, which is clockwise seen from above – the sense in which the
  Milky Way rotates when viewed from the north galactic pole. The Sun starts at azimuth −90° on the Orion
  spur; arms trail, i.e. their azimuth decreases with radius.
- Modules: `model.js` (all numbers, no Three.js), `bake.js` (paints the disc once), `volume.js` (light and dust
  along every line of sight), `starfield.js` (the stars and clusters one can tell apart), `surroundings.js`
  (Magellanic Clouds, Andromeda, Triangulum, far galaxies), `homesky.js` (the measured sky at the Sun's place),
  `overlays.js` (zones, Sun, orbit, reach circles), `camera.js` (views and flights), `cards.js` (legend, facts,
  model card, scale bar).
- Panel: the shared layout above, with the radius slider as the headline control (a small "back to
  27 000 ly" button inline on its right) and the "Conditions in the solar system" box leading the readouts.
  The schematic caveat opens the model card. The Sun can also be dragged in the scene; while it moves, the
  zones light up.
- Camera views: "Overview" stands about 100 kly away, 32° above the plane (50° on portrait phones), on a side
  from which the Magellanic Clouds are out of the picture. "From the Sun" puts the eye at the Sun, 70
  light-years above the plane, and only turns the head: dragging takes hold of the sky, zooming changes the
  focal length. "Around the Sun" looks low over the disc towards the bulge and zooms down to a few hundred
  light-years. "Satellite galaxies" shows the Milky Way with both Magellanic Clouds. Tapping the Sun or the
  galactic centre flies to the matching view. Flights run in cylindrical coordinates around the centre, so
  they never cut through the bulge. The views at the Sun sway slowly and ride along with it until the
  visitor takes hold of them.
- Everything adjustable lives in `DEFAULT_CONFIG` in `model.js`; `createConfig({ zone: { innerKly, outerKly } })`
  changes the habitable-zone edges and the overlays, labels and readouts follow. The dev hook
  `window.__lpGalacticZone.setZoneEdges()` does the same at run time.
- The Sun: 27 kly (≈ 8.3 kpc), 230 Myr per orbit ⇒ v = 2πr/T ≈ 221 km/s; ≈ 20 "galactic years" since it
  formed. The rotation curve is taken as flat, so `T(r) = 230 Myr · r / 27 kly`; the spiral pattern rotates
  rigidly once per 230 Myr (Sun ≈ corotation). Moving the Sun inward therefore makes it overtake the arms on
  the timeline, moving it outward makes it lag – both flagged as schematic in the UI.
- Readouts: heavy elements relative to the Sun from the radial gradient `[Fe/H] ≈ −0.06 dex/kpc · (r − r☉)`
  (≈ 0.47× at 45 kly, 1.8× at 13 kly); "supernova hazard" ∝ stellar surface density of an exponential disc
  with scale length 2.6 kpc (`exp[(r☉ − r)/h]`, ≈ 13× at 5 kly) – an order-of-magnitude teaching number.
- Galaxy: four logarithmic arms `r = r₀·exp(k·Δφ)` with pitch 12.5° (Scutum–Centaurus and Perseus major,
  Sagittarius and Norma minor), pinned by the radius at which each crosses the Sun's azimuth (16 / 21.5 /
  32.5 / 44 kly), plus the Orion spur (22.5–32.5 kly) carrying the Sun. They start at the ends of a bar of
  14.2 kly half-length whose near end lies ≈ 30° ahead of the Sun, at positive galactic longitude.
- `bake.js` paints this into one map seen from the pole: young stars, H II regions, dust (as optical depth) and
  old stars. Dust lanes sit on the concave edge of the arms, H II regions along their ridge, two lanes on the
  leading edges of the bar, which has swept the disc beside it. The Orion spur is short (about 20 000
  light-years) but as bright as a big arm, and the bends that keep the arms from being perfect spirals leave it
  at the Sun; warps, star clouds and feathers are noise wound up by differential rotation. A small
  tiling 3D noise adds what the map is too coarse for.
- `volume.js` marches rays through that map. Each component thins out exponentially with its own scale height
  (dust 0.28, young stars 0.23, old stars 0.95 kly), the bar has the axes of the COBE G2 model, boxier, thick inside and thin further out, and dust absorbs by
  the interstellar reddening law (A_B ≈ 1.36 A_V, A_R ≈ 0.74 A_V), so what shines through it turns brown
  before it goes dark. Steps are spaced by importance, not distance. The volume has its own buffer, smaller low
  above and inside the disc, and collects several frames into one picture. The exposure follows the
  viewpoint, as a photographer's would, and right behind a dust lane the dust is thinned, or that sky would be
  black.
- Every point in the picture stands for millions of stars. Points are drawn from the painted map, so they sit in
  the star clouds it shows, and are dimmed by the dust between them and the eye. A box of nearby stars repeats
  around the camera. 150 globular clusters (ρ ∝ (r² + a²)^(−7/4), a = 6 kly, median ≈ 5 kpc like the Harris
  catalogue) stand in a spheroidal halo that does not turn with the arms.
- At the Sun's real place the model gives way to a measurement: the shared sky (`lib/sky.js`, Gaia and the Yale
  bright stars), turned into galactic coordinates. Move the Sun and the model takes over again.
- The Magellanic Clouds stand at their true places and sizes; their pictures are cut from NASA's Deep Star Maps
  2020 (Gaia DR2). Where they would shine through the disc they are left out.
- True to scale: distances and the disc are always linear, only the small things are enlarged. The switch
  turns the Sun into a point in a marker ring, draws all stars as equally small points and adds a scale bar and
  circles around the Sun: 1 000 light-years (most stars visible to the naked eye), 100 (our radio signals), 3
  (Oort cloud). The caption says how much the Sun is enlarged, or would have to be to fill one pixel.
- "Conditions in the solar system" (`neighbourhoodState()`, rendered as prose with every figure in bold) scales published present-day anchors
  (`NEIGHBOURHOOD`) with the same stellar density ρ(r) = exp[(r☉ − r)/h] and metallicity Z(r): nearest-star
  spacing 4.25 ly · ρ^(−1/3) and ≈ 9 000 naked-eye stars · ρ; stellar passages within 1 pc 19.7 per Myr · ρ
  (Bailer-Jones et al. 2018), Oort-cloud edge ∝ ρ^(−1/3); ozone-damaging supernovae within 8 pc 1.5 per Gyr ·
  hazard (Gehrels et al. 2003); giant-planet occurrence 10^(2·[Fe/H]) = Z² (Fischer & Valenti 2005); arm
  crossings every 2π / (4 · |Ω(r) − Ω_p|) – never at corotation, shown as "practically never" above 1 Gyr;
  the odds are quoted as the chance of at least one event in any 100 Myr, 1 − exp(−100/T). The birthplace
  paragraph switches on metallicity (≥ 1.1 rich, ≤ 0.9 poor): metal-rich
  systems favour giants that migrate inward, so a far-out Jupiter is less likely to repeat, and more U/Th means
  a hotter interior; metal-poor the reverse. The text states that Earth's orbit, year, seasons and sunlight are
  set by the Sun and do not change. All rows inherit the schematic caveat and are checked at 13 / 27 / 33 kly by `check:galaxy`.

## Living Earth (digital twin, work in progress)

A digital-twin Earth simulation – the real globe zoomable from space to street level, with real
terrain, imagery, sea floor, tides, weather, seasons and snow, and Lübbecke and Fanø modelled in full
3D detail. The plan, data sources and architecture live in [`docs/earth-sim/`](docs/earth-sim/README.md).

**Milestones M0–M6 (foundations, the whole Earth from a distance, hero terrain & imagery, buildings,
trees, water, weather) are built** and registered as `earth`, hidden behind the work-in-progress flask in the header (`#/sim/earth`):

- three.js **r187 `WebGPURenderer`** (TSL) with its automatic WebGL 2 fallback – add `?renderer=webgl`
  to the URL (before the `#`) to force the fallback; reversed float depth buffer, CPU float64
  model-view matrices (`renderer.highPrecision`) for ECEF coordinates.
- The globe streams **Mapterhorn** terrain (Terrarium tiles, global level z12) draped with **EOX
  Sentinel-2 cloudless 2025** imagery through 3d-tiles-renderer's `TerrariumMeshPlugin`; every tile gets
  a node material that shares one TSL graph (`render/surface.js`: sunlight through the atmosphere,
  per-pixel relief, water with sky reflection and sun glint).
- **Land and sea floor in one height field**: GEBCO_2026 is merged into every Mapterhorn grid where
  Mapterhorn has sea (a 16′ copy ships in `public/earth/`, the full grid streams from a cloud-optimised
  GeoTIFF), heights sit on the ellipsoid with the EGM2008 geoid. The headline **water level** slider
  lowers the sea to −11 000 m and shows the uncovered floor (sediments by depth, or depth colours with
  contours).
- **Date-driven layers from NASA**: Blue Marble monthly imagery in the far view, the month's MODIS snow
  cover, the day's AMSR sea ice, Black Marble city lights on the night side.
- **Weather from NOAA GFS** (0.25°, archive from 2021, forecast to 16 days), read from the NOAA Open
  Data bucket and decoded by our own GRIB2 decoder: cloud cover by layer, ceiling, convective cloud,
  precipitation rate and type, 10 m wind, 2 m temperature, visibility. **Meteosat's cloud mask and
  cloud-top height** (EUMETSAT, every 15 min since 2020) place the clouds where the satellite saw them.
  **Volumetric clouds** near the ground (ray-marched at half resolution in the atmosphere pass, shaped by
  cloud type from tileable Perlin–Worley noise, drifting with the wind), shells from space, cloud shadows
  on terrain, trees and buildings; rain shafts, **rain and snow** around the camera, wet ground, height
  fog from the visibility, trees and waves (and whitecaps) moving with the model's wind. Under cloud the
  ground gets the sunlight scattered through it; the place views go under a low deck that would hide the
  place, and the exposure follows the light near the ground.
- **Hero areas**: Lübbecke and Fanø at ≈ 0.7 m relief (NRW DGM1, Danish DHM via Mapterhorn) on their
  national height references (GCG2016, DVR90), NRW's 10 cm orthophotos over the whole state (colour-
  calibrated onto the Sentinel-2 mosaic), relief lit from per-texel normals of the height grids, and a
  **walk mode** (arrow keys / WASD, drag to look, touch pad).
- **Buildings**: NRW's LoD2 models streamed live as 3D Tiles 1.1 and set onto the terrain (click one for
  its use and address from ALKIS), Fanø's OpenStreetMap footprints with generated roofs; windows light up
  after dusk.
- **Trees**: every tree of NRW's surface model around the camera, found in the browser from the canopy
  heights (conifer or broadleaf from leaf-off colour-infrared photos), swaying, leafing out and turning
  with the season.
- **Tides at Fanø**: the real water level (DMI gauges since 2001, DMI predictions, a harmonic model fitted
  to them), tidal flats that fall dry on EMODnet's sea floor, turbid Wadden water with waves and foam.
- An own **physically based atmosphere** in TSL (Rayleigh, Mie, ozone; CPU-built transmittance table):
  the sky from the ground, aerial perspective, the limb from orbit, the solar disc, red sunsets on the
  ground. `@takram/three-atmosphere` was not used – its packages pull React and React Three Fiber in
  as peer dependencies.
- **One clock** (live / replay / forecast / climatology, rate presets) and the **ephemeris** drive the
  light: the Sun, the Moon (true size, position and phase) and a star field turning with the sky.
- `GlobeControls` (drag, zoom to cursor, tilt) plus camera flights between per-place views; the panel's
  camera list follows the place (`setCameraViews()` in `lib/ui.js`).
- Readouts for the centre of the view (position, ground height, Sun, sunrise/sunset, Moon), an
  attribution strip with the licences of everything on screen, essay and model card.

What is still missing – the server-side weather pipeline and regional models (ICON-D2, DINI), wind
downscaling, the global tide overlay, an FFT ocean, ground cover, facade photos, Fanø's 12.5 cm
orthophotos – is listed in the model card and scheduled in
[`docs/earth-sim/12`](docs/earth-sim/12-roadmap-verification-licences.md#1-milestones), where the M0–M6
outcomes and the quality pass after M6 are recorded as well.

## Adding a simulation

1. Create `src/sims/<name>/index.js` with a default export
   `mount(container, meta) => dispose` (may be async).
2. Use `createScene()` from `lib/scene.js` and the components from `lib/ui.js`, and lay the
   panel out in the order described under *Panel layout*.
3. Add all UI strings under `sims.<camelName>` in **both** `en.json` and `de.json`.
   Run `npm run check:i18n` to verify parity.
4. Register the module in `src/sims/index.js`.
5. Split the panel's initial state: simulation parameters go in `DEFAULTS`, display
   toggles in `VIEW_DEFAULTS` (see *Remembered view* below).

## Remembered view

Display toggles – legends, labels, helper lines, overlays, heat maps – are remembered
per visitor so a reload or a trip back to the overview keeps the view they set up.
Simulation parameters (tilt, date, speed, luminosity, playing, …) are deliberately not
remembered: every visit starts from the teaching defaults.

- Each simulation therefore splits its initial state into two frozen objects:
  `DEFAULTS` (simulation) and `VIEW_DEFAULTS` (display). `createViewPrefs(meta.id,
  VIEW_DEFAULTS)` from `lib/prefs.js` hydrates the display half, and the toggles are
  built with `createStateToggle({ labelKey, state, name, prefs, onChange })` – in
  practice through `createViewToggles()`, which wraps it – so state, storage and
  checkbox stay in sync. A display setting does not have to be a boolean: a
  string carries a multi-way choice (a temperature unit), a number a continuous one
  (habitable-zone's star size). A stored value is only adopted when its type still
  matches, and the simulation clamps it to its own range on top of that.
- Storage is `localStorage`, one JSON entry per simulation under `lp-view:<sim-id>`.
  Unknown, retyped or corrupt entries fall back to the defaults, and a blocked
  `localStorage` (privacy mode) degrades to in-memory only. `npm run check:prefs`
  covers all of that.
- **Reset** (the circle arrow in the panel header) restores *both* halves: the
  simulation's `DEFAULTS` and the remembered display settings, which are written back to
  storage as they go. `Object.assign(state, DEFAULTS)` covers the first half; the second
  is `createViewToggles({ state, prefs, defaults: VIEW_DEFAULTS, onChange })` from
  `lib/ui.js`, which builds the toggles in place of `createStateToggle()` and keeps them
  as a group, so `view.reset()` puts state, storage and checkbox back and then runs each
  changed toggle's `onChange` once the whole group is already in its default state. A
  display setting that is not a toggle (a unit switch, a star-size slider, a camera mode)
  is put back by the simulation's own reset function next to it.
- The small circle arrow beside a slider is a different button with a smaller job: it
  resets that one control, and nothing else.

## Bilingual UI rules

- Language toggle **EN | DE** lives in the header of every page.
- Default language is detected from `navigator.language` (`de*` → German, otherwise English)
  and persisted in `localStorage` under `lp-lang`.
- Every user-facing string – including `aria-label`s, slider units and tooltips – must come
  from the i18n JSON files. Bind DOM text with `bindText(el, key)` / `data-i18n`, attributes
  with `bindAttr(el, { 'aria-label': key })`, and subscribe to `onLanguageChange()` for
  dynamically formatted values.
- German strings use standard technical terminology (Achsneigung, Rotationsgeschwindigkeit,
  Umlaufbahn, Bewohnbare Zone, Gezeiten, Magnetfeld, Sonnenwind, Milchstraße, …).

## Quality bar

- Target 60 fps on a mid-range laptop; `devicePixelRatio` capped at 2.
- At most about 6 ms of GPU time per frame on a laptop at 1440 × 900 and 8 ms on a phone; `createGovernor()` in
  `lib/pipeline.js` lowers the resolution of the scene when frames arrive late.
- Everything works with one hand on a phone: targets of at least 44 px, one finger turns, two fingers zoom, a
  double tap zooms, and dragging an object never fights with turning the view (`createObjectDrag()`).
- `prefers-reduced-motion`: animation is paused and a static frame is rendered on demand;
  the view can still be rotated and zoomed.
- Graceful bilingual fallback message when WebGL is unavailable.
- Dark space theme; semi-transparent panel with WCAG AA contrast.

## Deployment

Every push to `main` runs [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml),
which lints, runs every check script (`npm run check`), builds and publishes `dist/` to GitHub Pages. The workflow can also be started
manually from the *Actions* tab (`workflow_dispatch`).

Pages must be configured once in **Settings → Pages → Build and deployment → Source:
GitHub Actions**.

The Vite `base` is `'./'`, so all assets are referenced relatively and the build works both at
a domain root and under the `/living-planet-3d/` project-page path. Routing is hash based
(`#/sim/<id>`), so deep links need no SPA 404 fallback.

## Licence

The code in this repository is released under the
[BSD Zero Clause License](LICENSE) (SPDX `0BSD`) – use, copy, modify and
redistribute it for any purpose, with no attribution and no notice-retention
requirement.

These things in the tree are **not** covered by that grant and keep their own terms:

- `public/textures/` – maps from several sources; keep the attributions shown in the home footer and inside the
  simulations when you reuse them:
  - Earth's surface and terrain normals, and the cloud pattern of Venus:
    [Solar System Scope](https://www.solarsystemscope.com/textures/), **CC BY 4.0**, downsampled; Venus recoloured
  - Earth's clouds and city lights: NASA Blue Marble and Black Marble 2016, public domain
  - Earth's heights and sea floor (`2k_earth_heights.webp`, `2k_earth_relief.jpg`): NOAA ETOPO 2022, public domain
  - Moon and Milky Way: NASA's Scientific Visualization Studio (CGI Moon Kit; Deep Star Maps 2020, made with
    Gaia DR2, ESA/Gaia/DPAC)
  - `bright_stars.bin`: Yale Bright Star Catalogue, 5th edition
  - giant planets: NASA, ESA, STScI, A. Simon (Hubble OPAL, **CC BY 4.0**), NASA/JPL/Space Science Institute
  - Mercury, Mars, moons and rings: NASA, USGS, public domain; the full table is in
    [`tools/texture-pipeline/planets/README.md`](tools/texture-pipeline/planets/README.md)
- `src/sims/galactic-zone/magellanic-clouds.webp` – from the same Deep Star Maps 2020
- `public/previews/` – pictures of the simulations that contain these maps; the same attributions apply
- `public/earth/` – data derived for the Living Earth: `fanoe-buildings.bin.gz` is a derived database of
  OpenStreetMap (**ODbL 1.0**, © OpenStreetMap contributors); `hero-geoids.json` holds GCG2016 (© BKG,
  CC BY 4.0) and DVR90(2023) (© Klimadatastyrelsen, CC BY 4.0); `egm2008-0p5.bin` (NGA, public domain)
  and `gebco2026-16min.bin.gz` (GEBCO Compilation Group 2026, public domain with acknowledgement). The
  Data sources list inside the simulation names every source and its terms.
- `three` and the other npm dependencies, which ship under their own licences
  (Three.js is MIT).
