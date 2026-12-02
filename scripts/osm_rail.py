"""Finds which conventional Korail lines run beside each station, from an OpenStreetMap extract of South Korea.

OpenStreetMap names every rail way by its line, so a station belongs to a line when a way of that line runs beside it. Only the station
names, their coordinates and the line names leave this module. No track shape is kept.
"""
import math
import os
import re
import tempfile
import urllib.request
from pathlib import Path

import osmium

OSM_EXTRACT_URL = 'https://download.geofabrik.de/asia/south-korea-latest.osm.pbf'

STATION_BESIDE_TRACK_METERS = 150
# Two lines meet where their ways come this close.
LINES_MEET_METERS = 150
# Lines are named apart on both sides of a junction, so the station of the junction is the nearest one on either line.
JUNCTION_STATION_METERS = 5000
# Ways are indexed in cells of 0.01 degrees, about one kilometre.
CELL_DEGREES = 0.01


def south_korea_extract():
    """The OpenStreetMap extract of South Korea, from SOUTH_KOREA_OSM_PBF or downloaded once to the temporary directory."""
    path = Path(os.environ.get('SOUTH_KOREA_OSM_PBF', tempfile.gettempdir() + '/south-korea-latest.osm.pbf'))
    if not path.exists():
        urllib.request.urlretrieve(OSM_EXTRACT_URL, path)
    return path


class KorailReader(osmium.SimpleHandler):
    def __init__(self, way_names):
        super().__init__()
        self.way_names = way_names
        self.stations = []
        self.ways = {}

    def node(self, node):
        tags = node.tags
        operator = tags.get('operator', '')
        korail_or_unnamed = operator == '' or re.search('한국철도공사|Korail', operator)
        # A station that only metro trains serve is in the metro data already.
        if tags.get('railway') == 'station' and tags.get('station') != 'subway' and 'name' in tags and korail_or_unnamed:
            self.stations.append((tags['name'], [node.location.lon, node.location.lat]))

    def way(self, way):
        name = way.tags.get('name')
        if way.tags.get('railway') == 'rail' and name in self.way_names:
            self.ways.setdefault(name, []).append([[n.lon, n.lat] for n in way.nodes if n.location.valid()])


def read_korail(pbf_path, way_names):
    """The Korail stations and, for each way name, the ways with that name, each a list of [lon, lat]."""
    reader = KorailReader(set(way_names))
    reader.apply_file(pbf_path, locations=True)
    return reader.stations, reader.ways


def meters_between(a, b):
    return math.hypot((a[0] - b[0]) * math.cos(math.radians(a[1])) * 111320, (a[1] - b[1]) * 111320)


def meters_to_segment(point, a, b):
    scale = math.cos(math.radians(point[1])) * 111320
    ax, ay, bx, by = (a[0] - point[0]) * scale, (a[1] - point[1]) * 111320, (b[0] - point[0]) * scale, (b[1] - point[1]) * 111320
    length = (bx - ax) ** 2 + (by - ay) ** 2
    along = 0 if length == 0 else max(0, min(1, -(ax * (bx - ax) + ay * (by - ay)) / length))
    return math.hypot(ax + along * (bx - ax), ay + along * (by - ay))


def cell_of(point):
    return int(point[0] / CELL_DEGREES), int(point[1] / CELL_DEGREES)


def index_segments(ways):
    """Every segment of the ways under each cell it crosses, so a long straight stretch is found from beside its middle."""
    cells = {}
    for way in ways:
        for a, b in zip(way, way[1:]):
            steps = int(meters_between(a, b) / 500) + 1
            for step in range(steps + 1):
                point = (a[0] + (b[0] - a[0]) * step / steps, a[1] + (b[1] - a[1]) * step / steps)
                segments = cells.setdefault(cell_of(point), [])
                if not segments or segments[-1] != (a, b):
                    segments.append((a, b))
    return cells


def is_beside(point, cells, meters):
    cx, cy = cell_of(point)
    return any(
        meters_to_segment(point, a, b) <= meters
        for dx in (-1, 0, 1)
        for dy in (-1, 0, 1)
        for a, b in cells.get((cx + dx, cy + dy), [])
    )


def meeting_point(ways, cells_of_other):
    """The middle of the places where the ways come within reach of the other line, or None when they never meet."""
    near = [vertex for way in ways for vertex in way if is_beside(vertex, cells_of_other, LINES_MEET_METERS)]
    if not near:
        return None
    return [sum(v[0] for v in near) / len(near), sum(v[1] for v in near) / len(near)]


def line_memberships(stations, ways_by_line):
    """For each station index, the sorted names of the lines whose ways run beside it or whose junction it is."""
    cells = {line: index_segments(ways) for line, ways in ways_by_line.items()}
    members = {line: {i for i, (_, xy) in enumerate(stations) if is_beside(xy, cells[line], STATION_BESIDE_TRACK_METERS)} for line in ways_by_line}
    lines = list(ways_by_line)
    for i, first in enumerate(lines):
        for second in lines[i + 1:]:
            junction = meeting_point(ways_by_line[first], cells[second])
            candidates = members[first] | members[second]
            if junction is None or not candidates:
                continue
            nearest = min(candidates, key=lambda index: meters_between(stations[index][1], junction))
            if meters_between(stations[nearest][1], junction) <= JUNCTION_STATION_METERS:
                members[first].add(nearest)
                members[second].add(nearest)
    return {index: sorted(line for line in lines if index in members[line]) for index in range(len(stations))}


class MetroWaysReader(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = []

    def way(self, way):
        # Yards and sidings only hold trains that are out of service, and a way through them joins tracks no train runs between.
        if way.tags.get('railway') in ('subway', 'light_rail') and way.tags.get('service') not in ('yard', 'siding', 'spur'):
            points = [[round(n.lon, 5), round(n.lat, 5)] for n in way.nodes if n.location.valid()]
            if len(points) >= 2:
                self.ways.append(points)


def read_metro_ways(pbf_path):
    """Every subway and light rail way in the extract, each a list of [lon, lat]."""
    reader = MetroWaysReader()
    reader.apply_file(str(pbf_path), locations=True)
    return reader.ways
