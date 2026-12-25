# Planet, ring and moon maps

These scripts build the maps in `public/textures` that show the planets, Saturn's rings and Jupiter's four big moons.
They are only needed to change a map; the site itself uses the finished files.

```bash
python3 fetch.py ~/planet-sources                      # about 1.2 GB; `--check` only tests the addresses
python3 build_jupiter.py ~/planet-sources ../../../public/textures
```

Needed: Python 3 with numpy, scipy and Pillow, and `cwebp`. Every builder takes the folder with the sources and the
output folder. `build_outer_giants.py` and `build_moons.py` also accept the names of the bodies to build.

| Builder | Files |
|---|---|
| `build_mercury.py` | `2k_mercury.webp`, `4k_mercury.webp` |
| `build_venus.py` | `2k_venus.webp` |
| `build_mars.py` | `2k_mars.webp`, `4k_mars.webp` |
| `build_jupiter.py` | `2k_jupiter.webp`, `4k_jupiter.webp` (3600 × 1800, the size of the source) |
| `build_outer_giants.py` | `2k_saturn.webp`, `1k_uranus.webp`, `2k_neptune.webp` |
| `build_rings.py` | `2k_saturn_rings.png` |
| `build_moons.py` | `1k_io.webp`, `1k_europa.webp`, `1k_ganymede.webp`, `1k_callisto.webp` |

## Conventions

- Equirectangular, north up, east to the right, sRGB, seamless in longitude. The maps hold the colour of the surface
  only: no light, no limb darkening, no shadow of the rings.
- Mercury, Mars and the moons have the prime meridian in the middle (`u = 0.5`); for the moons that is the side facing
  the planet. The longitudes of the giants are arbitrary.
- The giants are flattened. Their maps fit a unit sphere that is squashed to the polar radius (`mesh.scale.y`), so the
  rows are parametric latitudes.
- Colours are what an eye would see in sunlight. They come from spectra and photometry (Karkoschka's full-disc spectra
  for the giants), not from the often stretched press pictures. That is why Neptune is pale blue.
- Brightness is raised or lowered per body for a pleasing exposure.
- `2k_saturn_rings.png` is one row of pixels from 74,000 km (left) to 140,600 km (right) from Saturn's centre. RGB is
  the colour of the ring material (sRGB), alpha is the opacity seen from straight above, `1 − exp(−τ)`.

## What is measured and what is not

- Jupiter: clouds of December 2000 (Cassini) in the colours of November 2024 (Hubble). The mosaic ends at 82° S; the
  pole is a soft continuation.
- Saturn: belts of 2024. The strip hidden by the rings and the poles are filled from their neighbours. The hexagon has
  its real place and size, but it is drawn.
- Uranus: belts of the northern half in 2024; the dark southern half is a plain haze.
- Neptune: belts and clouds of the years 2021 to 2023 in one map. The clouds are real in place and brightness, their
  fine streaks are drawn. The north, never seen by Hubble in these years, mirrors the south.
- Venus: the pattern of the clouds comes from Solar System Scope, colour and contrast are set to visible light.
- Moons: holes near the poles are filled from their surroundings.

## Sources and licences

| Map | Source | Licence |
|---|---|---|
| Mercury | MESSENGER MDIS global mosaics (LOI, MD3 colour), [NASA Solar System Treks](https://trek.nasa.gov/mercury/) · NASA/Johns Hopkins APL/Carnegie Institution/USGS | public domain |
| Venus | [Solar System Scope](https://www.solarsystemscope.com/textures/) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Mars | Mars Orbiter Camera atlas and Viking MDIM 2.1 colour mosaic, [NASA Solar System Treks](https://trek.nasa.gov/mars/) · NASA/JPL/MSSS, USGS | public domain |
| Jupiter | [PIA07782](https://photojournal.jpl.nasa.gov/catalog/PIA07782), Cassini · NASA/JPL/Space Science Institute | public domain |
| Giants, colours and belts | Hubble [OPAL](https://archive.stsci.edu/hlsp/opal) global maps, [doi 10.17909/T9G593](https://doi.org/10.17909/T9G593) · NASA, ESA, A. Simon (NASA GSFC) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Full-disc spectra | Karkoschka 1998, [PDS Atmospheres Node](https://pds-atmospheres.nmsu.edu/) (ESO-J/S/N/U-SPECTROPHOTOMETER-4-V2.0) | public domain |
| Rings, colour | [PIA11142](https://photojournal.jpl.nasa.gov/catalog/PIA11142), Cassini · NASA/JPL/Space Science Institute | public domain |
| Rings, opacity | Cassini UVIS occultations of β Centauri (COUVIS_8001), [PDS Ring-Moon Systems Node](https://pds-rings.seti.org/) | public domain |
| Io, Europa, Ganymede, Callisto | Voyager and Galileo global mosaics, [USGS Astrogeology](https://astrogeology.usgs.gov/) · NASA/JPL/USGS | public domain |
