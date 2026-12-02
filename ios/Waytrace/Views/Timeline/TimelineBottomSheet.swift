import SwiftUI

enum SheetDetent: CaseIterable {
    case collapsed
    case medium
    case expanded

    var ratio: Double {
        switch self {
        case .collapsed: return 0.22
        case .medium: return 0.5
        case .expanded: return 0.86
        }
    }
}

struct TimelineBottomSheet: View {
    let containerHeight: CGFloat
    let bottomInset: CGFloat
    @Binding var detent: SheetDetent
    @Binding var viewMode: TimelineViewMode
    let day: DayTimeline?
    let allDays: [DayTimeline]
    let selectedSegmentId: String?
    let distanceUnit: DistanceUnit

    let onSelectSegment: (String?) -> Void
    let onOpenDetail: (JourneySegment) -> Void
    let onSelectDayFromMonth: (String) -> Void
    let onFocusCoordinate: (GeoPoint) -> Void
    let onOpenImporter: () -> Void
    let onOpenCalendar: () -> Void
    let onStepDay: (Int) -> Void
    let onOpenSearch: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @GestureState private var dragTranslation: CGFloat = 0

    private var targetHeight: CGFloat {
        max(160, containerHeight * detent.ratio)
    }

    private var currentHeight: CGFloat {
        let minimumHeight = max(150, containerHeight * SheetDetent.collapsed.ratio)
        let maximumHeight = max(400, containerHeight * SheetDetent.expanded.ratio)
        return min(maximumHeight, max(minimumHeight, targetHeight - dragTranslation))
    }

    var body: some View {
        let shape = UnevenRoundedRectangle(topLeadingRadius: 30, topTrailingRadius: 30, style: .continuous)

        VStack(spacing: 0) {
            VStack(spacing: 0) {
                grabHandle
                sheetHeader
                    .padding(.horizontal, 22)
                    .padding(.bottom, 8)
                if detent != .collapsed {
                    searchField
                        .padding(.horizontal, 22)
                        .padding(.bottom, 10)
                }
            }
            .contentShape(Rectangle())
            .gesture(sheetDragGesture)

            ScrollViewReader { proxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(spacing: 0) {
                        if viewMode == .month {
                            monthListContent
                        } else if let day {
                            dayTimelineContent(day)
                        } else {
                            emptyContent
                        }
                    }
                    .padding(.horizontal, 22)
                    .padding(.bottom, bottomInset + 24)
                }
                .onChange(of: selectedSegmentId) { _, newId in
                    guard let newId else { return }
                    if detent == .collapsed {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                            detent = .medium
                        }
                    }
                    withAnimation(.easeInOut(duration: 0.3)) {
                        proxy.scrollTo("journey-\(newId)", anchor: .center)
                    }
                }
            }
        }
        .frame(height: currentHeight, alignment: .top)
        .frame(maxWidth: .infinity)
        .clipShape(shape)
        .frostedPanel(in: shape, strength: .strong)
    }

    // MARK: Header

    private var grabHandle: some View {
        Button {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.84)) {
                switch detent {
                case .collapsed: detent = .medium
                case .medium: detent = .expanded
                case .expanded: detent = .medium
                }
            }
        } label: {
            Capsule()
                .fill(Color.secondary.opacity(0.45))
                .frame(width: 36, height: 5)
                .padding(.vertical, 9)
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("시트 높이 조절")
    }

    private func headerIconButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.footnote.weight(.bold))
                .foregroundStyle(.primary)
                .frame(width: 34, height: 34)
                .background(Color.primary.opacity(0.08), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var viewModeMenu: some View {
        Menu {
            Picker("보기 모드", selection: $viewMode) {
                ForEach(TimelineViewMode.allCases) { mode in
                    Text("\(mode.label) 보기").tag(mode)
                }
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.footnote.weight(.bold))
                .foregroundStyle(.primary)
                .frame(width: 34, height: 34)
                .background(Color.primary.opacity(0.08), in: Circle())
                .contentShape(Circle())
        }
        .accessibilityLabel("보기 방식")
    }

    @ViewBuilder
    private var sheetHeader: some View {
        if viewMode == .month {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("전체 기록")
                        .font(.title2.weight(.bold))
                    Text("\(allDays.count)일 · \(GeoUtils.formatDistance(allDays.reduce(0) { $0 + $1.totalDistanceKm }, unit: distanceUnit))")
                        .font(.figure(.caption, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 8)
                viewModeMenu
            }
        } else if let day {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    Button(action: onOpenCalendar) {
                        HStack(spacing: 6) {
                            Text(GeoUtils.formatDateShortKorean(day.date))
                                .font(.title2.weight(.bold))
                            Image(systemName: "chevron.down")
                                .font(.footnote.weight(.bold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("날짜 선택")

                    HStack(spacing: 8) {
                        Text("\(GeoUtils.formatDistance(day.totalDistanceKm, unit: distanceUnit)) · \(GeoUtils.formatDuration(day.totalDurationMinutes)) · 구간 \(day.journeys.count)개")
                            .font(.figure(.caption, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        if day.isImported {
                            StatusDot(text: "복원됨", color: WaytraceTheme.accent(for: colorScheme))
                        }
                        if selectedSegmentId != nil {
                            Button("전체 보기") {
                                onSelectSegment(nil)
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(WaytraceTheme.accent(for: colorScheme))
                            .buttonStyle(.plain)
                        }
                    }
                }
                Spacer(minLength: 8)
                headerIconButton(systemImage: "chevron.left", label: "이전 기록일") { onStepDay(-1) }
                headerIconButton(systemImage: "chevron.right", label: "다음 기록일") { onStepDay(1) }
                viewModeMenu
            }
        } else {
            HStack {
                Text("기록 없음")
                    .font(.title2.weight(.bold))
                Spacer(minLength: 8)
                viewModeMenu
            }
        }
    }

    private var searchField: some View {
        Button(action: onOpenSearch) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.subheadline.weight(.semibold))
                Text("장소, 노선, 편명 검색")
                    .font(.subheadline)
                Spacer()
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 12)
            .frame(height: 38)
            .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("기록 검색")
    }

    private var sheetDragGesture: some Gesture {
        DragGesture(minimumDistance: 6)
            .updating($dragTranslation) { value, state, _ in
                state = value.translation.height
            }
            .onEnded { value in
                let projected = targetHeight - value.predictedEndTranslation.height
                let closest = SheetDetent.allCases.min {
                    abs(containerHeight * $0.ratio - projected) < abs(containerHeight * $1.ratio - projected)
                } ?? .medium
                withAnimation(.spring(response: 0.36, dampingFraction: 0.86)) {
                    detent = closest
                }
            }
    }

    // MARK: Content

    @ViewBuilder
    private func dayTimelineContent(_ day: DayTimeline) -> some View {
        ForEach(Array(day.items.enumerated()), id: \.element.id) { index, item in
            switch item {
            case .stay(let stay):
                StayTimelineRow(
                    stay: stay,
                    isFirst: index == 0,
                    isLast: index == day.items.count - 1
                ) {
                    onFocusCoordinate(stay.coordinate)
                }
            case .journey(let journey):
                JourneyTimelineRow(
                    journey: journey,
                    distanceUnit: distanceUnit,
                    isSelected: selectedSegmentId == journey.id,
                    onSelect: {
                        onSelectSegment(selectedSegmentId == journey.id ? nil : journey.id)
                    },
                    onOpenDetail: {
                        onOpenDetail(journey)
                    }
                )
                .id("journey-\(journey.id)")
            }
        }

        if !day.cities.isEmpty {
            Text("방문 도시 · \(day.cities.joined(separator: " · "))")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 16)
        }
    }

    @ViewBuilder
    private var monthListContent: some View {
        if allDays.isEmpty {
            emptyContent
        } else {
            ForEach(allDays) { dayRecord in
                DayRow(day: dayRecord, distanceUnit: distanceUnit) {
                    onSelectDayFromMonth(dayRecord.date)
                }
            }
        }
    }

    private var emptyContent: some View {
        VStack(spacing: 10) {
            Text("아직 이동 기록이 없습니다")
                .font(.headline)
            Text("Google Timeline JSON을 가져오거나 설정에서 시연 데이터를 복원하세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button {
                onOpenImporter()
            } label: {
                Text("Google Timeline 가져오기")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .background(WaytraceTheme.accent(for: colorScheme), in: Capsule())
            }
            .buttonStyle(.plain)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 36)
    }
}
