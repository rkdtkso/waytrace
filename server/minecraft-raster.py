#!/usr/bin/env python3
"""Rasterize one Minecraft region. Read JSON from a file argument or stdin.

Each row runs east and each subsequent row runs south. Cells contain a little-
endian signed 16-bit surface Y followed by an unsigned palette index. When
outputPath is specified the bytes go there and stdout remains empty. Failures
are reported on stderr with a nonzero exit status.
"""
import json
import math
import sys
from pathlib import Path
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image
import rasterio
from rasterio.transform import Affine, from_bounds
from rasterio.warp import reproject, Resampling

EARTH = 20037508.342789244


def local_path(value):
    if not isinstance(value, str) or not value or value.startswith('/vsi') or urlsplit(value).scheme:
        raise ValueError('Expected a local filesystem path')
    return Path(value)


def validate_vrt(path):
    # VRTs can reference network resources even when the VRT itself is local.
    root = ET.parse(path).getroot()
    for node in root.iter():
        if node.tag.rsplit('}', 1)[-1] in ('SourceFilename', 'SourceDataset') and node.text:
            local_path(node.text.strip())


def palette_data(palette):
    if not isinstance(palette, list) or not 1 <= len(palette) <= 255:
        raise ValueError('palette must contain 1 to 255 entries')
    colors, stone = [], None
    for i, entry in enumerate(palette):
        rgb = entry['rgb']
        if not isinstance(rgb, list) or len(rgb) != 3 or any(type(c) is not int or not 0 <= c <= 255 for c in rgb):
            raise ValueError('palette RGB must contain three bytes')
        colors.append(rgb)
        if entry['block'] in ('stone', 'minecraft:stone'):
            stone = i
    if stone is None:
        raise ValueError('palette must include stone or minecraft:stone')
    return np.asarray(colors, dtype=np.int32), stone


def rasterize(request):
    rx, rz = request['regionX'], request['regionZ']
    size = request.get('size', 512)
    if any(type(v) is not int for v in (rx, rz, size)) or not 1 <= size <= 512:
        raise ValueError('invalid region coordinates or size')
    palette, stone = palette_data(request['palette'])
    transform = Affine(1, 0, 1000000 + rx * 512, 0, -1, 2000000 - rz * 512)
    dem = np.full((size, size), np.nan, dtype=np.float32)
    vrt = local_path(request['groundDirectory']) / 'ground.vrt'
    validate_vrt(vrt)
    with rasterio.Env(GDAL_CACHEMAX=32 * 1024 * 1024, GDAL_NUM_THREADS='1'), rasterio.open(vrt) as dataset:
        reproject(source=rasterio.band(dataset, 1), destination=dem,
                  src_nodata=dataset.nodata, dst_nodata=np.nan,
                  dst_transform=transform, dst_crs='EPSG:5179',
                  resampling=Resampling.bilinear, num_threads=1, warp_mem_limit=32)
    valid_dem = np.isfinite(dem)
    heights = np.full((size, size), 64, dtype='<i2')
    heights[valid_dem] = np.clip(np.rint(dem[valid_dem].astype(np.float64)) + 64, -63, 2031).astype('<i2')
    colors = np.zeros((size, size, 3), dtype=np.uint8)
    covered = np.zeros((size, size), dtype=bool)
    images = request['images']
    if not isinstance(images, list) or len(images) > 512:
        raise ValueError('images must be a list of at most 512 tiles')
    for tile in sorted(images, key=lambda item: item['z']):
        z, x, y = tile['z'], tile['x'], tile['y']
        if any(type(v) is not int for v in (z, x, y)) or not 0 <= z <= 19 or not 0 <= x < 2**z or not 0 <= y < 2**z:
            raise ValueError('invalid image tile coordinates')
        with Image.open(local_path(tile['path'])) as im:
            if im.width * im.height > 4096 ** 2:
                raise ValueError('image exceeds 4096² pixels')
            image = np.asarray(im.convert('RGBA'))
        span = 2 * EARTH / 2**z
        left, top = -EARTH + x * span, EARTH - y * span
        src_transform = from_bounds(left, top - span, left + span, top, image.shape[1], image.shape[0])
        projected = np.zeros((4, size, size), dtype=np.uint8)
        for band in range(4):
            reproject(source=image[:, :, band], destination=projected[band],
                      src_transform=src_transform, src_crs='EPSG:3857',
                      dst_transform=transform, dst_crs='EPSG:5179',
                      resampling=Resampling.nearest, num_threads=1, warp_mem_limit=32)
        mask = projected[3] > 0
        colors[mask] = projected[:3, mask].T
        covered |= mask
    indices = np.full((size, size), stone, dtype=np.uint8)
    positions = np.flatnonzero(covered & valid_dem)
    flat_colors = colors.reshape(-1, 3)
    flat_indices = indices.ravel()
    # Chunk comparisons so memory remains bounded even with 255 palette entries.
    for start in range(0, len(positions), 4096):
        pos = positions[start:start + 4096]
        delta = flat_colors[pos, None, :].astype(np.int32) - palette[None, :, :]
        flat_indices[pos] = np.argmin(np.sum(delta * delta, axis=2), axis=1).astype(np.uint8)
    result = np.empty((size, size), dtype=[('height', '<i2'), ('palette', 'u1')])
    if request.get('roadsDatabase'):
        from minecraft_roads import paint_roads
        paint_roads(local_path(request['roadsDatabase']), rx, rz, size, indices, request['palette'])
    result['height'], result['palette'] = heights, indices
    return result.tobytes()


def main():
    try:
        if len(sys.argv) > 2:
            raise ValueError('expected at most one JSON request file')
        if len(sys.argv) == 2:
            with local_path(sys.argv[1]).open() as source:
                request = json.load(source)
        else:
            request = json.load(sys.stdin)
        result = rasterize(request)
        if request.get('outputPath') is not None:
            local_path(request['outputPath']).write_bytes(result)
        else:
            sys.stdout.buffer.write(result)
    except Exception as exc:
        print(f'minecraft-raster: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
