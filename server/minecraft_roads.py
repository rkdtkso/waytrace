"""Offline OSM road indexing and metre-grid painting; no network requests."""
import json
import math
import sqlite3
import sys
from pathlib import Path
import numpy as np
from rasterio.warp import transform

DRIVING = {'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link',
           'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential',
           'unclassified', 'service', 'living_street'}
WALKING = {'footway', 'pedestrian', 'path', 'steps', 'cycleway'}
TAGS = {'highway', 'width', 'width:carriageway', 'lanes', 'lanes:forward', 'lanes:backward',
        'oneway', 'sidewalk', 'sidewalk:left', 'sidewalk:right', 'sidewalk:both',
        'sidewalk:width', 'sidewalk:left:width', 'sidewalk:right:width', 'sidewalk:both:width',
        'footway', 'bridge', 'tunnel', 'layer', 'junction', 'lane_markings'}


def road_db(path):
    db = sqlite3.connect(path)
    db.executescript('''CREATE TABLE roads(id INTEGER PRIMARY KEY,tags TEXT NOT NULL,points TEXT NOT NULL);
        CREATE VIRTUAL TABLE bounds USING rtree(id,minx,maxx,minz,maxz);
        CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);''')
    return db


def index_roads(source, output):
    import osmium
    output = Path(output)
    partial = output.with_suffix('.building.db')
    partial.unlink(missing_ok=True)
    locations = output.with_suffix('.locations')
    locations.unlink(missing_ok=True)
    db = road_db(partial)
    count = 0

    class Handler(osmium.SimpleHandler):
        def way(self, way):
            nonlocal count
            if way.tags.get('highway') not in DRIVING | WALKING or way.tags.get('area') == 'yes':
                return
            if len(way.nodes) < 2:
                return
            coords = [(n.lon, n.lat) for n in way.nodes]
            east, north = transform('EPSG:4326', 'EPSG:5179', [p[0] for p in coords], [p[1] for p in coords])
            points = list(zip([x - 1000000 for x in east], [2000000 - z for z in north]))
            if not all(math.isfinite(v) for point in points for v in point):
                raise ValueError('Road source contains invalid projected coordinates')
            tags = {t.k: t.v for t in way.tags if t.k in TAGS}
            db.execute('INSERT INTO roads VALUES(?,?,?)', (way.id, json.dumps(tags), json.dumps(points)))
            db.execute('INSERT INTO bounds VALUES(?,?,?,?,?)', (way.id, min(p[0] for p in points),
                       max(p[0] for p in points), min(p[1] for p in points), max(p[1] for p in points)))
            count += 1
            if count % 10000 == 0:
                db.commit()

    try:
        Handler().apply_file(str(source), locations=True, idx='sparse_file_array,' + str(locations))
        if count == 0:
            raise ValueError('Road source contains no usable ways')
        db.execute('INSERT INTO metadata VALUES(?,?)', ('complete', json.dumps({'ways': count, 'version': 1})))
        db.commit()
        db.close()
        partial.replace(output)
    finally:
        db.close()
        locations.unlink(missing_ok=True)
        partial.unlink(missing_ok=True)
    return {'ways': count, 'version': 1}


def number(value, fallback):
    try:
        text = str(value).strip().lower()
        factor = .3048 if text.endswith('ft') else 1
        n = float(text.removesuffix('ft').removesuffix('m').strip()) * factor
        return n if math.isfinite(n) and n > 0 else fallback
    except (ValueError, TypeError):
        return fallback


def profile(tags):
    kind = tags.get('highway')
    # OSM layer alone supplies no reliable deck/underground height. Keep the 3D model.
    if tags.get('bridge', 'no') != 'no' or tags.get('tunnel', 'no') != 'no' or tags.get('layer', '0') not in ('0', ''):
        return None
    if kind in WALKING:
        return {'walk': True, 'width': min(20, number(tags.get('width'), 2)), 'crossing': tags.get('footway') == 'crossing'}
    if kind not in DRIVING:
        return None
    lanes = max(1, min(16, round(number(tags.get('lanes'), 1 if kind in ('service', 'living_street') else 2))))
    width = max(2, min(64, number(tags.get('width:carriageway', tags.get('width')), lanes * 3.2)))
    sw = tags.get('sidewalk:both', tags.get('sidewalk', 'no'))
    sidewalk = []
    for side in ('left', 'right'):
        value = tags.get('sidewalk:' + side, sw)
        attached = value in ('yes', 'both', side)
        # 'separate' already has its own footway geometry; do not duplicate it.
        sidewalk.append(min(8, number(tags.get('sidewalk:' + side + ':width', tags.get('sidewalk:both:width', tags.get('sidewalk:width'))), 2)) if attached else 0)
    one = tags.get('oneway')
    oneway = one in ('yes', '1', '-1', 'true') or (one is None and (kind in ('motorway', 'motorway_link') or tags.get('junction') == 'roundabout'))
    backward = number(tags.get('lanes:backward'), math.floor(lanes / 2))
    forward = min(lanes, max(0, round(number(tags.get('lanes:forward'), lanes-backward))))
    return {'walk': False, 'width': width, 'lanes': lanes, 'oneway': oneway,
            'forward': forward, 'sidewalk': sidewalk, 'markings': tags.get('lane_markings') != 'no'}


def paint_roads(database, rx, rz, size, indices, palette):
    """Mutates only surface colours. 0=none, 1=road, 2=sidewalk, 3=white, 4=yellow."""
    names = {p['block']: i for i, p in enumerate(palette)}
    material = [0] + [names[n] for n in ('minecraft:gray_concrete', 'minecraft:smooth_stone',
                                        'minecraft:white_concrete', 'minecraft:yellow_concrete')]
    x0, z0 = rx * 512, rz * 512
    road = np.zeros((size, size), bool)
    walks = road.copy()
    crossing = road.copy()
    intersections = road.copy()
    markings = np.zeros((size, size), np.uint8)
    direction = np.zeros((size, size), np.float32)
    db = sqlite3.connect('file:' + str(Path(database).resolve()) + '?mode=ro', uri=True)
    try:
        if not db.execute("SELECT 1 FROM metadata WHERE key='complete'").fetchone():
            raise ValueError('Road index is incomplete')
        rows = db.execute('SELECT r.tags,r.points FROM roads r JOIN bounds b ON r.id=b.id WHERE b.minx<=? AND b.maxx>=? AND b.minz<=? AND b.maxz>=?',
                          (x0 + size + 48, x0 - 48, z0 + size + 48, z0 - 48))
        ways = 0
        for raw_tags, raw_points in rows:
            tags, points = json.loads(raw_tags), json.loads(raw_points)
            p = profile(tags)
            if not p:
                continue
            ways += 1
            own = np.zeros((size, size), bool)
            own_direction = np.zeros((size, size), np.float32)
            distance = 0.
            for a, b in zip(points, points[1:]):
                dx, dz = b[0]-a[0], b[1]-a[1]
                length = math.hypot(dx, dz)
                if not length:
                    continue
                margin = p['width']/2 + (max(p.get('sidewalk', [0])) if not p['walk'] else 0) + 1
                left = max(0, math.floor(min(a[0], b[0])-margin-x0))
                right = min(size, math.ceil(max(a[0], b[0])+margin-x0))
                top = max(0, math.floor(min(a[1], b[1])-margin-z0))
                bottom = min(size, math.ceil(max(a[1], b[1])+margin-z0))
                if left >= right or top >= bottom:
                    distance += length
                    continue
                zz, xx = np.mgrid[top:bottom, left:right]
                xx, zz = xx+x0+.5-a[0], zz+z0+.5-a[1]
                t = np.clip((xx*dx+zz*dz)/length**2, 0, 1)
                d = np.hypot(xx-t*dx, zz-t*dz)
                lateral = (dx*zz-dz*xx)/length
                along = distance+t*length
                region = np.s_[top:bottom, left:right]
                inside = d < p['width']/2
                if p['walk']:
                    if p['crossing']:
                        crossing[region] |= inside & ((along % 3) < 1.5)
                    else:
                        walks[region] |= inside
                else:
                    own[region] |= inside
                    own_direction[region][inside] = math.atan2(dz, dx)
                    sl, sr = p['sidewalk']
                    walks[region] |= (lateral < 0) & (d >= p['width']/2) & (d < p['width']/2+sl)
                    walks[region] |= (lateral > 0) & (d >= p['width']/2) & (d < p['width']/2+sr)
                    if p['markings'] and p['lanes'] > 1:
                        for lane in range(1, p['lanes']):
                            offset = -p['width']/2 + lane*p['width']/p['lanes']
                            center = not p['oneway'] and lane == p['lanes'] - p['forward']
                            line = inside & (np.abs(lateral-offset) < .5)
                            if not center:
                                line &= (along % 9) < 5
                            markings[region][line] = 4 if center else 3
                distance += length
            if not p['walk']:
                intersections |= own & road & (np.abs(np.sin(own_direction-direction)) > .4)
                direction[own & ~road] = own_direction[own & ~road]
                road |= own
        indices[walks & ~road] = material[2]
        indices[road] = material[1]
        markings[intersections] = 0
        for kind in (3, 4):
            indices[road & (markings == kind)] = material[kind]
        indices[crossing & road] = material[3]
        return {'ways': ways, 'carriagewayCells': int(road.sum()), 'sidewalkCells': int((walks & ~road).sum()),
                'markingCells': int((road & ((markings > 0) | crossing)).sum())}
    finally:
        db.close()


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] != 'index':
        raise SystemExit('Use minecraft_roads.py index source.osm.pbf roads.db')
    print(json.dumps(index_roads(sys.argv[2], sys.argv[3])))
