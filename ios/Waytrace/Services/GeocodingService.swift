import CoreLocation
import Foundation

enum GeocodingService {
    /// Uses Apple's built-in CLGeocoder (zero API key required) to resolve city & neighborhood names
    /// for imported Google Timeline stays or live GPS tracks.
    static func reverseGeocodePlaceName(for point: GeoPoint) async -> (placeName: String, city: String, country: String)? {
        let geocoder = CLGeocoder()
        let location = CLLocation(latitude: point.latitude, longitude: point.longitude)
        do {
            let placemarks = try await geocoder.reverseGeocodeLocation(location, preferredLocale: Locale(identifier: "ko_KR"))
            guard let p = placemarks.first else { return nil }
            let city = p.locality ?? p.administrativeArea ?? "기록 지역"
            let sub = p.subLocality ?? p.thoroughfare ?? p.name ?? city
            let country = p.country ?? "대한민국"
            return (sub, city, country)
        } catch {
            return nil
        }
    }
}
