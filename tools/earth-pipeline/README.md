# Living Earth – data pipeline

Python steps that turn open geodata into the files of `public/earth/`, which the simulation (`src/sims/earth/`) loads as they are. The formats
are in [PRODUCTS.md](PRODUCTS.md), the sources and their licences in [docs/earth-sim](../../docs/earth-sim/README.md) (chapters 2 to 5 and 12).
Nothing here is shipped, and the site builds without running any of it.

## Setup

```bash
python3 -m venv ~/.venvs/earth && . ~/.venvs/earth/bin/activate
pip install -r requirements.txt
export EARTH_CACHE=~/earth-cache          # raw data and intermediate results, about 20 GB for both areas
export DATAFORDELER_APIKEY=…              # only for Fanø; or put this line into ~/.config/living-planet/datafordeler.env
```

The key for the Danish Datafordeler is read from the environment by `lp.config.datafordeler_key()`. It must never appear in a log, in the
repository or in the client.

## Steps

Every step runs from this directory, resumes where it stopped, and ends with a check of its own output. Its header lists its parts.

| Step | Command | Writes |
|---|---|---|
| Raw data | `steps/fetch.py <area>` | cache only |
| Terrain and sea floor | `steps/terrain.py <area>` | `height*.pmtiles` |
| Land and tidal flats around Fanø | `steps/terrain_around.py fanoe` (after the terrain) | `around.pmtiles` |
| Buildings | `steps/buildings_luebbecke.py`, `steps/buildings_fanoe.py` | `buildings/` |
| Land cover and inland water | `steps/landcover_luebbecke.py`, `steps/landcover_fanoe.py fanoe` | `class.pmtiles`, `water.bin.gz` |
| Aerial photos | `steps/ortho.py <area>` | `ortho-<n>.pmtiles`, `ortho.json` |
| Mean photo colours | `steps/photo_means.py <area>` (after land cover and photos) | `photo-means.json` |
| Colours of the satellite's picture around the area | `steps/satellite_match.py <area>` (after land cover and photos) | `satellite.webp` |
| Trees and hedges | `steps/trees.py <area>` | `trees/` |
| Roads, ferry route | `steps/roads.py <area>` (after land cover) | `roads/`, `ferry-route.json` |
| Street furniture, fences | `steps/props.py <area>` (after roads) | `props.bin.gz` |
| Bunkers on Fanø (before the last part, `bake`, of its buildings) | `steps/bunkers.py` | `bunkers.json` |
| Landmarks and labels | `steps/landmarks.py <area>` | `landmarks.json` |
| Painted sheets of the ferry and of the house at the quay | `steps/ferry_paint.py`, `steps/danibo_paint.py` | `models/` |
| Globe | `steps/global_layers.py` | `global/` |
| Textures and plant pictures | `steps/materials.py`, `steps/materials_foliage.py` | `materials/` |
| Tide constants | `node tools/earth-pipeline/fit-tides.mjs` (from the repository root) | `src/sims/earth/model/tideConstants.js` |

`<area>` is `luebbecke` or `fanoe`. The terrain comes first; the other steps of an area read the results named in the table from the cache.

## Memory

The steps work through the areas in windows and blocks. Most of them need 2 to 5 GB; the number of worker processes is a constant at the
`ProcessPoolExecutor` in each step. Run one or two steps at a time, best with a limit:

```bash
systemd-run --user --scope -p MemoryMax=5G -p MemorySwapMax=0 python steps/ortho.py fanoe bake pack
```
