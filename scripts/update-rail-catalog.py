"""Build the station membership catalog. No user's timeline is used here."""
import csv, io, json, math, urllib.request
from pathlib import Path
from osm_rail import OSM_EXTRACT_URL, line_memberships, read_korail, south_korea_extract

root = Path(__file__).resolve().parents[1] / 'server/data'
root.mkdir(parents=True, exist_ok=True)
base = 'https://raw.githubusercontent.com/myyrakle/datasets/master/'
source = 'https://github.com/myyrakle/datasets/tree/master/stations-kr/20260429'
def get(path):
    return urllib.request.urlopen(base + path, timeout=20).read().decode()
stations = []
lines = {}
def add_line(key, name, region, url, kind='metro'):
    lines[key] = dict(id=key, name=name, region=region, source=url, kind=kind)
def add_station(name, xy, region, memberships):
    # Keep the metro and mainline platforms of the same station together.
    existing = next((s for s in stations if s['name']==name and math.hypot(s['coordinate'][0]-xy[0],s['coordinate'][1]-xy[1]) < .006), None)
    if existing:
        existing['lines'] = sorted(set(existing['lines'] + memberships)); return existing['id']
    sid = str(len(stations))
    stations.append(dict(id=sid, name=name, coordinate=xy, region=region, lines=memberships))
    return sid
for row in csv.DictReader(io.StringIO(get('stations-kr/20260429/subway_stations.csv'))):
    region = row['division']; xy = [float(row['longitude']),float(row['latitude'])]
    memberships = []
    for raw in row['lines'].strip('{}').split(','):
        name = raw.strip('" ')
        if name == '8호선-별내선': name = '8호선'
        # GTX-A has two disconnected operating sections; never bridge the central gap.
        if name == '광역급행철도A': name = 'GTX-A 북부' if xy[1] > 37.54 else 'GTX-A 남부'
        key = region + ':' + name
        add_line(key, name, region, source)
        memberships.append(key)
    add_station(row['station_name'], xy, region, memberships)
# Keep same-named but physically separate stations apart. The upstream joined
# Donghae memberships onto Busan Line 1 stations; that is not a transfer.
osm = 'https://www.openstreetmap.org/copyright'
for name, xy in [('좌천',[129.2451862,35.3117622]),('동래',[129.0911451,35.1972513])]:
    for s in stations:
        if s['name']==name and s['region']=='부산': s['lines']=[l for l in s['lines'] if l!='부산:동해선']
    add_station(name,xy,'부산',['부산:동해선'])
# AREX's second terminal is absent from the upstream snapshot.
add_station('인천공항2터미널',[126.4334747,37.4689424],'수도권',['수도권:공항철도'])
for s in stations:
    if s['name']=='인천국제공항' and '수도권:공항철도' in s['lines']: s['name']='인천공항1터미널'
sr = 'https://eticket.srail.kr/cms/archive.do?pageId=KR0405000000'
kr = 'https://www.letskorail.com/ebizcom/cs/guide/guide/guide01.do'
main = [('서울',126.9707,37.5547),('용산',126.9648,37.5298),('수서',127.104,37.486),('동탄',127.0982,37.2001),('평택지제',127.0703,37.0188),('천안아산',127.1045,36.7947),('오송',127.3272,36.6202),('대전',127.4343,36.3321),('김천구미',128.1809,36.113),('서대구',128.542,35.881),('동대구',128.629,35.879),('경주',129.1386,35.798),('울산',129.1386,35.5514),('부산',129.0421,35.1152)]
for key, name, url in [('SRT','수서·경부고속선 (SRT 운행구간)',sr),('KTX','경부고속선 (KTX 운행구간)',kr)]:
    add_line(key,name,'한국',url,'highspeed')
    for name,x,y in main:
        if key=='SRT' and name in ['서울','용산']: continue
        if key=='KTX' and name in ['수서','동탄','평택지제']: continue
        add_station(name,[x,y],'한국',[key])
# A small, explicitly scoped Kanto supplement; the catalog does not claim Japan-wide coverage.
od = 'https://www.odakyu.jp/station/isehara/index.html'
jr = 'https://timetables.jreast.co.jp/timetable/list0866.html'
yk = 'https://www.city.yokohama.lg.jp/kotsu/sub/norikata/eki.html'
jp = {'이세하라':[139.3145,35.395], '아이코이시다':[139.3435,35.417], '혼아쓰기':[139.3642,35.439], '마치다':[139.4449,35.5444], '시모키타자와':[139.667,35.6615], '신주쿠':[139.7003,35.6909], '시부야':[139.7017,35.658], '에비스':[139.7097,35.6467], '오사키':[139.7286,35.6197], '무사시코스기':[139.6595,35.575], '요코하마':[139.622,35.4662], '사쿠라기초':[139.6311,35.4509]}
for key,name,url,names in [
    ('odakyu','오다큐 오다와라선',od,['이세하라','아이코이시다','혼아쓰기','마치다','시모키타자와','신주쿠']),
    ('shonan','JR 쇼난신주쿠선',jr,['신주쿠','시부야','에비스','오사키','무사시코스기','요코하마']),
    ('negishi','JR 게이힌도호쿠·네기시선','https://www.jreast.co.jp/map/', ['요코하마','사쿠라기초']),
    ('blue','요코하마 블루라인',yk,['요코하마','사쿠라기초']),
]:
    add_line(key,name,'일본 간토 (일부)',url,'regional')
    for name in names: add_station(name,jp[name],'일본', [key])
# Conventional Korail lines, such as the Gyeongbu and Honam lines. The metro data above already holds the lines of the cities under
# their city names, so only the lines that run between cities are added. A station belongs to a line when a way of that line runs
# beside it, which `osm_rail` reads from OpenStreetMap. The catalog still keeps no stop order and no track shape.
# Each line lists the names its ways carry in OpenStreetMap. The Daejeon line joins the Honam line to Daejeon station.
CONVENTIONAL_LINES = {'경부선': ['경부선', '경부본선'], '호남선': ['호남선', '호남본선', '대전선'], '전라선': ['전라선'], '중앙선': ['중앙선'], '경전선': ['경전선'], '장항선': ['장항선'], '충북선': ['충북선'], '태백선': ['태백선'], '영동선': ['영동선', '영동본선'], '경북선': ['경북선'], '대구선': ['대구선'], '정선선': ['정선선'], '동해선': ['동해선']}
def near_station(station, name, xy):
    plain = lambda text: text[:-1] if text.endswith('역') and len(text) > 2 else text
    return plain(station['name']) == plain(name) and math.hypot((station['coordinate'][0]-xy[0])*.82, station['coordinate'][1]-xy[1]) < .007
osm_stations, osm_ways = read_korail(south_korea_extract(), [name for names in CONVENTIONAL_LINES.values() for name in names])
ways_by_line = {line: [way for name in names for way in osm_ways.get(name, [])] for line, names in CONVENTIONAL_LINES.items()}
memberships = line_memberships(osm_stations, ways_by_line)
# North of Taehwagang the Donghae line is a conventional one. South of it the metro data already holds it as Busan's Donghae line.
taehwagang_latitude = next(xy[1] for name, xy in osm_stations if name == '태화강')
for line, names in CONVENTIONAL_LINES.items():
    add_line('한국:' + line, line, '한국', 'https://www.openstreetmap.org/copyright', 'conventional')
for index, (name, xy) in enumerate(osm_stations):
    keys = ['한국:' + line for line in memberships[index] if line != '동해선' or xy[1] > taehwagang_latitude - .001]
    if not keys:
        continue
    matches = [s for s in stations if near_station(s, name, xy)]
    for match in matches:
        match['lines'] = sorted(set(match['lines'] + keys))
    if not matches:
        add_station(name, xy, '한국', keys)
for line in CONVENTIONAL_LINES:
    print(line, sum('한국:' + line in s['lines'] for s in stations), 'stations')
catalog=dict(version='2026-04-29+2026-11-26+osm-conventional', sources=[source,sr,kr,od,jr,yk,osm,OSM_EXTRACT_URL,'https://www.airportrailroad.com/train/normal/info/110/0'], limitations='역 소속 노선 정보이며 인접역 순서·운행 이력·열차번호 자료가 아닙니다. 일반 철도(경부선·호남선·중앙선 등)는 한국철도공사가 운영하는 역과 선로 이름으로 만든 소속이며 정차 여부는 알 수 없습니다. 일본은 간토 일부만 포함합니다. 보정한 역 좌표 3개와 일반 철도 역·소속은 © OpenStreetMap contributors (ODbL).', stations=stations, lines=list(lines.values()))
(root/'rail-catalog.json').write_text(json.dumps(catalog,ensure_ascii=False,separators=(',',':')))
(root/'stations-kr.LICENSE').write_text(get('LICENSE'))
print(f"Built {len(stations)} stations, {len(lines)} lines")
