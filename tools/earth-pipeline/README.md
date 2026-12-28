# Earth Explorer – data pipeline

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

## Local Fanø survey

The optional Skråfoto 2025 overlay uses the local KDS flight files, the existing Fanø object bundles and orthophotos, and the 40 cm
DHM terrain and surface VRTs. The flight metadata, original imagery and derived products stay under the ignored `ref/skraafoto/`
directory. Check the supplier's terms before any redistribution. The production build does not include these products.

From this directory, with the Python environment above active and the data layout in `../../ref/skraafoto/README.md`, run

```bash
export EARTH_CACHE="$(realpath ../../ref/cache)"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python -m steps.skraafoto --workers 3
```

- Select just one pass with `--only ground` or `--only objects`. Each process works on one 174 m ground tile or one object
  chunk at a time. It crops the source images to the current block. Allow about 0.8 GiB per worker for the 2025 flight.
- Interrupted runs resume at completed blocks. Move `ref/skraafoto/baked/` aside before changing the source products, camera
  calibration or bake settings. Reload the page after the manifests are written.
- Run `npm run dev` and open Fanø on localhost. Use `?area=fanoe&survey=off#/sim/earth` to compare with the regular build.
  Only the loopback development server serves derived tiles. The original TIFFs, metadata and bake checkpoints stay private.

The nadir projection follows the DTM. Near sea level, raised objects and occlusions, the original ortho colour is retained.
Buildings use existing surveyed outlines and LiDAR surfaces. Correlated roof patches across multiple views can shift a roof vertically.
Each visible wall or roof uses one rectified photograph, with a visibility mask from the surface model. Regular rows of windows
inform the placement of detailed openings. Tree crowns retain their species, season and wind animation. The bake estimates their
width, tint and height corrections from the aerial evidence. This constrained reconstruction cannot recover hidden surfaces or
individual branches from the leaf-off flight.
