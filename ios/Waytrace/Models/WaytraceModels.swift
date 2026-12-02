import CoreLocation
import Foundation

enum TransportMode: String, Codable, CaseIterable, Identifiable, Hashable {
    case unknown
    case walk
    case bus
    case train
    case subway
    case flight
    case car

    var id: String { rawValue }

    var label: String {
        switch self {
        case .unknown: return "이동 수단 미확인"
        case .walk: return "도보"
        case .bus: return "버스"
        case .train: return "철도"
        case .subway: return "지하철"
        case .flight: return "항공"
        case .car: return "자동차"
        }
    }

    var sfSymbol: String {
        switch self {
        case .unknown: return "location"
        case .walk: return "figure.walk"
        case .bus: return "bus.fill"
        case .train: return "train.side.front.car"
        case .subway: return "tram.fill"
        case .flight: return "airplane"
        case .car: return "car.fill"
        }
    }
}

enum ConfidenceLevel: String, Codable, Hashable {
    case confirmed
    case high
    case estimated
    case unconfirmed

    var label: String {
        switch self {
        case .confirmed: return "확인됨"
        case .high: return "높은 신뢰도"
        case .estimated: return "추정"
        case .unconfirmed: return "미확인"
        }
    }

    var sfSymbol: String {
        switch self {
        case .confirmed: return "checkmark.seal.fill"
        case .high: return "checkmark.circle"
        case .estimated: return "sparkles"
        case .unconfirmed: return "questionmark.circle"
        }
    }
}

struct GeoPoint: Codable, Hashable {
    var longitude: Double
    var latitude: Double

    init(_ longitude: Double, _ latitude: Double) {
        self.longitude = longitude
        self.latitude = latitude
    }

    var clCoordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

enum StayCategory: String, Codable, Hashable {
    case home
    case station
    case airport
    case campus
    case cafe
    case landmark

    var sfSymbol: String {
        switch self {
        case .home: return "house.fill"
        case .station: return "tram.fill"
        case .airport: return "airplane.arrival"
        case .campus: return "graduationcap.fill"
        case .cafe: return "cup.and.saucer.fill"
        case .landmark: return "building.2.fill"
        }
    }
}

struct StayRecord: Identifiable, Codable, Hashable {
    var id: String
    var placeName: String
    var subtitle: String?
    var city: String
    var country: String
    var arrivalTime: String
    var departureTime: String
    var durationMinutes: Int
    var coordinate: GeoPoint
    var category: StayCategory
}

struct BusStop: Identifiable, Codable, Hashable {
    var id: String { "\(name)-\(time)" }
    var name: String
    var time: String
    var coordinate: GeoPoint
    var isBoarding: Bool = false
    var isAlighting: Bool = false
}

struct BusCandidateRoute: Identifiable, Codable, Hashable {
    var id: String { "\(region)-\(routeNumber)" }
    var routeNumber: String
    var busType: String
    var region: String
    var matchScore: Int
    var description: String
}

struct BusDetails: Codable, Hashable {
    var routeNumber: String
    var region: String
    var busType: String
    var boardingStop: String
    var alightingStop: String
    var vehiclePlate: String?
    var stops: [BusStop]
    var gpsTrace: [GeoPoint]
    var gpsMatchPercent: Double?
    var avgDeviationMeters: Int?
    var candidateRoutes: [BusCandidateRoute]
}

struct TrainStop: Identifiable, Codable, Hashable {
    var id: String { "\(name)-\(arrivalTime ?? departureTime ?? "")" }
    var name: String
    var arrivalTime: String?
    var departureTime: String?
    var dwellMinutes: Int?
    var coordinate: GeoPoint
    var isBoarding: Bool = false
    var isAlighting: Bool = false
    var platform: String?
}

enum TrainType: String, Codable, CaseIterable, Identifiable, Hashable {
    case ktx = "KTX"
    case ktxSancheon = "KTX-산천"
    case ktxEum = "KTX-이음"
    case ktxCheongryong = "KTX-청룡"
    case srt = "SRT"
    case arexDirect = "AREX 직통"
    case nankaiRapit = "난카이 라피트"

    var id: String { rawValue }

    /// Short code shown on the identity mark of a train row.
    var shortCode: String {
        switch self {
        case .ktx, .ktxSancheon, .ktxEum, .ktxCheongryong: return "KTX"
        case .srt: return "SRT"
        case .arexDirect: return "AREX"
        case .nankaiRapit: return "NK"
        }
    }
}

struct TrainDetails: Codable, Hashable {
    var trainType: TrainType
    var trainNumber: String
    var lineName: String
    var departureStation: String
    var arrivalStation: String
    var departurePlatform: String?
    var arrivalPlatform: String?
    var rollingStockModel: String?
    var rollingStockConfirmed: Bool
    var stops: [TrainStop]
    var isDemoData: Bool = true
}

struct FlightPhase: Identifiable, Codable, Hashable {
    var id: String { label }
    var label: String
    var time: String
    var description: String
    var progress: Double
}

struct FlightTelemetryPoint: Identifiable, Codable, Hashable {
    var id: Double { progress }
    var progress: Double
    var elapsedMinutes: Int
    var altitudeFt: Int
    var speedKmh: Int
    var speedKt: Int
    var phase: String
}

struct FlightDetails: Codable, Hashable {
    var airlineName: String
    var airlineCode: String
    var flightNumber: String
    var originCode: String
    var originName: String
    var originCity: String
    var originTerminal: String
    var destinationCode: String
    var destinationName: String
    var destinationCity: String
    var destinationTerminal: String
    var departureTz: String
    var arrivalTz: String
    var aircraftManufacturer: String
    var aircraftModel: String
    var registration: String
    var aircraftConfirmed: Bool
    var telemetry: [FlightTelemetryPoint]
    var phases: [FlightPhase]
    var isDemoData: Bool = true
}

struct SubwayDetails: Codable, Hashable {
    var lineName: String
    var lineColorHex: String
    var direction: String
    var boardingStation: String
    var alightingStation: String
    var stopCount: Int
}

struct RecordedLocation: Codable, Hashable {
    let coordinate: GeoPoint
    let timestamp: Date
    let horizontalAccuracy: Double
}

struct JourneySegment: Identifiable, Codable, Hashable {
    var id: String
    var mode: TransportMode
    var startTime: String
    var endTime: String
    var durationMinutes: Int
    var distanceKm: Double
    var originName: String
    var destinationName: String
    var coordinates: [GeoPoint]
    var confidence: ConfidenceLevel
    var userCorrected: Bool = false
    var note: String?
    var bus: BusDetails?
    var train: TrainDetails?
    var flight: FlightDetails?
    var subway: SubwayDetails?
    var recordedLocations: [RecordedLocation]?
}

extension JourneySegment {
    /// Identification status as shown to the user. A manual correction replaces the automatic level.
    var statusLabel: String {
        userCorrected ? "직접 수정됨" : confidence.label
    }

    var statusSymbol: String {
        userCorrected ? "checkmark.seal.fill" : confidence.sfSymbol
    }
}

enum TimelineItem: Identifiable, Codable, Hashable {
    case stay(StayRecord)
    case journey(JourneySegment)

    var id: String {
        switch self {
        case .stay(let stay): return "stay-\(stay.id)"
        case .journey(let journey): return "journey-\(journey.id)"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case kind, stay, journey
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        if kind == "stay" {
            self = .stay(try container.decode(StayRecord.self, forKey: .stay))
        } else {
            self = .journey(try container.decode(JourneySegment.self, forKey: .journey))
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .stay(let stay):
            try container.encode("stay", forKey: .kind)
            try container.encode(stay, forKey: .stay)
        case .journey(let journey):
            try container.encode("journey", forKey: .kind)
            try container.encode(journey, forKey: .journey)
        }
    }
}

struct DayTimeline: Identifiable, Codable, Hashable {
    var id: String { date }
    var date: String // YYYY-MM-DD
    var weekdayLabel: String
    var title: String
    var summaryRoute: String
    var cities: [String]
    var countries: [String]
    var totalDistanceKm: Double
    var totalDurationMinutes: Int
    var items: [TimelineItem]
    var isImported: Bool = false

    var journeys: [JourneySegment] {
        items.compactMap {
            if case .journey(let j) = $0 { return j }
            return nil
        }
    }

    var stays: [StayRecord] {
        items.compactMap {
            if case .stay(let s) = $0 { return s }
            return nil
        }
    }
}

enum ThemePreference: String, Codable, CaseIterable, Identifiable {
    case light
    case dark
    case system

    var id: String { rawValue }

    var label: String {
        switch self {
        case .light: return "라이트"
        case .dark: return "다크"
        case .system: return "시스템"
        }
    }
}

enum MapStylePreference: String, Codable, CaseIterable, Identifiable {
    case minimal
    case standard
    case hybrid

    var id: String { rawValue }

    var label: String {
        switch self {
        case .minimal: return "미니멀"
        case .standard: return "표준"
        case .hybrid: return "위성"
        }
    }
}

enum DistanceUnit: String, Codable, CaseIterable, Identifiable {
    case km
    case mi

    var id: String { rawValue }
}

enum TimelineViewMode: String, Codable, CaseIterable, Identifiable {
    case day
    case month

    var id: String { rawValue }

    var label: String {
        switch self {
        case .day: return "일별"
        case .month: return "월별"
        }
    }
}

enum GpsAccuracy: String, Codable, CaseIterable, Identifiable {
    case high
    case balanced
    case low

    var id: String { rawValue }

    var label: String {
        switch self {
        case .high: return "정밀"
        case .balanced: return "균형"
        case .low: return "절전"
        }
    }
}

enum AppTab: String, Hashable {
    case timeline
    case explore
    case stats
    case settings
}

struct AppSettings: Codable {
    var theme: ThemePreference = .light
    var mapStyle: MapStylePreference = .minimal
    var distanceUnit: DistanceUnit = .km
    var defaultTimelineView: TimelineViewMode = .day
    var autoRecord: Bool = true
    var backgroundGps: Bool = true
    var gpsAccuracy: GpsAccuracy = .high
    var batterySaver: Bool = false
    var lastRecordedLocation: String = "서울 마포구 연남동"
    var lastSyncAt: String = "로컬 보관됨"
    var backupEnabled: Bool = true
}

enum StatsPeriod: String, CaseIterable, Identifiable {
    case month
    case year
    case all

    var id: String { rawValue }

    var label: String {
        switch self {
        case .month: return "월간"
        case .year: return "연간"
        case .all: return "전체"
        }
    }
}

struct ImportAnalysisResult {
    var fileName: String
    var periodLabel: String
    var analyzedDays: Int
    var visitedPlaces: Int
    var discoveredSegments: Int
    var identifiedTransit: Int
    var busEstimatedCount: Int
    var trainEstimatedCount: Int
    var flightEstimatedCount: Int
    var needsReviewCount: Int
    var parsedDays: [DayTimeline]
    var usedDemoFallback: Bool
}
