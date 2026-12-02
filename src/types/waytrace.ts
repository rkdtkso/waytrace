export type TransportMode = 'walk' | 'bus' | 'train' | 'subway' | 'flight' | 'car' | 'unknown'

export type ConfidenceLevel = 'confirmed' | 'high' | 'estimated' | 'unconfirmed'

export type Coordinate = [number, number] // [lng, lat]

export type StayCategory =
  | 'home'
  | 'station'
  | 'airport'
  | 'campus'
  | 'cafe'
  | 'landmark'

export interface StayRecord {
  id: string
  placeName: string
  subtitle?: string
  city: string
  country: string
  arrivalTime: string
  departureTime: string
  durationMinutes: number
  coordinate: Coordinate
  category: StayCategory
  /** True once the place name, city and country were looked up from the coordinate. */
  geocoded?: boolean
  /** Set when a saved place, a station or an airport gave the stay its name. */
  placeId?: string
}

/** A place the owner named. Every stay inside its range takes the name. */
export interface MyPlace {
  id: string
  name: string
  coordinate: Coordinate
  radiusMeters: number
  category: StayCategory
}

export interface BusStop {
  name: string
  time: string
  coordinate: Coordinate
  isBoarding?: boolean
  isAlighting?: boolean
}

export interface BusCandidateRoute {
  routeNumber: string
  busType: string
  region: string
  matchScore: number
  description: string
}

export interface BusDetails {
  routeNumber: string
  region: string
  busType: string
  boardingStop: string
  alightingStop: string
  vehiclePlate?: string
  stops: BusStop[]
  gpsTrace: Coordinate[]
  gpsGeometry?: JourneyGeometry
  gpsMatchPercent: number
  avgDeviationMeters: number
  candidateRoutes: BusCandidateRoute[]
}

export interface TrainStop {
  name: string
  arrivalTime?: string
  departureTime?: string
  dwellMinutes?: number
  coordinate: Coordinate
  isBoarding?: boolean
  isAlighting?: boolean
  platform?: string
}

export type TrainType =
  | 'KTX'
  | 'KTX-산천'
  | 'KTX-이음'
  | 'KTX-청룡'
  | 'SRT'
  | 'AREX 직통'
  | '난카이 라피트'

export interface TrainDetails {
  trainType: TrainType
  trainNumber: string
  lineName: string
  departureStation: string
  arrivalStation: string
  departurePlatform?: string
  arrivalPlatform?: string
  rollingStockModel?: string
  rollingStockConfirmed: boolean
  stops: TrainStop[]
  isDemoData: true
}

export interface FlightPhase {
  label: string
  time: string
  description: string
  progress: number
}

export interface FlightTelemetryPoint {
  progress: number
  elapsedMinutes: number
  altitudeFt: number
  speedKmh: number
  speedKt: number
  phase: string
}

export interface FlightDetails {
  airlineName: string
  airlineCode: string
  flightNumber: string
  originCode: string
  originName: string
  originCity: string
  originTerminal: string
  destinationCode: string
  destinationName: string
  destinationCity: string
  destinationTerminal: string
  departureTz: string
  arrivalTz: string
  aircraftManufacturer: string
  aircraftModel: string
  registration: string
  aircraftConfirmed: boolean
  telemetry: FlightTelemetryPoint[]
  phases: FlightPhase[]
  isDemoData: true
}

export interface SubwayDetails {
  lineName: string
  lineColor: string
  direction: string
  boardingStation: string
  alightingStation: string
  stopCount: number
}

export interface JourneySegment {
  id: string
  mode: TransportMode
  startTime: string
  endTime: string
  durationMinutes: number
  distanceKm: number
  /** What Google recorded as the distance, kept when `distanceKm` was raised to the length of the route fitted to the tracks. */
  recordedDistanceKm?: number
  originName: string
  destinationName: string
  coordinates: Coordinate[]
  /** Display geometry stays separate from the original fixes and trip endpoints. */
  geometry?: JourneyGeometry
  busRouteReview?: BusRouteReview
  transitReview?: Omit<BusRouteReview, 'provider'> & { provider: 'codex' | 'catalog' }
  transit?: RailCandidate
  transitCandidates?: RailCandidate[]
  transitConfirmation?: { source: 'user'; confirmedAt: string }
  trainRun?: TrainRun
  confidence: ConfidenceLevel
  userCorrected?: boolean
  /** The owner looked at this ride and chose to leave its route unknown. */
  reviewDismissed?: boolean
  /** A walk that took far longer than walking it takes was cut into the walk and time spent in one place. */
  dwellSplit?: { recordedMinutes: number; stayMinutes: number; placedAt: 'before' | 'after'; review?: { confidence: 'high' | 'medium' | 'low'; reason: string } }
  /** The walking time was compared with the recording and the walk was left as it is. */
  dwellChecked?: boolean
  /** The ride was made from a stretch Google did not record, such as a train trip inside a long stay at a station. */
  inferred?: { source: 'rail-gap'; reason: string }
  /** Codex looked at a Google car ride that sits beside a station. `recordedMode` is what Google called it. */
  modeReview?: { version?: number; recordedMode: TransportMode; confidence: 'high' | 'medium' | 'low'; reason: string }
  /** A rail ride was fitted to the railway tracks, wherever an acceptable way was found. */
  railChecked?: boolean
  /** The version of the rail fitting that last looked at the ride. A ride checked under an older version is fitted again. */
  railFitVersion?: number
  /** Set when a saved place, a station or an airport gave the ride's start or end its name. */
  originPlaceId?: string
  destinationPlaceId?: string
  note?: string
  bus?: BusDetails
  train?: TrainDetails
  flight?: FlightDetails
  subway?: SubwayDetails
}

export interface BusRouteReview {
  provider: 'codex'
  model: string
  candidateIndex: number | null
  confidence: 'high' | 'medium' | 'low'
  reason: string
  reviewedAt: string
  batchId: string
}

export interface TrainRunStop {
  name: string
  arrivalTime?: string
  departureTime?: string
  coordinate?: Coordinate
}

/** The scheduled train a rail ride matched in the Korea Railroad Corporation run information. */
export interface TrainRun {
  source: 'korail'
  /** The train number without leading zeros. */
  trainNo: string
  /** "KTX" for the high-speed family. Other trains are named by their line only. */
  family: '' | 'KTX'
  mainLine: string
  runDate: string
  boarding: { name: string; time: string }
  alighting: { name: string; time: string }
  stops: TrainRunStop[]
  matchedAt: string
}

export interface JourneyGeometry {
  source: 'recorded' | 'imported' | 'road' | 'rail' | 'stops' | 'unavailable'
  /** Separate paths never imply travel through a gap in the recording. */
  paths: Coordinate[][]
  /** Set when stretches between recorded positions were fitted to railway tracks. The rest stay straight lines. */
  routed?: { stretches: number; straight: number }
}

export interface RailCandidate {
  id: string
  lineName: string
  legs: {lineId:string;lineName:string;region:string;from:{id:string;name:string;coordinate:Coordinate};to:{id:string;name:string;coordinate:Coordinate};source:string}[]
  score: number
  boardingDistanceMeters: number
  alightingDistanceMeters: number
  minimumDistanceKm: number
  medianStationDistanceMeters: number
  sourceVersion: string
}

export type TimelineItem =
  | { kind: 'stay'; stay: StayRecord }
  | { kind: 'journey'; journey: JourneySegment }

export interface DayTimeline {
  date: string // YYYY-MM-DD
  weekdayLabel: string
  title: string
  summaryRoute: string
  cities: string[]
  countries: string[]
  totalDistanceKm: number
  totalDurationMinutes: number
  items: TimelineItem[]
  isImported?: boolean
}

export type ThemeMode = 'light' | 'dark'
export type AccentId = 'coral' | 'blue' | 'violet' | 'green' | 'amber'
export type PaletteId = 'dayline' | 'lagoon' | 'rose' | 'slate' | 'plum' | 'ocean'
export type MapStyleMode = 'minimal' | 'standard' | 'dark'
export type DistanceUnit = 'km' | 'mi'
export type TimelineViewMode = 'day' | 'month'
export type AppTab = 'timeline' | 'explore' | 'stats' | 'settings' | 'review'

export interface AppSettings {
  theme: ThemeMode
  surfaceMode: 'standard' | 'liquid'
  accent: AccentId
  palette: PaletteId
  mapStyle: MapStyleMode
  distanceUnit: DistanceUnit
  defaultTimelineView: TimelineViewMode
}
