import CoreLocation
import Foundation
import Observation

@MainActor
@Observable
final class LocationRecorder: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()

    var authorizationStatus: CLAuthorizationStatus = .notDetermined
    var isRecordingActive: Bool = false
    var currentCoordinate: GeoPoint?
    private var storedCount = 0
    private var unsaved: [RecordedLocation] = []
    var pendingCount: Int { storedCount + unsaved.count }
    private(set) var lastRecordedAt: Date?
    var statusError: String?

    private var latestSettings = AppSettings()

    private let pending: PendingLocationStore
    private var savedThrough: Date?
    private var recordSinglePing = false

    init(draftURL: URL) {
        pending = PendingLocationStore(url: draftURL)
        super.init()
        manager.delegate = self
        authorizationStatus = manager.authorizationStatus
    }

    var permissionSummary: String {
        switch authorizationStatus {
        case .authorizedAlways: return "항상 허용 (백그라운드 활성)"
        case .authorizedWhenInUse: return "앱 사용 중 허용"
        case .denied: return "권한 거부됨"
        case .restricted: return "권한 제한됨"
        case .notDetermined: return "권한 요청 전"
        @unknown default: return "확인 중"
        }
    }

    func requestPermission(preferAlways: Bool) {
        if authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else if preferAlways && authorizationStatus == .authorizedWhenInUse {
            manager.requestAlwaysAuthorization()
        }
    }

    func applySettings(_ settings: AppSettings) {
        latestSettings = settings
        switch settings.gpsAccuracy {
        case .high:
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 15
        case .balanced:
            manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
            manager.distanceFilter = 40
        case .low:
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            manager.distanceFilter = 120
        }

        manager.pausesLocationUpdatesAutomatically = settings.batterySaver
        manager.activityType = .otherNavigation

        let authorized = authorizationStatus == .authorizedAlways || authorizationStatus == .authorizedWhenInUse
        let hasBgMode = (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("location") ?? false

        if authorized && hasBgMode {
            manager.allowsBackgroundLocationUpdates = settings.autoRecord && settings.backgroundGps
            manager.showsBackgroundLocationIndicator = settings.autoRecord && settings.backgroundGps
        } else {
            manager.allowsBackgroundLocationUpdates = false
        }

        if settings.autoRecord && authorized {
            manager.startUpdatingLocation()
            if settings.backgroundGps && authorizationStatus == .authorizedAlways {
                manager.startMonitoringSignificantLocationChanges()
            } else {
                manager.stopMonitoringSignificantLocationChanges()
            }
            isRecordingActive = true
        } else {
            manager.stopUpdatingLocation()
            manager.stopMonitoringSignificantLocationChanges()
            isRecordingActive = false
        }
    }

    func requestSinglePing(record: Bool = false) {
        if authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
            return
        }
        if authorizationStatus == .authorizedAlways || authorizationStatus == .authorizedWhenInUse {
            recordSinglePing = recordSinglePing || record
            manager.requestLocation()
        }
    }

    func restorePending(savedThrough: Date?) {
        self.savedThrough = savedThrough
        do {
            if let savedThrough { try pending.discard(through: savedThrough) }
            try refreshSummary()
        } catch {
            statusError = "GPS 기록을 불러오지 못했습니다. " + error.localizedDescription
        }
    }

    func clearPending() throws {
        try pending.discard(through: .distantFuture)
        unsaved.removeAll()
        restorePending(savedThrough: nil)
    }

    func pendingSamples() throws -> [RecordedLocation] {
        // A previous save may have committed the timeline just before the app was terminated.
        if let savedThrough { try pending.discard(through: savedThrough) }
        try flushUnsaved()
        return try pending.samples()
    }

    private func flushUnsaved() throws {
        guard !unsaved.isEmpty else { return }
        try pending.append(unsaved)
        unsaved.removeAll()
        try refreshSummary()
        statusError = nil
    }

    private func refreshSummary() throws {
        let summary = try pending.summary()
        storedCount = summary.count
        lastRecordedAt = summary.latest ?? savedThrough
    }

    func receive(_ locations: [CLLocation]) {
        let fixes = locations.compactMap { location -> RecordedLocation? in
            guard CLLocationCoordinate2DIsValid(location.coordinate), location.horizontalAccuracy.isFinite,
                  location.horizontalAccuracy >= 0, location.timestamp.timeIntervalSinceReferenceDate.isFinite else { return nil }
            return RecordedLocation(coordinate: GeoPoint(location.coordinate.longitude, location.coordinate.latitude),
                                    timestamp: location.timestamp, horizontalAccuracy: location.horizontalAccuracy)
        }
        guard let latest = fixes.max(by: { $0.timestamp < $1.timestamp }) else { return }
        currentCoordinate = latest.coordinate
        guard latestSettings.autoRecord || recordSinglePing else { return }
        recordSinglePing = false
        let fresh = fixes.filter { fix in savedThrough.map { fix.timestamp > $0 } ?? true }
        guard !fresh.isEmpty else { return }
        unsaved.append(contentsOf: fresh)
        do {
            try flushUnsaved()
        } catch {
            statusError = "GPS 기록을 저장하지 못했습니다. " + error.localizedDescription
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            self.authorizationStatus = status
            self.applySettings(self.latestSettings)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        Task { @MainActor in self.receive(locations) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let msg = error.localizedDescription
        Task { @MainActor in
            self.recordSinglePing = false
            self.statusError = msg
        }
    }
}
