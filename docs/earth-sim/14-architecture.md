# 14 – Architecture of the simulation (rebuild, December 2026)

The first implementation (streamed tiles from public services, drawn with 3d-tiles-renderer) was dropped completely.
This one bakes its own data for the two hero areas and draws them with its own engine. Kept from the first version: the
verified mathematics – geodesy, ephemeris, clock, tides (`src/sims/earth/model/`).

- **Data**: `tools/earth-pipeline/` → `public/earth/`; formats in [PRODUCTS.md](../../tools/earth-pipeline/PRODUCTS.md).
- **Engine**: `src/sims/earth/core/`, three.js r187 `WebGPURenderer` + TSL, WebGL2 through the same node materials.
- **World**: one module per part, `src/sims/earth/{world,sky}/`; **UI** in `ui/`; ids shared with the pipeline in `shared/`.

## Diagnosing a descent

Open **Graphics & camera → Diagnostics** or add `?debug=1` before `#/sim/earth` to capture startup.
The panel shows the active renderer, quality tier, resolution, frame rate and terrain tile counts.
Minimise it to keep recording during a flight. **Export log** downloads a text file and **Copy** puts the
same report on the clipboard. The report includes the build filename, browser, flight events, terrain cache
use, tile failures and graphics errors. The last 180 entries stay in the tab's session storage when available.
Closing the panel stops recording and removes the saved log. No logs are uploaded.

If the browser reloads during a named descent from above 14 km, the same tab can open the
destination directly once within 90 seconds. Recovery keeps the selected quality. If WebGPU
stops, automatic rendering retries with WebGL2 for the rest of the visit. A reload uses normal
renderer selection again. The diagnostic option `?renderer=webgpu` disables the switch on retry.

The cascade shadow maps use `depth24plus` on WebGPU devices without `float32-filterable`.
With float depth on those devices, Three r187 emits a shadow comparison without declaring
its sampler. The log records this feature flag when WebGPU starts.

## Frame of one picture

1. `before(tick)` of the modules: controls move `ctx.view`, the clock sets `ctx.state.date`, the weather sets `env`.
2. The engine sets the floating anchor, the camera, Sun / Moon / exposure (`sky/light.js`), the sky tables, the environment
   map, selects and streams the tiles.
3. The engine fits the shadow cascades before the modules choose their casters in `update(tick)`.
4. The renderer refreshes the due shadow maps and draws the scene into a half-float target with sub-pixel jitter (reversed float depth).
5. `post/`: ambient occlusion → air, sky, clouds, fog (one composite pass with hooks) → temporal antialiasing → bloom →
   AgX tone mapping and grading.

## Coordinates

- **Area frame**: metres, tangent plane at the area's origin, +x east, +y up, +z south, H = 0 at y = 0 near the origin (the
  ground curves away below the plane, 7.8 cm at 1 km, 7.8 m at 10 km: baked into all products). `ctx.frame` converts from / to
  lon/lat (`fromLonLat`, `toLonLat`) and ECEF.
- **Drawing frame** = area frame − `anchor` (multiples of 1024 m near the camera). `positionWorld` in shaders is in the drawing
  frame. Things that stand in the area hang below `ctx.world`, **one group per 1024 m chunk** at `(cx·1024, 0, cz·1024)`, with
  vertex data relative to the chunk – that keeps single precision exact. Stable texture coordinates in shaders:
  `positionWorld.xz.add(env.anchorXZ)` (wraps at 8192 m, so pattern sizes must divide 8192: 0.5, 1, 2, 4, 3.2, 2.56 …).
- `ctx.view.position` / `quaternion` / `fov`: the camera in the area frame (JS doubles).
- Up is +y inside a hero area; far away use `terrain.upAt(positionWorld)`.

## Context (`ctx`)

`renderer, scene, world, camera, env, frame, quality, state, view, area, areaId, atmosphere, light, shadow, environment, sources,
terrain, materials, surfaces, lamps, post, modules, stats, cut(), add()`.

- `ctx.env` – shared uniforms (`core/env.js`, read the comments): light, night, season, wind, wetness, snow, water level, fog, noise frame.
  Use the uniform nodes directly in TSL; they update once per render for all materials.
- **Light is pre-exposed**: 1 klux · `env.exposure` = buffer irradiance. An emitter of `L` kcd/m² writes `L × env.exposure`
  (a lit window ≈ 0.05–0.3 kcd/m², a street lamp head ≈ 5–20 kcd/m²). Materials with `lights` just work: Sun or Moon is one
  DirectionalLight, the sky is `scene.environment`. The exposure follows the light computed in `sky/light.js`, corrected by the sky as it was
  really drawn: `clouds.js` reads its small panorama back every few seconds and adds up the light it sends to the ground. The panorama is
  drawn again after a jump in time or weather. Light that comes through a closed cloud cover loses its colour (`u.closed` in `clouds.js`), and
  the colour balance of dusk in `post.js` differs for an open and a closed sky.
- `ctx.quality` – tier figures (`core/quality.js`); read them at creation: another tier starts a new engine at the same place.
- `ctx.terrain` – `heightAt(x, z)`, `heightAtLonLat(lon, lat)`, `coverAt(x, z)` on the CPU (area frame, finest loaded tile; heights include
  `terrain.floors`, functions (x, z) → height above the sea or −∞ of terraces that models build over the ground);
  `terrain.window.cover / height / normal / photo(positionWorld.xz)` in shaders: land cover (class id, field id, row direction), ground
  height, normal + vegetation height, photo colour around the camera (zoom 17: ± 2 tiles ≈ 370 m; cover also zoom 15 to 750 m and zoom 13 to 6 km).
  `terrain.addSurface({ name, segments, accept, build(tile) → material })` draws another surface over the selected quadtree tiles
  (ground and sea do). Tiles live in texture pools of fixed size (`geoLayers`, `orthoLayers`). A view that asks for more makes all tiles
  coarser (`stats.pressure` > 1) until they fit. Tiles behind the camera only load while there is room.
  Selection uses separate thresholds for splitting and merging. During the transition the child samples its own photo and the
  closest available ancestor. The worker queue drops requests that have gone unused for more than two frames.
- `world/lod.js` shares the distances at which trees give way to their photographed views and the terrain canopy.
  Trees, buildings and roads fade in over real frame time, even with wind paused. A worker decodes the road mesh and transfers
  its vertex and index buffers to the renderer.
- `ctx.materials.get('ground' | 'facade' | …)` – scanned surfaces as texture arrays with `index(name)`, `tile`, `mean` and `sample(layer, uv, grad)`.
- `ctx.surfaces` (`world/surfaces.js`) – what all outdoor surfaces share: `sampleScan(set, layer, p)` (no visible repetition), `weather(surface, …)`
  (rain, puddles, snow), `noiseAt(p, size)`, `dither(salt)`.
- `ctx.lamps.set(name, [{ x, y, z, color, kcd }])` – artificial light: every lit material is lit by the lamps near it at night.
- `ctx.shadow` – cascades: `distance`, `nearSplit`. `castShadow = true` as usual. Casters that should only appear in the shadow maps:
  `mesh.layers.set(SHADOW_LAYER)` (`sky/shadows.js`). Far cascades redraw on staggered frames, or immediately on a cut or large movement.
  A place takes its shadow from the finest cascade
  that contains it, and from above the slices start where the view first meets the ground. Posts thinner than a texel lose their shadow:
  street furniture is widened by `shadowTexel(size)` in `castShadowPositionNode`.
- `ctx.enclosure.at(position, normal)` – share of the sky light that reaches a place between houses and trees (`sky/enclosure.js`): the scene
  drawn from straight above as heights, the horizon found in 3 sectors. Multiply it into `aoNode`. The ground reads it per vertex, because its
  material already uses the 16 textures WebGPU allows for fragments. Off on `low` and more than 900 m above the ground.
- `ctx.post.addLayer({ order, before(renderer), sky(info), apply(color, info) })` – hooks into the composite pass.
- `ctx.environment.addLayer((dir, color) => color)` – what the ambient light sees (clouds); `ground` = colour of the ground bounce.
- `ctx.state` – `date` (Date), `ev` (exposure compensation), `hero` (camera near the area), `fast` (load without frame budget; captures).

## Modules

`export function create(ctx) → { before?(tick), update?(tick), dispose(), idle?, … }` in its own file; `tick` = `{ dt, time, date, eye,
anchor, camera, height, agl, ground, lon, lat, light, cut }`. `idle` is false while something is still loading (captures wait for it).
Other modules are reachable through `ctx.modules.<name>` – check for null.
A module that throws in `before` or `update` is logged and rests for a while, longer each time; the rest of the world goes on.

### Clouds (`sky/clouds.js`)

One ray per block of `quality.cloudBlock` pixels and frame, another pixel of the block each time. The resolve pass writes a picture of full
size: a pixel that got a ray takes it, the others follow the clouds from the last picture and are held within what their neighbours
show now. Every pixel knows its age, so new parts of the sky fill up quickly after a turn. Pattern coordinates wrap at `WRAP`; the period of every
texture must divide it. Three times a second the shadow map is read at the camera: in the shadow of a cloud the exposure opens a little
(`ctx.light.shade`).

### Light on surfaces

- `ctx.surfaces.selfShade` follows the height map of a scanned surface a few steps towards the sun (`quality.reliefSteps`, 0 on `low`): joints, tiles,
  reed and cobbles throw shadows on themselves without a single triangle more. Materials multiply it into `receivedShadowNode`, so it takes away
  sunlight only. It is skipped under closed clouds and where a pixel covers more than the relief.
- `ctx.environment.look` mixes the albedo of the land around the camera into the light from below: a beach lights the eaves, a lawn hardly does.
- Ambient occlusion reaches 3 m. In corners it takes on the colour of the surface, as light does that bounces between walls.
- By day the picture is graded like that of a camera (`grade.daylight` in `post/post.js`): steeper contrast, a lift, and a local exposure that
  opens shaded places from the blurred picture of the bloom. The brightness for it is in the alpha of the bloom, with glints cut off (`GLINT`): a spark of
  the Sun in one far window would otherwise draw a dark spot into the sky around it. The lights are stretched up to white, the white balance is a little cooler, and the
  blue of sky and sea is lighter and stronger, as cameras show it: the values were set by the skies of a dozen photos of Fanø. The last three
  fade out with a low sun, the blue also from 300 m to 4 km above the ground. `hold` darkens bright surroundings more than the local exposure
  does, so that the sky beside the Sun keeps its blue and its clouds; it ends 2.5 km above the ground. None of it applies at night or from space.
- Sun against sky decides whether a picture has shadows at all. On level ground (July, Sun 47° high) it is
  4.4 : 1 under a clear sky and 3.4 : 1 under a veil. The drawn clouds are brighter than real thin ones, so most of what they
  add to the sky light does not count while the Sun shines: `fill` from `sky/light.js` scales `scene.environmentIntensity`. Below the crowns of
  a wood the exposure opens (`wooded`).

### Houses (`world/houses/`)

A worker plans every house of a chunk from the surveyed volume: `parse` → `mend` (cut walls, missing walls, cheeks of dormers) → `look` (materials
and colours) → `analyseRoofs` → `planFacades` → `planArch` → `planDormers`. The shell is one mesh and visible for kilometres; whatever closes the
volume belongs there. Two levels of detail add the rest near by. `arch.js` builds the round gable over the door of the old thatched houses of
Fanø: it takes the openings behind it out of the wall and cuts the eave (`pieces` of a roof surface), so its structure is part of the shell.
Windows and doors of old houses on Fanø are photographed ones (`windows_*`, `doors`), chosen by the size of the opening.
`known.js` lists town houses with the colours they really have. `captains.js` does it for the low houses of the captains: about 70 of them stand
in it by their place, as their photos on Wikimedia Commons show them (paint, boards in the gable, jambs, door, chimney). The others draw
these things by lot, with the shares counted in the photos of the same village. Paints are paler there than in the photos, because the curve of
the picture deepens strong colours. `kvist.js` builds the gables over the doors where the laser scanner saw one.

### Ground cover (`world/grass.js`, `world/cover/`)

Nothing is stored per plant. `cover/table.js` turns the date into a table: one row per land-cover class, and 16 rows per crop, because fields
of the same crop are not sown, mown or harvested on the same day (field id → variant, the same rule as the colours in `ground.js`). A row has 32
slots, each a plant picture with its height, stiffness and row spacing; empty slots are gaps. The CPU only picks the cells around the camera
that are in view and have plants. The vertex shader scatters the plants of a cell, reads land cover, height and normal from `terrain.window`,
draws a slot by chance, sets crops onto their drill lines and leaves the tramlines free. Colours come from `ground.tint`, so that the plants
fade into the ground they stand on. Four rings: blades (≈ 8 m), cards (24 m), wider cards (`quality.grassDistance`), tall crops and reed beyond.

### Landmarks (`world/landmarks.js`, `world/landmarks/`)

`kit.js` is a small modelling kit (walls with real openings, towers, turned parts, slabs, beams); churches, mills, the watchtower and the ferry
are functions that build with it. One material serves all. `landmarks.json` places them; `draws(name)` tells `buildings.js` which houses of the
survey to leave out. Sails turn with the wind of the simulation. The ferries follow `ferry-route.json` by a timetable that is a pure function
of the local time, so replay and time lapse show them where they belong. The ferry has a painted sheet of its own (`models/ferry.webp`), a second
material from the same function. Their place and speed are in `env.ships` for the wakes in the sea.

Some models have no label. `quay.js` is the edge of the harbour of Nordby: sheet piles, kerb, lower walk and wall. `bunkers.js` raises blocks of
stained concrete on the footprints in `bunkers.json`, all those of a square of 1.5 km as one mesh. `harbour.js` furnishes the square of the ferry.
North of it, `ferryquay.js` is the triangular quay with its paving, the gangway for foot passengers, the ramp of the cars and the path at the foot of the dike; `foreshore.js` has the bank
of stones, the old jetty and the steps over the dike. `danibo.js` is the house at the quay where summer houses are let out,
with its terrace, walls, steps and paved walk; its lettering, frieze and the rooms behind the large panes come from `models/danibo.webp`.
Height tiles cannot show a wall: they would draw a slope in front of it. So `LEVELS` in `steps/terrain.py` cuts the ground away below the
forecourt, the model covers it, and `forecourtAt` in `terrain.floors` tells the camera what it stands on. The quay does the same with `deckAt`, the jetty with
`jettyAt`. `quayAt`, the quay without its gangway, also lifts the lamps and flagpoles of `props.bin.gz` onto the paving. Ways that a model draws are cut out of the roads (`MODELLED` in `steps/roads_net.py`).

`kites.js` flies two dozen kites over the beach at Rindby, by day from spring to autumn, in a fair breeze and without rain. They are one draw: every
vertex knows its peg, the length and elevation of its line and whether it belongs to cloth, line or a turning windsock; the shader does the rest.

### Around the area (`world/satellite.js`, `around.pmtiles`)

Outside the baked box the ground shows the live satellite mosaic. `satellite.webp` translates its colours into those of the aerial photo and
says how much open land, wood and heath a colour stands for, so that seasons and crops go on outside; what is left along the border is
measured there and fades out over 3.5 km. Towns get a pattern of roofs and gardens, because the houses end at the border. Around Fanø
`around.pmtiles` knows the sea floor: `tile.seaFloor` is 1 there, `tile.surface().z` is the share of sea floor, and the tide floods and
bares the flats as it does inside. The land colours, the cube and the border share one table: the ground uses all 16 textures a shader may.

### Water (`world/water.js`, `world/water/`)

`waves.js` draws four sets of directional waves into small textures, steered by the wind. `shoreWorker.js` works out when and how high they reach
every point of the shore for the present tide; `sea.js` turns that into surf, run-up and wet sand. `inland.js` draws canals, ponds, bog
pools and streams from `water.bin.gz`. All share `optics.js` (reflection, light through the water, foam). Mind the Earth's curve: a level at
x, z lies `(x² + z²) / (2 · 6 371 000)` m below the tangent plane of the area frame.

## Rules for shaders (TSL)

- **A node is an expression, evaluated where it is used.** `const a = b.add(1); b.assign(0); use(a)` uses the *new* b. Freeze values with
  `.toVar()` before a variable they depend on changes, and whenever an expression is used more than once.
- Texture arrays: `texture(tex, uv).depth(int(layer))`; `.load(ivec2)` for unfiltered texels; `.level(l)` or `.grad(dx, dy)` inside branches and loops
  (implicit derivatives are only allowed in uniform control flow).
- Texture nodes that hold the same texture when the material is built are merged into one binding: give every slot whose texture changes later
  its own placeholder.
- `Fn` for everything with statements (`If`, `Loop`, `assign`). `Loop` parameters: `({ i })`; nested loops need a `name`.
- Matrices from nine numbers differ in their element order between backends: write rows as dot products.
- No compute shaders, no storage buffers: WebGL2 must work. ≤ 16 textures and ≤ 8 vertex buffers per material (interleave instance data),
  ≤ 256 array layers.
- Temporal noise: `temporalNoise(env, salt)` (`core/noise.js`) – the temporal antialiasing averages it, so
  dithered fades (`alphaTest`/`discard` against noise) and few-sample effects are cheap and smooth. Cross-fade levels of detail that way.
  Use `shadowNoise()` for cached shadow maps so a refresh keeps the same coverage. TAA stores history on the unjittered pixel grid.
  Its motion vectors include the panel offset and camera motion. A stationary camera reads history directly at the same pixel.
- Keep ambient occlusion sample directions and distances fixed per pixel. Advancing both every frame can sweep a faint band
  sideways across the pavement behind a stationary signpost. Limit the search radius on nearby hard surfaces.
- Leaves and blades move by themselves, which the antialiasing cannot follow: averaged for long they run into brush strokes. The alpha
  channel of the scene tells it which pixels they are (0 = plant near by, `crisp()` in `flora/nodes.js`; hedges in `props/materials.js`); it
  then keeps the history for a shorter time. Grass cards and patches within each leaf spray carry stable alpha thresholds as they move.
  The temporal pass uses its nine existing samples to reconstruct fine foliage at the unjittered pixel centre. The same
  foliage mask lets ambient occlusion sample a wider area between blades. Everything else has to write alpha 1, which opaque materials do.
- Leaves on a spray lie a little in front of and behind it (`depthNode` in `flora/materials.js`, with a reversed depth buffer only) and are lit
  around the outside of the crown, so that neighbouring sprays interlock and none of them shows as a plate. `PlantMaterial(ctx, name, glow)`:
  `glow` is the light that leaves pass on to each other, 1 in a crown, less among low plants.
- Tarmac on roads and on the ground looks alike through `ctx.surfaces.tarmac()`; the patches of lawns through `mottled()` in `ground.js`, which
  the grass on them takes from `ground.tint(cls, field, photo, p)`. Reed (`thatch*`) gets its lumps, bleached places and moss in
  `houses/material.js`, plaster and painted brick their clouds, runs of rain and algae on the north side.
- Few materials and draw calls: every draw costs CPU time (≈ 0.03 ms) in this renderer, also once per shadow cascade. Budget for a whole
  street view: ≤ 250 draws without shadows, ≤ 2.5 M triangles (desktop, `high`), a third of it on phones (`medium`). As built, streets and gardens
  exceed this: 2.0–2.4 M triangles with shadows on `medium`, 3–5 M on `high`; from the air and on the beach it is 0.7–1.7 M on `medium`.
- Allocate nothing per frame; build geometry in workers or in slices of ≤ 4 ms.

## Data loading

`core/bundle.js` (`loadBundle(url)`) reads the baked object chunks; `DATA_URL` in `data/sources.js`, `ctx.sources.base` = the area's folder.
`VITE_EARTH_DATA_URL` moves all data to another server (needs CORS and range requests).
