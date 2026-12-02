import XCTest

final class TimelinePickerTests: XCTestCase {
    @MainActor
    func testSelectTimelineReportedAsPlainTextInFiles() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchEnvironment["WAYTRACE_PREVIEW_IMPORTER"] = "1"
        app.launchEnvironment["WAYTRACE_PICKER_TEST_DOCUMENT"] = #"[{"startTime":"2020-06-17T08:00:00Z","endTime":"2020-06-17T08:45:00Z","visit":{"topCandidate":{"placeLocation":"geo:37.5,127.0","semanticType":"TYPE_HOME"}}}]"#
        app.launch()

        let select = app.buttons["파일 앱에서 JSON 선택"]
        XCTAssertTrue(select.waitForExistence(timeout: 15))
        select.tap()

        let elements = app.descendants(matching: .any)
        let fixture = elements.matching(NSPredicate(format: "label BEGINSWITH %@", "Timeline-picker")).firstMatch
        if !fixture.waitForExistence(timeout: 2) {
            let device = elements.matching(NSPredicate(format: "label IN %@", ["On My iPhone", "나의 iPhone"])).firstMatch
            let folder = elements.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", "Waytrace", "Waytrace,")).firstMatch
            if !device.exists && !folder.exists {
                let browse = app.buttons.matching(NSPredicate(format: "label IN %@", ["Browse", "둘러보기"])).firstMatch
                if browse.waitForExistence(timeout: 5) { browse.tap() }
            }
            if device.waitForExistence(timeout: 3) { device.tap() }
            if folder.waitForExistence(timeout: 5) { folder.tap() }
        }
        XCTAssertTrue(fixture.waitForExistence(timeout: 8), dump(app, "fixture not found"))
        fixture.tap()
        // The Files picker opens a single file as soon as its row is tapped. If the label itself ignored
        // the tap, tap the center of the row again.
        if fixture.waitForNonExistence(timeout: 4) == false {
            fixture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }

        let preview = app.staticTexts["분석이 완료되었습니다"]
        let open = app.buttons.matching(NSPredicate(format: "label IN %@", ["Open", "열기"])).firstMatch
        // Some iOS versions return on tap, others enable an Open button first.
        if !preview.waitForExistence(timeout: 10), open.exists {
            XCTAssertTrue(open.isEnabled, dump(app, "Open button is disabled"))
            open.tap()
        }
        XCTAssertTrue(preview.waitForExistence(timeout: 15), dump(app, "no import preview"))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "2020.06.17")).firstMatch.exists)
    }

    private func dump(_ app: XCUIApplication, _ reason: String) -> String {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.lifetime = .keepAlways
        add(attachment)
        print("PICKER|=== \(reason), app state \(app.state.rawValue)")
        // Presented sheets and the Files picker are listed after the timeline content.
        app.debugDescription.split(separator: "\n")
            .filter { ($0.contains("label:") || $0.contains("identifier:")) && !$0.contains("VKPointFeature") && !$0.contains("지도 핀") }
            .suffix(45)
            .forEach { print("PICKER|\($0.drop { $0 == " " })") }
        return reason
    }
}
