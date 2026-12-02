import CoreLocation
import XCTest
@testable import Waytrace

final class LocationRecordingTests: XCTestCase {
    private func fix(_ time: Date, latitude: Double, accuracy: Double = 8) -> CLLocation {
        CLLocation(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: 127),
                   altitude: 0, horizontalAccuracy: accuracy, verticalAccuracy: -1, timestamp: time)
    }

    @MainActor
    func testRecordedBatchSurvivesRelaunchAndSavesMeasuredJourney() async throws {
        let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("timeline.json")
        let start = try XCTUnwrap(Calendar(identifier: .gregorian).date(from:
            DateComponents(year: 2024, month: 7, day: 12, hour: 23, minute: 58)))
        let first = fix(start, latitude: 37)
        let middle = fix(start.addingTimeInterval(120), latitude: 37.005)
        let end = fix(start.addingTimeInterval(240), latitude: 37.01)
        let later = fix(start.addingTimeInterval(4000), latitude: 38)
        let initial = WaytraceStore(storageURL: file)
        initial.locationRecorder.receive([end, first, middle, fix(start, latitude: 36, accuracy: 100),
                                          fix(start.addingTimeInterval(10), latitude: 36, accuracy: -1), later])
        let store = WaytraceStore(storageURL: file)
        XCTAssertEqual(store.locationRecorder.pendingCount, 4)
        let pending = try store.locationRecorder.pendingSamples()
        store.saveLiveGpsSession()
        // Simulate termination after the timeline commit and before the SQLite cleanup.
        try PendingLocationStore(url: file.appendingPathExtension("gps.sqlite")).append(pending)
        let restored = WaytraceStore(storageURL: file)
        XCTAssertEqual(restored.locationRecorder.pendingCount, 0)
        restored.locationRecorder.receive([first, end])
        XCTAssertEqual(restored.locationRecorder.pendingCount, 0)
        let segment = try XCTUnwrap(restored.days.first { $0.date == "2024-07-12" }?.journeys.last)
        XCTAssertEqual(segment.recordedLocations, Array(pending.prefix(3)))
        XCTAssertEqual(segment.coordinates.map(\.latitude), [37, 37.005, 37.01])
        XCTAssertEqual(segment.recordedLocations?.first?.horizontalAccuracy, 8)
        XCTAssertEqual(segment.startTime, "23:58")
        XCTAssertEqual(segment.endTime, "00:02")
        XCTAssertEqual(segment.durationMinutes, 4)
        XCTAssertEqual(segment.distanceKm, (middle.distance(from: first) + end.distance(from: middle)) / 1000, accuracy: 0.001)
        XCTAssertEqual(segment.mode, .unknown)
        XCTAssertEqual(segment.confidence, .unconfirmed)
        let isolated = try XCTUnwrap(restored.days.first { $0.date == "2024-07-13" }?.journeys.last)
        XCTAssertEqual(isolated.coordinates.count, 1)
        XCTAssertEqual(isolated.durationMinutes, 0)
        XCTAssertEqual(isolated.distanceKm, 0)
    }

    @MainActor
    func testFailedSaveCanRetryAndDeletingDataClearsPendingSamples() async throws {
        let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("timeline.json")
        try FileManager.default.createDirectory(at: file, withIntermediateDirectories: true)
        let store = WaytraceStore(storageURL: file)
        let start = Date()
        let first = fix(start, latitude: 37)
        store.locationRecorder.receive([first, fix(start.addingTimeInterval(60), latitude: 37.01)])
        let before = store.days
        store.saveLiveGpsSession()
        XCTAssertEqual(store.days, before)
        XCTAssertEqual(store.locationRecorder.pendingCount, 2)
        try FileManager.default.removeItem(at: file)
        store.saveLiveGpsSession()
        XCTAssertEqual(store.locationRecorder.pendingCount, 0)
        XCTAssertEqual(store.days.flatMap(\.journeys).count, before.flatMap(\.journeys).count + 1)
        let extra = fix(start.addingTimeInterval(120), latitude: 37.02)
        store.locationRecorder.receive([extra])
        store.clearAllData()
        let cleared = WaytraceStore(storageURL: file)
        XCTAssertTrue(cleared.days.isEmpty)
        XCTAssertEqual(cleared.locationRecorder.pendingCount, 0)
        cleared.updateSettings { $0.autoRecord = false }
        cleared.locationRecorder.receive([extra])
        XCTAssertEqual(cleared.locationRecorder.pendingCount, 0)
        XCTAssertEqual(cleared.locationRecorder.currentCoordinate?.latitude, 37.02)
    }
}
