import XCTest
@testable import Waytrace

final class TimelineFileTests: XCTestCase {
    private let visit = #"{"startTime":"2020-06-17T08:00:00+09:00","endTime":"2020-06-17T08:45:00+09:00","visit":{"topCandidate":{"placeLocation":"geo:37.5,127.0","semanticType":"TYPE_HOME"}}}"#

    @MainActor
    func testFileRequestImportsActualDayAndSurvivesRelaunch() throws {
        let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleDocumentTypes") as? [[String: Any]]
        XCTAssertTrue(types?.contains { ($0["LSItemContentTypes"] as? [String])?.contains("public.json") == true } == true)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("Timeline.json")
        let storage = directory.appendingPathComponent("storage.json")
        try Data("[\(visit)]".utf8).write(to: file)
        let store = WaytraceStore(storageURL: storage)
        store.openTimelineFile(file)
        XCTAssertTrue(store.showImporter)
        let request = try XCTUnwrap(store.timelineFile)
        let result = try GoogleTimelineParser.readFile(request.url)
        XCTAssertFalse(result.usedDemoFallback)
        XCTAssertEqual(result.visitedPlaces, 1)
        let day = try XCTUnwrap(result.parsedDays.first)
        XCTAssertEqual(day.stays.first?.coordinate, GeoPoint(127.0, 37.5))
        XCTAssertTrue(store.mergeImportedDays(result.parsedDays))
        store.navigateToDayOnTimeline(day.date)
        XCTAssertEqual(store.selectedDate, "2020-06-17")
        XCTAssertTrue(WaytraceStore(storageURL: storage).days.contains(day))
        store.openTimelineFile(file)
        XCTAssertNotEqual(request.id, store.timelineFile?.id)
    }

    func testSemanticActivityAndStandalonePath() throws {
        let input = #"""
        {"semanticSegments":[
          {"startTime":"2020-06-17T10:00:00Z","endTime":"2020-06-17T10:10:00Z",
           "activity":{"start":{"latLng":"37.50°, 127.00°"},"end":"geo:37.51,127.01","topCandidate":{"type":"IN_BUS"}}},
          {"startTime":"2020-06-18T09:00:00Z","endTime":"2020-06-18T09:10:00Z",
           "timelinePath":[{"point":"geo:37.5,127.0"},{"point":"geo:37.51,127.01"}]}]}
        """#
        let result = try GoogleTimelineParser.parse(data: Data(input.utf8), fileName: "Timeline.json")
        XCTAssertEqual(result.analyzedDays, 2)
        XCTAssertEqual(result.parsedDays.flatMap(\.journeys).map(\.mode), [.bus, .unknown])
    }

    func testOlderTakeoutAndRawGPS() throws {
        let old = #"{"timelineObjects":[{"placeVisit":{"location":{"latitudeE7":375000000,"longitudeE7":1270000000,"name":"서울"},"duration":{"startTimestamp":"2020-06-17T09:00:00Z","endTimestamp":"2020-06-17T10:00:00Z"}}}]}"#
        XCTAssertEqual(try GoogleTimelineParser.parse(data: Data(old.utf8), fileName: "June.json").visitedPlaces, 1)
        let raw = #"{"locations":[{"timestamp":"2020-06-17T09:00:00.000Z","latitudeE7":375000000,"longitudeE7":1270000000},{"timestamp":"2020-06-17T09:05:00Z","latitudeE7":375100000,"longitudeE7":1270100000}]}"#
        let result = try GoogleTimelineParser.parse(data: Data(raw.utf8), fileName: "Records.json")
        let segment = try XCTUnwrap(result.parsedDays.first?.journeys.first)
        XCTAssertEqual(segment.coordinates.count, 2)
        XCTAssertEqual(segment.durationMinutes, 5)
        XCTAssertEqual(segment.mode, .unknown)
    }

    func testBadFilesNeverBecomeDemoData() {
        for json in ["[", "{}", "[]", #"{"semanticSegments":[]}"#] {
            XCTAssertThrowsError(try GoogleTimelineParser.parse(data: Data(json.utf8), fileName: "Timeline.json"))
        }
        XCTAssertThrowsError(try GoogleTimelineParser.readFile(FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)))
    }
}
