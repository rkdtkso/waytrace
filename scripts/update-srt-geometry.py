"""Build a public SRT corridor shape, independent of any user's timeline."""
import json, math, urllib.parse, urllib.request
from pathlib import Path

start = [127.1046888, 37.4850990]  # OSM station node 7637880030, SRT platforms
end = [129.1386, 35.5514]  # Ulsan high-speed station
params = dict(lonlats='|'.join(','.join(map(str, p)) for p in [start, end]), profile='rail', alternativeidx='0', format='geojson')
url = 'https://brouter.de/brouter?' + urllib.parse.urlencode(params)
req = urllib.request.Request(url, headers={'User-Agent': 'Waytrace/1.0 (+https://github.com/rkdtkso/waytrace)'})
feature = json.load(urllib.request.urlopen(req, timeout=30))['features'][0]
assert feature['geometry']['type'] == 'LineString'
points = [[round(p[0], 6), round(p[1], 6)] for p in feature['geometry']['coordinates']]
messages = feature['properties']['messages']
tags_index = messages[0].index('WayTags')
assert all('railway=rail' in row[tags_index] for row in messages[1:]), 'Reject non-rail routing'

def meters(a, b):
    r = math.pi / 180
    h = math.sin((b[1]-a[1])*r/2)**2 + math.cos(a[1]*r)*math.cos(b[1]*r)*math.sin((b[0]-a[0])*r/2)**2
    return 12742017.6 * math.asin(min(1, math.sqrt(h)))

length = sum(meters(a, b) for a, b in zip(points, points[1:]))
assert 320000 < length < 380000, 'Reject detours through conventional or urban lines'
assert max(meters(a, b) for a, b in zip(points, points[1:])) < 15000
assert meters(points[0], start) < 200 and meters(points[-1], end) < 200
stations = [
    ('수서', start), ('동탄', [127.0982,37.2001]), ('평택지제',[127.0703,37.0188]),
    ('천안아산',[127.1045,36.7947]), ('오송',[127.3272,36.6202]), ('대전',[127.4343,36.3321]),
    ('김천구미',[128.1809,36.113]), ('동대구',[128.629,35.879]), ('경주',[129.1386,35.798]), ('울산',end),
]
anchors = []
for name, coordinate in stations:
    choices = []
    scale = math.cos(coordinate[1] * math.pi / 180)
    for i, (a, b) in enumerate(zip(points, points[1:])):
        dx, dy = (b[0]-a[0])*scale, b[1]-a[1]
        t = max(0, min(1, (((coordinate[0]-a[0])*scale)*dx+(coordinate[1]-a[1])*dy)/(dx*dx+dy*dy))) if dx*dx+dy*dy else 0
        p = [round(a[0]+(b[0]-a[0])*t,6),round(a[1]+(b[1]-a[1])*t,6)]
        choices.append((meters(p,coordinate),i+t,p))
    error, position, point = min(choices)
    assert error < 700, f'{name} not on the high-speed corridor: {error:.0f}m'
    anchors.append(dict(name=name, coordinate=coordinate, position=position, point=point, distanceMeters=round(error)))
assert all(a['position'] < b['position'] for a, b in zip(anchors, anchors[1:])), 'Reject out-of-order station detours'
# Add projected station anchors on existing source segments, never new off-track links.
ordered = [(i,p,None) for i,p in enumerate(points)] + [(a['position'],a['point'],a) for a in anchors]
expanded = []
for position, point, anchor in sorted(ordered,key=lambda x:x[0]):
    if not expanded or point != expanded[-1]: expanded.append(point)
    if anchor is not None: anchor['index'] = len(expanded)-1
points = expanded
for anchor in anchors:
    del anchor['position']; del anchor['point']
assert all(a['index'] < b['index'] for a, b in zip(anchors, anchors[1:])), 'Reject out-of-order station detours'
result = dict(version='2026-11-26', lineId='SRT', name='수서·경부고속선 수서–울산',
    sources=[url, 'https://www.openstreetmap.org/node/7637880030', 'https://eticket.srail.kr/cms/archive.do?pageId=KR0405000000'],
    attribution='© OpenStreetMap contributors · BRouter rail profile', license='ODbL-1.0',
    limitations='공개 철도망 기반 추정 형상. 과거 운행 경로, 정차역, 열차번호, 실제 탑승 선로를 증명하지 않습니다.',
    distanceMeters=round(length), stations=anchors, coordinates=points)
path = Path(__file__).resolve().parents[1] / 'src/data/srt-corridor.json'
path.write_text(json.dumps(result, ensure_ascii=False, separators=(',',':')))
print(json.dumps(dict(points=len(points), km=round(length/1000,1), stations=[dict(name=a['name'],error=a['distanceMeters']) for a in anchors]),ensure_ascii=False))
