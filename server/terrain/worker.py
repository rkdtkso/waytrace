"""Bounded, persistent local DEM rasterizer. Stdin/stdout is a JSON-lines protocol."""
import base64
import io
import json
import math
from pathlib import Path
import sys

import numpy as np
from PIL import Image
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling

SIZE = 512
EARTH = 20037508.342789244


def render(dataset, manifest, request, overview=None):
    z, x, y = (request[key] for key in ("z", "x", "y"))
    if not all(isinstance(n, int) for n in (z, x, y)) or not 0 <= z <= 12 or not 0 <= x < 2**z or not 0 <= y < 2**z:
        raise ValueError("Invalid tile")
    raw = base64.b64decode(request["image"], validate=True)
    with Image.open(io.BytesIO(raw)) as image:
        if image.size != (SIZE, SIZE):
            raise ValueError("Invalid baseline size")
        rgb = np.asarray(image.convert("RGB"), dtype=np.float64)
    baseline = rgb[:, :, 0] * 256 + rgb[:, :, 1] + rgb[:, :, 2] / 256 - 32768
    span = 2 * EARTH / 2**z
    left, top = -EARTH + x * span, EARTH - y * span
    transform = from_bounds(left, top-span, left+span, top, SIZE, SIZE)
    ground = np.full((SIZE, SIZE), -9999, dtype=np.float32)
    selected = overview if overview is not None and z <= manifest["overview"]["maxZoom"] else dataset
    reproject(source=rasterio.band(selected, 1), destination=ground, src_nodata=selected.nodata, dst_nodata=-9999,
              dst_transform=transform, dst_crs="EPSG:3857", resampling=Resampling.bilinear, num_threads=1, warp_mem_limit=32)
    # The same world-coordinate weight on every tile avoids boundary seams.
    longitudes = (left + (np.arange(SIZE) + .5) * span / SIZE) / EARTH * 180
    latitudes = np.degrees(np.arctan(np.sinh((top - (np.arange(SIZE) + .5) * span / SIZE) / EARTH * math.pi)))
    w, s, e, n = manifest["bounds"]
    fade = manifest["blendDegrees"]
    longitude_weight = np.clip(np.minimum(longitudes-w, e-longitudes) / fade, 0, 1)
    latitude_weight = np.clip(np.minimum(latitudes-s, n-latitudes) / fade, 0, 1)
    weight = np.minimum(latitude_weight[:, None], longitude_weight[None, :])
    valid = np.isfinite(ground) & (ground != -9999)
    weight *= valid
    heights = baseline * (1-weight) + np.where(valid, ground, baseline) * weight
    encoded = np.clip(np.rint((heights + 32768) * 256), 0, 16777215).astype(np.uint32)
    pixels = np.stack((encoded >> 16, encoded >> 8 & 255, encoded & 255), axis=-1).astype(np.uint8)
    output = io.BytesIO()
    Image.fromarray(pixels).save(output, format="PNG", compress_level=3)
    return {"id": request["id"], "image": base64.b64encode(output.getvalue()).decode(), "coverage": float(np.mean(weight > 0))}


def main():
    directory = Path(sys.argv[1])
    manifest = json.loads((directory / "manifest.json").read_text())
    with rasterio.Env(GDAL_CACHEMAX=32 * 1024 * 1024, GDAL_NUM_THREADS="1"), rasterio.open(directory / "ground.vrt") as dataset, rasterio.open(directory / manifest["overview"]["file"]) as overview:
        print(json.dumps({"ready": True}), flush=True)
        while True:
            line = sys.stdin.buffer.readline(8 * 1024 * 1024 + 1)
            if not line:
                break
            if len(line) > 8 * 1024 * 1024:
                raise ValueError("Oversized raster request")
            request = json.loads(line)
            try:
                result = render(dataset, manifest, request, overview)
            except Exception:
                result = {"id": request.get("id"), "error": "Terrain processing failed"}
            print(json.dumps(result, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
