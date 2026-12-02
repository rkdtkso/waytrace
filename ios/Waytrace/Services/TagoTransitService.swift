import CoreLocation
import Foundation

struct APITestOutcome: Sendable {
    var success: Bool
    var summary: String
}

enum TagoTransitService {
    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 14
        cfg.timeoutIntervalForResource = 20
        return URLSession(configuration: cfg)
    }()

    // MARK: - Key & URL Builders

    private static func encodedServiceKey(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let decoded = (trimmed.contains("%") ? trimmed.removingPercentEncoding : nil) ?? trimmed
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        return decoded.addingPercentEncoding(withAllowedCharacters: allowed) ?? decoded
    }

    private static func buildURL(base: String, serviceKey: String, params: [(String, String)]) -> URL? {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        var queryParts = ["serviceKey=\(encodedServiceKey(serviceKey))"]
        for (k, v) in params {
            let ek = k.addingPercentEncoding(withAllowedCharacters: allowed) ?? k
            let ev = v.addingPercentEncoding(withAllowedCharacters: allowed) ?? v
            queryParts.append("\(ek)=\(ev)")
        }
        return URL(string: "\(base)?\(queryParts.joined(separator: "&"))")
    }

    static func fetchJSON(url: URL) async throws -> Any {
        let (data, response) = try await session.data(from: url)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw NSError(domain: "TagoAPI", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "HTTP \(http.statusCode) 오류"])
        }
        return try JSONSerialization.jsonObject(with: data)
    }

    private static func extractDataGoItems(from json: Any) -> (items: [[String: Any]], errorMessage: String?) {
        guard let root = json as? [String: Any] else {
            return ([], "응답 JSON 형식이 올바르지 않습니다.")
        }

        if let openApi = root["OpenAPI_ServiceResponse"] as? [String: Any],
           let header = openApi["cmmMsgHeader"] as? [String: Any] {
            let code = (header["returnReasonCode"] as? String) ?? ""
            let msg = (header["returnAuthMsg"] as? String) ?? (header["errMsg"] as? String) ?? "인증 오류"
            if code == "30" {
                return ([], "해당 API 활용신청 미반영 또는 미등록 키 (코드 30)")
            }
            return ([], "\(msg) (코드 \(code))")
        }

        guard let resp = root["response"] as? [String: Any] else {
            return ([], "응답 본문이 없습니다.")
        }

        if let header = resp["header"] as? [String: Any] {
            let code = "\(header["resultCode"] ?? "00")"
            if code != "00" && code != "0" {
                let msg = (header["resultMsg"] as? String) ?? "오류 코드 \(code)"
                return ([], "\(msg) (코드 \(code))")
            }
        }

        guard let body = resp["body"] as? [String: Any],
              let itemsDict = body["items"] as? [String: Any],
              let rawItem = itemsDict["item"] else {
            return ([], nil)
        }

        if let arr = rawItem as? [[String: Any]] {
            return (arr, nil)
        }
        if let single = rawItem as? [String: Any] {
            return ([single], nil)
        }
        return ([], nil)
    }

    // MARK: - Connection Tests

    static func testBusRouteAPI(serviceKey: String) async -> APITestOutcome {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/1613000/BusRouteInfoInqireService/getRouteNoList",
            serviceKey: serviceKey,
            params: [("cityCode", "26"), ("routeNo", "5004"), ("_type", "json"), ("numOfRows", "2"), ("pageNo", "1")]
        ) else {
            return APITestOutcome(success: false, summary: "잘못된 URL")
        }
        do {
            let json = try await fetchJSON(url: url)
            let parsed = extractDataGoItems(from: json)
            if let err = parsed.errorMessage {
                return APITestOutcome(success: false, summary: err)
            }
            let firstNo = parsed.items.first?["routeno"].map { "\($0)" } ?? "없음"
            return APITestOutcome(success: true, summary: "정상 (울산 \(firstNo)번 등 \(parsed.items.count)건 수신)")
        } catch {
            return APITestOutcome(success: false, summary: error.localizedDescription)
        }
    }

    static func testBusStopAPI(serviceKey: String) async -> APITestOutcome {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList",
            serviceKey: serviceKey,
            params: [("gpsLati", "35.5335"), ("gpsLong", "129.3075"), ("_type", "json"), ("numOfRows", "3"), ("pageNo", "1")]
        ) else {
            return APITestOutcome(success: false, summary: "잘못된 URL")
        }
        do {
            let json = try await fetchJSON(url: url)
            let parsed = extractDataGoItems(from: json)
            if let err = parsed.errorMessage {
                return APITestOutcome(success: false, summary: err)
            }
            let firstStop = (parsed.items.first?["nodenm"] as? String) ?? "정류장"
            return APITestOutcome(success: true, summary: "정상 (\(firstStop) 등 \(parsed.items.count)개 정류장)")
        } catch {
            return APITestOutcome(success: false, summary: error.localizedDescription)
        }
    }

    static func testKorailAPI(serviceKey: String) async -> APITestOutcome {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/B551457/run/v2/codes2",
            serviceKey: serviceKey,
            params: [("cond[type::EQ]", "stn_cd"), ("returnType", "JSON"), ("numOfRows", "3"), ("pageNo", "1")]
        ) else {
            return APITestOutcome(success: false, summary: "잘못된 URL")
        }
        do {
            let json = try await fetchJSON(url: url)
            let parsed = extractDataGoItems(from: json)
            if let err = parsed.errorMessage {
                return APITestOutcome(success: false, summary: err)
            }
            return APITestOutcome(success: !parsed.items.isEmpty, summary: "코레일 역 코드 \(parsed.items.count)건 수신")
        } catch {
            return APITestOutcome(success: false, summary: error.localizedDescription)
        }
    }

    // MARK: - Live Bus Enrichment

    private struct NearbyStop {
        var cityCode: String
        var nodeId: String
        var coordinate: GeoPoint
    }

    private struct RouteInfo {
        var routeId: String
        var routeNo: String
        var routeType: String
        var cityCode: String
    }

    static func enrichBusSegment(_ segment: JourneySegment, serviceKey: String, fetch: (URL) async throws -> Any = fetchJSON) async -> (updated: JourneySegment?, message: String) {
        guard segment.mode == .bus else {
            return (nil, "버스 구간 정보가 없습니다.")
        }
        var bus = segment.bus ?? BusDetails(
            routeNumber: "",
            region: "대한민국",
            busType: "시내",
            boardingStop: segment.originName,
            alightingStop: segment.destinationName,
            vehiclePlate: nil,
            stops: [],
            gpsTrace: segment.coordinates,
            gpsMatchPercent: nil,
            avgDeviationMeters: nil,
            candidateRoutes: []
        )
        guard let startPt = segment.coordinates.first, let endPt = segment.coordinates.last else {
            return (nil, "좌표 정보가 부족합니다.")
        }

        // 1. Try finding nearby stops from BusSttnInfoInqireService (if activated)
        let startStops = await fetchNearbyStops(point: startPt, serviceKey: serviceKey, fetch: fetch)
        let endStops = await fetchNearbyStops(point: endPt, serviceKey: serviceKey, fetch: fetch)

        guard let startStop = nearest(in: startStops, to: startPt), let endStop = nearest(in: endStops, to: endPt), startStop.cityCode == endStop.cityCode else {
            return (nil, "양 끝의 정류소를 확인할 수 없습니다.")
        }
        let startRoutes = await fetchRoutesAtStop(cityCode: startStop.cityCode, nodeId: startStop.nodeId, serviceKey: serviceKey, fetch: fetch)
        let endRoutes = await fetchRoutesAtStop(cityCode: endStop.cityCode, nodeId: endStop.nodeId, serviceKey: serviceKey, fetch: fetch)
        let commonIds = Set(endRoutes.map(\.routeId))
        let matches = startRoutes.filter { commonIds.contains($0.routeId) && (bus.routeNumber.isEmpty || $0.routeNo == bus.routeNumber) }
        guard matches.count == 1, let route = matches.first, !route.routeNo.isEmpty else {
            return (nil, "두 정류소를 지나는 노선을 하나로 특정할 수 없습니다.")
        }
        let stops = await fetchRouteStops(cityCode: route.cityCode, routeId: route.routeId, serviceKey: serviceKey, fetch: fetch)
        let sliced = sliceStopsBetween(stops: stops, start: startPt, end: endPt, startTime: segment.startTime, endTime: segment.endTime)
        guard let first = sliced.first, let last = sliced.last, sliced.count >= 2 else {
            return (nil, "승하차 위치와 진행 방향이 일치하지 않습니다.")
        }
        var updated = segment
        bus.stops = sliced
        bus.boardingStop = first.name
        bus.alightingStop = last.name
        bus.routeNumber = route.routeNo
        if !route.routeType.isEmpty {
            bus.busType = route.routeType
        }
        updated.bus = bus
        if updated.confidence != .confirmed { updated.confidence = .estimated }

        return (updated, "TAGO 실데이터 반영 완료 (\(route.routeNo)번 · 경유 정류장 \(bus.stops.count)개)")
    }

    // MARK: - Live Korail Train Enrichment

    static func enrichTrainSegment(_ segment: JourneySegment, date: String, serviceKey: String) async -> (updated: JourneySegment?, message: String) {
        guard var train = segment.train else {
            return (nil, "열차 구간 정보가 없습니다.")
        }

        let day = date.filter(\.isNumber)
        let from = stationName(train.departureStation)
        let to = stationName(train.arrivalStation)
        guard day.count == 8, !from.isEmpty, !to.isEmpty, from != to else { return (nil, "탑승일과 승하차역이 필요합니다.") }
        do {
            let dateFilter = [("cond[run_ymd::GTE]", day), ("cond[run_ymd::LTE]", day)]
            func stops(at name: String) async throws -> [[String: Any]] {
                try await trainRows("travelerTrainRunInfo2", filters: dateFilter + [("cond[stn_nm::EQ]", name)], serviceKey: serviceKey)
            }
            let departureRows = try await stops(at: from)
            let arrivalRows = try await stops(at: to)
            let endDay = arrivalDate(date, overnight: segment.endTime < segment.startTime)
            var numbers = matchedTrainNumbers(departures: departureRows, arrivals: arrivalRows, day: day, endDay: endDay,
                                              from: from, to: to, startTime: segment.startTime, endTime: segment.endTime)
            if numbers.isEmpty {
                let filters = dateFilter + [("cond[dptre_stn_nm::EQ]", from), ("cond[arvl_stn_nm::EQ]", to)]
                let plans = try await trainRows("travelerTrainRunPlan2", filters: filters, serviceKey: serviceKey)
                for row in plans where stationName(row["dptre_stn_nm"] as? String ?? "") == from
                    && stationName(row["arvl_stn_nm"] as? String ?? "") == to
                    && validTrainTime(row, key: "trn_plan_dptre_dt", runDay: day, day: day, time: segment.startTime)
                    && validTrainTime(row, key: "trn_plan_arvl_dt", runDay: day, day: endDay, time: segment.endTime) {
                    let number = stringVal(row, keys: ["trn_no"])
                    if !number.isEmpty { numbers.insert(number) }
                }
            }
            guard numbers.count == 1, let number = numbers.first else {
                return (nil, "날짜·승하차역·시각이 일치하는 열차를 하나로 특정할 수 없습니다.")
            }
            train.trainNumber = "제\(number)열차"
            var updated = segment
            updated.train = train
            if updated.confidence != .confirmed { updated.confidence = .high }
            return (updated, "\(train.trainNumber) 운행정보를 반영했습니다.")
        } catch {
            return (nil, "코레일 조회 실패 · \(error.localizedDescription)")
        }
    }

    private static func stationName(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.hasSuffix("역") ? String(text.dropLast()) : text
    }

    private static func arrivalDate(_ date: String, overnight: Bool) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        guard overnight, let start = formatter.date(from: date) else { return date.filter(\.isNumber) }
        return formatter.string(from: start.addingTimeInterval(86400)).filter(\.isNumber)
    }

    private static func validTrainTime(_ row: [String: Any], key: String, runDay: String, day: String, time: String) -> Bool {
        let timestamp = stringVal(row, keys: [key]).filter(\.isNumber)
        return stringVal(row, keys: ["run_ymd"]).filter(\.isNumber) == runDay
            && time.count == 5 && timestamp.prefix(12) == day + time.filter(\.isNumber)
    }

    static func matchedTrainNumbers(departures: [[String: Any]], arrivals: [[String: Any]], day: String, endDay: String,
                                    from: String, to: String, startTime: String, endTime: String) -> Set<String> {
        func numbers(_ rows: [[String: Any]], station: String, key: String, date: String, time: String) -> Set<String> {
            Set(rows.compactMap { row in
                guard stationName(row["stn_nm"] as? String ?? "") == station,
                      validTrainTime(row, key: key, runDay: day, day: date, time: time) else { return nil }
                let number = stringVal(row, keys: ["trn_no"])
                return number.isEmpty ? nil : number
            })
        }
        let starts = numbers(departures, station: from, key: "trn_dptre_dt", date: day, time: startTime)
        let ends = numbers(arrivals, station: to, key: "trn_arvl_dt", date: endDay, time: endTime)
        return starts.intersection(ends)
    }

    private static func trainRows(_ operation: String, filters: [(String, String)], serviceKey: String) async throws -> [[String: Any]] {
        var rows: [[String: Any]] = []
        var page = 1
        while true {
            let params = filters + [("returnType", "JSON"), ("numOfRows", "100"), ("pageNo", String(page))]
            guard let url = buildURL(base: "https://apis.data.go.kr/B551457/run/v2/\(operation)", serviceKey: serviceKey, params: params) else {
                throw URLError(.badURL)
            }
            let json = try await fetchJSON(url: url)
            let parsed = extractDataGoItems(from: json)
            if let message = parsed.errorMessage {
                throw NSError(domain: "Korail", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
            }
            let response = (json as? [String: Any])?["response"] as? [String: Any]
            let body = response?["body"] as? [String: Any]
            rows += parsed.items
            if let body, let total = Int(stringVal(body, keys: ["totalCount"])) {
                if rows.count >= total { return rows }
            } else if parsed.items.count < 100 { return rows }
            guard !parsed.items.isEmpty, page < 100 else { throw URLError(.cannotParseResponse) }
            page += 1
        }
    }

    // MARK: - Internal Helpers

    private static func nearest(in stops: [NearbyStop], to point: GeoPoint) -> NearbyStop? {
        let location = CLLocation(latitude: point.latitude, longitude: point.longitude)
        func distance(_ stop: NearbyStop) -> Double {
            location.distance(from: CLLocation(latitude: stop.coordinate.latitude, longitude: stop.coordinate.longitude))
        }
        return stops.min { distance($0) < distance($1) }
    }

    private static func fetchNearbyStops(point: GeoPoint, serviceKey: String, fetch: (URL) async throws -> Any) async -> [NearbyStop] {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList",
            serviceKey: serviceKey,
            params: [
                ("gpsLati", String(format: "%.6f", point.latitude)),
                ("gpsLong", String(format: "%.6f", point.longitude)),
                ("_type", "json"),
                ("numOfRows", "5"),
                ("pageNo", "1"),
            ]
        ) else { return [] }

        guard let json = try? await fetch(url) else { return [] }
        let parsed = extractDataGoItems(from: json)
        return parsed.items.compactMap { item in
            guard let nodeId = item["nodeid"] as? String,
                  let lat = (item["gpslati"] as? NSNumber)?.doubleValue,
                  let lon = (item["gpslong"] as? NSNumber)?.doubleValue else { return nil }
            guard let cityCode = item["citycode"].map({ "\($0)" }) else { return nil }
            return NearbyStop(cityCode: cityCode, nodeId: nodeId, coordinate: GeoPoint(lon, lat))
        }
    }

    private static func fetchRoutesAtStop(cityCode: String, nodeId: String, serviceKey: String, fetch: (URL) async throws -> Any) async -> [RouteInfo] {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/1613000/BusSttnInfoInqireService/getSttnThrghRouteList",
            serviceKey: serviceKey,
            params: [
                ("cityCode", cityCode),
                ("nodeid", nodeId),
                ("_type", "json"),
                ("numOfRows", "40"),
                ("pageNo", "1"),
            ]
        ) else { return [] }

        guard let json = try? await fetch(url) else { return [] }
        let parsed = extractDataGoItems(from: json)
        return parsed.items.compactMap { item in
            guard let routeId = item["routeid"] as? String else { return nil }
            let routeNo = item["routeno"].map { "\($0)" } ?? ""
            let routeTp = (item["routetp"] as? String) ?? "시내"
            return RouteInfo(routeId: routeId, routeNo: routeNo, routeType: routeTp, cityCode: cityCode)
        }
    }

    private static func fetchRouteStops(cityCode: String, routeId: String, serviceKey: String, fetch: (URL) async throws -> Any) async -> [(name: String, coordinate: GeoPoint)] {
        guard let url = buildURL(
            base: "https://apis.data.go.kr/1613000/BusRouteInfoInqireService/getRouteAcctoThrghSttnList",
            serviceKey: serviceKey,
            params: [
                ("cityCode", cityCode),
                ("routeId", routeId),
                ("_type", "json"),
                ("numOfRows", "120"),
                ("pageNo", "1"),
            ]
        ) else { return [] }

        guard let json = try? await fetch(url) else { return [] }
        let parsed = extractDataGoItems(from: json)
        let sorted = parsed.items.sorted {
            let a = ($0["nodeord"] as? NSNumber)?.intValue ?? 0
            let b = ($1["nodeord"] as? NSNumber)?.intValue ?? 0
            return a < b
        }
        return sorted.compactMap { item in
            guard let name = item["nodenm"] as? String,
                  let lat = (item["gpslati"] as? NSNumber)?.doubleValue,
                  let lon = (item["gpslong"] as? NSNumber)?.doubleValue else { return nil }
            return (name, GeoPoint(lon, lat))
        }
    }

    private static func sliceStopsBetween(
        stops: [(name: String, coordinate: GeoPoint)],
        start: GeoPoint,
        end: GeoPoint,
        startTime: String,
        endTime: String
    ) -> [BusStop] {
        guard stops.count >= 2 else { return [] }

        let startLoc = CLLocation(latitude: start.latitude, longitude: start.longitude)
        let endLoc = CLLocation(latitude: end.latitude, longitude: end.longitude)

        var bestStart = 0
        var bestStartDist = Double.greatestFiniteMagnitude
        var bestEnd = stops.count - 1
        var bestEndDist = Double.greatestFiniteMagnitude

        for (i, s) in stops.enumerated() {
            let loc = CLLocation(latitude: s.coordinate.latitude, longitude: s.coordinate.longitude)
            let d1 = loc.distance(from: startLoc)
            if d1 < bestStartDist {
                bestStartDist = d1
                bestStart = i
            }
            let d2 = loc.distance(from: endLoc)
            if d2 < bestEndDist {
                bestEndDist = d2
                bestEnd = i
            }
        }

        guard bestStart < bestEnd, bestStartDist <= 500, bestEndDist <= 500 else { return [] }
        let sub = Array(stops[bestStart...bestEnd])
        let trimmed = sub.count > 12 ? Array(sub.prefix(1)) + Array(sub.dropFirst().dropLast().prefix(8)) + Array(sub.suffix(1)) : sub

        return trimmed.enumerated().map { idx, item in
            let isB = idx == 0
            let isA = idx == trimmed.count - 1
            return BusStop(
                name: item.name,
                time: isB ? startTime : (isA ? endTime : "경유"),
                coordinate: item.coordinate,
                isBoarding: isB,
                isAlighting: isA
            )
        }
    }

    private static func stringVal(_ dict: [String: Any], keys: [String]) -> String {
        for k in keys {
            if let v = dict[k] {
                let s = "\(v)".trimmingCharacters(in: .whitespacesAndNewlines)
                if !s.isEmpty && s != "<null>" { return s }
            }
        }
        return ""
    }
}
