import CoreLocation
import Foundation
import MapKit

enum GeoUtils {
    static let recordingGap: TimeInterval = 30 * 60

    static func distanceMeters(_ path: [GeoPoint]) -> Double {
        guard path.count >= 2 else { return 0 }
        var total = 0.0
        for i in 0..<(path.count - 1) {
            let a = CLLocation(latitude: path[i].latitude, longitude: path[i].longitude)
            let b = CLLocation(latitude: path[i + 1].latitude, longitude: path[i + 1].longitude)
            total += a.distance(from: b)
        }
        return total
    }

    static func generateGreatCircleArc(from start: GeoPoint, to end: GeoPoint, steps: Int = 64) -> [GeoPoint] {
        let toRad = { (deg: Double) in deg * .pi / 180.0 }
        let toDeg = { (rad: Double) in rad * 180.0 / .pi }

        let lon1 = toRad(start.longitude)
        let lat1 = toRad(start.latitude)
        let lon2 = toRad(end.longitude)
        let lat2 = toRad(end.latitude)

        let d = 2.0 * asin(
            sqrt(
                pow(sin((lat1 - lat2) / 2.0), 2) +
                cos(lat1) * cos(lat2) * pow(sin((lon1 - lon2) / 2.0), 2)
            )
        )

        if d < 1e-6 { return [start, end] }

        var coords: [GeoPoint] = []
        coords.reserveCapacity(steps + 1)

        for i in 0...steps {
            let f = Double(i) / Double(steps)
            let a = sin((1.0 - f) * d) / sin(d)
            let b = sin(f * d) / sin(d)

            let x = a * cos(lat1) * cos(lon1) + b * cos(lat2) * cos(lon2)
            let y = a * cos(lat1) * sin(lon1) + b * cos(lat2) * sin(lon2)
            let z = a * sin(lat1) + b * sin(lat2)

            let lat = atan2(z, sqrt(x * x + y * y))
            let lon = atan2(y, x)
            let corridorCurve = sin(.pi * f) * 0.28

            coords.append(GeoPoint(toDeg(lon), toDeg(lat) + corridorCurve))
        }
        return coords
    }

    static func computeBearing(from a: GeoPoint, to b: GeoPoint) -> Double {
        let toRad = { (d: Double) in d * .pi / 180.0 }
        let toDeg = { (r: Double) in r * 180.0 / .pi }
        let dLon = toRad(b.longitude - a.longitude)
        let lat1 = toRad(a.latitude)
        let lat2 = toRad(b.latitude)
        let y = sin(dLon) * cos(lat2)
        let x = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(dLon)
        return (toDeg(atan2(y, x)) + 360.0).truncatingRemainder(dividingBy: 360.0)
    }

    static func interpolatePolyline(
        points: [GeoPoint],
        progress: Double
    ) -> (coordinate: GeoPoint, bearing: Double, splitIndex: Int) {
        guard !points.isEmpty else {
            return (GeoPoint(126.978, 37.5665), 0, 0)
        }
        guard points.count > 1 else {
            return (points[0], 0, 0)
        }

        let clamped = max(0.0, min(1.0, progress))
        var segLengths: [Double] = []
        var total = 0.0

        for i in 0..<(points.count - 1) {
            let len = hypot(
                points[i + 1].longitude - points[i].longitude,
                points[i + 1].latitude - points[i].latitude
            )
            segLengths.append(len)
            total += len
        }

        if total == 0 {
            return (points[0], 0, 0)
        }

        let target = clamped * total
        var acc = 0.0

        for i in 0..<segLengths.count {
            let segLen = segLengths[i]
            if acc + segLen >= target || i == segLengths.count - 1 {
                let localT = segLen > 0 ? max(0.0, min(1.0, (target - acc) / segLen)) : 0.0
                let a = points[i]
                let b = points[i + 1]
                let coord = GeoPoint(
                    a.longitude + (b.longitude - a.longitude) * localT,
                    a.latitude + (b.latitude - a.latitude) * localT
                )
                return (coord, computeBearing(from: a, to: b), i + 1)
            }
            acc += segLen
        }

        let last = points.count - 1
        return (points[last], computeBearing(from: points[last - 1], to: points[last]), last)
    }

    static func regionFitting(
        coordinates: [CLLocationCoordinate2D],
        bottomOffsetFactor: Double = 0.0,
        topOffsetFactor: Double = 0.0
    ) -> MKCoordinateRegion {
        guard !coordinates.isEmpty else {
            return MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: 36.4, longitude: 127.8),
                span: MKCoordinateSpan(latitudeDelta: 4.5, longitudeDelta: 4.5)
            )
        }

        var minLat = Double.greatestFiniteMagnitude
        var maxLat = -Double.greatestFiniteMagnitude
        var minLon = Double.greatestFiniteMagnitude
        var maxLon = -Double.greatestFiniteMagnitude

        for c in coordinates {
            minLat = min(minLat, c.latitude)
            maxLat = max(maxLat, c.latitude)
            minLon = min(minLon, c.longitude)
            maxLon = max(maxLon, c.longitude)
        }

        let rawLatDelta = max(0.014, (maxLat - minLat) * 1.42)
        let rawLonDelta = max(0.016, (maxLon - minLon) * 1.42)

        // Expand vertical span when bottom sheet occupies screen space so route sits neatly above sheet
        let visibleRatio = max(0.32, 1.0 - bottomOffsetFactor - topOffsetFactor)
        let latSpan = rawLatDelta / visibleRatio
        let latShiftDown = (bottomOffsetFactor - topOffsetFactor) * latSpan * 0.45

        let centerLat = (minLat + maxLat) / 2.0 - latShiftDown
        let centerLon = (minLon + maxLon) / 2.0

        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: max(-80.0, min(80.0, centerLat)),
                longitude: centerLon
            ),
            span: MKCoordinateSpan(
                latitudeDelta: min(40.0, latSpan),
                longitudeDelta: min(40.0, rawLonDelta)
            )
        )
    }

    static func formatDistance(_ km: Double, unit: DistanceUnit) -> String {
        if unit == .mi {
            let miles = km * 0.621371
            if miles < 0.2 {
                return "\(Int((miles * 5280).rounded())) ft"
            }
            return miles >= 100
                ? "\(Int(miles.rounded()).formatted()) mi"
                : String(format: "%.1f mi", miles)
        }

        if km < 1.0 {
            return "\(Int((km * 1000).rounded())) m"
        }
        return km >= 100
            ? "\(Int(km.rounded()).formatted()) km"
            : String(format: "%.1f km", km)
    }

    static func formatDuration(_ minutes: Int) -> String {
        let rounded = max(0, minutes)
        let h = rounded / 60
        let m = rounded % 60
        if h == 0 { return "\(m)min" }
        if m == 0 { return "\(h)h" }
        return "\(h)h \(m)min"
    }

    static func formatDateKorean(_ dateStr: String) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.locale = Locale(identifier: "ko_KR")
        guard let date = formatter.date(from: dateStr) else { return dateStr }
        let out = DateFormatter()
        out.locale = Locale(identifier: "ko_KR")
        out.dateFormat = "yyyy년 M월 d일 (E)"
        return out.string(from: date)
    }

    static func formatDateShortKorean(_ dateStr: String) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.locale = Locale(identifier: "ko_KR")
        guard let date = formatter.date(from: dateStr) else { return dateStr }
        let out = DateFormatter()
        out.locale = Locale(identifier: "ko_KR")
        out.dateFormat = "M월 d일 (E)"
        return out.string(from: date)
    }

    /// Shortest distance from a coordinate to a polyline, measured in degrees.
    /// Longitude is scaled by the cosine of the latitude so the result is roughly isotropic.
    static func distanceInDegrees(from point: CLLocationCoordinate2D, toPolyline polyline: [GeoPoint]) -> Double {
        guard polyline.count >= 2 else { return .infinity }

        let lonScale = cos(point.latitude * .pi / 180.0)
        var shortest = Double.infinity

        for index in 0..<(polyline.count - 1) {
            let startX = (polyline[index].longitude - point.longitude) * lonScale
            let startY = polyline[index].latitude - point.latitude
            let endX = (polyline[index + 1].longitude - point.longitude) * lonScale
            let endY = polyline[index + 1].latitude - point.latitude

            let deltaX = endX - startX
            let deltaY = endY - startY
            let lengthSquared = deltaX * deltaX + deltaY * deltaY
            let projection = lengthSquared > 0
                ? max(0, min(1, -(startX * deltaX + startY * deltaY) / lengthSquared))
                : 0
            let nearestX = startX + projection * deltaX
            let nearestY = startY + projection * deltaY
            shortest = min(shortest, hypot(nearestX, nearestY))
        }
        return shortest
    }

    static func interpolateTelemetry(
        _ telemetry: [FlightTelemetryPoint],
        progress: Double
    ) -> FlightTelemetryPoint {
        guard !telemetry.isEmpty else {
            return FlightTelemetryPoint(progress: 0, elapsedMinutes: 0, altitudeFt: 0, speedKmh: 0, speedKt: 0, phase: "대기")
        }
        let p = max(0.0, min(1.0, progress))
        for i in 0..<(telemetry.count - 1) {
            let a = telemetry[i]
            let b = telemetry[i + 1]
            if p >= a.progress && p <= b.progress {
                let span = b.progress - a.progress
                let t = span > 0 ? (p - a.progress) / span : 0
                return FlightTelemetryPoint(
                    progress: p,
                    elapsedMinutes: Int((Double(a.elapsedMinutes) + Double(b.elapsedMinutes - a.elapsedMinutes) * t).rounded()),
                    altitudeFt: Int((Double(a.altitudeFt) + Double(b.altitudeFt - a.altitudeFt) * t).rounded()),
                    speedKmh: Int((Double(a.speedKmh) + Double(b.speedKmh - a.speedKmh) * t).rounded()),
                    speedKt: Int((Double(a.speedKt) + Double(b.speedKt - a.speedKt) * t).rounded()),
                    phase: t < 0.5 ? a.phase : b.phase
                )
            }
        }
        return telemetry[telemetry.count - 1]
    }

    static func recalculateDaySummary(_ day: DayTimeline) -> DayTimeline {
        var copy = day
        let journeys = day.journeys
        copy.totalDistanceKm = (journeys.reduce(0.0) { $0 + $1.distanceKm } * 10).rounded() / 10
        copy.totalDurationMinutes = journeys.reduce(0) { $0 + $1.durationMinutes }
        return copy
    }

    static func exportDayAsGPXFile(_ day: DayTimeline) -> URL? {
        let tracks = day.journeys.map { j -> String in
            let pts = j.coordinates.map { pt in
                "      <trkpt lat=\"\(pt.latitude)\" lon=\"\(pt.longitude)\"></trkpt>"
            }.joined(separator: "\n")
            return "  <trk>\n    <name>\(j.originName) → \(j.destinationName) (\(j.mode.label))</name>\n    <trkseg>\n\(pts)\n    </trkseg>\n  </trk>"
        }.joined(separator: "\n")

        let gpx = """
        <?xml version="1.0" encoding="UTF-8"?>
        <gpx version="1.1" creator="Waytrace iOS" xmlns="http://www.topografix.com/GPX/1/1">
          <metadata>
            <name>Waytrace \(day.date)</name>
          </metadata>
        \(tracks)
        </gpx>
        """
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("waytrace-\(day.date).gpx")
        do {
            try gpx.write(to: url, atomically: true, encoding: .utf8)
            return url
        } catch {
            return nil
        }
    }

    static func exportAllAsJSONFile(_ days: [DayTimeline]) -> URL? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(days) else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("waytrace-export-\(days.count)days.json")
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}
