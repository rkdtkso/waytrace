import CoreLocation
import Foundation

actor OpenSkyTokenManager {
    static let shared = OpenSkyTokenManager()

    private var cachedToken: String?
    private var expiresAt: Date = .distantPast
    private var cachedCredKey: String = ""

    func accessToken(clientId: String, clientSecret: String) async throws -> String {
        let credKey = "\(clientId)::\(clientSecret)"
        if credKey == cachedCredKey,
           let token = cachedToken,
           Date().addingTimeInterval(60) < expiresAt {
            return token
        }

        guard let url = URL(string: "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token") else {
            throw NSError(domain: "OpenSky", code: -1, userInfo: [NSLocalizedDescriptionKey: "잘못된 토큰 URL"])
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")

        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        let eid = clientId.addingPercentEncoding(withAllowedCharacters: allowed) ?? clientId
        let esec = clientSecret.addingPercentEncoding(withAllowedCharacters: allowed) ?? clientSecret
        req.httpBody = "grant_type=client_credentials&client_id=\(eid)&client_secret=\(esec)".data(using: .utf8)

        let (data, resp) = try await URLSession.shared.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw NSError(domain: "OpenSky", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "OAuth2 인증 실패 (HTTP \(http.statusCode))"])
        }

        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let token = json["access_token"] as? String else {
            throw NSError(domain: "OpenSky", code: -2, userInfo: [NSLocalizedDescriptionKey: "토큰 응답 파싱 실패"])
        }

        let expiresIn = (json["expires_in"] as? NSNumber)?.doubleValue ?? 1800
        cachedToken = token
        cachedCredKey = credKey
        expiresAt = Date().addingTimeInterval(expiresIn)
        return token
    }
}

enum OpenSkyFlightService {
    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 14
        return URLSession(configuration: cfg)
    }()

    private static let iataToIcao: [String: String] = [
        "KE": "KAL", "OZ": "AAR", "7C": "JJA", "LJ": "JNA",
        "TW": "TWB", "BX": "ABL", "ZE": "ESR", "RS": "ASV",
        "YP": "APZ", "NH": "ANA", "JL": "JAL", "MM": "APJ",
    ]

    static func testConnection(clientId: String, clientSecret: String) async -> APITestOutcome {
        do {
            let token = try await OpenSkyTokenManager.shared.accessToken(clientId: clientId, clientSecret: clientSecret)
            guard let url = URL(string: "https://opensky-network.org/api/states/all?lamin=33.0&lomin=125.0&lamax=38.5&lomax=136.0") else {
                return APITestOutcome(success: false, summary: "잘못된 API URL")
            }
            var req = URLRequest(url: url)
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

            let (data, resp) = try await session.data(for: req)
            let http = resp as? HTTPURLResponse
            let remaining = http?.value(forHTTPHeaderField: "X-Rate-Limit-Remaining") ?? "-"
            if let status = http?.statusCode, !(200...299).contains(status) {
                return APITestOutcome(success: false, summary: "HTTP \(status) 오류")
            }
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return APITestOutcome(success: false, summary: "응답 파싱 실패")
            }
            let states = (json["states"] as? [[Any]]) ?? []
            return APITestOutcome(success: true, summary: "정상 (한·일 상공 \(states.count)대 · 잔여 크레딧 \(remaining))")
        } catch {
            return APITestOutcome(success: false, summary: error.localizedDescription)
        }
    }

    static func callsign(for flight: FlightDetails) -> String? {
        let airline = flight.airlineCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let number = flight.flightNumber.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard let prefix = iataToIcao[airline] ?? (airline.count == 3 ? airline : nil) else { return nil }
        var suffix = number
        for code in [prefix, airline] where suffix.hasPrefix(code) {
            suffix.removeFirst(code.count)
            break
        }
        guard let first = suffix.first, first.isNumber,
              suffix.allSatisfy({ $0.isASCII && ($0.isNumber || $0.isLetter) }) else { return nil }
        return prefix + suffix
    }

    static func recordingWindow(date: String, segment: JourneySegment) -> DateInterval? {
        guard let flight = segment.flight, segment.durationMinutes > 0,
              let zone = TimeZone(identifier: flight.departureTz) ?? TimeZone(abbreviation: flight.departureTz) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        guard let start = formatter.date(from: "\(date) \(segment.startTime)") else { return nil }
        return DateInterval(start: start, duration: Double(segment.durationMinutes) * 60)
    }

    static func matchedAddress(in states: [[Any]], callsign: String) -> String? {
        let matches = Set(states.compactMap { state -> String? in
            guard state.count > 1, let cs = state[1] as? String,
                  cs.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == callsign,
                  let address = state[0] as? String, address.count == 6,
                  address.allSatisfy(\.isHexDigit) else { return nil }
            return address.lowercased()
        })
        return matches.count == 1 ? matches.first : nil
    }

    private static func get(_ url: URL, token: String) async throws -> [String: Any] {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw URLError(.cannotParseResponse)
        }
        return object
    }

    static func enrichFlightSegment(_ segment: JourneySegment, date: String, clientId: String, clientSecret: String) async -> (updated: JourneySegment?, message: String) {
        guard let flight = segment.flight, let target = callsign(for: flight),
              let window = recordingWindow(date: date, segment: segment) else {
            return (nil, "편명과 출발 날짜·시각을 확인해 주세요.")
        }
        let now = Date()
        guard window.start <= now, window.end >= now.addingTimeInterval(-3600) else {
            return (nil, "이 기록은 OpenSky 실시간 조회 시간대 밖입니다.")
        }
        let time = Int(min(now, window.end).timeIntervalSince1970)
        guard let statesURL = URL(string: "https://opensky-network.org/api/states/all?lamin=31&lomin=123&lamax=40&lomax=142&time=\(time)") else { return (nil, "잘못된 조회 주소입니다.") }
        do {
            let token = try await OpenSkyTokenManager.shared.accessToken(clientId: clientId, clientSecret: clientSecret)
            let states = try await get(statesURL, token: token)
            guard let rows = states["states"] as? [[Any]], let address = matchedAddress(in: rows, callsign: target),
                  let url = URL(string: "https://opensky-network.org/api/tracks/all?icao24=\(address)&time=\(time)") else {
                return (nil, "해당 시각에 편명이 일치하는 항공기를 특정할 수 없습니다.")
            }
            let track = try await get(url, token: token)
            guard (track["icao24"] as? String)?.lowercased() == address,
                  (track["callsign"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == target,
                  let path = track["path"] as? [[Any]] else { return (nil, "항적의 기체와 편명을 확인할 수 없습니다.") }
            let coordinates = path.compactMap { point -> GeoPoint? in
                guard point.count >= 3, let timestamp = point[0] as? Double,
                      window.contains(Date(timeIntervalSince1970: timestamp)),
                      let lat = point[1] as? Double, let lon = point[2] as? Double,
                      CLLocationCoordinate2DIsValid(.init(latitude: lat, longitude: lon)) else { return nil }
                return GeoPoint(lon, lat)
            }
            guard coordinates.count >= 2, let first = coordinates.first, let last = coordinates.last,
                  let origin = segment.coordinates.first, let destination = segment.coordinates.last,
                  nearAirport(first, origin), nearAirport(last, destination) else {
                return (nil, "이동 기록의 양 끝을 확인할 수 있는 항적이 부족합니다.")
            }
            var updated = segment
            updated.coordinates = coordinates
            updated.confidence = .confirmed
            return (updated, "\(target) 항적 \(coordinates.count)개 지점을 반영했습니다.")
        } catch {
            return (nil, "OpenSky 조회 실패 · \(error.localizedDescription)")
        }
    }

    private static func nearAirport(_ point: GeoPoint, _ airport: GeoPoint) -> Bool {
        let location = CLLocation(latitude: point.latitude, longitude: point.longitude)
        return location.distance(from: CLLocation(latitude: airport.latitude, longitude: airport.longitude)) <= 30_000
    }
}
