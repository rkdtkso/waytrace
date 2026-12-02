"""Download only Korean FABDEM degree tiles, verify them, and publish a local VRT.

Run with the terrain virtualenv. Data stays outside Git. FABDEM: CC BY-NC-SA 4.0.
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
import zlib

import rasterio
from rasterio.enums import Resampling
from rasterio.transform import Affine

BASE = "https://data.bris.ac.uk/datasets/s5hqmjcdj8yo2ibzi9b4ew3sn/"
BOUNDS = [124, 32, 132, 40]  # Includes Jeju, Ulleungdo, Dokdo and the border region.


def request(url, start=None, end=None):
    headers = {"User-Agent": "Waytrace/1.0"}
    if start is not None:
        headers["Range"] = f"bytes={start}-{end}"
        url += f"?range={start}-{end}"
    for attempt in range(3):
        try:
            response = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=45)
            if start is not None and (response.status != 206 or not response.headers.get("Content-Range", "").startswith(f"bytes {start}-{end}/")):
                response.close()
                raise ValueError("Server did not honor the requested byte range")
            return response
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


class RemoteZip:
    def __init__(self, url):
        self.url, self.position = url, 0
        with request(url, 0, 0) as response:
            self.size = int(response.headers["Content-Range"].split("/")[1])

    def seek(self, offset, whence=0):
        self.position = offset if whence == 0 else self.position + offset if whence == 1 else self.size + offset
        return self.position

    def tell(self):
        return self.position

    def seekable(self):
        return True

    def read(self, size=-1):
        size = min(size if size >= 0 else self.size - self.position, self.size - self.position)
        if size <= 0:
            return b""
        with request(self.url, self.position, self.position + size - 1) as response:
            data = response.read(size + 1)
        if len(data) != size:
            raise ValueError("Truncated archive directory")
        self.position += size
        return data


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_tile(job, directory):
    url, info = job
    path = directory / info.filename
    if not path.exists() or path.stat().st_size != info.file_size:
        with request(url, info.header_offset, info.header_offset + 29) as response:
            header = response.read(30)
        if header[:4] != b"PK\x03\x04":
            raise ValueError("Invalid archive header")
        name_size, extra_size = struct.unpack_from("<HH", header, 26)
        start = info.header_offset + 30 + name_size + extra_size
        temp = path.with_suffix(".partial")
        crc, size = 0, 0
        decoder = zlib.decompressobj(-15) if info.compress_type == zipfile.ZIP_DEFLATED else None
        if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise ValueError("Unsupported archive compression")
        with request(url, start, start + info.compress_size - 1) as response, temp.open("wb") as output:
            remaining = info.compress_size
            while remaining:
                chunk = response.read(min(1024 * 1024, remaining))
                if not chunk:
                    raise ValueError("Truncated degree tile")
                remaining -= len(chunk)
                data = decoder.decompress(chunk) if decoder else chunk
                output.write(data)
                size += len(data)
                crc = zlib.crc32(data, crc)
            if decoder:
                data = decoder.flush()
                output.write(data); size += len(data); crc = zlib.crc32(data, crc)
        if size != info.file_size or crc != info.CRC:
            temp.unlink(missing_ok=True)
            raise ValueError("Degree tile checksum mismatch")
        os.chmod(temp, 0o600)
        temp.replace(path)
    with rasterio.open(path) as dataset:
        if dataset.crs.to_epsg() != 4326 or dataset.count != 1 or dataset.width != 3600 or dataset.height != 3600:
            raise ValueError(f"Unexpected degree grid: {info.filename}")
        result = {"file": info.filename, "sha256": digest(path), "size": path.stat().st_size,
                  "bounds": list(dataset.bounds), "transform": list(dataset.transform)[:6], "nodata": dataset.nodata}
    print(json.dumps({"downloaded": info.filename, "bytes": result["size"]}), flush=True)
    return result


def write_vrt(directory, tiles):
    resolution = 1 / 3600
    # Use the actual source grid, including its pixel-center offset.
    left = min(t["bounds"][0] for t in tiles)
    top = max(t["bounds"][3] for t in tiles)
    right = max(t["bounds"][2] for t in tiles)
    bottom = min(t["bounds"][1] for t in tiles)
    root = ET.Element("VRTDataset", rasterXSize=str(round((right-left)/resolution)), rasterYSize=str(round((top-bottom)/resolution)))
    ET.SubElement(root, "SRS").text = "EPSG:4326"
    ET.SubElement(root, "GeoTransform").text = f"{left}, {resolution}, 0, {top}, 0, {-resolution}"
    band = ET.SubElement(root, "VRTRasterBand", dataType="Float32", band="1")
    ET.SubElement(band, "NoDataValue").text = "-9999"
    for tile in tiles:
        source = ET.SubElement(band, "ComplexSource")
        ET.SubElement(source, "SourceFilename", relativeToVRT="1").text = tile["file"]
        ET.SubElement(source, "SourceBand").text = "1"
        ET.SubElement(source, "SrcRect", xOff="0", yOff="0", xSize="3600", ySize="3600")
        ET.SubElement(source, "DstRect", xOff=str(round((tile["bounds"][0]-left)/resolution)), yOff=str(round((top-tile["bounds"][3])/resolution)), xSize="3600", ySize="3600")
        if tile["nodata"] is not None:
            ET.SubElement(source, "NODATA").text = str(tile["nodata"])
    temporary = directory / "ground.vrt.partial"
    ET.ElementTree(root).write(temporary, encoding="utf-8", xml_declaration=True)
    os.chmod(temporary, 0o600)
    temporary.replace(directory / "ground.vrt")


def write_overview(directory, inputs_revision):
    """A small national overview prevents world views from warping all 30m files."""
    path = directory / "ground-low.tif"
    try:
        previous = json.loads((directory / "manifest.json").read_text())
    except (OSError, ValueError):
        previous = {}
    if not path.exists() or previous.get("inputsRevision") != inputs_revision:
        temporary = directory / "ground-low.partial.tif"
        with rasterio.Env(GDAL_CACHEMAX=32 * 1024 * 1024), rasterio.open(directory / "ground.vrt") as source:
            width, height = (source.width + 7)//8, (source.height + 7)//8
            values = source.read(1, out_shape=(height, width), resampling=Resampling.average)
            transform = source.transform * Affine.scale(source.width/width, source.height/height)
            with rasterio.open(temporary, "w", driver="GTiff", width=width, height=height, count=1, dtype="float32", crs=source.crs, transform=transform,
                               nodata=source.nodata, tiled=True, blockxsize=256, blockysize=256, compress="DEFLATE", predictor=3) as output:
                output.write(values, 1)
                output.build_overviews([2, 4, 8, 16, 32, 64], Resampling.average)
        os.chmod(temporary, 0o600)
        temporary.replace(path)
    return {"file": path.name, "sha256": digest(path), "factor": 8, "maxZoom": 8, "size": path.stat().st_size}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--non-commercial", action="store_true", required=True, help="Acknowledge the FABDEM CC BY-NC-SA 4.0 use restriction")
    args = parser.parse_args()
    directory = args.directory.resolve()
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    jobs = []
    for name in ["N30E120-N40E130_FABDEM_V1-2.zip", "N30E130-N40E140_FABDEM_V1-2.zip"]:
        url = BASE + name
        with zipfile.ZipFile(RemoteZip(url)) as archive:
            for info in archive.infolist():
                match = re.fullmatch(r"N(\d{2})E(\d{3})_FABDEM_V1-2\.tif", info.filename)
                if match and BOUNDS[0] <= int(match[2]) < BOUNDS[2] and BOUNDS[1] <= int(match[1]) < BOUNDS[3]:
                    jobs.append((url, info))
    if not jobs:
        raise ValueError("No national terrain files found")
    print(json.dumps({"degreeTiles": len(jobs), "downloadBytes": sum(i.compress_size for _, i in jobs)}), flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        tiles = sorted(pool.map(lambda job: download_tile(job, directory), jobs), key=lambda t: t["file"])
    for name in ["license.txt", "readme.txt"]:
        with request(BASE + name) as response:
            data = response.read(1024 * 1024 + 1)
        if len(data) > 1024 * 1024:
            raise ValueError("Oversized source documentation")
        (directory / name).write_bytes(data)
        os.chmod(directory / name, 0o600)
    write_vrt(directory, tiles)
    inputs_revision = hashlib.sha256(json.dumps(tiles, sort_keys=True).encode()).hexdigest()
    overview = write_overview(directory, inputs_revision)
    revision = hashlib.sha256((inputs_revision + overview["sha256"]).encode()).hexdigest()[:16]
    manifest = {"version": f"fabdem12-korea-v1-{revision}", "source": "FABDEM V1-2", "license": "CC-BY-NC-SA-4.0",
                "doi": "https://doi.org/10.5523/bris.s5hqmjcdj8yo2ibzi9b4ew3sn", "bounds": BOUNDS,
                "blendDegrees": 0.05, "files": tiles, "inputsRevision": inputs_revision, "overview": overview,
                "method": "Average 8x overview for z0-8; bilinear Web Mercator resampling; no height clipping or terrain exaggeration"}
    temp = directory / "manifest.json.partial"
    temp.write_text(json.dumps(manifest, indent=2) + "\n")
    os.chmod(temp, 0o600)
    temp.replace(directory / "manifest.json")
    print(json.dumps({"ready": manifest["version"], "tiles": len(tiles)}), flush=True)


if __name__ == "__main__":
    main()
