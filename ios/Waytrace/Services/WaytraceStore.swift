import Foundation
import Observation
import SwiftUI

struct TimelineFileRequest: Identifiable {
    let id = UUID()
    let url: URL
}

private struct PersistedWaytracePayload: Codable {
    var days: [DayTimeline]
    var settings: AppSettings
    var hasImportedGoogleTimeline: Bool
    var savedFixThrough: Date?
}

@MainActor
@Observable
final class WaytraceStore {
    var days: [DayTimeline] = MockData.initialDays
    var selectedDate: String = MockData.initialDays[0].date
    var timelineViewMode: TimelineViewMode = .day
    var selectedSegmentId: String? = nil
    var activeTab: AppTab = .timeline
    var activeDetailSegment: JourneySegment? = nil
    var timelineFile: TimelineFileRequest?
    var showImporter: Bool = false
    var hasImportedGoogleTimeline: Bool = false
    var settings: AppSettings = AppSettings()
    var toastMessage: String? = nil
    private var apiKeyRevision = 0
    var exploreSearchRequested: Bool = false

    let locationRecorder: LocationRecorder
    private var savedFixThrough: Date?
    private var toastTask: Task<Void, Never>?

    var hasDataGoKrKey: Bool {
        _ = apiKeyRevision
        return KeychainHelper.hasDataGoKrKey
    }

    var hasOpenSkyCredentials: Bool {
        _ = apiKeyRevision
        return KeychainHelper.hasOpenSkyCredentials
    }

    func notifyAPIKeysUpdated() {
        apiKeyRevision += 1
    }

    private var dataRevision = UUID()
    private var dayRevisions: [String: UUID] = [:]

    private let storageURL: URL

    private static var defaultStorageURL: URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return docs.appendingPathComponent("waytrace_data_v1.json")
    }

    init(storageURL: URL? = nil) {
        self.storageURL = storageURL ?? Self.defaultStorageURL
        let draftURL = storageURL?.appendingPathExtension("gps.sqlite")
            ?? URL.applicationSupportDirectory.appendingPathComponent("pending-gps.sqlite")
        locationRecorder = LocationRecorder(draftURL: draftURL)
        loadFromDisk()
        locationRecorder.restorePending(savedThrough: savedFixThrough)
        timelineViewMode = settings.defaultTimelineView
        locationRecorder.applySettings(settings)
    }

    var currentDay: DayTimeline? {
        days.first(where: { $0.date == selectedDate }) ?? days.first
    }

    var preferredColorScheme: ColorScheme? {
        switch settings.theme {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    func showToast(_ message: String) {
        toastTask?.cancel()
        toastMessage = message
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.6))
            if !Task.isCancelled {
                self.toastMessage = nil
            }
        }
    }

    func selectDate(_ date: String) {
        selectedDate = date
        selectedSegmentId = nil
    }

    func stepDate(_ direction: Int) {
        guard !days.isEmpty else { return }
        let sorted = days.sorted { $0.date < $1.date }
        guard let idx = sorted.firstIndex(where: { $0.date == selectedDate }) else {
            selectDate(sorted[0].date)
            return
        }
        let nextIdx = (idx + direction + sorted.count) % sorted.count
        selectDate(sorted[nextIdx].date)
    }

    func navigateToDayOnTimeline(_ date: String) {
        selectedDate = date
        timelineViewMode = .day
        selectedSegmentId = nil
        activeDetailSegment = nil
        activeTab = .timeline
    }

    func openExploreSearch() {
        exploreSearchRequested = true
        activeTab = .explore
    }

    func openDetail(for segment: JourneySegment) {
        guard segment.mode == .bus || segment.mode == .train || segment.mode == .flight else {
            selectedSegmentId = segment.id
            return
        }
        selectedSegmentId = segment.id
        activeDetailSegment = segment
    }

    func openTimelineFile(_ url: URL) {
        guard url.isFileURL else { return }
        timelineFile = TimelineFileRequest(url: url)
        if activeDetailSegment != nil {
            closeDetail()
        } else {
            showImporter = true
        }
    }

    func closeDetail() {
        activeDetailSegment = nil
    }

    func updateJourney(date: String, updated: JourneySegment) {
        for i in days.indices where days[i].date == date {
            for j in days[i].items.indices {
                if case .journey(let existing) = days[i].items[j], existing.id == updated.id {
                    days[i].items[j] = .journey(updated)
                }
            }
            days[i] = GeoUtils.recalculateDaySummary(days[i])
        }
        if activeDetailSegment?.id == updated.id {
            activeDetailSegment = updated
        }
        saveToDisk()
    }

    func ownerDate(for segmentId: String) -> String {
        if let selected = days.first(where: { $0.date == selectedDate }), selected.journeys.contains(where: { $0.id == segmentId }) { return selectedDate }
        for day in days {
            if day.journeys.contains(where: { $0.id == segmentId }) {
                return day.date
            }
        }
        return selectedDate
    }

    @discardableResult
    func mergeImportedDays(_ importedDays: [DayTimeline], enrich: Bool = false) -> Bool {
        guard !importedDays.isEmpty else { return false }
        var byDate = Dictionary(days.map { ($0.date, $0) }, uniquingKeysWith: { _, latest in latest })
        for day in importedDays { byDate[day.date] = day }
        let merged = byDate.values.sorted { $0.date < $1.date }
        do {
            try writeDays(merged, hasImported: true, savedThrough: savedFixThrough)
        } catch {
            return false
        }
        let revision = UUID()
        for day in importedDays { dayRevisions[day.date] = revision }
        days = merged
        hasImportedGoogleTimeline = true
        if enrich {
            Task {
                for day in importedDays.prefix(5) {
                    await enrichImportedDay(day, revision: revision)
                }
            }
        }
        if let first = importedDays.first {
            showToast("\(GeoUtils.formatDateKorean(first.date)) 기록이 타임라인에 병합되었습니다.")
        }
        return true
    }

    func saveLiveGpsSession() {
        do {
            let samples = try locationRecorder.pendingSamples()
            guard samples.count >= 2, let last = samples.last else {
                showToast("GPS 위치가 두 개 이상 모이면 저장할 수 있습니다.")
                return
            }
            var updated = days
            var sessionStart = samples.startIndex
            for index in samples.indices.dropFirst() where samples[index].timestamp.timeIntervalSince(samples[index - 1].timestamp) > GeoUtils.recordingGap {
                _ = addRecording(samples[sessionStart..<index], to: &updated)
                sessionStart = index
            }
            let date = addRecording(samples[sessionStart...], to: &updated)
            updated.sort { $0.date < $1.date }
            // Commit the cutoff with the journey so a relaunch between the two writes cannot save it twice.
            try writeDays(updated, hasImported: hasImportedGoogleTimeline, savedThrough: last.timestamp)
            days = updated
            savedFixThrough = last.timestamp
            locationRecorder.restorePending(savedThrough: last.timestamp)
            navigateToDayOnTimeline(date)
            showToast("GPS 경로를 타임라인에 저장했습니다.")
        } catch {
            showToast("GPS 경로를 저장하지 못했습니다. " + error.localizedDescription)
        }
    }

    private func addRecording(_ samples: ArraySlice<RecordedLocation>, to updated: inout [DayTimeline]) -> String {
        let first = samples[samples.startIndex]
        let last = samples[samples.index(before: samples.endIndex)]
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let date = formatter.string(from: first.timestamp)
        formatter.dateFormat = "HH:mm"
        let coordinates = samples.map(\.coordinate)
        let segment = JourneySegment(
            id: "live-" + UUID().uuidString, mode: .unknown,
            startTime: formatter.string(from: first.timestamp), endTime: formatter.string(from: last.timestamp),
            durationMinutes: Int((last.timestamp.timeIntervalSince(first.timestamp) / 60).rounded()),
            distanceKm: GeoUtils.distanceMeters(coordinates) / 1000,
            originName: "GPS 기록 시작", destinationName: "GPS 기록 종료",
            coordinates: coordinates, confidence: .unconfirmed, recordedLocations: Array(samples)
        )
        if let index = updated.firstIndex(where: { $0.date == date }) {
            let position = updated[index].items.firstIndex { item in
                switch item {
                case .stay(let stay): return stay.arrivalTime > segment.startTime
                case .journey(let journey): return journey.startTime > segment.startTime
                }
            } ?? updated[index].items.endIndex
            updated[index].items.insert(.journey(segment), at: position)
            updated[index] = GeoUtils.recalculateDaySummary(updated[index])
        } else {
            formatter.locale = Locale(identifier: "ko_KR")
            formatter.dateFormat = "E"
            let day = DayTimeline(date: date, weekdayLabel: formatter.string(from: first.timestamp),
                                  title: "GPS 이동 기록", summaryRoute: "GPS 위치 기록",
                                  cities: [], countries: [], totalDistanceKm: 0, totalDurationMinutes: 0,
                                  items: [.journey(segment)])
            updated.append(GeoUtils.recalculateDaySummary(day))
        }
        return date
    }

    func updateSettings(_ mutate: (inout AppSettings) -> Void) {
        mutate(&settings)
        locationRecorder.applySettings(settings)
        saveToDisk()
    }

    func clearAllData() {
        do {
            try locationRecorder.clearPending()
            try writeDays([], hasImported: false, savedThrough: nil)
        } catch {
            showToast("이동 기록을 삭제하지 못했습니다. " + error.localizedDescription)
            return
        }
        savedFixThrough = nil
        dataRevision = UUID()
        dayRevisions.removeAll()
        days = []
        selectedSegmentId = nil
        activeDetailSegment = nil
        hasImportedGoogleTimeline = false
        showToast("모든 이동 기록이 삭제되었습니다.")
    }

    func restoreDemoData() {
        dataRevision = UUID()
        dayRevisions.removeAll()
        days = MockData.initialDays
        selectedDate = MockData.initialDays[0].date
        selectedSegmentId = nil
        activeDetailSegment = nil
        hasImportedGoogleTimeline = false
        saveToDisk()
        showToast("시연용 이동 기록이 복원되었습니다.")
    }

    func enrichJourney(_ segment: JourneySegment) async -> String {
        guard let day = days.first(where: { $0.date == selectedDate && $0.items.contains(.journey(segment)) })
                ?? days.first(where: { $0.items.contains(.journey(segment)) }) else {
            return "원래 이동 기록을 찾을 수 없습니다."
        }
        let revision = self.revision(for: day.date)
        let result: (updated: JourneySegment?, message: String)
        switch segment.mode {
        case .flight:
            let id = KeychainHelper.load(.openSkyClientId)
            let secret = KeychainHelper.load(.openSkyClientSecret)
            guard !id.isEmpty, !secret.isEmpty else { return "설정에서 OpenSky 키를 등록해 주세요." }
            result = await OpenSkyFlightService.enrichFlightSegment(segment, date: day.date, clientId: id, clientSecret: secret)
        case .bus, .train:
            let key = KeychainHelper.load(.dataGoKrKey)
            guard !key.isEmpty else { return "설정에서 공공데이터포털 키를 등록해 주세요." }
            if segment.mode == .bus {
                result = await TagoTransitService.enrichBusSegment(segment, serviceKey: key)
            } else {
                result = await TagoTransitService.enrichTrainSegment(segment, date: day.date, serviceKey: key)
            }
        default:
            return "지원하지 않는 교통수단입니다."
        }
        if let updated = result.updated {
            guard applyEnrichment(.journey(updated), replacing: .journey(segment), date: day.date, revision: revision) else {
                return "조회 중 기록이 변경되어 결과를 건너뛰었습니다."
            }
            saveToDisk()
        }
        return result.message
    }

    func revision(for date: String) -> UUID { dayRevisions[date] ?? dataRevision }

    @discardableResult
    func applyEnrichment(_ item: TimelineItem, replacing original: TimelineItem, date: String, revision: UUID) -> Bool {
        guard self.revision(for: date) == revision,
              let index = days.firstIndex(where: { $0.date == date }),
              let position = days[index].items.firstIndex(of: original) else { return false }
        days[index].items[position] = item
        if case .journey(let old) = original, activeDetailSegment == old, case .journey(let new) = item {
            activeDetailSegment = new
        }
        return true
    }

    private func enrichImportedDay(_ snapshot: DayTimeline, revision: UUID) async {
        let key = KeychainHelper.load(.dataGoKrKey)
        var geocoded = 0
        for original in snapshot.items {
            guard dayRevisions[snapshot.date] == revision else { return }
            switch original {
            case .stay(var stay) where geocoded < 6:
                geocoded += 1
                guard let geo = await GeocodingService.reverseGeocodePlaceName(for: stay.coordinate) else { continue }
                if stay.placeName == "방문 장소" || stay.placeName.hasPrefix("TYPE_") { stay.placeName = geo.placeName }
                stay.city = geo.city
                stay.country = geo.country
                applyEnrichment(.stay(stay), replacing: original, date: snapshot.date, revision: revision)
            case .journey(let segment) where segment.mode == .bus && !key.isEmpty && !segment.userCorrected:
                let result = await TagoTransitService.enrichBusSegment(segment, serviceKey: key)
                if let updated = result.updated {
                    applyEnrichment(.journey(updated), replacing: original, date: snapshot.date, revision: revision)
                }
            default: continue
            }
        }
        guard dayRevisions[snapshot.date] == revision, let index = days.firstIndex(where: { $0.date == snapshot.date }) else { return }
        let stays = days[index].stays
        if !stays.isEmpty {
            days[index].cities = Set(stays.map(\.city)).sorted()
            days[index].countries = Set(stays.map(\.country)).sorted()
        }
        saveToDisk()
    }

    private func saveToDisk() {
        try? writeDays(days, hasImported: hasImportedGoogleTimeline, savedThrough: savedFixThrough)
    }

    private func writeDays(_ days: [DayTimeline], hasImported: Bool, savedThrough: Date?) throws {
        let payload = PersistedWaytracePayload(days: days, settings: settings, hasImportedGoogleTimeline: hasImported, savedFixThrough: savedThrough)
        try JSONEncoder().encode(payload).write(to: storageURL, options: .atomic)
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: storageURL),
              let payload = try? JSONDecoder().decode(PersistedWaytracePayload.self, from: data) else {
            return
        }
        days = payload.days
        savedFixThrough = payload.savedFixThrough
        settings = payload.settings
        hasImportedGoogleTimeline = payload.hasImportedGoogleTimeline
        if let first = days.first, !days.contains(where: { $0.date == selectedDate }) {
            selectedDate = first.date
        }
    }
}
