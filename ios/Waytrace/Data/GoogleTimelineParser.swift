import CoreLocation
import Foundation

enum GoogleTimelineParser {
    static func analyzeDemo(fileName: String = "Timeline_2025_2026.json") -> ImportAnalysisResult {
        ImportAnalysisResult(
            fileName: fileName,
            periodLabel: "2025.03.01 – 2026.11.19",
            analyzedDays: 428,
            visitedPlaces: 1842,
            discoveredSegments: 1196,
            identifiedTransit: 894,
            busEstimatedCount: 512,
            trainEstimatedCount: 184,
            flightEstimatedCount: 14,
            needsReviewCount: 118,
            parsedDays: [MockData.importedGoogleDay],
            usedDemoFallback: true
        )
    }

    enum ImportError: String, LocalizedError {
        case invalidJSON = "JSON 파일을 읽을 수 없습니다. 내보내기가 완료된 파일인지 확인해 주세요."
        case unsupported = "Google 타임라인 형식을 찾지 못했습니다. Google 지도에서 내보낸 Timeline.json 또는 Takeout 위치 기록 파일을 선택해 주세요."
        case empty = "파일에서 날짜와 위치가 있는 기록을 찾지 못했습니다."

        var errorDescription: String? { rawValue }
    }

    static func readFile(_ url: URL) throws -> ImportAnalysisResult {
        try Task.checkCancellation()
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        var coordinationError: NSError?
        var contents: Result<Data, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { file in
            contents = Result { try Data(contentsOf: file, options: .mappedIfSafe) }
        }
        if let coordinationError { throw coordinationError }
        guard let contents else { throw CocoaError(.fileReadUnknown) }
        try Task.checkCancellation()
        return try parse(data: contents.get(), fileName: url.lastPathComponent)
    }

    static func parse(data: Data, fileName: String) throws -> ImportAnalysisResult {
        guard let json = try? JSONSerialization.jsonObject(with: data) else { throw ImportError.invalidJSON }
        let root = json as? [String: Any]
        let days: [DayTimeline]
        if let rows = root?["semanticSegments"] as? [[String: Any]] {
            days = parseSemanticSegments(rows)
        } else if let rows = root?["timelineObjects"] as? [[String: Any]] {
            days = parseTakeoutObjects(rows)
        } else if let rows = root?["locations"] as? [[String: Any]] {
            days = parseLocationRecords(rows)
        } else if let rows = json as? [[String: Any]] {
            if rows.contains(where: { $0["activitySegment"] != nil || $0["placeVisit"] != nil }) {
                days = parseTakeoutObjects(rows)
            } else {
                days = parseSemanticSegments(rows)
            }
        } else {
            throw ImportError.unsupported
        }
        guard !days.isEmpty else { throw ImportError.empty }
        return summarize(parsedDays: days, fileName: fileName)
    }

    private static func summarize(parsedDays: [DayTimeline], fileName: String) -> ImportAnalysisResult {
        let journeys = parsedDays.flatMap(\.journeys)
        let stays = parsedDays.flatMap(\.stays)
        let busCount = journeys.filter { $0.mode == .bus }.count
        let trainCount = journeys.filter { $0.mode == .train }.count
        let flightCount = journeys.filter { $0.mode == .flight }.count
        let needsReview = journeys.filter { $0.confidence == .estimated || $0.confidence == .unconfirmed }.count
        let sortedDates = parsedDays.map(\.date).sorted()
        let period = sortedDates.first.flatMap { first in
            sortedDates.last.map { "\(first.replacingOccurrences(of: "-", with: ".")) – \($0.replacingOccurrences(of: "-", with: "."))" }
        } ?? "가져온 기간"

        return ImportAnalysisResult(
            fileName: fileName,
            periodLabel: period,
            analyzedDays: parsedDays.count,
            visitedPlaces: stays.count,
            discoveredSegments: journeys.count,
            identifiedTransit: busCount + trainCount + flightCount,
            busEstimatedCount: busCount,
            trainEstimatedCount: trainCount,
            flightEstimatedCount: flightCount,
            needsReviewCount: needsReview,
            parsedDays: parsedDays,
            usedDemoFallback: false
        )
    }

    private static func parseSemanticSegments(_ segments: [[String: Any]]) -> [DayTimeline] {
        var itemsByDate: [String: [TimelineItem]] = [:]

        for (idx, seg) in segments.enumerated() {
            let startStr = seg["startTime"] as? String ?? ""
            let endStr = seg["endTime"] as? String ?? ""
            let dateKey = String(startStr.prefix(10))
            guard dateKey.count == 10 else { continue }

            let startHHMM = extractHHMM(startStr)
            let endHHMM = extractHHMM(endStr)
            let durationMin = max(5, minutesBetween(startStr, endStr) ?? 20)

            if let visit = seg["visit"] as? [String: Any],
               let topCand = visit["topCandidate"] as? [String: Any],
               let coord = extractCoordinate(from: topCand["placeLocation"]) {
                let semanticType = (topCand["semanticType"] as? String) ?? "방문 장소"
                let stay = StayRecord(
                    id: "imp-stay-\(idx)",
                    placeName: semanticType == "TYPE_HOME" ? "집" : semanticType,
                    subtitle: "Google Timeline 복원 위치",
                    city: "기록 지역",
                    country: "대한민국",
                    arrivalTime: startHHMM,
                    departureTime: endHHMM,
                    durationMinutes: durationMin,
                    coordinate: coord,
                    category: semanticType == "TYPE_HOME" ? .home : .landmark
                )
                itemsByDate[dateKey, default: []].append(.stay(stay))
            } else if let activity = seg["activity"] as? [String: Any] {
                let startCoord = extractCoordinate(from: activity["start"])
                let endCoord = extractCoordinate(from: activity["end"])
                var path: [GeoPoint] = []
                if let s = startCoord { path.append(s) }
                if let e = endCoord { path.append(e) }
                if path.count < 2, let timelinePath = seg["timelinePath"] as? [[String: Any]] {
                    path = timelinePath.compactMap { extractCoordinate(from: $0["point"]) }
                }
                guard path.count >= 2 else { continue }

                let distMeters = (activity["distanceMeters"] as? NSNumber)?.doubleValue ?? GeoUtils.distanceMeters(path)
                let rawType = ((activity["topCandidate"] as? [String: Any])?["type"] as? String) ?? "UNKNOWN"
                let mode = mapActivityType(rawType)
                let journey = JourneySegment(
                    id: "imp-j-\(idx)",
                    mode: mode,
                    startTime: startHHMM,
                    endTime: endHHMM,
                    durationMinutes: durationMin,
                    distanceKm: max(0.1, ((distMeters / 1000.0) * 10).rounded() / 10),
                    originName: "출발 지점",
                    destinationName: "도착 지점",
                    coordinates: path,
                    confidence: .estimated
                )
                itemsByDate[dateKey, default: []].append(.journey(journey))
            } else if let timelinePath = seg["timelinePath"] as? [[String: Any]] {
                let path = timelinePath.compactMap { extractCoordinate(from: $0["point"]) }
                guard path.count >= 2 else { continue }
                let distMeters = GeoUtils.distanceMeters(path)
                let journey = JourneySegment(
                    id: "imp-path-\(idx)",
                    mode: .unknown,
                    startTime: startHHMM,
                    endTime: endHHMM,
                    durationMinutes: durationMin,
                    distanceKm: max(0.1, ((distMeters / 1000.0) * 10).rounded() / 10),
                    originName: "경로 시작",
                    destinationName: "경로 종료",
                    coordinates: path,
                    confidence: .unconfirmed
                )
                itemsByDate[dateKey, default: []].append(.journey(journey))
            }
        }

        return itemsByDate.keys.sorted().map { date in
            let items = itemsByDate[date] ?? []
            let day = DayTimeline(
                date: date,
                weekdayLabel: weekdayChar(for: date),
                title: "\(date) 복원 이동 기록",
                summaryRoute: "Google Timeline JSON에서 복원됨",
                cities: ["복원 지역"],
                countries: ["대한민국"],
                totalDistanceKm: 0,
                totalDurationMinutes: 0,
                items: items,
                isImported: true
            )
            return GeoUtils.recalculateDaySummary(day)
        }
    }

    private static func parseTakeoutObjects(_ objects: [[String: Any]]) -> [DayTimeline] {
        var itemsByDate: [String: [TimelineItem]] = [:]

        for (idx, obj) in objects.enumerated() {
            if let visit = obj["placeVisit"] as? [String: Any],
               let loc = visit["location"] as? [String: Any],
               let latE7 = loc["latitudeE7"] as? Int,
               let lonE7 = loc["longitudeE7"] as? Int,
               let duration = visit["duration"] as? [String: Any],
               let startTs = duration["startTimestamp"] as? String,
               let endTs = duration["endTimestamp"] as? String {
                let dateKey = String(startTs.prefix(10))
                guard dateKey.count == 10 else { continue }
                let coord = GeoPoint(Double(lonE7) / 1e7, Double(latE7) / 1e7)
                let name = (loc["name"] as? String) ?? "방문 장소"
                let stay = StayRecord(
                    id: "takeout-stay-\(idx)",
                    placeName: name,
                    subtitle: loc["address"] as? String,
                    city: "복원 지역",
                    country: "대한민국",
                    arrivalTime: extractHHMM(startTs),
                    departureTime: extractHHMM(endTs),
                    durationMinutes: max(5, minutesBetween(startTs, endTs) ?? 30),
                    coordinate: coord,
                    category: .landmark
                )
                itemsByDate[dateKey, default: []].append(.stay(stay))
            } else if let seg = obj["activitySegment"] as? [String: Any],
                      let startLoc = seg["startLocation"] as? [String: Any],
                      let endLoc = seg["endLocation"] as? [String: Any],
                      let sLat = startLoc["latitudeE7"] as? Int,
                      let sLon = startLoc["longitudeE7"] as? Int,
                      let eLat = endLoc["latitudeE7"] as? Int,
                      let eLon = endLoc["longitudeE7"] as? Int,
                      let duration = seg["duration"] as? [String: Any],
                      let startTs = duration["startTimestamp"] as? String,
                      let endTs = duration["endTimestamp"] as? String {
                let dateKey = String(startTs.prefix(10))
                guard dateKey.count == 10 else { continue }
                let path = [
                    GeoPoint(Double(sLon) / 1e7, Double(sLat) / 1e7),
                    GeoPoint(Double(eLon) / 1e7, Double(eLat) / 1e7),
                ]
                let mode = mapActivityType((seg["activityType"] as? String) ?? "")
                let dist = (seg["distance"] as? NSNumber)?.doubleValue ?? GeoUtils.distanceMeters(path)
                let journey = JourneySegment(
                    id: "takeout-j-\(idx)",
                    mode: mode,
                    startTime: extractHHMM(startTs),
                    endTime: extractHHMM(endTs),
                    durationMinutes: max(3, minutesBetween(startTs, endTs) ?? 15),
                    distanceKm: max(0.1, ((dist / 1000.0) * 10).rounded() / 10),
                    originName: "출발",
                    destinationName: "도착",
                    coordinates: path,
                    confidence: .estimated
                )
                itemsByDate[dateKey, default: []].append(.journey(journey))
            }
        }

        return itemsByDate.keys.sorted().map { date in
            let day = DayTimeline(
                date: date,
                weekdayLabel: weekdayChar(for: date),
                title: "\(date) Takeout 복원 기록",
                summaryRoute: "Google Takeout에서 복원됨",
                cities: ["복원 지역"],
                countries: ["대한민국"],
                totalDistanceKm: 0,
                totalDurationMinutes: 0,
                items: itemsByDate[date] ?? [],
                isImported: true
            )
            return GeoUtils.recalculateDaySummary(day)
        }
    }

    private static func parseLocationRecords(_ rows: [[String: Any]]) -> [DayTimeline] {
        let iso = ISO8601DateFormatter()
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let stamp = DateFormatter()
        stamp.locale = Locale(identifier: "en_US_POSIX")
        stamp.timeZone = TimeZone(secondsFromGMT: 0)
        stamp.dateFormat = "yyyy-MM-dd HH:mm"

        typealias Sample = (time: Date, point: GeoPoint)
        var samples: [Sample] = []
        for row in rows {
            guard let lat = row["latitudeE7"] as? NSNumber, let lon = row["longitudeE7"] as? NSNumber else { continue }
            let point = GeoPoint(lon.doubleValue / 1e7, lat.doubleValue / 1e7)
            guard CLLocationCoordinate2DIsValid(point.clCoordinate) else { continue }
            if let raw = row["timestamp"] as? String, let time = fractional.date(from: raw) ?? iso.date(from: raw) {
                samples.append((time, point))
            } else if let raw = row["timestampMs"], let millis = Double(String(describing: raw)), millis.isFinite {
                samples.append((Date(timeIntervalSince1970: millis / 1000), point))
            }
        }
        let days = Dictionary(grouping: samples) { String(stamp.string(from: $0.time).prefix(10)) }
        return days.keys.sorted().map { date in
            let sorted = (days[date] ?? []).sorted { $0.time < $1.time }
            var items: [TimelineItem] = []
            var start = sorted.startIndex
            // A long gap between fixes does not establish a continuous route.
            while start < sorted.endIndex {
                var end = start + 1
                while end < sorted.endIndex, sorted[end].time.timeIntervalSince(sorted[end - 1].time) <= GeoUtils.recordingGap { end += 1 }
                let route = sorted[start..<end].map(\.point)
                let first = sorted[start].time
                let last = sorted[end - 1].time
                let journey = JourneySegment(id: "gps-\(date)-\(start)", mode: .unknown,
                    startTime: String(stamp.string(from: first).suffix(5)), endTime: String(stamp.string(from: last).suffix(5)),
                    durationMinutes: Int(last.timeIntervalSince(first) / 60), distanceKm: GeoUtils.distanceMeters(route) / 1000,
                    originName: "GPS 기록 시작", destinationName: "GPS 기록 종료", coordinates: route, confidence: .unconfirmed)
                items.append(.journey(journey))
                start = end
            }
            return GeoUtils.recalculateDaySummary(DayTimeline(date: date, weekdayLabel: weekdayChar(for: date),
                title: "\(date) 위치 기록", summaryRoute: "Google Takeout GPS 기록 (UTC)", cities: [], countries: [],
                totalDistanceKm: 0, totalDurationMinutes: 0, items: items, isImported: true))
        }
    }

    private static func mapActivityType(_ raw: String) -> TransportMode {
        let up = raw.uppercased()
        if up.contains("BUS") { return .bus }
        if up.contains("SUBWAY") { return .subway }
        if up.contains("TRAIN") || up.contains("RAIL") { return .train }
        if up.contains("FLY") || up.contains("AIR") { return .flight }
        if up.contains("VEHICLE") || up.contains("DRIVING") || up.contains("CAR") { return .car }
        if up.contains("WALK") || up.contains("FOOT") || up.contains("RUNNING") { return .walk }
        return .unknown
    }

    private static func extractCoordinate(from raw: Any?) -> GeoPoint? {
        if let str = raw as? String {
            return parseLatLngString(str)
        }
        if let dict = raw as? [String: Any], let latLng = dict["latLng"] as? String {
            return parseLatLngString(latLng)
        }
        return nil
    }

    private static func parseLatLngString(_ str: String) -> GeoPoint? {
        let cleaned = str
            .replacingOccurrences(of: "geo:", with: "")
            .replacingOccurrences(of: "°", with: "")
        let parts = cleaned.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2, let lat = Double(parts[0]), let lon = Double(parts[1]),
              CLLocationCoordinate2DIsValid(.init(latitude: lat, longitude: lon)) else { return nil }
        return GeoPoint(lon, lat)
    }

    private static func extractHHMM(_ iso: String) -> String {
        if let tIdx = iso.firstIndex(of: "T") {
            let afterT = iso[iso.index(after: tIdx)...]
            return String(afterT.prefix(5))
        }
        return "09:00"
    }

    private static func minutesBetween(_ a: String, _ b: String) -> Int? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let da = f.date(from: a) ?? ISO8601DateFormatter().date(from: a)
        let db = f.date(from: b) ?? ISO8601DateFormatter().date(from: b)
        guard let da, let db else { return nil }
        return Int(db.timeIntervalSince(da) / 60.0)
    }

    private static func weekdayChar(for dateStr: String) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: dateStr) else { return "일" }
        let out = DateFormatter()
        out.locale = Locale(identifier: "ko_KR")
        out.dateFormat = "E"
        return out.string(from: d)
    }
}
