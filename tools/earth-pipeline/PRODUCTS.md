# Baked products of the hero areas

Contract between the pipeline (Python, `tools/earth-pipeline/`) and the client (`src/sims/earth/`). Everything lands in
`public/earth/<area>/` (`luebbecke`, `fanoe`), `public/earth/global/` and `public/earth/materials/`.

- **Areas, classes, species**: `src/sims/earth/shared/*.json`, read by both sides.
- **Area frame**: metres, origin at the area's `origin` (H = 0), **+x east, +y up, +z south** (`lp.geo.Frame`, JS twin
  `core/frame.js`). All object coordinates are in this frame. Heights are national orthometric heights (DHHN2016 / DVR90)
  used as if the geoid were the ellipsoid.
- **Object chunks**: 1024 m squares, `cx = floor(x/1024)`, `cz = floor(z/1024)`, file `<kind>/<cx>_<cz>.bin.gz` – an LPB
  bundle (`lp.bundle`, JS `core/bundle.js`). An object belongs to the chunk of its anchor point. Coordinates inside a file
  are **relative to the chunk corner** `(cx·1024, 0, cz·1024)`. Empty chunks have no file; `<kind>/index.json` lists the
  existing ones: `{"chunks": ["-1_0", …], "count": N}`.
- **Size budget** (committed to git, served by GitHub Pages): everything together ≤ 500 MB (as baked in December 2026: 480 MB; GitHub Pages allows 1 GB for a site), no single file > 48 MB. Visitors only
  load the tiles and chunks they look at.
- Every step writes `public/earth/<area>/<kind>.meta.json`: `{ "product", "created", "sources": [{ "name", "licence",
  "attribution", "date" }], "stats": {…} }`. No key, no user name, no local path in any output.

## Raster archives (PMTiles v3, web-mercator XYZ, see `lp/tiles.py` for the exact encodings)

| File | Zooms | Content |
|---|---|---|
| `height.pmtiles` (13–16), `height-17.pmtiles` | 13–16 everywhere in the box, 17 in the focus zones | 259² lossless WebP: H (land *and* sea floor, bare earth; cut away below models with terraces of their own, `LEVELS` in `terrain.py`), B = vegetation height |
| `class.pmtiles` | 13–17 (17 = 0.37 m px in the whole box; sea-only tiles may stop at 14) | 512² lossless WebP: class id, field id (0 = none; also on slivers along field edges, < 0.2 % of the crops), row direction. Lower zooms by majority |
| `ortho.pmtiles` (split into `ortho-<n>.pmtiles` if > 48 MB, listed in `ortho.json`) | 13–17 everywhere on land, 18 focus zones, 19 village / town cores; open water ≤ 15 | 512² WebP photo, colour-calibrated |
| `around.pmtiles` (Fanø) | 10–12, x10 534–536, y10 319–322 | heights around the box, encoded as in `height.pmtiles`, but B = share of sea floor (0–255). `height.meta.json` lists it under `around` |

Focus zones – Lübbecke: old town and its surroundings, the Reineberg–Wurzelbrink–Kniebrink ridge, Gehlenbeck, the canal
port, the Großes Torfmoor. Fanø: Nordby, Rindby, Fanø Bad with the beach, Sønderho, Pælebjerg, the south tip Hønen.

## `buildings/<cx>_<cz>.bin.gz`

meta: `{ "version": 1, "count": N, "names": ["St.-Andreas-Kirche", …] }`. Struct of arrays.

Per building `b…` (length N):

| Section | Type | Meaning |
|---|---|---|
| `bx`, `bz` | f32 | origin (footprint centroid), chunk-relative |
| `by` | f32 | base height: lowest terrain under the footprint, as area-frame y (the Earth's curvature is in it) |
| `bGroundMax` | f32 | highest terrain under the footprint |
| `bEave`, `bRidge` | f32 | mean eave and top height above `by` |
| `bStyle` | u8 | 0 generic · 1 detached house · 2 row / semi-detached house · 3 apartment block · 4 old town plaster · 5 half-timbered (Fachwerk) · 6 farmhouse · 7 barn / shed · 8 garage / carport / hut · 9 commercial hall / industry · 10 office / public / school · 11 shop / supermarket · 12 church · 13 tower / chimney / silo · 14 greenhouse · 15 Fanø skipper house (long, low, brick, hipped or half-hipped) · 16 summer house (wood) · 17 hotel / holiday flats · 18 windmill · 19 station / harbour building · 20 roof only (canopy) |
| `bFunction` | u16 | original register code (ALKIS Gebäudefunktion / BBR anvendelse) |
| `bYear` | u16 | construction year, 0 unknown |
| `bFloors` | u8 | full storeys (≥ 1, estimated from the eave height where unknown) |
| `bWallMat` | u8 | 0 plaster · 1 red brick · 2 yellow brick · 3 half-timber · 4 wood cladding · 5 concrete panel · 6 metal cladding · 7 stone · 8 glass · 9 whitewashed brick |
| `bWallColor` | u8×3 | sRGB albedo |
| `bRoofMat` | u8 | 0 clay / concrete tiles · 1 slate / fibre cement · 2 bitumen felt · 3 metal · 4 thatch · 5 gravel / flat · 6 green roof · 7 glass |
| `bSeed` | u16 | random seed |
| `bName` | i16 | index into `names`, −1 none |
| `bFlags` | u8 | 1 measured wall colour · 2 measured roof colour · 4 register material · 8 heated (chimney) · 16 landmark drawn by its own model |
| `bFirstSurf`, `bSurfCount` | u32, u16 | its surfaces |

Per surface `s…`: `sKind` u8 (0 wall · 1 pitched roof · 2 flat roof · 3 party wall shared with a neighbour, no windows · 4 underside and edge of an overhanging roof),
`sColor` u8×3 (sRGB, roofs: mean of the orthophoto without shadow; walls: 0,0,0 = use the building colour), `sFirstRing` u32,
`sRingCount` u8. Per ring: `rFirstVert` u32, `rCount` u16 (not closed; first ring outer, the rest holes). Vertices
`v` i16×3 in **2 cm** relative to the building origin `(bx, by, bz)`. Rings are planar and **counter-clockwise seen from
outside** (outward normal by the right-hand rule in the x-east / y-up / z-south frame). Walls reach down to `by` − 0.5 m.
Optional (Fanø, seen by the laser scanner): chimneys with `cOwner` u32 (building) and `cTop` f32×3 (middle of the top, relative to the building origin);
round gables over the doors of thatched houses with `dOwner` u32 (building) and `dAt` f32×6: x and z of the middle at the wall, width, depth
of the swelling into the roof, height of its foot and of its top above the roof slope (m).

## `satellite.webp`

256 × 33 px, lossless. What the colours of the live satellite mosaic mean around the area; the exact layout is in the header of
`steps/satellite_match.py`. Rows 0–31: a cube of 16³ satellite colours → colour on the aerial photo and share of open land, woods, heath.
Row 32: difference that is left along the four sides of the box (128 = none).

## `photo-means.json`

`{ "classes": { "<class id>": [r, g, b] } }`: mean linear colour of each land-cover class in the aerial photos (`steps/photo_means.py`).

## `trees/<cx>_<cz>.bin.gz`

meta: `{ "version": 1, "count": N, "cells": 8 }`. Trees are sorted by 128 m cell (`cell = cz8·8 + cx8`); `cellStart` u32×65.
`tx`, `tz` u16 (1/64 m from the chunk corner), `ty` i16 (ground height, 1/32 m, minus 0), `tHeight` u8 (0.2 m), `tRadius` u8 (0.1 m
crown radius), `tSpecies` u8, `tFlags` u8 (`species.json`), `tTint` u8 (0–255 relative brightness/hue of the crown in the photo, 128 neutral).

## `roads/<cx>_<cz>.bin.gz`

Surfaces that lie on the terrain with crisp edges: carriageways, pavements, kerbs, squares, paths, parking, platforms, rails.
meta: `{ "version": 3, "vertices": V, "triangles": T, "tops": t, "scale": [6 numbers] }`. The first t triangles are
the surfaces, the others vertical faces, shoulders and skirts. All sections are planes of bytes that compress well; readers:
`load_chunk` in steps/roads.py, `build` in world/roads.js.
- `index` u8×9T: 3T low, middle and high bytes of `next − index`, where `next` is the number of vertices used so far (0 = the next new vertex).
- `place` u8×18V: `px`, `py`, `pz`, `pu`, `pv`, `pw` one after the other, each as V low, V middle and V high bytes of the difference (modulo 2²⁴,
  signed) to the corner that stands before the vertex' first use in the index, in steps of 1 / `scale` m.
- `look` u8×9V: `pn` x, y, z (i8), `pMat`, `pMark`, `pEdge` × 4, one after the other, as differences to the same corner (modulo 256).

`px`, `pz` are chunk-relative; `pu`, `pv` metres (v along the road, u across from the left edge; squares: metres in x/z), `pw` = total width at the
vertex, 0 for areas, `pMat` u8
(0 asphalt road · 1 worn asphalt · 2 concrete slabs pavement · 3 clinker / block paving · 4 historic cobbles · 5 gravel · 6 dirt /
sand path · 7 kerb stone · 8 concrete · 9 rail ballast · 10 steel rail · 11 sleepers · 12 wooden boardwalk · 13 grass verge track ·
14 painted metal: bridge railings), `pMark` u8 (lane markings: 0 none · 1 dashed centre line · 2 solid centre line · 3 dashed centre +
edge lines · 4 zebra crossing · 5 parking bays · 6 cycle lane · 7 give-way line · 8 stop line), `pEdge` (what
lies beyond the left and right edge of the strip: open left, open right, kerb left, kerb right, 0–255; areas with `pw` = 0: x = 255 on a
free sloping rim). Roads lie 3 cm above the terrain, kerbs are 10 cm high with a visible vertical face, free edges slope
down over 22 cm, every outer edge has a skirt 35 cm down so nothing shows under it.
Yards, squares and parking areas take the height of the roads where they touch them, so there is no step between a street and the yard
beside it. The square in front of the ferry in Nordby is in no register: its slabs and cobbles are the polygons `HARBOUR` in
`steps/roads.py`, drawn after the aerial photo. In `steps/roads_net.py`, `MODELLED` lists rings where a model draws the ways, so they are cut there, and
`CHIPPINGS` car parks that are gravel whatever the map says.
Where the coordinates mean something else: give-way lines `pv` = 0 … 0.55 m from the line's front edge, `pu` from the left kerb seen
towards the junction; parking `pu` = distance from the aisle, `pv` along it, `pw` = 5; pavements and kerbs `pu` = distance from the
kerb, `pv` along the road.
`roads/index.json`: `{ "chunks": ["<cx>_<cz>", …], "count": triangles }`. `roads.meta.json`: sources, lengths, bridges.

## `ferry-route.json` (Fanø)

Centre line of the ferry Nordby–Esbjerg: `{ "points": [[x, z], …], "length": m, "berths": [{ "name", "x", "z", "heading" }] }`, area frame,
headings in degrees clockwise from north, pointing from the berth along the route.

## `water.bin.gz` (one file per area)

Inland water: `px`, `pz`, `py` f32 (area frame, not chunked), `index` u32, per vertex `wKind` u8 (0 lake · 1 pond · 2 canal · 3 stream ·
4 ditch · 5 bog pool · 6 harbour basin), `wFlow` i8×2 (flow direction × speed, 127 = 1 m/s), `wDepth` u8 (0.1 m). Level surfaces for
lakes and canals, draped ribbons for streams.

## `props.bin.gz` (one file per area, area frame)

Points: `kind` u8, `x`, `y`, `z`, `rot` f32, `scale` f32, `variant` u8, `label` i16 (−1 = none, otherwise index into the meta's `labels`). Lines: `lKind` u8,
`lFirst` u32, `lCount` u16, `lHeight` f32, `lVariant` u8, vertices `lx`, `ly`, `lz` f32. Points and lines are sorted by kind, then by cells of 256 m.
The meta holds the tables: `pointKinds`, `lineKinds`, `variants` (names per kind), `scale` (what `scale` means per kind), `points` and `lineRanges`
(`{ kind: [first, count] }`), `powerArms`, `labels`.

- `rot`: radians clockwise from north, the way the front looks. Signs face the driver, lamps lean over the road, towers and poles of overhead
  lines stand along the line, gates along the road.
- `scale`: total height (lamps, flagpoles, masts, towers, poles, trees, gravestones, statues, markers, buoys), hub height of a wind turbine (its `variant` is the
  rotor's diameter in metres), length (boats, bicycle stands), width (gates), diameter (boulders, fountains), otherwise 1.
- `y` is the ground, or the baked road or pavement the thing stands on. `ly` is the ground, for `power_line` the height of the lowest cross-arm;
  `powerArms` gives per variant the arms as `[height above the lowest, offsets of the conductors]`.
- `labels`: town, stop and street names (`"A\nB"`: two plates, `rot` along street A), speed limits, characters of the lights at sea.

## `landmarks.json`

`[{ "id", "name": {"en","de"}, "x", "y", "z", "rot", "model", "info": {"en","de"} }]` – places with their own model or label.

## `bunkers.json` (Fanø)

`[{ "x", "y", "z", "high", "ring": [x, z, …] }]` – bunkers that stand out of the sand: middle, lowest ground beside it, height above that, outline
relative to the middle (counter-clockwise seen from above, 0.9 m larger than in the map to stand clear of the mound the terrain keeps of it).

## `materials/`

`materials.json` (steps `materials.py`, `materials_foliage.py`, `materials_photos.py`) lists the sets `ground`, `facade` (walls and roofs), `bark`, `leaves` (twig cards
per tree species), `plants` (ground cover, crops, flowers) and `litter`: layer order, files, tile size in metres, mean albedo, sources; `use` maps
the material codes of roads, walls and roofs to layers, `leaves.species` the tree species to leaf, bark and winter-twig layers.
Every layer is a pair of 1024² WebPs, `<set>/<name>_a.webp` and `<set>/<name>_n.webp`. Alpha always holds data: decode with `premultiplyAlpha: 'none'`.

| Sets | `_a` | `_n` |
|---|---|---|
| ground, facade, bark | albedo RGB sRGB, A = height | RG = tangent normal x, y (OpenGL, y up), B = roughness, A = ambient occlusion |
| leaves, plants, litter | albedo RGB sRGB, A = coverage | RG = card normal x, y, B = light transmission, A = ambient occlusion |

Windows, doors, old brickwork and reed roofs of Fanø (`materials_photos.py`) are cut from photos on Wikimedia Commons under CC BY-SA 4.0: the results keep that
licence, `source` names photo and author. In the
pictures of windows and doors the height channel holds the share of glass (1 = pane, 0 = frame) instead of a height.

Cards: every layer has `cells` – `rect` (x, y, width, height as fractions **from the top left** of the image), `size` in metres, `pivot` (attachment
point from the left / bottom of the cell).

## `models/`

After changing either paint sheet, run `python3 tools/earth-pipeline/steps/model_ktx2.py` with Basis Universal 1.16.3 (`basisu`) on PATH. It creates the mipmapped UASTC versions `ferry.ktx2` and `danibo.ktx2`. Deploy the original WebPs alongside them for lower tiers, distant ferries and devices without a supported compressed format.

`ferry.webp` (step `ferry_paint.py`, drawn from nothing but the measurements in the script): the painted sides, front, tower, deck, seats and
railings of the ferry on one sheet of 4096 × 2048. RGB albedo sRGB; alpha 1 = glass, 0 = paint, on the railings 1 = solid, 0 = air. The table `REGIONS` with
the place and size of every part is the same in the step and in `world/landmarks/ferry.js`.

`danibo.webp` (step `danibo_paint.py`, drawn from scratch as well): lettering, frieze and rooms behind the large panes of the house at the quay of
Nordby, 2048 × 1024. Alpha as above; on the lettering 1 = paint, 0 = bare wall. `REGIONS` is the same in the step and in `world/landmarks/danibo.js`.

`coats.webp` is a 768 × 768 sRGB sheet shared by the land animals. The top half holds short fur, the bottom left
holds the fawn's spots and the bottom right holds breast and wing feathers. The skin coordinates are in
`world/landmarks/fauna.js`. Rebuild it from the repository root with `node tools/earth-pipeline/animal-coats.mjs`
and ImageMagick 7.

## `global/` – the planet away from the hero areas

Steps `steps/global_layers.py` (all of it) and `steps/global_height.py`. All rasters are plate carrée – column 0 at 180° W, row 0 at 90° N – unless noted.

- **`global.json`** – manifest: `layers` (files), `dayOfYear` of the four pictures, `height`: `{ file, encoding, maxZoom: 5, rows: { zoom: [y0, y1] },
  region: { maxZoom: 9, bbox: [W, S, E, N], tiles: { zoom: [x0, x1, y0, y1] } } }` (inclusive tile ranges; the bbox is that of z6–8).

- **`height.pmtiles`** – land *and* sea floor, metres above mean sea level. Same grid as the hero height tiles (259² corner-registered
  lossless WebP, one border sample) but **Terrarium encoding**: `H = R·256 + G + B/256 − 32768`. `B & 1` = covered by the **sea** (adds 4 mm to H:
  ignore it or mask it). Polders, marshes and lakes below 0 m do **not** have the flag: do not flood them. No vegetation channel.
  | Zooms | Tiles | Source |
  |---|---|---|
  | 0–5 | the whole world; z5 only rows 8–23 (± 66.5°), z4 only rows 2–13 (± 79.2°) – beyond, use the parent, it is already finer than z5 at the equator | GEBCO_2026 |
  | 6–8 | x 32–34, y 19–21 at z6 and all their children: 0–16.9° E, 48.9–58.8° N | Mapterhorn on land, EMODnet 2024 at sea |
  | 9 | x 256–275, y 153–173: 0–14.1° E, 49.8–58.4° N | same |

  Missing tiles → parent. The archive's metadata repeats this (`rows`, `regions`). Mercator ends at ± 85.05°: the caps are the client's
  (north: sea ice over −4000 m, south: ice at about +2800 m). Heights are rounded to steps that follow the relief (1 m … 128 m at z0–5, 0.25 m … 16 m
  at z6–9): for shading and silhouettes, not for measuring.
- **`day-jan.webp`, `day-apr.webp`, `day-jul.webp`, `day-oct.webp`** – 4096 × 2048, sRGB surface colour in the middle of that month (blend the two around the
  date), without clouds, atmosphere, relief shading or sun glint. Land and lakes: Blue Marble NG, graded. Sea: measured ocean colour. Snow and sea ice are in the picture.
- **`water.webp`** – 4096 × 2048 grey, linear: area fraction of water (sea, lakes, rivers) → sun glint. Ice shelves are land.
- **`ice.webp`** – 4096 × 2048 grey, linear: sea-ice concentration, a 2 × 2 atlas of 2048 × 1024 maps (top: Jan, Apr; bottom: Jul, Oct). Glint = `water · (1 − ice)`.
- **`night.webp`** – 4096 × 2048 grey, sRGB-encoded relative radiance of city lights (tint it yourself, ≈ 2700–4000 K).
- **`clouds.webp`** – 4096 × 2048 grey, linear opacity of one real cloud situation, fallback for live clouds.
- **`stars.bin.gz`** – LPB: `dir` f32×3N unit vectors, `mag`, `bv` f32×N, `hr` u16×N (Harvard Revised number), brightest first, ≤ 6.5 mag. Frame: equatorial J2000,
  x → RA 0h, y → RA 6h, z → north celestial pole.
- **`moon.webp`** – 1024 × 512 sRGB, relative albedo (scale to a mean of 0.12), selenographic 0° in the middle, east to the right.
- **`milkyway.webp`** – 2048 × 1024 sRGB, diffuse light of the Milky Way in **equatorial J2000**, seen from inside: `u = 0.5 − RA/360°` (mod 1, so RA grows to the *left*),
  `v = (90° − Dec)/180°` from the top. Linear value × 1/`scale` (meta) = the source's relative radiance. Bright stars are not in it.

## Optional local Fanø survey

`ref/skraafoto/baked/` is private to the development machine. `ground.json` lists the z17 keys whose subtrees have
512² WebP imagery through z19. `objects.json` lists the tree chunks, building chunk page offsets and each atlas page's name
and x/z bounds in scene metres. Texture arrays cache only the closest pages. Tree bundles use the normal schema.

Additional per-surface arrays in the building bundles

| Field | Type | Meaning |
| --- | --- | --- |
| `sSurvey` | f32×9 | Two affine rows mapping building-relative xyz1 to normalized UV, then a one-based local page number, zero for no photo |
| `sBounds` | u16×4 | Left, top, right, bottom texture bounds in texels on a 1024² page, excluding the gutter |
| `sBays` | f32×3 | Count, pitch and left edge of an observed row of window bays in wall coordinates, zero count for no confident fit |

The WebP atlas stores diffuse sRGB colour and visibility in alpha. The ordinary material fills gaps and supplies
close-up detail, normal maps, seasonal effects and lighting.
