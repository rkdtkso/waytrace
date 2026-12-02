import type {
  Coordinate,
  DayTimeline,
  JourneySegment,
  StayRecord,
  TimelineItem,
  TransportMode,
} from '../types/waytrace'
import { formatShortDateKorean, recalculateDaySummary } from './geoUtils'
import { recordedGeometry, type TimedFix } from './journeyGeometry'

type JsonObject = Record<string, unknown>

export interface ImportAnalysisResult {
  fileName: string
  periodLabel: string
  analyzedDays: number
  visitedPlaces: number
  discoveredSegments: number
  identifiedTransit: number
  busCount: number
  trainCount: number
  flightCount: number
  needsReviewCount: number
  parsedDays: DayTimeline[]
}

export class ImportError extends Error {}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
const EARTH_RADIUS_METERS = 6371008.8
/** A gap longer than this between two GPS fixes does not establish a continuous route. */
const MAX_FIX_GAP_MINUTES = 30

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asObjects(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : []
}

/** Google writes most numbers as strings in the on-device export, for example "2668.395752". */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Date and time of a timestamp as the device recorded it. A timestamp in UTC is shown in the browser's time zone. */
function localDateTime(iso: unknown): { date: string; time: string } | null {
  if (typeof iso !== 'string') return null
  if (/z$/i.test(iso)) {
    const instant = new Date(iso)
    if (Number.isNaN(instant.getTime())) return null
    return {
      date: `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`,
      time: `${pad(instant.getHours())}:${pad(instant.getMinutes())}`,
    }
  }
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso)
  return match ? { date: match[1], time: match[2] } : null
}

function minutesBetween(start: unknown, end: unknown): number | null {
  if (typeof start !== 'string' || typeof end !== 'string') return null
  const difference = (Date.parse(end) - Date.parse(start)) / 60000
  return Number.isFinite(difference) ? Math.round(difference) : null
}

function weekdayChar(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return WEEKDAYS[new Date(year, month - 1, day).getDay()]
}

function isValidCoordinate([lng, lat]: Coordinate): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

function parseLatLngString(text: string): Coordinate | null {
  const parts = text.replace('geo:', '').replace(/°/g, '').split(',').map((part) => Number(part.trim()))
  if (parts.length !== 2) return null
  const coordinate: Coordinate = [parts[1], parts[0]]
  return isValidCoordinate(coordinate) ? coordinate : null
}

function extractCoordinate(raw: unknown): Coordinate | null {
  if (typeof raw === 'string') return parseLatLngString(raw)
  if (isObject(raw) && typeof raw.latLng === 'string') return parseLatLngString(raw.latLng)
  return null
}

function coordinateFromE7(latitudeE7: unknown, longitudeE7: unknown): Coordinate | null {
  const latitude = toNumber(latitudeE7)
  const longitude = toNumber(longitudeE7)
  if (latitude === null || longitude === null) return null
  const coordinate: Coordinate = [longitude / 1e7, latitude / 1e7]
  return isValidCoordinate(coordinate) ? coordinate : null
}

function haversineMeters(a: Coordinate, b: Coordinate): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180
  const deltaLat = toRadians(b[1] - a[1])
  const deltaLng = toRadians(b[0] - a[0])
  const h = Math.sin(deltaLat / 2) ** 2 + Math.cos(toRadians(a[1])) * Math.cos(toRadians(b[1])) * Math.sin(deltaLng / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h))
}

function estimateDistanceMeters(path: Coordinate[]): number {
  let total = 0
  for (let index = 0; index < path.length - 1; index++) total += haversineMeters(path[index], path[index + 1])
  return total
}

function roundedKm(meters: number): number {
  return Math.max(0.1, Math.round(meters / 100) / 10)
}

/** Name shown for a visit. The on-device export labels most places "Unknown". */
function visitPlaceName(semanticType: string): string {
  switch (semanticType.replace(/^TYPE_/i, '').toUpperCase()) {
    case 'HOME':
    case 'INFERRED_HOME':
      return '집'
    case 'WORK':
    case 'INFERRED_WORK':
      return '직장'
    default:
      return '방문 장소'
  }
}

function mapActivityType(raw: unknown): TransportMode {
  const type = String(raw ?? '').toUpperCase()
  if (type.includes('BUS')) return 'bus'
  if (type.includes('SUBWAY')) return 'subway'
  if (type.includes('TRAIN') || type.includes('RAIL')) return 'train'
  if (type.includes('FLY') || type.includes('AIR')) return 'flight'
  if (type.includes('VEHICLE') || type.includes('DRIVING') || type.includes('CAR')) return 'car'
  if (type.includes('WALK') || type.includes('FOOT') || type.includes('RUNNING')) return 'walk'
  return 'unknown'
}

function buildDays(itemsByDate: Map<string, TimelineItem[]>, title: (date: string) => string, summaryRoute: string, cities: string[]): DayTimeline[] {
  return Array.from(itemsByDate.keys())
    .sort()
    .map((date) =>
      recalculateDaySummary({
        date,
        weekdayLabel: weekdayChar(date),
        title: title(date),
        summaryRoute,
        cities,
        countries: cities.length > 0 ? ['대한민국'] : [],
        totalDistanceKm: 0,
        totalDurationMinutes: 0,
        items: (itemsByDate.get(date) ?? []).sort((a, b) => (a.kind === 'journey' ? a.journey.startTime : a.stay.arrivalTime).localeCompare(b.kind === 'journey' ? b.journey.startTime : b.stay.arrivalTime)),
        isImported: true,
      })
    )
}

function addItem(itemsByDate: Map<string, TimelineItem[]>, date: string, item: TimelineItem) {
  itemsByDate.set(date, [...(itemsByDate.get(date) ?? []), item])
}

// MARK: Timeline.json exported from the Google Maps app

function semanticPathFixes(segment: JsonObject): TimedFix[] {
  const start = Date.parse(String(segment.startTime))
  const end = Date.parse(String(segment.endTime))
  return asObjects(segment.timelinePath).flatMap(entry => {
    const point = extractCoordinate(entry.point)
    const offset = toNumber(entry.durationMinutesOffsetFromStartTime)
    const time = typeof entry.time === 'string' ? Date.parse(entry.time) : offset === null ? NaN : start + offset * 60000
    return point && Number.isFinite(time) && time >= start && time <= end ? [{ time, point }] : []
  }).sort((a, b) => a.time - b.time)
}

/** Find the first fix in an interval without scanning the entire export for every ride. */
function fixesBetween(fixes: TimedFix[], start: number, end: number): TimedFix[] {
  let low = 0, high = fixes.length
  while (low < high) { const mid = (low + high) >>> 1; if (fixes[mid].time < start) low = mid + 1; else high = mid }
  const result: TimedFix[] = []
  for (let i = low; i < fixes.length && fixes[i].time <= end; i++) result.push(fixes[i])
  return result
}

function pathClock(time: number, reference: unknown): { date: string; time: string } | null {
  const offset = typeof reference === 'string' ? /([+-])(\d{2}):(\d{2})$/.exec(reference) : null
  if (!offset) return localDateTime(new Date(time).toISOString())
  const minutes = (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === '+' ? 1 : -1)
  const shifted = new Date(time + minutes * 60000).toISOString()
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) }
}

function parseSemanticSegments(segments: JsonObject[]): DayTimeline[] {
  const itemsByDate = new Map<string, TimelineItem[]>()
  // Google stores sampled fixes in separate, often two-hour records. Join by instant,
  // not by array position or the presence of timelinePath on an activity object.
  const fixes = segments.flatMap(semanticPathFixes).sort((a, b) => a.time - b.time)
  const covered = segments.filter(segment => isObject(segment.activity) || isObject(segment.visit)).map(segment => [Date.parse(String(segment.startTime)), Date.parse(String(segment.endTime))])

  segments.forEach((segment, index) => {
    const start = localDateTime(segment.startTime)
    const end = localDateTime(segment.endTime)
    if (!start || !end) return
    const durationMinutes = minutesBetween(segment.startTime, segment.endTime) ?? 20

    if (isObject(segment.visit) && isObject(segment.visit.topCandidate)) {
      const candidate = segment.visit.topCandidate
      const coordinate = extractCoordinate(candidate.placeLocation)
      if (!coordinate) return
      const semanticType = typeof candidate.semanticType === 'string' ? candidate.semanticType : ''
      const placeName = visitPlaceName(semanticType)
      const stay: StayRecord = {
        id: `imp-stay-${index}`,
        placeName,
        subtitle: 'Google Timeline 복원 위치',
        city: '기록 지역',
        country: '대한민국',
        arrivalTime: start.time,
        departureTime: end.time,
        durationMinutes,
        coordinate,
        category: placeName === '집' ? 'home' : 'landmark',
      }
      addItem(itemsByDate, start.date, { kind: 'stay', stay })
      return
    }

    if (isObject(segment.activity)) {
      const startMs = Date.parse(String(segment.startTime)), endMs = Date.parse(String(segment.endTime))
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return
      const middle = fixesBetween(fixes, startMs, endMs)
      const origin = extractCoordinate(segment.activity.start), destination = extractCoordinate(segment.activity.end)
      const trace: TimedFix[] = [
        ...(origin ? [{ time: startMs, point: origin }] : []),
        ...middle,
        ...(destination ? [{ time: endMs, point: destination }] : []),
      ]
      const path = trace.map(fix => fix.point).filter((point, i, all) => i === 0 || point[0] !== all[i - 1][0] || point[1] !== all[i - 1][1])
      if (path.length < 2) return

      const distanceMeters = toNumber(segment.activity.distanceMeters) ?? estimateDistanceMeters(path)
      const topCandidate = isObject(segment.activity.topCandidate) ? segment.activity.topCandidate : {}
      const mode = mapActivityType(topCandidate.type)
      addItem(itemsByDate, start.date, {
        kind: 'journey',
        journey: {
          id: `imp-j-${index}`,
          mode,
          startTime: start.time,
          endTime: end.time,
          durationMinutes,
          distanceKm: roundedKm(distanceMeters),
          originName: '출발 지점',
          destinationName: '도착 지점',
          coordinates: path,
          geometry: middle.length > 0 && path.length > 2 ? recordedGeometry(trace, mode) : { source: 'unavailable', paths: [] },
          confidence: 'estimated',
        },
      })
      return
    }

    const pathFixes = semanticPathFixes(segment)
    // A date with only fixes inside an overnight stay is still a recorded date.
    if (pathFixes.length > 0 && !itemsByDate.has(start.date)) itemsByDate.set(start.date, [])
    // Keep only movement not already represented by an activity or a visit.
    // Joining whole two-hour path records would double-count rides and cross stays.
    let remaining: TimedFix[] = []
    let part = 0
    const flush = () => {
      const trace = remaining
      remaining = []
      if (trace.length < 2) return
      const path = trace.map(fix => fix.point)
      const meters = estimateDistanceMeters(path)
      if (meters < 75) return
      const first = pathClock(trace[0].time, segment.startTime), last = pathClock(trace[trace.length - 1].time, segment.startTime)
      if (!first || !last) return
      addItem(itemsByDate, first.date, { kind: 'journey', journey: {
        id: `imp-path-${index}-${part++}`, mode: 'unknown', startTime: first.time, endTime: last.time,
        durationMinutes: Math.round((trace[trace.length - 1].time - trace[0].time) / 60000),
        distanceKm: roundedKm(meters), originName: '경로 시작', destinationName: '경로 종료',
        coordinates: path, geometry: recordedGeometry(trace, 'unknown'), confidence: 'unconfirmed',
      } })
    }
    for (const fix of pathFixes) {
      if (covered.some(([from, to]) => fix.time >= from && fix.time <= to)) { flush(); continue }
      if (remaining.length && fix.time - remaining[remaining.length - 1].time > MAX_FIX_GAP_MINUTES * 60000) flush()
      remaining.push(fix)
    }
    flush()
  })

  return buildDays(itemsByDate, (date) => `${formatShortDateKorean(date)} 복원 이동 기록`, 'Google Timeline JSON에서 복원됨', ['복원 지역'])
}

// MARK: Takeout Semantic Location History

function parseTakeoutObjects(objects: JsonObject[]): DayTimeline[] {
  const itemsByDate = new Map<string, TimelineItem[]>()

  objects.forEach((object, index) => {
    if (isObject(object.placeVisit)) {
      const visit = object.placeVisit
      const location = isObject(visit.location) ? visit.location : {}
      const duration = isObject(visit.duration) ? visit.duration : {}
      const coordinate = coordinateFromE7(location.latitudeE7, location.longitudeE7)
      const start = localDateTime(duration.startTimestamp)
      const end = localDateTime(duration.endTimestamp)
      if (!coordinate || !start || !end) return

      addItem(itemsByDate, start.date, {
        kind: 'stay',
        stay: {
          id: `takeout-stay-${index}`,
          placeName: typeof location.name === 'string' ? location.name : '방문 장소',
          subtitle: typeof location.address === 'string' ? location.address : undefined,
          city: '복원 지역',
          country: '대한민국',
          arrivalTime: start.time,
          departureTime: end.time,
          durationMinutes: Math.max(5, minutesBetween(duration.startTimestamp, duration.endTimestamp) ?? 30),
          coordinate,
          category: 'landmark',
        },
      })
      return
    }

    if (isObject(object.activitySegment)) {
      const segment = object.activitySegment
      const startLocation = isObject(segment.startLocation) ? segment.startLocation : {}
      const endLocation = isObject(segment.endLocation) ? segment.endLocation : {}
      const duration = isObject(segment.duration) ? segment.duration : {}
      const origin = coordinateFromE7(startLocation.latitudeE7, startLocation.longitudeE7)
      const destination = coordinateFromE7(endLocation.latitudeE7, endLocation.longitudeE7)
      const start = localDateTime(duration.startTimestamp)
      const end = localDateTime(duration.endTimestamp)
      if (!origin || !destination || !start || !end) return

      const rawPath = isObject(segment.simplifiedRawPath) ? asObjects(segment.simplifiedRawPath.points) : []
      const waypointPath = isObject(segment.waypointPath) ? asObjects(segment.waypointPath.waypoints) : []
      const middle = (rawPath.length ? rawPath : waypointPath).map(entry => coordinateFromE7(entry.latE7 ?? entry.latitudeE7, entry.lngE7 ?? entry.longitudeE7)).filter((point): point is Coordinate => point !== null)
      const path = [origin, ...middle, destination].filter((point, i, all) => i === 0 || point[0] !== all[i - 1][0] || point[1] !== all[i - 1][1])
      const distanceMeters = toNumber(segment.distance) ?? estimateDistanceMeters(path)
      addItem(itemsByDate, start.date, {
        kind: 'journey',
        journey: {
          id: `takeout-j-${index}`,
          mode: mapActivityType(segment.activityType),
          startTime: start.time,
          endTime: end.time,
          durationMinutes: Math.max(3, minutesBetween(duration.startTimestamp, duration.endTimestamp) ?? 15),
          distanceKm: roundedKm(distanceMeters),
          originName: '출발',
          destinationName: '도착',
          coordinates: path,
          geometry: path.length > 2 ? { source: 'imported', paths: [path] } : { source: 'unavailable', paths: [] },
          confidence: 'estimated',
        },
      })
    }
  })

  return buildDays(itemsByDate, (date) => `${formatShortDateKorean(date)} Takeout 복원 기록`, 'Google Takeout에서 복원됨', ['복원 지역'])
}

// MARK: Takeout Records.json

interface LocationFix {
  time: Date
  point: Coordinate
}

function parseLocationRecords(rows: JsonObject[]): DayTimeline[] {
  const fixes: LocationFix[] = []
  for (const row of rows) {
    const point = coordinateFromE7(row.latitudeE7, row.longitudeE7)
    if (!point) continue
    const time = typeof row.timestamp === 'string' ? new Date(row.timestamp) : new Date(Number(row.timestampMs))
    if (!Number.isNaN(time.getTime())) fixes.push({ time, point })
  }

  const fixesByDate = new Map<string, LocationFix[]>()
  for (const fix of fixes) {
    const date = `${fix.time.getFullYear()}-${pad(fix.time.getMonth() + 1)}-${pad(fix.time.getDate())}`
    fixesByDate.set(date, [...(fixesByDate.get(date) ?? []), fix])
  }

  const clock = (time: Date) => `${pad(time.getHours())}:${pad(time.getMinutes())}`
  const itemsByDate = new Map<string, TimelineItem[]>()
  for (const [date, dayFixes] of fixesByDate) {
    const sorted = [...dayFixes].sort((a, b) => a.time.getTime() - b.time.getTime())
    const journeys: TimelineItem[] = []
    let start = 0
    while (start < sorted.length) {
      let end = start + 1
      while (end < sorted.length && (sorted[end].time.getTime() - sorted[end - 1].time.getTime()) / 60000 <= MAX_FIX_GAP_MINUTES) end++
      const route = sorted.slice(start, end).map((fix) => fix.point)
      const first = sorted[start].time
      const last = sorted[end - 1].time
      journeys.push({
        kind: 'journey',
        journey: {
          id: `gps-${date}-${start}`,
          mode: 'unknown',
          startTime: clock(first),
          endTime: clock(last),
          durationMinutes: Math.round((last.getTime() - first.getTime()) / 60000),
          distanceKm: estimateDistanceMeters(route) / 1000,
          originName: 'GPS 기록 시작',
          destinationName: 'GPS 기록 종료',
          coordinates: route,
          geometry: recordedGeometry(sorted.slice(start, end).map(fix => ({ time: fix.time.getTime(), point: fix.point })), 'unknown'),
          confidence: 'unconfirmed',
        },
      })
      start = end
    }
    itemsByDate.set(date, journeys)
  }

  return buildDays(itemsByDate, (date) => `${formatShortDateKorean(date)} 위치 기록`, 'Google Takeout GPS 기록', [])
}

// MARK: Entry point

export function summarizeImportedDays(parsedDays: DayTimeline[], fileName: string): ImportAnalysisResult {
  const items = parsedDays.flatMap((day) => day.items)
  const journeys: JourneySegment[] = items.flatMap((item) => (item.kind === 'journey' ? [item.journey] : []))
  const count = (mode: TransportMode) => journeys.filter((journey) => journey.mode === mode).length
  const dates = parsedDays.map((day) => day.date).sort()

  return {
    fileName,
    periodLabel: `${dates[0].replace(/-/g, '.')} – ${dates[dates.length - 1].replace(/-/g, '.')}`,
    analyzedDays: parsedDays.length,
    visitedPlaces: items.filter((item) => item.kind === 'stay').length,
    discoveredSegments: journeys.length,
    identifiedTransit: count('bus') + count('train') + count('flight'),
    busCount: count('bus'),
    trainCount: count('train'),
    flightCount: count('flight'),
    needsReviewCount: journeys.filter((journey) => journey.confidence === 'estimated' || journey.confidence === 'unconfirmed').length,
    parsedDays,
  }
}

/** Reads a Google Timeline export in any of the four formats the iOS app reads. */
export function parseTimelineText(text: string, fileName: string): ImportAnalysisResult {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new ImportError('JSON 파일을 읽을 수 없습니다. 내보내기가 완료된 파일인지 확인해 주세요.')
  }

  let days: DayTimeline[]
  if (isObject(json) && Array.isArray(json.semanticSegments)) {
    days = parseSemanticSegments(asObjects(json.semanticSegments))
  } else if (isObject(json) && Array.isArray(json.timelineObjects)) {
    days = parseTakeoutObjects(asObjects(json.timelineObjects))
  } else if (isObject(json) && Array.isArray(json.locations)) {
    days = parseLocationRecords(asObjects(json.locations))
  } else if (Array.isArray(json)) {
    const rows = asObjects(json)
    days = rows.some((row) => row.activitySegment !== undefined || row.placeVisit !== undefined)
      ? parseTakeoutObjects(rows)
      : parseSemanticSegments(rows)
  } else {
    throw new ImportError('Google 타임라인 형식을 찾지 못했습니다. Google 지도에서 내보낸 Timeline.json 또는 Takeout 위치 기록 파일을 선택해 주세요.')
  }

  if (days.length === 0) throw new ImportError('파일에서 날짜와 위치가 있는 기록을 찾지 못했습니다.')
  return summarizeImportedDays(days, fileName)
}
