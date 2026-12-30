# Lübbecke model budgets in Earth Explorer

**High quality · 30 December 2026.** The [same texture caps](15-fanoe-models.md#texture-caps-for-both-areas) apply to Lübbecke and Fanø. Lübbecke budgets **401.23 MiB of 476.84 MiB (500 MB)** including a 32 MiB reserve. Most models use shared maps or vertex colours. A façade pair occupies 0.67 MiB in the shared arrays, including mipmaps. Count it once across all instances.

[Landmarks](#landmarks) · [Buildings](#buildings) · [Props](#props) · [Trees](#trees) · [Ground cover](#ground-cover) · [Roads](#roads) · [Water](#water) · [Shared models](#shared-models)

## Landmarks

The four [named landmarks](../../public/earth/luebbecke/landmarks.json) use the shared façade library. Their dedicated texture cost is zero. Each mill includes its body, rotating cap and sails.

| Model name | Texture budget | Triangles |
| --- | --- | ---: |
| St Andrew’s Church | 5 façade pairs | 11,405 |
| Königsmühle, Eilhausen | 3 façade pairs | 5,476 |
| Struckhof windmill | 2 façade pairs | 3,116 |
| Watchtower on the Wurzelbrink | 2 façade pairs | 1,750 |

## Buildings

The [building worker](../../src/sims/earth/world/houses/worker.js) draws 33,195 of the [33,197 records](../../public/earth/luebbecke/buildings.meta.json) as generated buildings. They share the façade library and 30 MiB of face and opening tables. The 483 buildings with lettering share one 1024 × 1024 single-channel atlas (1.33 MiB).

Each column gives the total triangle count per building at that distance. Near adds both detail meshes to the shell. Middle includes the first detail mesh. The High ranges are about 115 m and 480 m respectively.

| Model name | Texture budget | Near triangles | Middle triangles | Shell triangles | Buildings |
| --- | --- | ---: | ---: | ---: | ---: |
| Garage | Façade | 8–2,586 | 8–1,671 | 4–423 | 11,300 |
| Detached house | Façade, some with House names | 24–12,064 | 12–3,666 | 4–486 | 11,221 |
| Canopy | Façade | 32–1,464 | 32–1,464 | 8–408 | 5,519 |
| Barn | Façade | 10–7,974 | 9–1,689 | 4–284 | 1,482 |
| Farm | Façade, some with House names | 496–15,705 | 34–692 | 10–174 | 1,068 |
| Hall | Façade | 46–17,277 | 8–2,008 | 4–543 | 764 |
| Office | Façade, some with House names | 34–30,040 | 16–2,055 | 6–570 | 546 |
| Apartment block | Façade, some with House names | 544–8,820 | 88–2,511 | 10–547 | 471 |
| Old town house | Façade, some with House names | 46–10,602 | 26–2,290 | 6–330 | 279 |
| Tower | Façade | 44–16,889 | 30–3,217 | 8–443 | 174 |
| Shop | Façade, some with House names | 98–10,393 | 22–6,015 | 6–827 | 130 |
| Row house | Façade, some with House names | 48–3,209 | 21–429 | 7–142 | 111 |
| Timber house | Façade, some with House names | 561–5,256 | 67–302 | 14–103 | 48 |
| Greenhouse | Façade | 6–73 | 6–73 | 6–73 | 43 |
| Church | Façade | 142–10,214 | 72–1,177 | 10–546 | 26 |
| Generic | Façade | 174–12,017 | 32–1,457 | 10–371 | 11 |
| Windmill | Façade | 879–1,896 | 689–1,896 | 239–256 | 2 |

## Props

These are the [local placements](../../public/earth/luebbecke/props.meta.json) at High. Ranges cover the actual variants and dimensions. Zero means the model drops out at that distance. Traffic refers to the shared sign sheet. None means no model-specific map or scan.

### Objects

| Model name | Texture budget | Near triangles | Far triangles | Objects |
| --- | --- | ---: | ---: | ---: |
| Bench, backrest | 2 façade pairs | 288–296 | 64–88 | 308 |
| Bench, no backrest | 2 façade pairs | 188–196 | 36–60 | 28 |
| Bicycle stand | None | 160–1,600 | 80–800 | 23 |
| Bin, litter bin | None | 264 | 108 | 228 |
| Bin, recycling container | None | 252 | 72 | 60 |
| Boat, barge | 1 façade pair | 196 | 142 | 9 |
| Bollard, block | 1 façade pair | 28 | 12 | 5 |
| Bollard, mooring | None | 204 | 105 | 164 |
| Bollard, street | None | 112–272 | 49–119 | 70 |
| Boulder | 1 façade pair | 224 | 56 | 1 |
| Bus shelter, glass | 1 façade pair | 336 | 192 | 128 |
| Bus shelter, hut | 3 façade pairs | 130 | 130 | 4 |
| Christmas tree | 1 façade pair + Leaves | 3,990 | 922 | 2 |
| Flagpole, bare | 1 façade pair | 182 | 68 | 5 |
| Fountain, basin | 1 façade pair | 522 | 254 | 9 |
| Fountain, beer fountain | 1 façade pair | 1,784 | 626 | 1 |
| Gate, cycle barrier | None | 192 | 96 | 19 |
| Gate, field gate | 1 façade pair | 152 | 72 | 96 |
| Gate, level crossing | None | 100–256 | 84–240 | 16 |
| Gate, lift gate | None | 88–172 | 72–156 | 32 |
| Gravestone, cross | 1 façade pair | 84 | 36 | 446 |
| Gravestone, low | 1 façade pair | 28 | 12 | 1,991 |
| Gravestone, upright | 2 façade pairs | 120 | 24 | 5,458 |
| Gravestone, wide | 2 façade pairs | 120 | 24 | 3,856 |
| Hunting stand | 2 façade pairs | 322–326 | 220–224 | 41 |
| Info board, board | 2 façade pairs + Traffic | 136 | 72 | 35 |
| Info board, map | 2 façade pairs + Traffic | 136 | 72 | 23 |
| Info board, tactile model | 1 façade pair | 392 | 80 | 1 |
| Manhole, cover | 1 façade pair | 640 | 0 | 7,174 |
| Manhole, gully | None | 222 | 0 | 9,944 |
| Mast, lattice | None | 2,996–3,636 | 1,596–1,916 | 4 |
| Mast, observation tower | 2 façade pairs | 476 | 476 | 2 |
| Mast, tube | None | 228 | 192 | 6 |
| Picnic table | 1 façade pair | 300 | 84 | 15 |
| Playground, climbing frame | 1 façade pair | 320 | 160 | 12 |
| Playground, nest swing | 1 façade pair | 448 | 312 | 17 |
| Playground, sandpit | 1 façade pair | 114 | 50 | 30 |
| Playground, seesaw | 1 façade pair | 204 | 96 | 6 |
| Playground, slide | None | 364 | 176 | 7 |
| Playground, spring rider | None | 476 | 67 | 28 |
| Playground, swing | 1 façade pair | 168 | 96 | 34 |
| Playground, tower | 1 façade pair | 488 | 180 | 36 |
| Post box | None | 80 | 64 | 30 |
| Power pole | 1 façade pair | 207 | 111 | 13 |
| Power tower, 110 kV Donau | 1 façade pair | 3,104–3,616 | 1,248–1,504 | 50 |
| Power tower, 110 kV one level | 1 façade pair | 3,040–3,168 | 1,120–1,184 | 6 |
| Power tower, 380 kV | 1 façade pair | 4,320 | 1,632 | 1 |
| Power tower, portal | None | 3,336 | 1,672 | 5 |
| Statue, pillory | 1 façade pair | 154 | 66 | 1 |
| Statue, sculpture | 1 façade pair | 350 | 126 | 5 |
| Statue, stone | 1 façade pair | 236 | 68 | 9 |
| Statue, war memorial | 1 façade pair | 76 | 44 | 3 |
| Street cabinet, cabinet | 1 façade pair | 92 | 36 | 951 |
| Street cabinet, charging post | None | 52 | 36 | 42 |
| Street lamp, arm | None | 206 | 90 | 1,392 |
| Street lamp, lantern | None | 504 | 216 | 160 |
| Street lamp, post top | None | 364–450 | 128–168 | 8,242 |
| Street lamp, wall | None | 246 | 124 | 24 |
| Table set, parasol | 1 façade pair | 644 | 268 | 21 |
| Table set, plain | 1 façade pair | 570 | 194 | 46 |
| Traffic light, level crossing | None | 192 | 96 | 15 |
| Traffic light, pedestrian | None | 210 | 90 | 105 |
| Traffic light, vehicle | None | 314 | 114 | 147 |
| Traffic sign, bus stop | Traffic | 168 | 96 | 293 |
| Traffic sign, canal notice | Traffic | 40 | 40 | 38 |
| Traffic sign, crossing | Traffic | 56 | 56 | 87 |
| Traffic sign, give way | Traffic | 36 | 36 | 494 |
| Traffic sign, guidepost | 1 façade pair | 88 | 88 | 48 |
| Traffic sign, level crossing | Traffic | 56 | 56 | 39 |
| Traffic sign, priority road | Traffic | 40 | 40 | 27 |
| Traffic sign, speed limit | Traffic | 136 | 64 | 73 |
| Traffic sign, stop | Traffic | 56 | 56 | 33 |
| Traffic sign, street name | Traffic | 56 | 56 | 1,147 |
| Traffic sign, town | Traffic | 80 | 80 | 45 |
| Traffic sign, zone 30 | Traffic | 56 | 56 | 124 |
| Wind turbine | None | 630 | 630 | 139 |

### Fences, hedges and edges

| Model name | Texture budget | Near triangles | Far triangles | Segments |
| --- | --- | ---: | ---: | ---: |
| Fence metal, bars | None | 14–84 | 14–84 | 10,060 |
| Fence metal, high security | None | 2–52 | 2–52 | 447 |
| Fence wire, mesh | None | 8–58 | 8–58 | 17,342 |
| Fence wire, pasture | 1 façade pair | 2–42 | 2–42 | 12,480 |
| Fence wood, boards | 1 façade pair | 42–92 | 30–80 | 84 |
| Fence wood, pickets | 1 façade pair | 52–1,172 | 2 | 8,692 |
| Fence wood, rails | 1 façade pair | 18–78 | 18–78 | 7,747 |
| Guard rail, steel | None | 32–72 | 32–72 | 15 |
| Hedge, deciduous | Leaves | 76–4,534 | 10–42 | 31,956 |
| Hedge, evergreen | Leaves | 112–4,340 | 10–42 | 32,518 |
| Wall brick | 2 façade pairs | 20 | 20 | 2,392 |
| Wall stone | 2 façade pairs | 20 | 20 | 3,999 |

### Overhead wires

| Model name | Texture budget | Triangles | Spans |
| --- | --- | ---: | ---: |
| Power line, 110 kV Donau | None | 196 | 52 |
| Power line, 110 kV one level | None | 196 | 10 |
| Power line, 380 kV | None | 196 | 2 |
| Power line, minor | None | 84 | 11 |

## Trees

The [tree worker](../../src/sims/earth/world/flora/worker.js) uses 30 growth templates for 19 species groups across [1,273,292 placements](../../public/earth/luebbecke/trees.meta.json). Each leaf and bark name refers to a shared 256 × 256 pair. Seasonal maps also come from the Leaves array.

Full counts the branches and sprays at template size. Submitted includes unused slots in the closest-detail instance buffers. Distant trees and shrubs use two triangles and the shared 24 MiB impostor atlases.

| Model name | Template and form | Leaf / bark | Full triangles | Submitted triangles | Placements |
| --- | --- | --- | ---: | ---: | ---: |
| Alder | 18 · Alder | Alder / spruce | 11,168 | 77,088 | 51,745 |
| Ash | 14 · Ash, open | Ash / oak | 29,976 | 77,088 | 10,648 |
| Ash | 15 · Ash, forest | Ash / oak | 13,736 | 77,088 | 22,346 |
| Beech | 0 · Beech, forest | Beech / beech | 29,792 | 77,088 | 52,411 |
| Beech | 1 · Beech, forest | Beech / beech | 21,528 | 77,088 | 49,841 |
| Beech | 2 · Beech, open | Beech / beech | 77,584 | 84,928 | 4,641 |
| Beech | 3 · Beech, young | Beech / beech | 5,960 | 77,088 | 25,967 |
| Birch | 12 · Birch, open | Birch / birch | 10,032 | 77,088 | 37,172 |
| Birch | 13 · Birch, forest | Birch / birch | 6,648 | 77,088 | 60,247 |
| Broadleaf | 4 · Oak, open | Lime / oak | 55,288 | 84,928 | 9,942 |
| Broadleaf | 5 · Oak, forest | Lime / oak | 21,992 | 77,088 | 10,313 |
| Broadleaf | 14 · Ash, open | Lime / oak | 29,976 | 77,088 | 9,976 |
| Broadleaf | 15 · Ash, forest | Lime / oak | 13,736 | 77,088 | 10,305 |
| Broadleaf | 16 · Maple, open | Lime / oak | 45,760 | 84,928 | 10,407 |
| Broadleaf | 17 · Maple, forest | Lime / oak | 22,944 | 77,088 | 10,836 |
| Broadleaf | 19 · Lime, open | Lime / oak | 36,096 | 77,088 | 9,921 |
| Broadleaf | 20 · Lime, forest | Lime / oak | 22,384 | 77,088 | 10,142 |
| Dead snag | 29 · Dead snag | Bare / spruce | 688 | 77,088 | 8,547 |
| Douglas fir | 28 · Douglas fir | Spruce / oak | 27,544 | 84,928 | 18,284 |
| Evergreen shrub | 32 · Evergreen shrub | Laurel / beech | 6,448 | 77,088 | 94,507 |
| Fruit tree | 27 · Fruit tree | Alder / spruce | 9,152 | 77,088 | 39,854 |
| Hawthorn | 24 · Hawthorn | Hawthorn / spruce | 13,584 | 77,088 | 131,289 |
| Hedge | 30 · Hedge | Hornbeam / beech | 7,376 | 77,088 | 204,065 |
| Larch | 11 · Larch, forest | Larch / pine | 14,456 | 84,928 | 44,867 |
| Lime | 19 · Lime, open | Lime / oak | 36,096 | 77,088 | 5,328 |
| Lime | 20 · Lime, forest | Lime / oak | 22,384 | 77,088 | 4,234 |
| Maple | 16 · Maple, open | Maple / spruce | 45,760 | 84,928 | 20,234 |
| Maple | 17 · Maple, forest | Maple / spruce | 22,944 | 77,088 | 24,536 |
| Oak | 4 · Oak, open | Oak / oak | 55,288 | 84,928 | 24,035 |
| Oak | 5 · Oak, forest | Oak / oak | 21,992 | 77,088 | 41,602 |
| Poplar | 21 · Poplar, column | Lime / oak | 14,640 | 77,088 | 4,511 |
| Poplar | 22 · Poplar | Lime / oak | 29,208 | 84,928 | 12,442 |
| Scots pine | 9 · Scots pine, forest | Pine / pine | 17,984 | 77,088 | 23,624 |
| Scots pine | 10 · Scots pine, open | Pine / pine | 31,184 | 77,088 | 20,259 |
| Spruce | 6 · Spruce, forest | Spruce / spruce | 19,496 | 84,928 | 50,419 |
| Spruce | 7 · Spruce, forest | Spruce / spruce | 16,376 | 84,928 | 47,144 |
| Spruce | 8 · Spruce, open | Spruce / spruce | 29,328 | 84,928 | 30,591 |
| Willow | 23 · Willow | Willow / oak | 20,352 | 77,088 | 26,060 |

## Ground cover

The [seasonal table](../../src/sims/earth/world/cover/table.js) selects 41 pictures over a year for the [local land classes](../../public/earth/luebbecke/landcover.meta.json). Each row uses one pair in Plants. The [plant geometry](15-fanoe-models.md#ground-cover) is shared with Fanø.

| Plants layer | Card names |
| --- | --- |
| Grass | lawn 0, lawn 1, meadow, meadow seeds, withered |
| Reed | reed 0, reed 1, reed winter 0, reed winter 1 |
| Heath | heather flower, heather, crowberry, cotton grass |
| Fern | bracken, bracken dead, male fern, bramble |
| Flowers | dandelion, dandelion clock, daisy, clover white, clover red, buttercup, wood anemone, cow parsley, sea lavender, sea purslane, poppy, cornflower, nettle |
| Crops | maize 0, maize 1, wheat green, wheat ripe, barley green, rapeseed |
| Field | wheat young 0, wheat young 1, beet 0, beet 1, stubble |

## Roads

These counts cover all [171 chunks](../../public/earth/luebbecke/roads.meta.json), grouped by surface. The full mesh has 2,765,987 triangles. Beyond 260 m the renderer can omit the vertical faces.

| Model name | Texture budget | All triangles | Top triangles |
| --- | --- | ---: | ---: |
| Worn asphalt | Ground, asphalt worn | 1,091,146 | 525,842 |
| Kerb | Ground, concrete | 446,713 | 241,157 |
| Slabs | Ground, paving slabs | 217,283 | 217,283 |
| Sleepers | Ground, concrete | 187,602 | 0 |
| Gravel | Ground, gravel fine | 171,888 | 63,316 |
| Asphalt road | Ground, asphalt | 137,657 | 77,703 |
| Grass track | Ground, dirt | 137,565 | 50,467 |
| Clinker | Ground, paving blocks | 127,995 | 71,055 |
| Dirt | Ground, dirt | 110,942 | 39,592 |
| Painted metal | Ground, concrete | 72,768 | 0 |
| Steel rail | Ground, concrete | 33,240 | 0 |
| Concrete | Ground, concrete | 14,286 | 788 |
| Ballast | Ground, ballast | 9,748 | 3,366 |
| Boardwalk | Ground, dirt | 4,031 | 225 |
| Cobbles | Ground, cobblestone | 3,123 | 1,643 |

## Water

The [inland water mesh](../../src/sims/earth/world/water/inland.js) contains 393,952 triangles across the area. All classes share the same water textures.

| Model name | Texture budget | Triangles |
| --- | --- | ---: |
| Pond | Waves + Foam | 55,900 |
| Canal | Waves + Foam | 1,265 |
| Stream | Waves + Foam | 163,984 |
| Ditch | Waves + Foam | 65,560 |
| Bog pool | Waves + Foam | 107,162 |
| Harbour basin | Waves + Foam | 81 |

## Shared models

The [terrain tiles, cockpit, mirror models, lights, sky and weather](15-fanoe-models.md#other-meshes) use the same geometry in both areas. The [texture sizes](15-fanoe-models.md#texture-sizes) also apply here, with the smaller House names sheet described above. Lübbecke omits the Fanø landmark and animal sheets, Skråfoto cache, Nordby road markings, sea mesh and shore field.

See the [measurement method](15-fanoe-models.md#how-the-counts-were-measured) and [budget check](../../scripts/check-earth-textures.mjs).
