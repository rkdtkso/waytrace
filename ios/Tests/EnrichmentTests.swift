import XCTest
@testable import Waytrace

final class EnrichmentTests: XCTestCase {
    func testFlightRequiresExactUniqueCallsignAndRecordedDate() async throws {
        var journey = try XCTUnwrap(MockData.initialDays.flatMap(\.journeys).first { $0.flight != nil })
        XCTAssertEqual(OpenSkyFlightService.callsign(for: try XCTUnwrap(journey.flight)), "ZZZ1")
        journey.flight?.airlineCode = "7C"
        journey.flight?.flightNumber = "7C12"
        let callsign = try XCTUnwrap(OpenSkyFlightService.callsign(for: XCTUnwrap(journey.flight)))
        XCTAssertEqual(callsign, "JJA12")
        let rows = [["abcd01", "JJA123"], ["abcd02", "JJA12 "]]
        XCTAssertEqual(OpenSkyFlightService.matchedAddress(in: rows, callsign: callsign), "abcd02")
        XCTAssertNil(OpenSkyFlightService.matchedAddress(in: rows + [["abcd03", "JJA12"]], callsign: callsign))
        let result = await OpenSkyFlightService.enrichFlightSegment(journey, date: "2001-01-01", clientId: "", clientSecret: "")
        XCTAssertNil(result.updated)
        XCTAssertTrue(result.message.contains("시간대 밖"))
    }

    func testTrainNeedsBothStationsTimesAndDate() {
        let departure = ["stn_nm": "부산", "run_ymd": "20260102", "trn_dptre_dt": "2026-01-02 18:30:00", "trn_no": "103"]
        let arrival = ["stn_nm": "서울", "run_ymd": "20260102", "trn_arvl_dt": "20260102211700", "trn_no": "103"]
        func matches(_ row: [String: String]) -> Set<String> {
            TagoTransitService.matchedTrainNumbers(departures: [departure], arrivals: [row], day: "20260102", endDay: "20260102",
                                                  from: "부산", to: "서울", startTime: "18:30", endTime: "21:17")
        }
        XCTAssertEqual(matches(arrival), ["103"])
        for (key, value) in [("stn_nm", "대전"), ("trn_no", "104"), ("run_ymd", "20260103"), ("trn_arvl_dt", "20260102211800")] {
            var row = arrival
            row[key] = value
            XCTAssertTrue(matches(row).isEmpty)
        }
    }

    func testRouteLookupPreservesRecordedPlate() async throws {
        var journey = try XCTUnwrap(MockData.initialDays.flatMap(\.journeys).first { $0.bus != nil })
        let from = GeoPoint(129.0, 35.0)
        let to = GeoPoint(129.1, 35.1)
        journey.coordinates = [from, to]
        XCTAssertEqual(journey.bus?.routeNumber, "999999")
        let stops: [[String: Any]] = [
            ["nodeid": "a", "nodenm": "A", "nodeord": 1, "citycode": 26, "gpslati": from.latitude, "gpslong": from.longitude],
            ["nodeid": "b", "nodenm": "B", "nodeord": 2, "citycode": 26, "gpslati": to.latitude, "gpslong": to.longitude]
        ]
        for plate: String? in [nil, "기존 번호판"] {
            journey.bus?.vehiclePlate = plate
            let result = await TagoTransitService.enrichBusSegment(journey, serviceKey: "fixture") { url in
                let items: [[String: Any]]
                switch url.lastPathComponent {
                case "getCrdntPrxmtSttnList", "getRouteAcctoThrghSttnList": items = stops
                case "getSttnThrghRouteList": items = [["routeid": "r", "routeno": 999999]]
                default: XCTFail("Unexpected endpoint \(url.lastPathComponent)"); throw URLError(.unsupportedURL)
                }
                return ["response": ["header": ["resultCode": "00"], "body": ["items": ["item": items]]]]
            }
            let updated = try XCTUnwrap(result.updated?.bus)
            XCTAssertEqual(updated.stops.map(\.name), ["A", "B"])
            XCTAssertEqual(updated.vehiclePlate, plate)
        }
    }

    @MainActor
    func testStaleImportAfterReplacementDeletionOrEdit() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let store = WaytraceStore(storageURL: file)
        let day = MockData.importedGoogleDay
        let original = try XCTUnwrap(day.journeys.first)
        var updated = original
        updated.note = "조회 결과"
        store.mergeImportedDays([day])
        let first = store.revision(for: day.date)
        store.mergeImportedDays([day])
        let second = store.revision(for: day.date)
        XCTAssertFalse(store.applyEnrichment(.journey(updated), replacing: .journey(original), date: day.date, revision: first))
        var edited = original
        edited.note = "사용자 수정"
        store.updateJourney(date: day.date, updated: edited)
        XCTAssertFalse(store.applyEnrichment(.journey(updated), replacing: .journey(original), date: day.date, revision: second))
        XCTAssertTrue(store.applyEnrichment(.journey(updated), replacing: .journey(edited), date: day.date, revision: second))
        store.clearAllData()
        XCTAssertFalse(store.applyEnrichment(.journey(updated), replacing: .journey(original), date: day.date, revision: second))
        XCTAssertTrue(store.days.isEmpty)
    }
}
