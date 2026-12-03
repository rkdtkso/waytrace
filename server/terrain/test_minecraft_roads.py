import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('roads', ROOT / 'minecraft_roads.py')
roads = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roads)
PALETTE = [{'block': 'minecraft:' + name, 'rgb': [0, 0, 0]} for name in
           ['stone', 'gray_concrete', 'smooth_stone', 'white_concrete', 'yellow_concrete']]


class RoadsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)
        self.db = self.path / 'roads.db'

    def source(self, ways):
        db = roads.road_db(self.db)
        for i, (points, tags) in enumerate(ways, 1):
            db.execute('INSERT INTO roads VALUES(?,?,?)', (i, json.dumps(tags), json.dumps(points)))
            db.execute('INSERT INTO bounds VALUES(?,?,?,?,?)', (i, min(p[0] for p in points), max(p[0] for p in points), min(p[1] for p in points), max(p[1] for p in points)))
        db.execute("INSERT INTO metadata VALUES('complete','{}')")
        db.commit()
        db.close()

    def paint(self, rx=0, rz=0):
        image = np.zeros((32, 32), np.uint8)
        stats = roads.paint_roads(self.db, rx, rz, 32, image, PALETTE)
        return image, stats

    def test_carriageway_sidewalk_white_dashes_and_yellow_center(self):
        self.source([([[-20, 16.5], [2048, 16.5]], {'highway': 'primary', 'width': '12', 'lanes': '4', 'sidewalk': 'both'})])
        image, stats = self.paint()
        self.assertTrue(stats['carriagewayCells'] > 0)
        self.assertTrue(stats['sidewalkCells'] > 0)
        self.assertTrue(stats['markingCells'] > 0)
        self.assertEqual(image[16, 15], 4)
        self.assertEqual(image[9, 15], 2)
        self.assertTrue(np.any(image[13] == 3))
        self.assertTrue(np.any(image[13] == 1))
        self.assertEqual(image[0, 15], 0)
        # The same global line has a continuous dash phase in adjacent regions.
        other, _ = self.paint(rx=1)
        for x in range(32):
            self.assertEqual(other[13, x] == 3, (512+x+.5+20) % 9 < 5)

    def test_unmapped_sidewalk_and_explicit_no_markings_are_not_invented(self):
        self.source([([[0, 16.5], [32, 16.5]], {'highway': 'residential', 'lanes': '2', 'lane_markings': 'no'})])
        image, stats = self.paint()
        self.assertEqual(stats['sidewalkCells'], 0)
        self.assertEqual(stats['markingCells'], 0)
        self.assertEqual(set(np.unique(image)), {0, 1})

    def test_crossing_suppresses_lane_lines_and_separate_sidewalk_is_retained(self):
        self.source([([[-10, 16.5], [40, 16.5]], {'highway': 'primary', 'width': '12', 'lanes': '4'}),
                     ([[16.5, -10], [16.5, 40]], {'highway': 'primary', 'width': '12', 'lanes': '4'}),
                     ([[0, 3.5], [32, 3.5]], {'highway': 'footway', 'footway': 'sidewalk'})])
        image, _ = self.paint()
        self.assertEqual(image[16, 16], 1)
        self.assertEqual(image[3, 2], 2)

    def test_bridges_and_tunnels_without_elevation_do_not_paint_the_ground(self):
        self.source([([[0, 16], [32, 16]], {'highway': 'primary', 'bridge': 'yes'}),
                     ([[16, 0], [16, 32]], {'highway': 'primary', 'tunnel': 'yes'})])
        image, stats = self.paint()
        self.assertEqual(stats['ways'], 0)
        self.assertFalse(image.any())

    def test_actual_osm_nodes_are_projected_and_indexed(self):
        source = self.path / 'sample.osm'
        source.write_text('<osm version="0.6"><node id="1" lat="38" lon="127.5"/><node id="2" lat="38" lon="127.5002"/><way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/><tag k="lanes" v="2"/></way></osm>')
        info = roads.index_roads(source, self.db)
        self.assertEqual(info['ways'], 1)
        db = sqlite3.connect(self.db)
        points = json.loads(db.execute('SELECT points FROM roads').fetchone()[0])
        db.close()
        self.assertAlmostEqual(points[0][0], 0, places=4)
        self.assertAlmostEqual(points[0][1], 0, places=4)
        self.assertTrue(15 < points[1][0] < 20)
        self.assertFalse(self.db.with_suffix('.locations').exists())

    def test_reverse_oneway_has_no_yellow_center_and_incomplete_index_fails(self):
        self.source([([[0, 16.5], [32, 16.5]], {'highway': 'primary', 'lanes': '3', 'oneway': '-1'})])
        image, _ = self.paint()
        self.assertFalse((image == 4).any())
        db = sqlite3.connect(self.db)
        db.execute('DELETE FROM metadata'); db.commit(); db.close()
        with self.assertRaises(ValueError):
            self.paint()

    def test_motorway_is_oneway_by_default_and_backward_lane_count_is_used(self):
        motorway = roads.profile({'highway': 'motorway', 'lanes': '3'})
        self.assertTrue(motorway['oneway'])
        road = roads.profile({'highway': 'primary', 'lanes': '3', 'lanes:backward': '2'})
        self.assertEqual(road['forward'], 1)
        self.assertFalse(roads.profile({'highway': 'motorway', 'oneway': 'no'})['oneway'])


if __name__ == '__main__':
    unittest.main()
