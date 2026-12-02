import CoreLocation
import SwiftUI
import UIKit

struct TimelineScreen: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    @State private var sheetDetent: SheetDetent = .medium
    @State private var showCalendar: Bool = false
    @State private var highlightedCoordinate: GeoPoint? = nil

    @State private var fitAllTrigger: Int = 0
    @State private var focusTriggerCount: Int = 0
    @State private var focusTrigger: (id: Int, coordinate: GeoPoint)? = nil

    // Day playback state
    @State private var playbackActive: Bool = false
    @State private var playbackPlaying: Bool = false
    @State private var playbackProgress: Double = 0.0

    @State private var safeAreaInsets = EdgeInsets()

    private var mapSegments: [JourneySegment] {
        if store.timelineViewMode == .month {
            return store.days.flatMap(\.journeys)
        }
        return store.currentDay?.journeys ?? []
    }

    private var mapStays: [StayRecord] {
        if store.timelineViewMode == .month { return [] }
        return store.currentDay?.stays ?? []
    }

    private var viewModeBinding: Binding<TimelineViewMode> {
        Binding(
            get: { store.timelineViewMode },
            set: { store.timelineViewMode = $0 }
        )
    }

    private var playbackState: (marker: PlaybackMapMarker?, label: String, time: String) {
        guard playbackActive, let day = store.currentDay else {
            return (nil, "", "")
        }
        let journeys = day.journeys
        guard !journeys.isEmpty else { return (nil, "", "") }

        let totalDuration = journeys.reduce(0) { $0 + max(1, $1.durationMinutes) }
        let targetMinute = playbackProgress * Double(totalDuration)
        var elapsed = 0

        for journey in journeys {
            let duration = max(1, journey.durationMinutes)
            if elapsed + duration >= Int(targetMinute.rounded()) || journey.id == journeys.last?.id {
                let localProgress = max(0.0, min(1.0, (targetMinute - Double(elapsed)) / Double(duration)))
                let position = GeoUtils.interpolatePolyline(points: journey.coordinates, progress: localProgress)
                let title: String
                if let flight = journey.flight {
                    title = "\(flight.airlineName) \(flight.flightNumber)"
                } else if let train = journey.train {
                    title = "\(train.trainType.rawValue) \(train.trainNumber)"
                } else if let bus = journey.bus {
                    title = "\(bus.routeNumber)번 버스"
                } else {
                    title = "\(journey.mode.label) 이동"
                }
                return (
                    PlaybackMapMarker(coordinate: position.coordinate, bearing: position.bearing, isFlight: journey.mode == .flight),
                    title,
                    localProgress < 0.5 ? journey.startTime : journey.endTime
                )
            }
            elapsed += duration
        }
        return (nil, "", "")
    }

    private var recordingState: (title: String, color: Color) {
        switch store.locationRecorder.authorizationStatus {
        case .notDetermined, .denied, .restricted:
            return ("위치 권한 필요", WaytraceTheme.amber)
        default:
            return store.settings.autoRecord
                ? ("GPS 기록 중", WaytraceTheme.emerald)
                : ("기록 일시정지", Color.secondary)
        }
    }

    var body: some View {
        ZStack {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { safeAreaInsets = proxy.safeAreaInsets }
                    .onChange(of: proxy.safeAreaInsets) { _, newInsets in
                        safeAreaInsets = newInsets
                    }
            }
            fullScreenContent
        }
        .sheet(isPresented: $showCalendar) {
            TimelineCalendarSheet(
                days: store.days,
                selectedDate: store.selectedDate
            ) { date in
                store.selectDate(date)
                store.timelineViewMode = .day
            }
        }
        .onChange(of: store.selectedDate) { _, _ in
            playbackActive = false
            playbackPlaying = false
            playbackProgress = 0
            highlightedCoordinate = nil
        }
        #if DEBUG
        .onAppear { applyPreviewLaunchOptions() }
        #endif
        .task(id: playbackPlaying) {
            guard playbackPlaying else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(33))
                advancePlayback()
            }
        }
    }

    private var fullScreenContent: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                WaytraceMapView(
                    segments: mapSegments,
                    stays: mapStays,
                    selectedSegmentId: store.selectedSegmentId,
                    highlightedCoordinate: highlightedCoordinate,
                    playbackMarker: playbackState.marker,
                    mapStylePreference: store.settings.mapStyle,
                    bottomOffsetFactor: sheetDetent.ratio,
                    topOffsetFactor: 0.16,
                    thinOverviewMode: store.timelineViewMode == .month,
                    showUserLocation: true,
                    fitAllTrigger: fitAllTrigger,
                    focusCoordinateTrigger: focusTrigger,
                    onSelectSegment: { segmentId in
                        store.selectedSegmentId = (store.selectedSegmentId == segmentId ? nil : segmentId)
                        highlightedCoordinate = nil
                    }
                )

                floatingTopControls(topInset: safeAreaInsets.top)

                if playbackActive && sheetDetent != .expanded {
                    playbackHUD
                        .padding(.horizontal, 16)
                        .padding(.bottom, geo.size.height * sheetDetent.ratio + 14)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }

                TimelineBottomSheet(
                    containerHeight: geo.size.height,
                    bottomInset: safeAreaInsets.bottom,
                    detent: $sheetDetent,
                    viewMode: viewModeBinding,
                    day: store.currentDay,
                    allDays: store.days,
                    selectedSegmentId: store.selectedSegmentId,
                    distanceUnit: store.settings.distanceUnit,
                    onSelectSegment: { segmentId in
                        store.selectedSegmentId = segmentId
                        highlightedCoordinate = nil
                    },
                    onOpenDetail: { segment in
                        store.openDetail(for: segment)
                    },
                    onSelectDayFromMonth: { date in
                        store.selectDate(date)
                        store.timelineViewMode = .day
                    },
                    onFocusCoordinate: { coordinate in
                        focus(on: coordinate)
                    },
                    onOpenImporter: {
                        store.showImporter = true
                    },
                    onOpenCalendar: {
                        showCalendar = true
                    },
                    onStepDay: { direction in
                        store.stepDate(direction)
                    },
                    onOpenSearch: {
                        store.openExploreSearch()
                    }
                )
            }
        }
        .ignoresSafeArea()
    }

    // MARK: Floating controls

    private func floatingTopControls(topInset: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                recordingChip
                Spacer(minLength: 12)
                if sheetDetent != .expanded {
                    mapControls
                        .transition(.opacity.combined(with: .move(edge: .trailing)))
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, topInset + 8)
        .animation(.easeOut(duration: 0.2), value: sheetDetent)
    }

    private var recordingChip: some View {
        let state = recordingState

        return Button {
            handleRecordingChipTap()
        } label: {
            HStack(spacing: 7) {
                Circle()
                    .fill(state.color)
                    .frame(width: 8, height: 8)
                Text(state.title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.primary)
            }
            .padding(.horizontal, 14)
            .frame(height: 40)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glassSurface(in: Capsule(), interactive: true)
        .accessibilityLabel("위치 기록 상태 \(state.title)")
    }

    private var mapControls: some View {
        GlassGroup(spacing: 10) {
            VStack(spacing: 10) {
                GlassCircleButton(systemImage: "map", accessibilityLabel: "지도 스타일 변경", size: 42) {
                    cycleMapStyle()
                }
                GlassCircleButton(systemImage: "location.fill", accessibilityLabel: "현재 위치로 이동", size: 42) {
                    focusOnCurrentLocation()
                }
                GlassCircleButton(systemImage: "arrow.up.left.and.arrow.down.right", accessibilityLabel: "전체 경로 보기", size: 42) {
                    store.selectedSegmentId = nil
                    highlightedCoordinate = nil
                    fitAllTrigger += 1
                }
                GlassCircleButton(
                    systemImage: (playbackActive && playbackPlaying) ? "pause.fill" : "play.fill",
                    accessibilityLabel: playbackActive ? "경로 재생 일시정지" : "하루 경로 재생",
                    isActive: playbackActive,
                    size: 42
                ) {
                    togglePlayback()
                }
            }
        }
    }

    private var playbackHUD: some View {
        VStack(spacing: 8) {
            HStack(spacing: 12) {
                Button {
                    if playbackProgress >= 0.999 && !playbackPlaying {
                        playbackProgress = 0
                    }
                    playbackPlaying.toggle()
                } label: {
                    Image(systemName: playbackPlaying ? "pause.fill" : "play.fill")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(WaytraceTheme.accent(for: colorScheme), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(playbackPlaying ? "일시정지" : "재생")

                VStack(alignment: .leading, spacing: 1) {
                    Text(playbackState.label.isEmpty ? "경로 재생" : playbackState.label)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    Text("\(playbackState.time) · \(Int((playbackProgress * 100).rounded()))%")
                        .font(.figure(.caption, weight: .medium))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Button {
                    playbackActive = false
                    playbackPlaying = false
                } label: {
                    Image(systemName: "xmark")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 32, height: 32)
                        .background(Color.primary.opacity(0.08), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("재생 닫기")
            }

            Slider(value: $playbackProgress, in: 0...1) { editing in
                if editing { playbackPlaying = false }
            }
            .tint(WaytraceTheme.accent(for: colorScheme))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassSurface(in: RoundedRectangle(cornerRadius: 26, style: .continuous), fallback: .regularMaterial)
    }

    // MARK: Actions

    private func handleRecordingChipTap() {
        switch store.locationRecorder.authorizationStatus {
        case .notDetermined:
            store.locationRecorder.requestPermission(preferAlways: true)
        case .denied, .restricted:
            if let settingsURL = URL(string: UIApplication.openSettingsURLString) {
                openURL(settingsURL)
            }
        default:
            store.updateSettings { $0.autoRecord.toggle() }
        }
    }

    private func cycleMapStyle() {
        let styles = MapStylePreference.allCases
        let currentIndex = styles.firstIndex(of: store.settings.mapStyle) ?? 0
        let nextStyle = styles[(currentIndex + 1) % styles.count]
        store.updateSettings { $0.mapStyle = nextStyle }
        store.showToast("지도 스타일 · \(nextStyle.label)")
    }

    private func focusOnCurrentLocation() {
        let recorder = store.locationRecorder
        recorder.requestSinglePing()

        if let coordinate = recorder.currentCoordinate {
            store.selectedSegmentId = nil
            focus(on: coordinate)
            store.showToast("현재 위치로 이동했습니다.")
        } else if let lastStay = store.currentDay?.stays.last {
            store.selectedSegmentId = nil
            focus(on: lastStay.coordinate)
            store.showToast("마지막 기록 위치 · \(lastStay.placeName)")
        } else {
            store.showToast("현재 위치를 확인하는 중입니다.")
        }
    }

    private func focus(on coordinate: GeoPoint) {
        highlightedCoordinate = coordinate
        focusTriggerCount += 1
        focusTrigger = (focusTriggerCount, coordinate)
    }

    private func togglePlayback() {
        if store.timelineViewMode == .month {
            store.timelineViewMode = .day
        }
        if playbackActive {
            playbackActive = false
            playbackPlaying = false
        } else {
            playbackActive = true
            playbackProgress = 0
            playbackPlaying = true
            store.selectedSegmentId = nil
            if sheetDetent == .expanded { sheetDetent = .medium }
        }
    }

    private func advancePlayback() {
        let nextProgress = playbackProgress + (1.0 / 30.0) * 0.085
        if nextProgress >= 1.0 {
            playbackProgress = 1.0
            playbackPlaying = false
        } else {
            playbackProgress = nextProgress
        }
    }

    #if DEBUG
    /// Lets the CI screenshot job open the sheet at a given height or show the calendar.
    private func applyPreviewLaunchOptions() {
        let environment = ProcessInfo.processInfo.environment
        switch environment["WAYTRACE_PREVIEW_DETENT"] {
        case "expanded": sheetDetent = .expanded
        case "collapsed": sheetDetent = .collapsed
        default: break
        }
        if environment["WAYTRACE_PREVIEW_CALENDAR"] != nil {
            showCalendar = true
        }
    }
    #endif
}
