import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image
import rasterio
from rasterio.shutil import copy as raster_copy
from rasterio.transform import from_origin
from rasterio.warp import transform

WORKER = Path(__file__).resolve().parents[1] / 'minecraft-raster.py'
EARTH = 20037508.342789244
DTYPE = np.dtype([('height', '<i2'), ('palette', 'u1')])


class MinecraftRasterTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)
        self.size = 16
        self.rx, self.rz = 2, -3
        self.left = 1000000 + self.rx * 512
        self.top = 2000000 - self.rz * 512
        self.palette = [{'block': 'minecraft:stone', 'rgb': [100, 100, 100]},
                        {'block': 'minecraft:grass_block', 'rgb': [0, 200, 0]},
                        {'block': 'minecraft:sand', 'rgb': [230, 190, 0]}]
        self.data = np.full((self.size, self.size), 37.3, dtype=np.float32)
        self.data[0, 0] = -9999
        self.data[0, 1] = 3000
        self.data[0, 2] = -300
        self.write_ground()
        self.yellow = self.path / 'yellow.png'
        Image.new('RGB', (32, 32), (230, 190, 0)).save(self.yellow)
        self.green = self.path / 'green.png'
        Image.new('RGB', (32, 32), (0, 200, 0)).save(self.green)
        self.base = {'regionX': self.rx, 'regionZ': self.rz, 'size': self.size,
                     'groundDirectory': str(self.path), 'images': [], 'palette': self.palette}

    def write_ground(self):
        tif = self.path / 'ground.tif'
        with rasterio.open(tif, 'w', driver='GTiff', width=self.size, height=self.size,
                           count=1, dtype='float32', crs='EPSG:5179', nodata=-9999,
                           transform=from_origin(self.left, self.top, 1, 1)) as ds:
            ds.write(self.data, 1)
        raster_copy(tif, self.path / 'ground.vrt', driver='VRT')

    def run_worker(self, request):
        return subprocess.run([sys.executable, str(WORKER)], input=json.dumps(request).encode(),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)

    def test_height_stone_and_binary_format(self):
        result = self.run_worker(self.base).stdout
        self.assertEqual(len(result), self.size * self.size * 3)
        cells = np.frombuffer(result, dtype=DTYPE).reshape(self.size, self.size)
        self.assertEqual(cells[0, 0].tolist(), (64, 0))
        self.assertEqual(cells[0, 1]['height'], 2031)
        self.assertEqual(cells[0, 2]['height'], -63)
        self.assertEqual(cells[10, 10].tolist(), (101, 0))
        self.assertTrue(np.all(cells['palette'] == 0))

    def test_precise_projection_highest_zoom_and_dem_nodata(self):
        # Determine the z19 tile independently from the output pixel centers.
        rows, cols = np.indices((self.size, self.size))
        east = self.left + cols.ravel() + .5
        north = self.top - rows.ravel() - .5
        mx, my = transform('EPSG:5179', 'EPSG:3857', east.tolist(), north.tolist())
        z = 19
        tx = np.floor((np.asarray(mx) + EARTH) / (2 * EARTH) * 2**z).astype(int)
        ty = np.floor((EARTH - np.asarray(my)) / (2 * EARTH) * 2**z).astype(int)
        x, y = int(tx[-1]), int(ty[-1])
        request = dict(self.base, images=[{'z': z, 'x': x, 'y': y, 'path': str(self.green)},
                                          {'z': 0, 'x': 0, 'y': 0, 'path': str(self.yellow)}])
        cells = np.frombuffer(self.run_worker(request).stdout, dtype=DTYPE).reshape(self.size, self.size)
        expected = np.where((tx == x) & (ty == y), 1, 2).reshape(self.size, self.size)
        expected[0, 0] = 0
        np.testing.assert_array_equal(cells['palette'], expected)
        self.assertEqual(cells[0, 0]['height'], 64)
        self.assertEqual(cells[-1, -1]['height'], 101)

    def test_output_path_and_no_coverage(self):
        output = self.path / 'cells.bin'
        request = dict(self.base, regionX=100, outputPath=str(output),
                       images=[{'z': 0, 'x': 0, 'y': 0, 'path': str(self.yellow)}])
        request_file = self.path / 'request.json'
        request_file.write_text(json.dumps(request))
        result = subprocess.run([sys.executable, str(WORKER), str(request_file)],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        self.assertEqual(result.stdout, b'')
        self.assertEqual(output.stat().st_size, self.size * self.size * 3)
        cells = np.frombuffer(output.read_bytes(), dtype=DTYPE)
        self.assertTrue(np.all(cells['height'] == 64))
        self.assertTrue(np.all(cells['palette'] == 0))

    def test_missing_stone_fails(self):
        request = dict(self.base, palette=self.palette[1:])
        proc = subprocess.run([sys.executable, str(WORKER)], input=json.dumps(request).encode(),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertNotEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, b'')
        self.assertIn(b'stone', proc.stderr)


if __name__ == '__main__':
    unittest.main()
