import type {
  ConfidenceLevel,
  Coordinate,
  DayTimeline,
  DistanceUnit,
  JourneySegment,
  TrainType,
  TransportMode,
} from '../types/waytrace'
import { isRailConfirmed } from './railReview'

/**
 * Generates a curved geodesic-like arc with slight aerodynamic northern curve
 * between two coordinates for realistic flight track visualization.
 */
export function generateGreatCircleArc(
  start: Coordinate,
  end: Coordinate,
  steps = 64
): Coordinate[] {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI

  const lon1 = toRad(start[0])
  const lat1 = toRad(start[1])
  const lon2 = toRad(end[0])
  const lat2 = toRad(end[1])

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.pow(Math.sin((lat1 - lat2) / 2), 2) +
          Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lon1 - lon2) / 2), 2)
      )
    )

  if (d < 1e-6) return [start, end]

  const coords: Coordinate[] = []
  for (let i = 0; i <= steps; i++) {
    const f = i / steps
    const A = Math.sin((1 - f) * d) / Math.sin(d)
    const B = Math.sin(f * d) / Math.sin(d)

    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2)
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2)
    const z = A * Math.sin(lat1) + B * Math.sin(lat2)

    const lat = Math.atan2(z, Math.sqrt(x * x + y * y))
    const lon = Math.atan2(y, x)

    // Subtle visual flight corridor arc for medium-haul routes so curvature reads clearly on map
    const corridorCurve = Math.sin(Math.PI * f) * 0.28
    coords.push([Number(toDeg(lon).toFixed(5)), Number((toDeg(lat) + corridorCurve).toFixed(5))])
  }

  return coords
}

/**
 * Computes compass bearing in degrees (0 = North, 90 = East) from point a to point b.
 */
export function computeBearing(a: Coordinate, b: Coordinate): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const toDeg = (r: number) => (r * 180) / Math.PI
  const dLon = toRad(b[0] - a[0])
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

/**
 * Interpolates a coordinate and heading along a polyline for progress in [0, 1].
 */
export function interpolatePolyline(
  coords: Coordinate[],
  progress: number
): { coordinate: Coordinate; bearing: number; splitIndex: number } {
  if (coords.length === 0) {
    return { coordinate: [127.0, 37.5], bearing: 0, splitIndex: 0 }
  }
  if (coords.length === 1) {
    return { coordinate: coords[0], bearing: 0, splitIndex: 0 }
  }

  const clamped = Math.max(0, Math.min(1, progress))
  const segLengths: number[] = []
  let total = 0
  for (let i = 0; i < coords.length - 1; i++) {
    const dx = coords[i + 1][0] - coords[i][0]
    const dy = coords[i + 1][1] - coords[i][1]
    const len = Math.hypot(dx, dy)
    segLengths.push(len)
    total += len
  }

  if (total === 0) {
    return { coordinate: coords[0], bearing: 0, splitIndex: 0 }
  }

  const target = clamped * total
  let acc = 0
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i]
    if (acc + segLen >= target || i === segLengths.length - 1) {
      const localT = segLen > 0 ? Math.max(0, Math.min(1, (target - acc) / segLen)) : 0
      const a = coords[i]
      const b = coords[i + 1]
      return {
        coordinate: [a[0] + (b[0] - a[0]) * localT, a[1] + (b[1] - a[1]) * localT],
        bearing: computeBearing(a, b),
        splitIndex: i + 1,
      }
    }
    acc += segLen
  }

  const last = coords.length - 1
  return {
    coordinate: coords[last],
    bearing: computeBearing(coords[last - 1], coords[last]),
    splitIndex: last,
  }
}

export function formatDistance(km: number, unit: DistanceUnit): string {
  if (unit === 'mi') {
    const miles = km * 0.621371
    if (miles < 0.2) {
      return `${Math.round(miles * 5280)} ft`
    }
    return miles >= 100 ? `${Math.round(miles).toLocaleString()} mi` : `${miles.toFixed(1)} mi`
  }

  if (km < 1) {
    return `${Math.round(km * 1000)} m`
  }
  return km >= 100 ? `${Math.round(km).toLocaleString()} km` : `${km.toFixed(1)} km`
}

export function formatDuration(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes))
  const d = Math.floor(rounded / 1440)
  const h = Math.floor((rounded % 1440) / 60)
  const m = rounded % 60
  // Beyond two days an hour count such as 3459h is hard to read, so days lead.
  if (d >= 2) return h === 0 ? `${d}d` : `${d}d ${h}h`
  const hours = Math.floor(rounded / 60)
  if (hours === 0) return `${m}min`
  if (m === 0) return `${hours}h`
  return `${hours}h ${m}min`
}

export function getModeColor(mode: TransportMode, _subwayColor?: string, _isDark = false): string {
  return `var(--wt-mode-${mode})`
}

export function getModeLabel(mode: TransportMode): string {
  switch (mode) {
    case 'walk':
      return '도보'
    case 'bus':
      return '버스'
    case 'train':
      return '철도'
    case 'subway':
      return '지하철'
    case 'flight':
      return '항공'
    case 'car':
      return '자동차'
    case 'unknown':
      return '이동'
  }
}

export function getConfidenceMeta(level: ConfidenceLevel): {
  label: string
  tone: 'confirmed' | 'high' | 'estimated' | 'unconfirmed'
} {
  switch (level) {
    case 'confirmed':
      return { label: '확인됨', tone: 'confirmed' }
    case 'high':
      return { label: '신뢰도 높음', tone: 'high' }
    case 'estimated':
      return { label: '추정', tone: 'estimated' }
    case 'unconfirmed':
      return { label: '미확인', tone: 'unconfirmed' }
  }
}

/** Identification status as shown to the user. A manual correction replaces the automatic level. */
export function getStatusLabel(journey: JourneySegment): string {
  if (isRailConfirmed(journey)) return '본인 확인'
  return journey.userCorrected ? '직접 수정됨' : getConfidenceMeta(journey.confidence).label
}

/** CSS colour of the identification status. */
export function getStatusColor(journey: JourneySegment): string {
  return journey.confidence === 'unconfirmed' && !journey.userCorrected ? 'var(--wt-text-tertiary)' : getModeColor(journey.mode)
}

/** Detail banners use the same palette tone as the route and its badge. */
export function getBannerColor(journey: JourneySegment): string {
  return getModeColor(journey.mode)
}

/** Short code shown on the identity mark of a train row. */
export function getTrainShortCode(trainType: TrainType): string {
  switch (trainType) {
    case 'KTX':
    case 'KTX-산천':
    case 'KTX-이음':
    case 'KTX-청룡':
      return 'KTX'
    case 'SRT':
      return 'SRT'
    case 'AREX 직통':
      return 'AREX'
    case '난카이 라피트':
      return 'NK'
  }
}

export function formatDateKorean(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dateObj = new Date(y, m - 1, d)
  const weekdays = ['일', '월', '화', '수', '목', '금', '토']
  return `${y}년 ${m}월 ${d}일 (${weekdays[dateObj.getDay()]})`
}

/** Month, day and weekday without the year, for example "11월 14일 (토)". */
export function formatMonthDayWeekday(dateStr: string): string {
  return formatDateKorean(dateStr).replace(/^\d+년 /, '')
}

export function formatShortDateKorean(dateStr: string): string {
  const [, m, d] = dateStr.split('-').map(Number)
  return `${m}월 ${d}일`
}

export function getDayJourneys(day: DayTimeline): JourneySegment[] {
  return day.items
    .filter((item): item is Extract<typeof item, { kind: 'journey' }> => item.kind === 'journey')
    .map((item) => item.journey)
}

export function recalculateDaySummary(day: DayTimeline): DayTimeline {
  const journeys = getDayJourneys(day)
  const totalDistanceKm = Number(
    journeys.reduce((acc, j) => acc + j.distanceKm, 0).toFixed(1)
  )
  const totalDurationMinutes = journeys.reduce((acc, j) => acc + j.durationMinutes, 0)
  return {
    ...day,
    totalDistanceKm,
    totalDurationMinutes,
  }
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function exportDayAsGPX(day: DayTimeline): void {
  const journeys = getDayJourneys(day)
  const tracks = journeys
    .map((j) => {
      const pts = j.coordinates
        .map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}"></trkpt>`)
        .join('\n')
      return `  <trk>\n    <name>${j.originName} → ${j.destinationName} (${getModeLabel(j.mode)})</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>`
    })
    .join('\n')

  const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Waytrace Prototype" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata>\n    <name>Waytrace ${day.date}</name>\n  </metadata>\n${tracks}\n</gpx>`
  triggerDownload(`waytrace-${day.date}.gpx`, gpx, 'application/gpx+xml')
}

export function exportAllAsJSON(days: DayTimeline[]): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'Waytrace',
    note: 'Prototype demonstration timeline export',
    days,
  }
  triggerDownload(
    `waytrace-export-${days.length}days.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  )
}
