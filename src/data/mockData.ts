import type { AppSettings, Coordinate, DayTimeline } from '../types/waytrace'
import { generateGreatCircleArc } from './geoUtils'

// Fictional examples: invented dates, services and journeys between public landmarks.
// Coordinates are landmark endpoints, not recorded positions or GPS traces.
const SEOUL_STATION: Coordinate = [126.9707, 37.5547]
const GYEONGBOKGUNG: Coordinate = [126.977, 37.5796]
const ICN: Coordinate = [126.4407, 37.4602]
const KIX: Coordinate = [135.244, 34.4347]
const BUSAN_STATION: Coordinate = [129.0413, 35.1152]
const HAEUNDAE: Coordinate = [129.1604, 35.1587]

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light', surfaceMode: 'standard', accent: 'coral', palette: 'dayline',
  mapStyle: 'minimal', distanceUnit: 'km', defaultTimelineView: 'day',
}

export const INITIAL_DAYS: DayTimeline[] = [
  {
    date: '2099-01-03', weekdayLabel: '토', title: '가상의 서울 명소 여행',
    summaryRoute: '서울역 · 가상 버스 · 경복궁', cities: ['서울'], countries: ['대한민국'],
    totalDistanceKm: 4, totalDurationMinutes: 30,
    items: [
      { kind: 'stay', stay: { id: 'fiction-seoul-station', placeName: '서울역', subtitle: '가상의 예시', city: '서울', country: '대한민국', arrivalTime: '09:00', departureTime: '09:10', durationMinutes: 10, coordinate: SEOUL_STATION, category: 'station' } },
      { kind: 'journey', journey: {
        id: 'fiction-bus', mode: 'bus', startTime: '09:10', endTime: '09:40', durationMinutes: 30,
        distanceKm: 4, originName: '서울역', destinationName: '경복궁', coordinates: [SEOUL_STATION, GYEONGBOKGUNG], confidence: 'estimated', note: '가상의 예시 이동',
        bus: { routeNumber: '예시', region: '서울', busType: '가상', boardingStop: '서울역', alightingStop: '경복궁', stops: [
          { name: '서울역', time: '09:10', coordinate: SEOUL_STATION, isBoarding: true },
          { name: '경복궁', time: '09:40', coordinate: GYEONGBOKGUNG, isAlighting: true },
        ], gpsTrace: [], gpsMatchPercent: 0, avgDeviationMeters: 0, candidateRoutes: [] },
      } },
    ],
  },
  {
    date: '2099-01-04', weekdayLabel: '일', title: '가상의 공항 간 항공 여행',
    summaryRoute: '인천공항 · 가상 항공편 · 간사이공항', cities: ['인천', '오사카'], countries: ['대한민국', '일본'],
    totalDistanceKm: 860, totalDurationMinutes: 110,
    items: [{ kind: 'journey', journey: {
      id: 'fiction-flight', mode: 'flight', startTime: '10:00', endTime: '11:50', durationMinutes: 110,
      distanceKm: 860, originName: '인천국제공항', destinationName: '간사이국제공항',
      coordinates: generateGreatCircleArc(ICN, KIX, 64), confidence: 'estimated', note: '가상의 예시 항공편',
      flight: { airlineName: '가상 항공', airlineCode: '', flightNumber: '예시', originCode: 'ICN', originName: '인천국제공항', originCity: '인천', originTerminal: '', destinationCode: 'KIX', destinationName: '간사이국제공항', destinationCity: '오사카', destinationTerminal: '', departureTz: 'Asia/Seoul', arrivalTz: 'Asia/Tokyo', aircraftManufacturer: '', aircraftModel: '', registration: '', aircraftConfirmed: false, telemetry: [], phases: [], isDemoData: true },
    } }],
  },
]

export const IMPORTED_GOOGLE_DAY: DayTimeline = {
  date: '2099-01-05', weekdayLabel: '월', title: '가상의 가져오기 예시 · 부산',
  summaryRoute: '부산역 · 해운대해수욕장', cities: ['부산'], countries: ['대한민국'],
  totalDistanceKm: 16, totalDurationMinutes: 40, isImported: true,
  items: [{ kind: 'journey', journey: {
    id: 'fiction-import', mode: 'bus', startTime: '12:00', endTime: '12:40', durationMinutes: 40,
    distanceKm: 16, originName: '부산역', destinationName: '해운대해수욕장',
    coordinates: [BUSAN_STATION, HAEUNDAE], confidence: 'estimated', note: '가상의 가져오기 예시',
  } }],
}
