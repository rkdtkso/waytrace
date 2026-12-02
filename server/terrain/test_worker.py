import base64
import io
import unittest

import numpy as np
from PIL import Image
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds

from worker import EARTH, SIZE, render


def image(height):
    value = round((height + 32768) * 256)
    output = io.BytesIO()
    Image.new("RGB", (SIZE, SIZE), (value >> 16, value >> 8 & 255, value & 255)).save(output, format="PNG")
    return base64.b64encode(output.getvalue()).decode()


def heights(result):
    rgb = np.asarray(Image.open(io.BytesIO(base64.b64decode(result["image"]))), dtype=np.float64)
    return rgb[:, :, 0]*256 + rgb[:, :, 1] + rgb[:, :, 2]/256 - 32768


class GroundRasterTests(unittest.TestCase):
    def setUp(self):
        self.z, self.x, self.y = 12, 3493, 1587
        self.span = 2 * EARTH / 2**self.z
        self.left = -EARTH + self.x * self.span
        self.top = EARTH - self.y * self.span
        self.manifest = {"bounds": [-180, -85, 180, 85], "blendDegrees": .05}
        self.baseline = image(200)

    def raster(self, data):
        memory = MemoryFile()
        dataset = memory.open(driver="GTiff", width=data.shape[1], height=data.shape[0], count=1, dtype="float32", crs="EPSG:3857", nodata=-9999,
                              transform=from_bounds(self.left, self.top-self.span, self.left+self.span*data.shape[1]/SIZE, self.top, data.shape[1], SIZE))
        dataset.write(data.astype(np.float32), 1)
        self.addCleanup(memory.close); self.addCleanup(dataset.close)
        return dataset

    def request(self, dataset, x=None, manifest=None):
        return render(dataset, manifest or self.manifest, {"id": 1, "z": self.z, "x": x if x is not None else self.x, "y": self.y, "image": self.baseline})

    def test_ground_replaces_rooftop_height_without_a_global_height_scale(self):
        dataset = self.raster(np.full((SIZE, SIZE), 37.25))
        result = self.request(dataset)
        np.testing.assert_allclose(heights(result), 37.25, atol=1/256)
        self.assertEqual(result["coverage"], 1)

    def test_adjacent_tiles_preserve_a_continuous_slope(self):
        data = 50 + np.arange(SIZE*2)[None, :]*.05 + np.arange(SIZE)[:, None]*.025
        dataset = self.raster(data)
        left, right = heights(self.request(dataset)), heights(self.request(dataset, self.x+1))
        np.testing.assert_allclose(right[:, 0]-left[:, -1], .05, atol=1/256)
        self.assertGreater(left.max()-left.min(), 30)

    def test_real_mountain_elevation_is_preserved_even_above_the_baseline(self):
        dataset = self.raster(np.full((SIZE, SIZE), 1947.5))
        np.testing.assert_allclose(heights(self.request(dataset)), 1947.5, atol=1/256)

    def test_nodata_keeps_baseline_and_does_not_make_pits(self):
        data = np.full((SIZE, SIZE), 30, dtype=np.float32)
        data[100:200, 100:200] = -9999
        dataset = self.raster(data)
        result = heights(self.request(dataset))
        self.assertEqual(result[150, 150], 200)
        self.assertEqual(result[250, 250], 30)
        self.assertGreaterEqual(result.min(), 30)

    def test_dataset_boundary_blends_in_world_coordinates(self):
        dataset = self.raster(np.full((SIZE, SIZE), 10))
        west = (self.left + self.span*.2) / EARTH * 180
        result = heights(self.request(dataset, manifest={"bounds": [west, -85, 180, 85], "blendDegrees": .01}))
        self.assertEqual(result[200, 0], 200)
        self.assertEqual(result[200, -1], 10)
        self.assertLess(np.max(np.abs(np.diff(result[200]))), 4)

    def test_invalid_coordinates_are_rejected(self):
        dataset = self.raster(np.full((SIZE, SIZE), 10))
        with self.assertRaises(ValueError):
            self.request(dataset, -1)

    def test_world_view_uses_the_ground_overview_instead_of_all_detailed_degree_files(self):
        datasets = []
        for height in [100, 30]:
            memory = MemoryFile()
            dataset = memory.open(driver="GTiff", width=SIZE, height=SIZE, count=1, dtype="float32", crs="EPSG:3857", nodata=-9999,
                                  transform=from_bounds(-EARTH, -EARTH, EARTH, EARTH, SIZE, SIZE))
            dataset.write(np.full((SIZE, SIZE), height, dtype=np.float32), 1)
            self.addCleanup(memory.close); self.addCleanup(dataset.close); datasets.append(dataset)
        manifest = {**self.manifest, "overview": {"maxZoom": 8}}
        result = render(datasets[0], manifest, {"id": 1, "z": 0, "x": 0, "y": 0, "image": self.baseline}, datasets[1])
        self.assertEqual(heights(result)[200, 200], 30)


if __name__ == "__main__":
    unittest.main()
