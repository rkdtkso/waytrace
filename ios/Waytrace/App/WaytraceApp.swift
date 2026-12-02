import SwiftUI

@main
struct WaytraceApp: App {
    @State private var store = WaytraceStore()

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .environment(store)
                .onOpenURL { store.openTimelineFile($0) }
                #if DEBUG
                .task { await applyPreviewLaunchOptions() }
                #endif
        }
    }
}

#if DEBUG
extension WaytraceApp {
    /// Opens a specific screen from environment variables so CI can capture simulator screenshots.
    @MainActor
    private func applyPreviewLaunchOptions() async {
        let environment = ProcessInfo.processInfo.environment

        if let themeName = environment["WAYTRACE_PREVIEW_THEME"], let theme = ThemePreference(rawValue: themeName) {
            store.settings.theme = theme
        }
        if let date = environment["WAYTRACE_PREVIEW_DATE"] {
            store.selectDate(date)
        }
        if environment["WAYTRACE_PREVIEW_VIEW"] == "month" {
            store.timelineViewMode = .month
        }
        if let tabName = environment["WAYTRACE_PREVIEW_TAB"], let tab = AppTab(rawValue: tabName) {
            store.activeTab = tab
        }
        #if targetEnvironment(simulator)
        if let sample = environment["WAYTRACE_PICKER_TEST_DOCUMENT"] {
            let documents = URL.documentsDirectory
            try? sample.write(to: documents.appendingPathComponent("Timeline-picker.json.txt"), atomically: true, encoding: .utf8)
        }
        #endif
        if environment["WAYTRACE_PREVIEW_IMPORTER"] != nil {
            store.showImporter = true
        }
        if let segmentId = environment["WAYTRACE_PREVIEW_SELECT"] {
            store.selectedSegmentId = segmentId
        }
        if let segmentId = environment["WAYTRACE_PREVIEW_DETAIL"],
           let segment = store.days.flatMap(\.journeys).first(where: { $0.id == segmentId }) {
            try? await Task.sleep(for: .milliseconds(800))
            store.openDetail(for: segment)
        }
    }
}
#endif
