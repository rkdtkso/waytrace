import Foundation

struct MonthlyArchiveSummary: Identifiable {
    var id: String { monthKey }
    var monthKey: String
    var label: String
    var totalDistanceKm: Double
    var journeyCount: Int
    var cityCount: Int
    var cities: [String]
    var highlights: String
}

struct YearlyArchiveSummary: Identifiable {
    var id: String { year }
    var year: String
    var totalDistanceKm: Double
    var journeyCount: Int
    var cityCount: Int
    var countryCount: Int
    var topModeLabel: String
}

struct BusRankingItem: Identifiable {
    var id: String { "\(region)-\(route)" }
    var route: String
    var region: String
    var count: Int
}

struct ComputedStats {
    var periodLabel: String
    var totalDistanceKm: Double
    var totalDurationMinutes: Int
    var cityCount: Int
    var countryCount: Int
    var totalTrips: Int
    var busCount: Int
    var trainCount: Int
    var flightCount: Int
    var subwayCount: Int
    var carDistanceKm: Double
    var walkDistanceKm: Double
    var topBusRoutes: [BusRankingItem]
    var topRailLine: String
    var topTrainType: String
    var topAirline: String
    var topAircraftModel: String
    var longestFlight: String
    var longestTrain: String
}

enum MockData {
    static let icnCoord = GeoPoint(126.4407, 37.4602)
    static let kixCoord = GeoPoint(135.2440, 34.4347)
    static let icnKixArc = GeoUtils.generateGreatCircleArc(from: icnCoord, to: kixCoord, steps: 64)

    // Fictional examples: invented dates, services and journeys between public landmarks.
    // Coordinates are landmark endpoints, not recorded positions or GPS traces.
    static let initialDays: [DayTimeline] = [
        DayTimeline(
            date: "2099-01-03", weekdayLabel: "토", title: "가상의 서울 명소 여행",
            summaryRoute: "서울역 · 가상 버스 · 경복궁", cities: ["서울"], countries: ["대한민국"],
            totalDistanceKm: 4, totalDurationMinutes: 30, items: [
                .stay(StayRecord(id: "fiction-seoul-station", placeName: "서울역", subtitle: "가상의 예시",
                    city: "서울", country: "대한민국", arrivalTime: "09:00", departureTime: "09:10",
                    durationMinutes: 10, coordinate: GeoPoint(126.9707, 37.5547), category: .station)),
                .journey(JourneySegment(id: "fiction-bus", mode: .bus, startTime: "09:10", endTime: "09:40",
                    durationMinutes: 30, distanceKm: 4, originName: "서울역", destinationName: "경복궁",
                    coordinates: [GeoPoint(126.9707, 37.5547), GeoPoint(126.977, 37.5796)], confidence: .estimated,
                    note: "가상의 예시 이동", bus: BusDetails(routeNumber: "999999", region: "서울", busType: "가상",
                        boardingStop: "서울역", alightingStop: "경복궁", vehiclePlate: nil,
                        stops: [BusStop(name: "서울역", time: "09:10", coordinate: GeoPoint(126.9707, 37.5547), isBoarding: true),
                                BusStop(name: "경복궁", time: "09:40", coordinate: GeoPoint(126.977, 37.5796), isAlighting: true)],
                        gpsTrace: [], gpsMatchPercent: nil, avgDeviationMeters: nil, candidateRoutes: [])))
            ]),
        DayTimeline(
            date: "2099-01-04", weekdayLabel: "일", title: "가상의 공항 간 항공 여행",
            summaryRoute: "인천공항 · 가상 항공편 · 간사이공항", cities: ["인천", "오사카"], countries: ["대한민국", "일본"],
            totalDistanceKm: 860, totalDurationMinutes: 110, items: [
                .journey(JourneySegment(id: "fiction-flight", mode: .flight, startTime: "10:00", endTime: "11:50",
                    durationMinutes: 110, distanceKm: 860, originName: "인천국제공항", destinationName: "간사이국제공항",
                    coordinates: icnKixArc, confidence: .estimated, note: "가상의 예시 항공편",
                    flight: FlightDetails(airlineName: "가상 항공", airlineCode: "ZZZ", flightNumber: "ZZZ1",
                        originCode: "ICN", originName: "인천국제공항", originCity: "인천", originTerminal: "",
                        destinationCode: "KIX", destinationName: "간사이국제공항", destinationCity: "오사카", destinationTerminal: "",
                        departureTz: "Asia/Seoul", arrivalTz: "Asia/Tokyo", aircraftManufacturer: "", aircraftModel: "",
                        registration: "", aircraftConfirmed: false, telemetry: [], phases: [])))
            ])
    ]

    static let importedGoogleDay = DayTimeline(
        date: "2099-01-05", weekdayLabel: "월", title: "가상의 가져오기 예시 · 부산",
        summaryRoute: "부산역 · 해운대해수욕장", cities: ["부산"], countries: ["대한민국"],
        totalDistanceKm: 16, totalDurationMinutes: 40, items: [
            .journey(JourneySegment(id: "fiction-import", mode: .bus, startTime: "12:00", endTime: "12:40",
                durationMinutes: 40, distanceKm: 16, originName: "부산역", destinationName: "해운대해수욕장",
                coordinates: [GeoPoint(129.0413, 35.1152), GeoPoint(129.1604, 35.1587)], confidence: .estimated,
                note: "가상의 가져오기 예시"))
        ], isImported: true)

    // Fictional aggregate summaries of the examples above; no historical itinerary is implied.
    static let monthlyArchives: [MonthlyArchiveSummary] = [
        MonthlyArchiveSummary(monthKey: "2099-01", label: "가상의 2099년 1월", totalDistanceKm: 864,
            journeyCount: 2, cityCount: 3, cities: ["서울", "인천", "오사카"], highlights: "가상의 버스 · 항공 여행")
    ]

    static let yearlyArchives: [YearlyArchiveSummary] = [
        YearlyArchiveSummary(year: "2099", totalDistanceKm: 864, journeyCount: 2,
            cityCount: 3, countryCount: 2, topModeLabel: "가상의 버스 · 항공")
    ]

    static let archivalYearSegments: [JourneySegment] = []
    static let archivalAllSegments: [JourneySegment] = []

    static func computeStats(days: [DayTimeline], period: StatsPeriod) -> ComputedStats {
        let allJourneys = days.flatMap(\.journeys)
        let liveCities = Set(days.flatMap(\.cities))
        let liveCountries = Set(days.flatMap(\.countries))

        let liveDistance = allJourneys.reduce(0.0) { $0 + $1.distanceKm }
        let liveDuration = allJourneys.reduce(0) { $0 + $1.durationMinutes }

        var busTotal = 0
        var trainTotal = 0
        var flightTotal = 0
        var subwayTotal = 0
        var walkDist = 0.0
        var busMap: [String: BusRankingItem] = [:]

        for j in allJourneys {
            switch j.mode {
            case .bus:
                busTotal += 1
                let num = "\(j.bus?.routeNumber ?? "버스")번"
                let reg = j.bus?.region ?? "시내"
                let key = "\(reg)-\(num)"
                let prev = busMap[key]?.count ?? 0
                busMap[key] = BusRankingItem(route: num, region: reg, count: prev + 1)
            case .train: trainTotal += 1
            case .flight: flightTotal += 1
            case .subway: subwayTotal += 1
            case .walk: walkDist += j.distanceKm
            case .car, .unknown: break
            }
        }

        let multiplier: Double = period == .month ? 0 : (period == .year ? 1.0 : 2.3)
        let baseCarDist: Double = period == .month ? 42.5 : (period == .year ? 1420 : 3280)
        let extraDist: Double = period == .month ? 0 : (period == .year ? 8429 : 20889)
        let extraDur: Int = period == .month ? 0 : (period == .year ? 5420 : 12840)
        let extraTrips: Int = period == .month ? 0 : (period == .year ? 305 : 714)

        var mergedBuses = [
            BusRankingItem(route: "5004번", region: "울산 급행", count: 14 + Int((multiplier * 12).rounded())),
            BusRankingItem(route: "273번", region: "서울 간선", count: 22 + Int((multiplier * 26).rounded())),
            BusRankingItem(route: "6002번", region: "공항 리무진", count: 8 + Int((multiplier * 6).rounded())),
            BusRankingItem(route: "1003번", region: "부산 급행", count: 5 + Int((multiplier * 8).rounded())),
            BusRankingItem(route: "7016번", region: "서울 지선", count: 11 + Int((multiplier * 14).rounded())),
        ]

        for item in busMap.values {
            if let idx = mergedBuses.firstIndex(where: { $0.route == item.route }) {
                mergedBuses[idx].count += item.count
            } else {
                mergedBuses.insert(BusRankingItem(route: item.route, region: item.region, count: item.count + 4), at: 0)
            }
        }
        mergedBuses.sort { $0.count > $1.count }

        let liveFlight = allJourneys.first { $0.mode == .flight }
        let liveTrain = allJourneys.filter { $0.mode == .train }.max { $0.distanceKm < $1.distanceKm }

        let periodLabel: String
        switch period {
        case .month: periodLabel = "2026년 11월"
        case .year: periodLabel = "2026년 전체"
        case .all: periodLabel = "전체 누적 기록"
        }

        return ComputedStats(
            periodLabel: periodLabel,
            totalDistanceKm: ((liveDistance + baseCarDist + extraDist) * 10).rounded() / 10,
            totalDurationMinutes: liveDuration + extraDur + (period == .month ? 58 : 0),
            cityCount: max(liveCities.count, period == .month ? liveCities.count : (period == .year ? 19 : 31)),
            countryCount: period == .month ? max(1, liveCountries.count) : (period == .year ? 3 : 5),
            totalTrips: allJourneys.count + extraTrips,
            busCount: busTotal + Int((multiplier * 138).rounded()),
            trainCount: trainTotal + Int((multiplier * 26).rounded()),
            flightCount: flightTotal + Int((multiplier * 7).rounded()),
            subwayCount: subwayTotal + Int((multiplier * 165).rounded()),
            carDistanceKm: baseCarDist,
            walkDistanceKm: ((walkDist + (period == .month ? 18.4 : (period == .year ? 342 : 795))) * 10).rounded() / 10,
            topBusRoutes: Array(mergedBuses.prefix(5)),
            topRailLine: "경부고속선 (서울 ↔ 울산·부산)",
            topTrainType: liveTrain?.train?.trainType.rawValue ?? "KTX-산천",
            topAirline: liveFlight?.flight?.airlineName ?? "대한항공",
            topAircraftModel: liveFlight?.flight.map { "\($0.aircraftManufacturer) \($0.aircraftModel)" } ?? "Airbus A321neo",
            longestFlight: period == .all
                ? "ICN → SIN (4,660 km)"
                : (liveFlight?.flight.map { "\($0.originCode) → \($0.destinationCode) (\(Int(liveFlight?.distanceKm ?? 874)) km)" } ?? "ICN → KIX (874 km)"),
            longestTrain: liveTrain?.train.map { "\($0.departureStation) → \($0.arrivalStation) (\(Int(liveTrain?.distanceKm ?? 367)) km)" } ?? "울산 → 서울 (367 km)"
        )
    }
}
