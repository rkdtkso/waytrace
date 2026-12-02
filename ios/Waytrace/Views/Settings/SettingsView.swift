import CoreLocation
import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    @State private var showClearConfirm: Bool = false
    @State private var gpxExportURL: URL? = nil
    @State private var jsonExportURL: URL? = nil

    /// Translucent row fill so the light behind the list shows through, like the frosted panels elsewhere.
    private var frostedRowBackground: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial)
            Rectangle().fill(WaytraceTheme.cardBackground(for: colorScheme).opacity(colorScheme == .dark ? 0.55 : 0.62))
        }
    }

    private var isLocationAccessBlocked: Bool {
        let status = store.locationRecorder.authorizationStatus
        return status == .denied || status == .restricted
    }

    private func requestLocationAccess() {
        if isLocationAccessBlocked, let settingsURL = URL(string: UIApplication.openSettingsURLString) {
            openURL(settingsURL)
        } else {
            store.locationRecorder.requestPermission(preferAlways: true)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                // Section 1: 위치 기록 (Real CoreLocation)
                Section {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("위치 권한 상태")
                            Text(store.locationRecorder.permissionSummary)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button(isLocationAccessBlocked ? "설정 열기" : "권한 설정") {
                            requestLocationAccess()
                        }
                        .font(.subheadline.weight(.semibold))
                    }

                    Toggle("자동 위치 기록", isOn: Binding(
                        get: { store.settings.autoRecord },
                        set: { val in store.updateSettings { $0.autoRecord = val } }
                    ))

                    Toggle("백그라운드 GPS", isOn: Binding(
                        get: { store.settings.backgroundGps },
                        set: { val in store.updateSettings { $0.backgroundGps = val } }
                    ))

                    Picker("위치 기록 정확도", selection: Binding(
                        get: { store.settings.gpsAccuracy },
                        set: { val in store.updateSettings { $0.gpsAccuracy = val } }
                    )) {
                        ForEach(GpsAccuracy.allCases) { acc in
                            Text(acc.label).tag(acc)
                        }
                    }

                    Toggle("배터리 절약 모드", isOn: Binding(
                        get: { store.settings.batterySaver },
                        set: { val in store.updateSettings { $0.batterySaver = val } }
                    ))

                    Button {
                        store.locationRecorder.requestSinglePing(record: true)
                        store.showToast("현재 GPS 위치 기록을 요청했습니다.")
                    } label: {
                        HStack {
                            Label("마지막 기록 시각", systemImage: "dot.radiowaves.left.and.right")
                            Spacer()
                            Text(store.locationRecorder.lastRecordedAt?.formatted(date: .abbreviated, time: .standard) ?? "대기 중")
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }

                    if let error = store.locationRecorder.statusError {
                        Text(error).foregroundStyle(.secondary)
                    }

                    if store.locationRecorder.pendingCount > 0 {
                        Button {
                            store.saveLiveGpsSession()
                        } label: {
                            HStack {
                                Label("수집된 GPS 궤적 저장", systemImage: "square.and.arrow.down")
                                Spacer()
                                Text("\(store.locationRecorder.pendingCount)포인트")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                } header: {
                    Text("위치 기록")
                } footer: {
                    Text("무료 Apple ID 사이드로딩 환경에서도 백그라운드 GPS 기록 및 로컬 저장이 동작합니다.")
                }
                .listRowBackground(frostedRowBackground)

                // Section 2: 데이터
                Section("데이터") {
                    NavigationLink {
                        APISettingsView()
                    } label: {
                        HStack {
                            Label("API 키 관리 (TAGO · OpenSky)", systemImage: "key.fill")
                            Spacer()
                            Text(
                                (store.hasDataGoKrKey || store.hasOpenSkyCredentials)
                                    ? "설정됨"
                                    : "미설정"
                            )
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        }
                    }

                    Button {
                        store.showImporter = true
                    } label: {
                        HStack {
                            Label("Google Timeline 가져오기", systemImage: "doc.text.magnifyingglass")
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                        }
                    }

                    HStack {
                        Label("저장 방식", systemImage: "internaldrive")
                        Spacer()
                        Text("기기 내 로컬 보관")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }

                    Toggle("자동 로컬 백업", isOn: Binding(
                        get: { store.settings.backupEnabled },
                        set: { val in store.updateSettings { $0.backupEnabled = val } }
                    ))

                    if let gpxURL = gpxExportURL {
                        ShareLink(item: gpxURL) {
                            HStack {
                                Label("GPX 내보내기", systemImage: "square.and.arrow.up")
                                Spacer()
                                Text(store.currentDay?.date ?? "")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    if let jsonURL = jsonExportURL {
                        ShareLink(item: jsonURL) {
                            HStack {
                                Label("JSON 내보내기", systemImage: "square.and.arrow.up")
                                Spacer()
                                Text("\(store.days.count)일분")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    if store.days.isEmpty {
                        Button {
                            store.restoreDemoData()
                        } label: {
                            Label("시연용 이동 기록 복원", systemImage: "arrow.counterclockwise")
                        }
                    } else {
                        Button(role: .destructive) {
                            showClearConfirm = true
                        } label: {
                            Label("전체 기록 삭제", systemImage: "trash")
                        }
                    }
                }
                .listRowBackground(frostedRowBackground)

                // Section 3: 개인화
                Section("개인화") {
                    Picker("화면 테마", selection: Binding(
                        get: { store.settings.theme },
                        set: { val in store.updateSettings { $0.theme = val } }
                    )) {
                        ForEach(ThemePreference.allCases) { t in
                            Text(t.label).tag(t)
                        }
                    }

                    Picker("지도 스타일", selection: Binding(
                        get: { store.settings.mapStyle },
                        set: { val in store.updateSettings { $0.mapStyle = val } }
                    )) {
                        ForEach(MapStylePreference.allCases) { s in
                            Text(s.label).tag(s)
                        }
                    }

                    Picker("거리 단위", selection: Binding(
                        get: { store.settings.distanceUnit },
                        set: { val in store.updateSettings { $0.distanceUnit = val } }
                    )) {
                        ForEach(DistanceUnit.allCases) { u in
                            Text(u.rawValue).tag(u)
                        }
                    }

                    Picker("기본 타임라인 보기", selection: Binding(
                        get: { store.settings.defaultTimelineView },
                        set: { val in
                            store.updateSettings { $0.defaultTimelineView = val }
                            store.timelineViewMode = val
                        }
                    )) {
                        ForEach(TimelineViewMode.allCases) { v in
                            Text(v.label).tag(v)
                        }
                    }
                }
                .listRowBackground(frostedRowBackground)

                Section {
                    HStack {
                        Spacer()
                        Text("Waytrace iOS · Apple MapKit & CoreLocation")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(GlowBackground())
            .navigationTitle("설정")
            .task(id: "\(store.days.count)-\(store.selectedDate)") {
                let targetDay = store.currentDay ?? store.days.first
                gpxExportURL = targetDay.flatMap { GeoUtils.exportDayAsGPXFile($0) }
                jsonExportURL = store.days.isEmpty ? nil : GeoUtils.exportAllAsJSONFile(store.days)
            }
            .confirmationDialog("전체 기록을 삭제할까요?", isPresented: $showClearConfirm, titleVisibility: .visible) {
                Button("전체 기록 삭제", role: .destructive) {
                    store.clearAllData()
                }
                Button("취소", role: .cancel) {}
            } message: {
                Text("설정에서 시연용 데이터를 언제든 다시 복원할 수 있습니다.")
            }
        }
    }
}
