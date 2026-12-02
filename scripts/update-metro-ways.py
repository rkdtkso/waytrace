"""Build the subway and light rail track ways that fit a rail ride to its line. No user's timeline is used here."""
import json
from pathlib import Path

from osm_rail import OSM_EXTRACT_URL, read_metro_ways, south_korea_extract

target = Path(__file__).resolve().parents[1] / 'server/data/metro-ways.json'
ways = read_metro_ways(south_korea_extract())
flat = [[value for point in way for value in point] for way in ways]
data = dict(
    version='2026-11-26',
    source=OSM_EXTRACT_URL,
    license='© OpenStreetMap contributors (ODbL)',
    note='서울·부산·대구 등 도시철도 선로(railway=subway, light_rail)의 좌표입니다. 역 순서나 운행 정보는 없고, 선로를 따라 그리는 데만 씁니다.',
    ways=flat,
)
target.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
print(f'Built {len(flat)} ways, {sum(len(way) // 2 for way in flat)} points')
