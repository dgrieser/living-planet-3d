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
- **Size budget** (committed to git, served by GitHub Pages): all areas together ≤ 300 MB, no single file > 48 MB.
- Every step writes `public/earth/<area>/<kind>.meta.json`: `{ "product", "created", "sources": [{ "name", "licence",
  "attribution", "date" }], "stats": {…} }`. No key, no user name, no local path in any output.

## Raster archives (PMTiles v3, web-mercator XYZ, see `lp/tiles.py` for the exact encodings)

| File | Zooms | Content |
|---|---|---|
| `height.pmtiles` | 13–16 everywhere in the box, 17 in the focus zones | 259² lossless WebP: H (land *and* sea floor, bare earth), B = vegetation height |
| `class.pmtiles` | 13–17 (17 = 0.37 m px in the whole box; sea-only tiles may stop at 14) | 512² lossless WebP: class id, field id, row direction. Lower zooms by majority |
| `ortho.pmtiles` (split into `ortho-<n>.pmtiles` if > 48 MB, listed in `ortho.json`) | 13–17 everywhere on land, 18 focus zones, 19 village / town cores; open water ≤ 15 | 512² WebP photo, colour-calibrated |

Focus zones – Lübbecke: old town and its surroundings, the Reineberg–Wurzelbrink–Kniebrink ridge, Gehlenbeck, the canal
port, the Großes Torfmoor. Fanø: Nordby, Rindby, Fanø Bad with the beach, Sønderho, Pælebjerg, the south tip Hønen.

## `buildings/<cx>_<cz>.bin.gz`

meta: `{ "version": 1, "count": N, "names": ["St.-Andreas-Kirche", …] }`. Struct of arrays.

Per building `b…` (length N):

| Section | Type | Meaning |
|---|---|---|
| `bx`, `bz` | f32 | origin (footprint centroid), chunk-relative |
| `by` | f32 | base height: lowest terrain under the footprint |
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

Per surface `s…`: `sKind` u8 (0 wall · 1 pitched roof · 2 flat roof · 3 party wall shared with a neighbour, no windows),
`sColor` u8×3 (sRGB, roofs: mean of the orthophoto without shadow; walls: 0,0,0 = use the building colour), `sFirstRing` u32,
`sRingCount` u8. Per ring: `rFirstVert` u32, `rCount` u16 (not closed; first ring outer, the rest holes). Vertices
`v` i16×3 in **2 cm** relative to the building origin `(bx, by, bz)`. Rings are planar and **counter-clockwise seen from
outside** (outward normal by the right-hand rule in the x-east / y-up / z-south frame). Walls reach down to `by` − 0.5 m.

## `trees/<cx>_<cz>.bin.gz`

meta: `{ "version": 1, "count": N, "cells": 8 }`. Trees are sorted by 128 m cell (`cell = cz8·8 + cx8`); `cellStart` u32×65.
`tx`, `tz` u16 (1/64 m from the chunk corner), `ty` i16 (ground height, 1/32 m, minus 0), `tHeight` u8 (0.2 m), `tRadius` u8 (0.1 m
crown radius), `tSpecies` u8, `tFlags` u8 (`species.json`), `tTint` u8 (0–255 relative brightness/hue of the crown in the photo, 128 neutral).

## `roads/<cx>_<cz>.bin.gz`

Surfaces that lie on the terrain with crisp edges: carriageways, pavements, kerbs, squares, paths, parking, platforms, rails.
meta: `{ "version": 1, "vertices": V, "triangles": T }`. `px`, `pz` f32 (chunk-relative), `py` f32, `pu`, `pv` f32 (metres: v along
the road, u across from the left edge; squares: metres in x/z), `pw` f32 (total width at the vertex, 0 for areas), `pMat` u8
(0 asphalt road · 1 worn asphalt · 2 concrete slabs pavement · 3 clinker / block paving · 4 historic cobbles · 5 gravel · 6 dirt /
sand path · 7 kerb stone · 8 concrete · 9 rail ballast · 10 steel rail · 11 sleepers · 12 wooden boardwalk · 13 grass verge track),
`pMark` u8 (lane markings: 0 none · 1 dashed centre line · 2 solid centre line · 3 dashed centre + edge lines · 4 zebra crossing ·
5 parking bays · 6 cycle lane), `pn` i8×3 (normal), `index` u32×3T. Roads lie 3 cm above the terrain, kerbs are 10 cm high with a
visible vertical face, every outer edge has a skirt 35 cm down so nothing shows under it.

## `water.bin.gz` (one file per area)

Inland water: `px`, `pz`, `py` f32 (area frame, not chunked), `index` u32, per vertex `wKind` u8 (0 lake · 1 pond · 2 canal · 3 stream ·
4 ditch · 5 bog pool · 6 harbour basin), `wFlow` i8×2 (flow direction × speed, 127 = 1 m/s), `wDepth` u8 (0.1 m). Level surfaces for
lakes and canals, draped ribbons for streams.

## `props.bin.gz` (one file per area, area frame)

Points: `kind` u8, `x`, `y`, `z`, `rot` f32 (radians clockwise from north), `scale` f32, `variant` u8. Lines: `lKind` u8, `lFirst` u32, `lCount` u16,
`lHeight` f32, `lVariant` u8, vertices `lx`, `ly`, `lz` f32. Kind tables are in the bundle's meta: `pointKinds`, `lineKinds` (names).
Point kinds: `street_lamp, bench, bin, traffic_sign, traffic_light, bus_shelter, bollard, post_box, info_board, flagpole, mast, power_tower,
power_pole, wind_turbine, statue, fountain, playground, picnic_table, manhole, boulder, beach_marker, buoy, boat, table_set, christmas_tree, bicycle_stand`.
Line kinds: `fence_wood, fence_wire, fence_metal, wall_brick, wall_stone, hedge, power_line, guard_rail, dike_edge, groyne`.

## `landmarks.json`

`[{ "id", "name": {"en","de"}, "x", "y", "z", "rot", "model", "info": {"en","de"} }]` – places with their own model or label.

## `materials/`

`ground-albedo.webp` / `ground-normal.webp` …: see `materials/materials.json` (written by the materials step): for every material name of
`classes.json` plus the facade, roof, bark and leaf sets: files, layer order, tile size in metres, mean albedo.
Albedo RGB sRGB + height in A; normal maps: RG = tangent normal x, y (OpenGL, y up), B = roughness, A = ambient occlusion.
