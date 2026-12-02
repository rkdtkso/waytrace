# National ground terrain

Optional non-commercial Korean ground correction uses
[FABDEM V1-2](https://doi.org/10.5523/bris.s5hqmjcdj8yo2ibzi9b4ew3sn), by Hawker,
Neal and colleagues at the University of Bristol. It removes building/tree height
bias from Copernicus GLO-30 at approximately 30 m spacing. It is an estimated ground
model, not a new survey or a guarantee that every remaining artifact is removed.

FABDEM is **CC BY-NC-SA 4.0**. Resampled Korean output retains that license. Keep
the source credit, DOI, license link and notice of reprojection/resampling when
redistributing derived tiles. Commercial use requires a separate source license.
Source `license.txt` and `readme.txt` are retained with the prepared data. Outside
the prepared region, and at source NoData cells, original Mapterhorn pixels remain;
their source attributions and Copernicus notices also remain applicable.

## Prepare

Use Python 3.12+ and an external, private directory. Do not put GeoTIFFs, the VRT,
the manifest, Python dependencies or generated PNGs in Git.

```sh
python3 -m venv /private/path/terrain-runtime
/private/path/terrain-runtime/bin/pip install --only-binary=:all: -r server/terrain/requirements.txt
/private/path/terrain-runtime/bin/python server/terrain/prepare.py /private/path/terrain/fabdem-v1-2-korea --non-commercial
/private/path/terrain-runtime/bin/python -m unittest discover -s server/terrain -p 'test_*.py'
```

On this host, run preparation, dependency installation and heavy checks through
`safe-build`. Preparation uses two download threads and HTTP ranges to retrieve
only 44 degree files (about 569 MB), rather than entire global archives. Every new
file is checked against the ZIP size and CRC, then opened as a 3600×3600 WGS84 grid.
An averaged national overview is also prepared for zooms 0–8, so a world view
never has to warp the full set of 30 m degree files. The manifest is published
last after the complete VRT, overview and source notices exist.
Re-running preparation reuses complete degree files.

Set `groundTerrain.enabled`, `directory` and `pythonPath` in the private server
configuration; see `server/config.example.json`. Enable only after preparation
and verification finish. Without this optional configuration, the `ground` route
preserves Mapterhorn bytes and does not launch Python.

## Runtime

One bounded, persistent Python worker reads local raster windows. It uses the
prepared ground overview through z8 and the detailed source from z9. It uses bilinear
reprojection to the 512px Web Mercator grid and lossless Terrarium PNG output.
The VRT aligns the actual source transforms, including their half-pixel offset.
No neighborhood smoothing, height clipping, morphological peak removal or terrain
exaggeration is applied. Valid source ground values replace the surface values;
NoData cells retain the baseline. A world-coordinate blend over 0.05 degrees at
the outer preparation boundary avoids a hard change to the global source.

The usual tile cache coalesces requests, warms nearby ground tiles at z10–12, and
retains private ETag/browser caching. A dataset revision in server cache keys
prevents old surface tiles or another preparation from being reused as ground.
Baseline cache reads stay inside the same queue slot to prevent nested-queue
deadlocks. Processing errors are explicit and may reuse a recent ground cache;
they do not silently replace Korean ground with an uncorrected surface tile.
The worker has a bounded queue, processing timeout, 32 MiB GDAL block cache and a
restart cooldown, and stops when the API closes.

The approximately 30 m source can still miss small embankments, recent earthworks
or details near steep terrain and dense buildings. The dataset and map imagery
have different acquisition dates. Keep terrain exaggeration at one and retain
the original photographed building geometry and absolute elevations.
