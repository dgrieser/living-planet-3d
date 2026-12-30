# Fanø model budgets in Earth Explorer

**High quality · 30 December 2026.** The Fanø area includes the crossing and part of Esbjerg. Counts cover models the simulation can draw anywhere in this area, including optional driving, seasonal objects and wildlife. [Lübbecke](16-luebbecke-models.md) uses the same caps.

[Landmarks and animals](#landmarks-and-animals) · [Shopfronts](#shopfronts) · [Bunkers](#bunkers) · [Buildings](#buildings) · [Props](#props) · [Trees](#trees) · [Ground cover](#ground-cover) · [Roads](#roads) · [Water, terrain, driving and sky](#other-meshes) · [Texture sizes](#texture-sizes)

- **Triangles** are per model at full detail unless the table specifies a different unit. A model includes its attached parts. Smaller meshes replace some models at a distance. Shadow passes, reflections and repeated draws are excluded.
- **Texture budget** names the maps used. A façade pair is two shared 256 × 256 maps, about **0.67 MiB** together with mipmaps. Named sheets such as Village have their own sizes [below](#texture-sizes). Count each shared resource once, even when many rows reference it. **None** means no model-specific map or scan.
- **Ranges** give the smallest and largest measured variants. Placement counts show how often a model occurs across the area. A frame draws only the visible subset and can include overlapping detail levels.

## Texture caps for both areas

The **500 MB cap** (500,000,000 bytes, 476.84 MiB) covers resident asset textures for one loaded area at every quality level. The [automated check](../../scripts/check-earth-textures.mjs) counts full caches, all model sheets, both ferry sizes during a change, cockpit, sky, weather and orbital maps, plus 32 MiB for smaller tables, noise, lighting and working space. It runs with `npm run check:earth`. These capacity estimates exclude driver padding, CPU copies, geometry buffers, shadow maps and screen-space render targets.

| Tier | Fanø, MiB | Fanø with local Skråfoto, MiB | Lübbecke, MiB |
| --- | ---: | ---: | ---: |
| Eco | 270.72 | 278.72 | 236.21 |
| Low | 377.04 | 385.04 | 342.53 |
| Medium | 412.95 | 428.95 | 378.44 |
| High | 435.74 | 451.74 | 401.23 |
| Ultra | 437.85 | 453.85 | 403.34 |

Per-model limits apply to dedicated textures including mipmaps. Shared materials and atlases count once toward the area total. For signs the check also measures each face within the shared sheet. Values below round to two decimals.

| Category | Cap in MiB | Examples on High |
| --- | ---: | --- |
| Small props | 1.33 | Standard 256 × 256 sign face, 0.33 MiB |
| Street furniture | 2.67 | Information board map, 1.76 MiB |
| Animals | 5.33 | Coats, 0.75 MiB or Seal, 1.33 MiB |
| Buildings | 10.67 | Danibo, up to 2.67 MiB |
| Detailed landmarks | 21.33 | Village sheet shared across landmarks, 5.33 MiB |
| Hero models | 30.00 | Ferry, up to 13.33 MiB during a swap or cockpit, 9.74 MiB |

## Landmarks and animals

Each row covers one [landmark assembly](../../src/sims/earth/world/landmarks.js), one animal or one ship. The ship has a 2,820-triangle body and two 80-triangle ramps. Both ferries share the same geometry and paint. The mill includes its body (2,088), cap (748) and sails (1,644).

| Model name | Texture budget | Triangles |
| --- | --- | ---: |
| Nordby foreshore and old jetty | 1 façade pair | 75,226 |
| Fanø Skovlegeplads | 2 façade pairs | 50,796 |
| Feldberg’s Pirat Minigolf | 3 façade pairs + Village | 35,838 |
| Nordby quay and promenade | 3 façade pairs | 35,418 |
| Nordby marina | 1 façade pair + Village | 31,342 |
| Feriecenter Vesterhavet | 1 façade pair + Village | 22,766 |
| Nordby ferry terminal and ramps | 3 façade pairs | 16,377 |
| NY FORM | 2 façade pairs + Shops | 15,960 |
| Temposkoven playground | 2 façade pairs | 14,576 |
| Kikkebjerg summit and pilot hut | 3 façade pairs + Pilot | 13,961 |
| SuperBrugsen | 2 façade pairs + Shops | 10,022 |
| Nordby ferry square | 3 façade pairs | 9,192 |
| Pælebjerg lookout and stairs | 2 façade pairs | 7,996 |
| Harbour seal | Seal | 7,872 |
| Stoppestedet | 3 façade pairs + Shops | 7,570 |
| Danibo office and terrace | 7 façade pairs + Danibo | 6,825 |
| Rindby kite field | None | 5,603 |
| Highland cow, standing | Coats | 4,788 |
| Roe deer | Coats | 4,592 |
| Sønderho Church | 4 façade pairs | 4,493 |
| Sønderho Mill | 3 façade pairs | 4,480 |
| Pheasant | Coats | 4,404 |
| Roe deer fawn | Coats | 4,368 |
| Highland cow, lying | Coats | 4,308 |
| Rabbit | Coats | 4,000 |
| SPAR | Shops | 3,886 |
| Hønen beach approach | 1 façade pair | 3,430 |
| Fanø–Esbjerg ferry | Ferry | 2,980 |
| Let-Køb | 3 façade pairs + Shops | 2,233 |
| Nordby Church | 4 façade pairs | 1,943 |

The [Rindby kite field](../../src/sims/earth/world/landmarks/kites.js) uses one mesh. These parts are already included in its 5,603 triangles.

| Part | Texture budget | Triangles each | Pieces |
| --- | --- | ---: | ---: |
| Kite line | None | 24 | 20 |
| Delta kite | None | 35–101 | 9 |
| Diamond kite | None | 30–44 | 2 |
| Foil kite | None | 108–128 | 4 |
| Windsock or ring | None | 32–568 | 13 |
| Octopus kite | None | 414–478 | 2 |

## Shopfronts

These [ground-floor additions](../../src/sims/earth/world/landmarks/frontages.js) share the Village sheet with the marina, resort and minigolf course. Their 54,737 triangles across 65 shops exclude the surveyed building shells.

| Model name | Texture budget | Triangles |
| --- | --- | ---: |
| Admiral Strand | 2 façade pairs + Village | 494 |
| apotek | 2 façade pairs + Village | 434 |
| Art of Hair · Twilight Zone | 2 façade pairs + Village | 394 |
| Atelier Fenja | 3 façade pairs + Village | 554 |
| Beauty by B | 2 façade pairs + Village | 642 |
| Butik Hidalgo | 3 façade pairs + Village | 1,240 |
| BYGMA | 3 façade pairs + Village | 648 |
| Club Fanø | 2 façade pairs + Village | 638 |
| Dagli’Brugsen | 3 façade pairs + Village | 1,240 |
| danbolig | 2 façade pairs + Village | 554 |
| Den lille Ravbutik | 3 façade pairs + Village | 1,220 |
| Det Grønne Antikvariat | 2 façade pairs + Village | 638 |
| EDC | 3 façade pairs + Village | 614 |
| Esmark | 3 façade pairs + Village | 574 |
| Fanø Angus og Merino | 2 façade pairs + Village | 1,240 |
| Fanø Autoværksted | 2 façade pairs + Village | 648 |
| Fanø Boghandel | 3 façade pairs + Village | 618 |
| Fanø Bolsjer | 1 façade pair + Village | 234 |
| Fanø Chokolade | 2 façade pairs + Village | 1,200 |
| Fanø Cykler | 1 façade pair + Village | 910 |
| Fanø Farver | 3 façade pairs + Village | 648 |
| Fanø Glaspusteri | 3 façade pairs + Village | 1,240 |
| Fanø Keramik | 1 façade pair + Village | 146 |
| Fanø Lys | 3 façade pairs + Village | 1,250 |
| Fanø Skrædderi | 1 façade pair + Village | 812 |
| Fanø Vaffel & Bolsjehus | 2 façade pairs + Village | 1,240 |
| Fanø19 | 3 façade pairs + Village | 1,240 |
| Fanøkluden | 2 façade pairs + Village | 1,240 |
| Feriepartner | 2 façade pairs + Village | 584 |
| Fri BikeShop | 2 façade pairs + Village | 950 |
| FrkToft Keramik | 3 façade pairs + Village | 1,200 |
| Galleri Enggaard | 3 façade pairs + Village | 554 |
| Galleri Goldschmidt | 3 façade pairs + Village | 554 |
| Galleri og Gaver | 3 façade pairs + Village | 554 |
| Haven Fanø | 3 façade pairs + Village | 2,208 |
| Huset Fanø | 2 façade pairs + Village | 812 |
| Huset Ollie | 3 façade pairs + Village | 642 |
| Kaffehuset | 3 façade pairs + Village | 1,240 |
| Kites & Coffee | 2 façade pairs + Village | 598 |
| Kjøgx | 2 façade pairs + Village | 802 |
| Køkken 2 | 3 façade pairs + Village | 1,240 |
| Kollektionshuset | 2 façade pairs + Village | 822 |
| Kunstladen | 2 façade pairs + Village | 554 |
| Lorenzens Butik | 3 façade pairs + Village | 1,240 |
| Madsens Galleri | 3 façade pairs + Village | 554 |
| Mission Afrika | 2 façade pairs + Village | 812 |
| No 66 | 2 façade pairs + Village | 622 |
| Nybolig | 3 façade pairs + Village | 584 |
| Ravsmeden | 3 façade pairs + Village | 1,240 |
| Rikke Sandford | 3 façade pairs + Village | 812 |
| Salon Gabi | 2 façade pairs + Village | 434 |
| Salon Krøltoppen | 2 façade pairs + Village | 434 |
| SALT | 3 façade pairs + Village | 642 |
| Sanne’s Loppefund | 3 façade pairs + Village | 1,200 |
| Second Female | 2 façade pairs + Village | 812 |
| Silken | 1 façade pair + Village | 234 |
| Slagter Christiansen | 3 façade pairs + Village | 1,240 |
| Sønderho Gårdbutik | 2 façade pairs + Village | 1,200 |
| Tørw · Æ Klæg | 2 façade pairs + Village | 822 |
| Uldsnedkeren | 2 façade pairs + Village | 642 |
| Ulrik P | 1 façade pair + Village | 812 |
| Værftet | 2 façade pairs + Village | 1,220 |
| Vinlageret | 3 façade pairs + Village | 1,220 |
| WESTWIND | 2 façade pairs + Village | 857 |
| Zeezen | 3 façade pairs + Village | 1,240 |

## Bunkers

The renderer groups [113 bunkers](../../public/earth/fanoe/bunkers.json) into 22 meshes on a 1.5 km grid. Together they contain 44,952 triangles. Each name below gives the grid coordinates (x, z).

| Model name | Texture budget | Triangles | Bunkers |
| --- | --- | ---: | ---: |
| Field -2, -4 | 2 façade pairs | 8,414 | 21 |
| Field -2, -3 | 2 façade pairs | 5,404 | 12 |
| Field -3, -4 | 2 façade pairs | 4,333 | 10 |
| Field -1, -3 | 2 façade pairs | 3,921 | 7 |
| Field 1, -7 | 2 façade pairs | 3,188 | 6 |
| Field 0, 1 | 2 façade pairs | 3,063 | 11 |
| Field 0, -7 | 2 façade pairs | 2,554 | 6 |
| Field -1, -5 | 2 façade pairs | 1,997 | 5 |
| Field 1, -3 | 2 façade pairs | 1,820 | 4 |
| Field -2, -5 | 2 façade pairs | 1,742 | 5 |
| Field -1, 0 | 2 façade pairs | 1,500 | 5 |
| Field 0, -5 | 2 façade pairs | 1,111 | 3 |
| Field 0, 2 | 2 façade pairs | 1,099 | 4 |
| Field -1, -4 | 2 façade pairs | 1,030 | 3 |
| Field -1, -8 | 2 façade pairs | 994 | 2 |
| Field 1, 3 | 2 façade pairs | 904 | 2 |
| Field 2, -5 | 2 façade pairs | 721 | 2 |
| Field 1, -1 | 2 façade pairs | 294 | 1 |
| Field -1, -1 | 2 façade pairs | 245 | 1 |
| Field -3, -5 | 2 façade pairs | 228 | 1 |
| Field 1, 4 | 2 façade pairs | 200 | 1 |
| Field -2, -2 | 2 façade pairs | 190 | 1 |

## Buildings

The [building worker](../../src/sims/earth/world/houses/worker.js) leaves out 12 hidden or replaced structures from the [31,947 records](../../public/earth/fanoe/buildings.meta.json). The 31,935 remaining buildings share the façade library, face and opening tables. The House names sheet supplies lettering on 405 of them.

These are **per-building ranges** in the shipped data. Near includes the shell and both detail meshes. Middle includes the shell and first detail mesh. At High the detail cells reach about 115 m and 480 m respectively. Each column gives the total for that distance.

| Model name | Texture budget | Near triangles | Middle triangles | Shell triangles | Buildings |
| --- | --- | ---: | ---: | ---: | ---: |
| Garage | Façade | 14–1,571 | 14–385 | 10–272 | 11,944 |
| Detached house | Façade, some with House names | 44–4,391 | 26–2,276 | 10–1,934 | 8,324 |
| Canopy | Façade | 52–1,630 | 52–1,630 | 18–284 | 3,129 |
| Summer house | Façade, some with House names | 37–4,409 | 26–3,849 | 10–3,226 | 2,929 |
| Apartment block | Façade, some with House names | 43–25,845 | 31–8,926 | 10–1,017 | 1,435 |
| Hall | Façade | 19–12,665 | 19–1,905 | 10–471 | 1,229 |
| Row house | Façade | 52–7,810 | 42–2,164 | 12–1,483 | 992 |
| Captain’s house | Façade, some with House names | 143–7,605 | 42–5,215 | 14–4,405 | 688 |
| Barn | Façade, some with House names | 28–11,597 | 28–1,454 | 10–500 | 405 |
| Office | Façade | 78–23,867 | 28–3,627 | 10–617 | 311 |
| Shop | Façade, some with House names | 57–8,760 | 36–2,064 | 10–280 | 211 |
| Harbour building | Façade | 94–6,643 | 28–577 | 10–147 | 113 |
| Hotel | Façade, some with House names | 92–7,306 | 70–3,132 | 14–553 | 58 |
| Greenhouse | Façade | 10–84 | 10–84 | 10–34 | 44 |
| Farm | Façade, some with House names | 266–3,792 | 86–2,725 | 29–2,180 | 37 |
| Tower | Façade | 594–7,454 | 200–1,654 | 70–470 | 31 |
| Church | Façade | 72–4,661 | 59–726 | 12–199 | 29 |
| Old town house | Façade, some with House names | 94–7,822 | 50–616 | 24–286 | 25 |
| Timber house | Façade, some with House names | 2,571 | 497 | 220 | 1 |

The optional [local survey](../../src/sims/earth/data/sources.js) adds a cache of 22 photo layers on High. In the measured local dataset, 10,119 buildings reference roof or façade photos and 641 have a different near triangle count. The shipped figures above apply with the survey disabled.

## Props

Counts come from [Fanø placements](../../public/earth/fanoe/props.meta.json) after the [scene filters and additions](../../src/sims/earth/world/props.js), including 29 extra boats. Far uses the simpler mesh when available. Zero means the model drops out. Texture entries include the maps used across the variants of that row.

### Objects

Small props switch detail at about 60 m on High. Boats, buoys, masts and power towers switch at about 420 m. Christmas trees and outdoor table sets appear in different seasons. Flag cloth is separate from its pole.

| Model name | Texture budget | Near triangles | Far triangles | Objects |
| --- | --- | ---: | ---: | ---: |
| Beach marker, rescue number | 1 façade pair | 46 | 31 | 49 |
| Bench, backrest | 2 façade pairs | 288–296 | 64–88 | 432 |
| Bench, no backrest | 2 façade pairs | 188–196 | 36–60 | 40 |
| Bicycle stand | None | 160–2,160 | 80–1,080 | 108 |
| Bin, litter bin | None | 264 | 108 | 221 |
| Bin, recycling container | None | 252 | 72 | 55 |
| Boat, cutter | 1 façade pair | 274 | 220 | 6 |
| Boat, dinghy | 1 façade pair | 114 | 72 | 1 |
| Boat, motor boat | 1 façade pair | 202 | 160 | 46 |
| Boat, sailing yacht | 1 façade pair | 270 | 190 | 31 |
| Bollard, block | 1 façade pair | 28 | 12 | 16 |
| Bollard, mooring | None | 204 | 105 | 1,280 |
| Bollard, street | None | 112–272 | 49–119 | 77 |
| Buoy, beacon other | 1 façade pair | 42 | 21 | 15 |
| Buoy, beacon port | 1 façade pair | 70 | 35 | 62 |
| Buoy, beacon starboard | 1 façade pair | 42 | 21 | 29 |
| Buoy, cardinal n | None | 252 | 126 | 3 |
| Buoy, cardinal s | None | 252 | 126 | 3 |
| Buoy, cardinal w | None | 280 | 140 | 3 |
| Buoy, port | None | 224 | 112 | 16 |
| Buoy, safe water | None | 240 | 128 | 1 |
| Buoy, special | None | 184 | 100 | 13 |
| Buoy, starboard | None | 196 | 98 | 18 |
| Buoy, swim area | None | 84 | 42 | 14 |
| Bus shelter, glass | 1 façade pair | 336 | 192 | 56 |
| Bus shelter, hut | 3 façade pairs | 130 | 130 | 3 |
| Christmas tree | 1 façade pair + Leaves | 3,990 | 922 | 1 |
| Flagpole, advertising | 1 façade pair | 182 | 68 | 38 |
| Flagpole, coast | 1 façade pair | 182 | 68 | 1 |
| Flagpole, emblem | 1 façade pair | 182 | 68 | 1 |
| Flagpole, national flag | 1 façade pair | 182 | 68 | 273 |
| Flagpole, pennant | 1 façade pair | 182 | 68 | 1,100 |
| Fountain, basin | 1 façade pair | 522 | 254 | 2 |
| Gate, cycle barrier | None | 192 | 96 | 29 |
| Gate, field gate | 1 façade pair | 152 | 72 | 200 |
| Gate, lift gate | None | 112–172 | 96–156 | 12 |
| Gravestone, cross | 1 façade pair | 84 | 36 | 482 |
| Gravestone, low | 1 façade pair | 28 | 12 | 2,953 |
| Gravestone, upright | 2 façade pairs | 120 | 24 | 3,579 |
| Hunting stand | 2 façade pairs | 322–326 | 220–224 | 3 |
| Info board, board | 2 façade pairs + Traffic | 136 | 72 | 30 |
| Info board, map | 2 façade pairs + Traffic | 136 | 72 | 3 |
| Manhole, cover | 1 façade pair | 640 | 0 | 2,098 |
| Manhole, gully | None | 222 | 0 | 2,733 |
| Mast, chimney | 1 façade pair | 160 | 64 | 33 |
| Mast, crane | None | 2,220 | 1,196 | 1 |
| Mast, lattice | None | 2,356–3,892 | 1,276–2,044 | 8 |
| Mast, light beacon | None | 220 | 88 | 13 |
| Mast, observation tower | 2 façade pairs | 336–1,200 | 336–1,200 | 3 |
| Mast, tube | None | 228 | 192 | 34 |
| Picnic table | 1 façade pair | 300 | 84 | 208 |
| Playground, climbing frame | 1 façade pair | 320 | 160 | 17 |
| Playground, nest swing | 1 façade pair | 448 | 312 | 24 |
| Playground, sandpit | 1 façade pair | 114 | 50 | 63 |
| Playground, seesaw | 1 façade pair | 204 | 96 | 10 |
| Playground, slide | None | 364 | 176 | 10 |
| Playground, spring rider | None | 476 | 67 | 46 |
| Playground, swing | 1 façade pair | 168 | 96 | 77 |
| Playground, tower | 1 façade pair | 488 | 180 | 78 |
| Power tower, 110 kV donau | 1 façade pair | 2,848–3,104 | 1,120–1,248 | 5 |
| Power tower, 110 kV one level | 1 façade pair | 2,656 | 928 | 1 |
| Power tower, 60 kV | 1 façade pair | 3,168–3,296 | 1,440–1,504 | 8 |
| Statue, anchor | 1 façade pair | 224 | 208 | 1 |
| Statue, sculpture | 1 façade pair | 350 | 126 | 49 |
| Statue, stone | 1 façade pair | 236 | 68 | 20 |
| Statue, war memorial | 1 façade pair | 76 | 44 | 1 |
| Street cabinet, cabinet | 1 façade pair | 92 | 36 | 176 |
| Street cabinet, charging post | None | 52 | 36 | 94 |
| Street lamp, arm | None | 206 | 90 | 1,905 |
| Street lamp, floodlight | None | 188 | 92 | 97 |
| Street lamp, lantern | None | 504 | 216 | 464 |
| Street lamp, post top | None | 564 | 184 | 9,206 |
| Table set, parasol | 1 façade pair | 644 | 268 | 8 |
| Table set, plain | 1 façade pair | 570 | 194 | 41 |
| Traffic light, pedestrian | None | 210 | 90 | 234 |
| Traffic light, vehicle | None | 314 | 114 | 412 |
| Traffic sign, bus stop | Traffic | 88 | 88 | 269 |
| Traffic sign, crossing | Traffic | 56 | 56 | 118 |
| Traffic sign, give way | Traffic | 36 | 36 | 588 |
| Traffic sign, guidepost | 1 façade pair | 88 | 88 | 15 |
| Traffic sign, level crossing | Traffic | 56 | 56 | 48 |
| Traffic sign, priority road | Traffic | 40 | 40 | 12 |
| Traffic sign, speed limit | Traffic | 136 | 64 | 42 |
| Traffic sign, street name | Traffic | 56 | 56 | 930 |
| Traffic sign, town | Traffic | 80 | 80 | 17 |
| Wind turbine | None | 630 | 630 | 216 |

### Flag cloth

All five patterns use the same 22 × 7 grid. The four additional national flags stand on the restaurant terrace.

| Model name | Texture budget | Triangles | Placements |
| --- | --- | ---: | ---: |
| Flag, banner | None | 308 | 38 |
| Flag, coast | None | 308 | 1 |
| Flag, dannebrog | None | 308 | 277 |
| Flag, emblem | None | 308 | 1 |
| Flag, pennant | None | 308 | 1,100 |

### Fences, hedges and edges

[Line segments](../../src/sims/earth/world/props/lines.js) are up to 8 m long for hedges and 16 m for the other types. A board fence keeps its base and adds 12 triangles up close.

| Model name | Texture budget | Near triangles | Far triangles | Segments |
| --- | --- | ---: | ---: | ---: |
| Dike edge, toe | 1 façade pair | 48–276 | 48–276 | 588 |
| Fence metal, bars | None | 14–84 | 14–84 | 10,262 |
| Fence metal, high security | None | 2–52 | 2–52 | 320 |
| Fence wire, mesh | None | 8–58 | 8–58 | 9,873 |
| Fence wire, pasture | 1 façade pair | 2–42 | 2–42 | 1,604 |
| Fence wood, boards | 1 façade pair | 22–92 | 10–80 | 3,183 |
| Fence wood, pickets | 1 façade pair | 42–1,172 | 2 | 7,440 |
| Fence wood, rails | 1 façade pair | 12–72 | 12–72 | 7,949 |
| Groyne, stone | 1 façade pair | 12–276 | 12–276 | 52 |
| Guard rail, steel | None | 12–72 | 12–72 | 305 |
| Hedge, deciduous | Leaves | 98–4,900 | 10–42 | 51,473 |
| Hedge, evergreen | Leaves | 106–4,908 | 10–42 | 42,956 |
| Wall brick | 2 façade pairs | 20 | 20 | 5,561 |
| Wall stone | 2 façade pairs | 20 | 20 | 477 |

### Overhead wires

Each span carries seven wires with 14 quads each. Towers are included under Objects.

| Model name | Texture budget | Triangles | Placements |
| --- | --- | ---: | ---: |
| Power line, 110 kV donau | None | 196 | 6 |
| Power line, 110 kV one level | None | 196 | 2 |
| Power line, 60 kV | None | 196 | 8 |

## Trees

The [tree worker](../../src/sims/earth/world/flora/worker.js) selects 25 growth templates for 17 species groups across 1,326,599 placements. The same template can use different leaves and bark. The two names in the texture column each refer to a shared 256 × 256 pair. Seasonal twig and dry-leaf maps also come from the Leaves array.

**Full** counts the generated sprays and branch sections at template size, each with eight triangles at closest detail. **Submitted** counts the fixed-size [instance buffers](../../src/sims/earth/world/trees.js) for that detail level, including unused slots. Actual detail depends on size and distance. A distant tree uses a two-triangle billboard and the shared Tree impostors atlas.

| Model name | Template and form | Leaf / bark | Full triangles | Submitted triangles | Placements |
| --- | --- | --- | ---: | ---: | ---: |
| Alder | 18 · Alder | Alder / spruce | 11,168 | 77,088 | 30,140 |
| Ash | 14 · Ash, open | Ash / oak | 29,976 | 77,088 | 2,681 |
| Ash | 15 · Ash, forest | Ash / oak | 13,736 | 77,088 | 4,432 |
| Birch | 12 · Birch, open | Birch / birch | 10,032 | 77,088 | 12,864 |
| Birch | 13 · Birch, forest | Birch / birch | 6,648 | 77,088 | 33,915 |
| Broadleaf | 4 · Oak, open | Lime / oak | 55,288 | 84,928 | 6,838 |
| Broadleaf | 5 · Oak, forest | Lime / oak | 21,992 | 77,088 | 5,442 |
| Broadleaf | 14 · Ash, open | Lime / oak | 29,976 | 77,088 | 6,924 |
| Broadleaf | 15 · Ash, forest | Lime / oak | 13,736 | 77,088 | 5,507 |
| Broadleaf | 16 · Maple, open | Lime / oak | 45,760 | 84,928 | 7,119 |
| Broadleaf | 17 · Maple, forest | Lime / oak | 22,944 | 77,088 | 5,710 |
| Broadleaf | 19 · Lime, open | Lime / oak | 36,096 | 77,088 | 6,975 |
| Broadleaf | 20 · Lime, forest | Lime / oak | 22,384 | 77,088 | 5,466 |
| Dune shrub | 31 · Dune shrub | Willow / spruce | 3,680 | 77,088 | 267,901 |
| Evergreen shrub | 32 · Evergreen shrub | Laurel / beech | 6,448 | 77,088 | 120,368 |
| Hawthorn | 24 · Hawthorn | Hawthorn / spruce | 13,584 | 77,088 | 14,500 |
| Hedge | 30 · Hedge | Hornbeam / beech | 7,376 | 77,088 | 103,762 |
| Lime | 19 · Lime, open | Lime / oak | 36,096 | 77,088 | 1,207 |
| Lime | 20 · Lime, forest | Lime / oak | 22,384 | 77,088 | 336 |
| Lodgepole pine | 9 · Scots pine, forest | Pine / pine | 17,984 | 77,088 | 63,261 |
| Lodgepole pine | 10 · Scots pine, open | Pine / pine | 31,184 | 77,088 | 17,902 |
| Maple | 16 · Maple, open | Maple / spruce | 45,760 | 84,928 | 12,404 |
| Maple | 17 · Maple, forest | Maple / spruce | 22,944 | 77,088 | 1,964 |
| Mountain pine | 25 · Mountain pine | Pine / spruce | 13,096 | 77,088 | 252,396 |
| Mountain pine | 26 · Mountain pine | Pine / spruce | 13,104 | 77,088 | 168,580 |
| Oak | 4 · Oak, open | Oak / oak | 55,288 | 84,928 | 8,910 |
| Oak | 5 · Oak, forest | Oak / oak | 21,992 | 77,088 | 19,319 |
| Poplar | 21 · Poplar, column | Lime / oak | 14,640 | 77,088 | 156 |
| Poplar | 22 · Poplar | Lime / oak | 29,208 | 84,928 | 7,769 |
| Scots pine | 9 · Scots pine, forest | Pine / pine | 17,984 | 77,088 | 23,270 |
| Scots pine | 10 · Scots pine, open | Pine / pine | 31,184 | 77,088 | 7,114 |
| Sitka spruce | 6 · Spruce, forest | Spruce / spruce | 19,496 | 84,928 | 24,162 |
| Sitka spruce | 7 · Spruce, forest | Spruce / spruce | 16,376 | 84,928 | 22,791 |
| Sitka spruce | 8 · Spruce, open | Spruce / spruce | 29,328 | 84,928 | 14,695 |
| Willow | 23 · Willow | Willow / oak | 20,352 | 77,088 | 39,819 |

## Ground cover

A [plant card](../../src/sims/earth/world/cover/materials.js) is a small textured mesh. All varieties share the same shapes. The shader skips short plants in the outer rings.

| Model name | Texture budget | Triangles | Unit |
| --- | --- | ---: | --- |
| Individual grass blade | Plant mixtures | 7 | Per blade |
| Near plant card | Plants + plant tables | 8 | Per card |
| Middle plant card | Plants + plant tables | 4 | Per card over 0.1 m |
| Far plant card | Plants + plant tables | 2 | Per card over 0.45 m |

The [seasonal table](../../src/sims/earth/world/cover/table.js) selects these 44 pictures over a year for the [mapped Fanø classes](../../public/earth/fanoe/landcover.meta.json). Each row uses one pair in Plants.

| Plants layer | Card names |
| --- | --- |
| Grass | lawn 0, lawn 1, meadow, meadow seeds, withered |
| Marram | marram 0, marram 1, marram flower, marram winter |
| Reed | reed 0, reed 1, reed winter 0, reed winter 1 |
| Heath | heather flower, heather, crowberry, cotton grass |
| Fern | bracken, bracken dead, male fern, bramble |
| Flowers | dandelion, dandelion clock, daisy, clover white, clover red, buttercup, wood anemone, cow parsley, sea lavender, thrift, sea aster, glasswort, sea purslane, poppy, cornflower, nettle |
| Crops | wheat ripe, barley green |
| Field | wheat young 0, wheat young 1, beet 0, beet 1, stubble |

## Roads

These counts cover **all 111 chunks** grouped by [surface](../../src/sims/earth/world/roads.js). The full mesh has 1,568,726 triangles. Beyond 260 m the renderer can omit the vertical faces. Nordby markings share a lookup texture and add no geometry.

| Model name | Texture budget | All triangles | Top triangles |
| --- | --- | ---: | ---: |
| Worn asphalt | Ground, asphalt worn | 558,635 | 260,867 |
| Gravel | Ground, gravel fine | 357,659 | 133,481 |
| Dirt | Ground, dirt | 251,657 | 87,539 |
| Kerb | Ground, concrete | 102,567 | 43,897 |
| Asphalt road | Ground, asphalt | 84,092 | 39,250 |
| Slabs | Ground, paving slabs | 54,205 | 54,205 |
| Steel rail | Ground, concrete | 45,660 | 0 |
| Painted metal | Ground, concrete | 30,608 | 0 |
| Grass track | Ground, dirt | 28,956 | 10,140 |
| Clinker | Ground, paving blocks | 26,803 | 13,555 |
| Ballast | Ground, ballast | 14,423 | 4,965 |
| Concrete | Ground, concrete | 5,771 | 839 |
| Cobbles | Ground, cobblestone | 4,300 | 2,514 |
| Boardwalk | Ground, dirt | 3,390 | 146 |

## Other meshes

The [driving view](../../src/sims/earth/drive/cockpit.js) contains 92,402 triangles plus two for wet glass. Its mirrors reuse the loaded road, building and ferry geometry. [Terrain and sea](../../src/sims/earth/world/terrain.js) counts include tile skirts. Inland water totals cover the entire area. The Sun, clouds and other shader effects have no separate object mesh.

| Model name | Texture budget | Triangles | Unit |
| --- | --- | ---: | --- |
| Scénic III cabin and body | Trim grain + Legends + Instruments + Mirror view | 79,436 | Fixed assembly |
| Scénic III steering wheel | Trim grain + Legends + Wheel leather | 12,966 | Rotating assembly |
| Scénic III windshield film | Windshield | 2 | Wet glass overlay |
| Mirror tree crown | None | 80 | Per tree |
| Mirror tree trunk | None | 20 | Per tree |
| Mirror ground plane | None | 2 | Rear view |
| Terrain tile | Ground + Photos + land data | 4,992 | 48 × 48 grid with skirts |
| Near sea tile | Waves + Foam + Shore + land data | 4,992 | Zoom 16 and up |
| Far sea tile | Waves + Foam + Shore + land data | 640 | Zoom below 16 |
| Lake | Waves + Foam | 70,331 | Whole area |
| Pond | Waves + Foam | 173,786 | Whole area |
| Stream | Waves + Foam | 394,368 | Whole area |
| Ditch | Waves + Foam | 34,968 | Whole area |
| Lamp glow | None | 2 | Per light |
| Night sky background | Milky Way | 2 | Full-screen quad |
| Moon disc | Moon | 2 | One quad |
| Star or planet | None | 2 | Per point of light |
| Reflection sky dome | Shared sky lighting | 2,976 | Environment capture |
| Raindrop | None | 2 | Per sprite |
| Snowflake | None | 2 | Per sprite |
| Splash | None | 2 | Per sprite |
| Lightning segment | None | 2 | Per sprite |

## Texture sizes

**MiB** estimates texel storage at High, using the listed formats and mip levels. Layer counts include both maps in each scan pair. These are resource sizes or pool capacities. Loading depends on mode, location and distance. They exclude driver padding, staging buffers, shadows, post-processing and other frame-dependent allocations.

The five [scan libraries](../../public/earth/materials/materials.json) use **30 MiB** at Eco, **52 MiB** at Low, **68 MiB** at Medium and **76 MiB** at High and Ultra. The latter two include three 512² pairs for nearby ground surfaces. Their quadrants occupy 24 extra layers of the existing 256² arrays. Plant cards stay at 512² from Medium up. The [terrain streamer](../../src/sims/earth/world/terrain.js) prioritises nearby tiles and uses movement to anticipate the next view.

Eco keeps 256² scans for ground and grass, with 128² aerial photos, façade, bark and leaf textures. It uses 32² views for distant trees and 1024 × 512 global maps. The automated test checks a 280 MiB asset ceiling for Eco, including the optional local survey.

The two ferries and their mirror views use one sheet at a time. Above 220 projected pixels the nearer hull requests detailed paint. Below 150 pixels both revert to the distant sheet. On High and Ultra, supported devices transcode the [KTX2 assets](../../tools/earth-pipeline/steps/model_ktx2.py) to GPU blocks. The allocation check charges the larger WebP fallback plus the distant sheet.

The ground keeps its seasonal globe maps and masks through landing. Below 2 km in the local area it releases these textures once the flight ends and the terrain upload queue drains. They reload above 2.5 km or on leaving the local area. On ascent distant landmarks release their paint and the tree atlas is discarded. Driving textures live for the duration of a drive.

| Texture or pool | Pixels per layer | Layers | Format | Mip levels | MiB | Used by |
| --- | --- | ---: | --- | ---: | ---: | --- |
| Façade | 256 × 256 | 46 | RGBA8 | 9 | 15.33 | Buildings, landmarks and props |
| Ground | 256 × 256 | 76 | RGBA8 | 9 | 25.33 | Terrain, roads and paths |
| Leaves | 256 × 256 | 32 | RGBA8 | 9 | 10.67 | Trees, shrubs, hedges and Christmas tree |
| Bark | 256 × 256 | 10 | RGBA8 | 9 | 3.33 | Trees and shrubs |
| Plants | 512 × 512 | 16 | RGBA8 | 10 | 21.33 | Grass, crops, flowers and scrub |
| Ferry, close | 3072 × 1536 | 1 | Compressed | 12 | 6.00 | Both hulls and mirror views |
| Ferry, close fallback | 2048 × 1024 | 1 | RGBA8 | 12 | 10.67 | Alternative to compressed paint |
| Ferry, distant | 1024 × 512 | 1 | RGBA8 | 11 | 2.67 | Small projected hulls |
| Village | 1024 × 1024 | 1 | RGBA8 | 11 | 5.33 | Shopfronts, minigolf, resort and marina |
| Danibo | 1024 × 512 | 1 | Compressed or RGBA8 | 11 | 0.67 or 2.67 | Office signs and windows |
| Shops | 768 × 512 | 1 | RGBA8 | 10 | 2.00 | Five custom shops and restaurants |
| Pilot | 512 × 512 | 1 | RGBA8 | 10 | 1.33 | Kikkebjerg pilot hut |
| Coats | 384 × 384 | 1 | RGBA8 | 9 | 0.75 | Deer, fawns, rabbits, pheasants and cattle |
| Seal | 512 × 512 | 1 | RGBA8 | 10 | 1.33 | All harbour seals |
| Traffic | 2048 × 1024 | 1 | RGBA8 | 12 | 10.67 | Road signs and information boards |
| House names | 4096 × 512 | 1 | R8 | 13 | 2.67 | Lettering on generated buildings |
| House faces | 256 × 256 | 11 | RGBA32F | 1 | 11.00 | Walls, roofs and openings |
| House openings | 256 × 256 | 18 | RGBA8 | 1 | 4.50 | Windows, doors and shopfronts |
| Survey photos | 512 × 512 | 12 | RGBA8 | 10 | 16.00 | Skråfoto cache, two levels uploaded (local only) |
| Tree impostors | 384 × 384 | 32 | RGBA8 | 9 | 24.00 | Distant tree colour and shape, 16 pairs of 36 views |
| Tree geometry | 185 × 185 | 33 | RGBA32F | 1 | 17.23 | Branches and sprays, one layer per template |
| Plant mixtures | 66 × 192 | 1 | RGBA32F | 1 | 0.19 | Seasonal ground cover |
| Plant cards | 3 × 48 | 1 | RGBA32F | 1 | 0.002 | Plant shape and colour records |
| Surface noise | 256 × 256 | 1 | RGBA8 | 9 | 0.33 | Weathering and fine surface detail |
| Photos | 256 × 256 | 128 | RGBA8 | 9 | 42.67 | Terrain imagery cache |
| Tile grids | 33 × 33 | 256 | RGBA32F | 1 | 4.25 | Terrain and sea coordinates |
| Heights | 259 × 259 | 128 | RG8 | 1 | 16.38 | Terrain elevations with borders |
| Surfaces | 257 × 257 | 128 | RGBA8 | 1 | 32.25 | Terrain surface data |
| Land cover | 512 × 512 | 64 | RG8 | 1 | 32.00 | Terrain classes and fields |
| Road markings | 256 × 94 | 1 | RGBA32F | 1 | 0.37 | Nordby paint segments |
| Foam | 512 × 512 | 1 | RGBA8 | 10 | 1.33 | Sea and inland water |
| Wave slopes | 256 × 256 | 5 | RGBA16F | 9 | 3.33 | Wave and ripple slopes |
| Wave displacement | 128 × 128 | 3 | RGBA16F | 1 | 0.38 | Sea surface |
| Shore | 694 × 1214 | 1 | RGBA16F | 1 | 6.43 | Fanø surf grid |
| Milky Way | 2048 × 1024 | 1 | RGBA8 | 12 | 10.67 | Night sky |
| Moon | 1024 × 512 | 1 | RGBA8 | 11 | 2.67 | Lunar surface |
| Seasonal globe | 2048 × 1024 | 2 | RGBA8 | 12 | 21.33 | Two adjacent seasons |
| Globe masks | 2048 × 1024 | 1 | RGBA8 | 12 | 10.67 | Water, ice and night lights |
| Cloud map | 2048 × 1024 | 1 | RGBA8 | 12 | 10.67 | Orbital cloud cover |
| Live infrared | 2048 × 1024 | 1 | R8 | 1 | 2.00 | Satellite observation |
| Cloud fallback | 4096 × 2048 | 1 | R8 | 1 | 8.00 | Offline cloud cover |
| Clear sky | 1024 × 512 | 1 | RG8 | 1 | 1.00 | Infrared background |
| Cloud weather and high clouds | 1024 × 1024 | 2 | RGBA8 | 11 | 10.67 | Cloud patterns |
| Cloud shape | 128 × 128 | 128 | RG8 | 1 | 4.00 | Volume slices |
| Cloud detail | 64 × 64 | 64 | RG8 | 1 | 0.50 | Volume slices |
| Trim grain | 128 × 128 | 1 | RGBA8 | 8 | 0.083 | Upholstery, steering wheel and grille |
| Legends | 1024 × 512 | 1 | RGBA8 | 11 | 2.67 | Switch lettering |
| Instruments | 1024 × 192 | 1 | RGBA8 | 11 | 1.00 | Dashboard and navigation display |
| Wheel leather | 2048 × 256 | 1 | RGBA8 | 12 | 2.67 | Steering wheel rim |
| Windshield | 1200 × 720 | 1 | RGBA8 | 1 | 3.30 | Rain and wiper film |
| Mirror view | 156 × 48 | 1 | RGBA8 | 1 | 0.029 | Both wing mirrors, colour only |

### How the counts were measured

For each fixed mesh, divide the index count by three, or the vertex count by three for unindexed geometry. Count all children once per assembly. For props, evaluate both detail levels for the actual variants, dimensions and seeds. For houses, measure each building’s contribution to the shell and generate both detail meshes. For trees, use the worker seed and [High limits](../../src/sims/earth/world/flora/tables.js). For roads and water, count the indexed faces of the decoded bundles by material or water class.

For texture memory, sum width × height × bytes per texel over the mip levels and layers, then divide by 1,048,576. The [material loader](../../src/sims/earth/core/materials.js) allocates separate colour and normal arrays. A shared pair occupies one layer in each array regardless of how many objects use it.
