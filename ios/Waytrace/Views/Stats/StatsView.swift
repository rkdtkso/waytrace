import SwiftUI

struct StatsView: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var period: StatsPeriod = .month
    @State private var mapModeFilter: TransportMode? = nil

    private let earthCircumferenceKm = 40_075.0
    private let moonDistanceKm = 384_400.0
    private let seoulBusanDistanceKm = 325.0

    private static let dateParser: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    private var overviewSegments: [JourneySegment] {
        let live = store.days.flatMap(\.journeys)
        let base: [JourneySegment]
        switch period {
        case .month: base = live
        case .year: base = live + MockData.archivalYearSegments
        case .all: base = live + MockData.archivalAllSegments
        }
        guard let filter = mapModeFilter else { return base }
        return base.filter { $0.mode == filter }
    }

    /// Number of recorded trips for each weekday, starting on Monday.
    private var tripsPerWeekday: [Int] {
        let calendar = Calendar(identifier: .gregorian)
        var counts = Array(repeating: 0, count: 7)
        for day in store.days {
            guard let date = Self.dateParser.date(from: day.date) else { continue }
            let mondayFirstIndex = (calendar.component(.weekday, from: date) + 5) % 7
            counts[mondayFirstIndex] += day.journeys.count
        }
        return counts
    }

    var body: some View {
        let stats = MockData.computeStats(days: store.days, period: period)

        NavigationStack {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 16) {
                    Picker("기간", selection: $period) {
                        ForEach(StatsPeriod.allCases) { option in
                            Text(option.label).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)

                    passport(stats: stats)
                    comparisons(stats: stats)
                    weekdayChart
                    modeShareSection(stats: stats)
                    modeRows(stats: stats)
                    busRanking(stats: stats)
                    records(stats: stats)
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 40)
            }
            .background(GlowBackground())
            .navigationTitle("통계")
        }
    }

    // MARK: Passport

    /// Dark summary card with the big numbers and the route map, in the way Flighty gathers its totals in the Passport.
    private func passport(stats: ComputedStats) -> some View {
        let formatted = GeoUtils.formatDistance(stats.totalDistanceKm, unit: store.settings.distanceUnit)
        let parts = formatted.components(separatedBy: " ")

        return VStack(alignment: .leading, spacing: 20) {
            HStack {
                Text("WAYTRACE PASSPORT")
                    .font(.caption2.weight(.heavy))
                    .tracking(1.6)
                Spacer()
                Text(stats.periodLabel)
                    .font(.caption.weight(.semibold))
            }
            .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 4) {
                Text("총 이동 거리")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(parts.first ?? formatted)
                        .font(.system(size: 56, weight: .semibold).monospacedDigit())
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    Text(parts.last ?? "")
                        .font(.title3.weight(.medium))
                        .foregroundStyle(.secondary)
                }
            }

            HStack(alignment: .top, spacing: 12) {
                passportField(label: "이동 시간", value: GeoUtils.formatDuration(stats.totalDurationMinutes))
                passportField(label: "이동", value: "\(stats.totalTrips)회")
                passportField(label: "도시", value: "\(stats.cityCount)곳")
                passportField(label: "국가", value: "\(stats.countryCount)개국")
            }

            routeMap
        }
        .waytraceCard(padding: 20, radius: 26, strength: .strong)
    }

    private func passportField(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
            Text(value)
                .font(.figure(.subheadline, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var routeMap: some View {
        ZStack(alignment: .bottom) {
            WaytraceMapView(
                segments: overviewSegments,
                mapStylePreference: store.settings.mapStyle,
                thinOverviewMode: true,
                dimUnselected: false,
                fitKey: "stats-\(period.rawValue)-\(mapModeFilter?.rawValue ?? "all")-\(overviewSegments.count)"
            )

            ScrollView(.horizontal, showsIndicators: false) {
                GlassGroup {
                    HStack(spacing: 8) {
                        mapFilterButton(title: "전체", mode: nil)
                        ForEach([TransportMode.flight, .train, .bus, .subway]) { mode in
                            mapFilterButton(title: mode.label, mode: mode)
                        }
                    }
                    .padding(.horizontal, 10)
                }
            }
            .padding(.bottom, 10)
        }
        .frame(height: 250)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func mapFilterButton(title: String, mode: TransportMode?) -> some View {
        let isActive = mapModeFilter == mode
        let activeColor = mode.map { WaytraceTheme.modeColor($0, scheme: colorScheme) } ?? WaytraceTheme.accent(for: colorScheme)

        return Button {
            mapModeFilter = mode
        } label: {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isActive ? Color.white : Color.primary)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(isActive ? activeColor : Color.clear, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glassSurface(in: Capsule(), interactive: true)
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    // MARK: Comparisons

    private func comparisons(stats: ComputedStats) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            comparisonBar(
                image: .symbol("tram.fill"),
                color: WaytraceTheme.modeColor(.train, scheme: colorScheme),
                title: "서울–부산 거리",
                ratio: stats.totalDistanceKm / seoulBusanDistanceKm
            )
            comparisonBar(
                image: .asset("EarthPlanet"),
                color: Color(hex: "#2E7DFF"),
                title: "지구 한 바퀴",
                ratio: stats.totalDistanceKm / earthCircumferenceKm
            )
            comparisonBar(
                image: .asset("MoonPlanet"),
                color: Color(hex: "#8E8E93"),
                title: "달까지 거리",
                ratio: stats.totalDistanceKm / moonDistanceKm
            )
        }
        .waytraceCard()
    }

    private enum ComparisonImage {
        case symbol(String)
        case asset(String)
    }

    /// Bar with an icon at its leading end. The fill shows the ratio up to a full bar.
    private func comparisonBar(image: ComparisonImage, color: Color, title: String, ratio: Double) -> some View {
        let ratioText: String
        switch ratio {
        case 10...: ratioText = String(format: "%.0f배", ratio)
        case 0.1...: ratioText = String(format: "%.1f배", ratio)
        case 0.01...: ratioText = String(format: "%.2f배", ratio)
        default: ratioText = String(format: "%.3f배", ratio)
        }
        let fillRatio = CGFloat(min(1, ratio))
        let barHeight: CGFloat = 42

        return GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(Color.primary.opacity(0.09))
                Capsule()
                    .fill(color)
                    .frame(width: max(barHeight, geo.size.width * fillRatio))

                HStack {
                    comparisonIcon(image, color: color, size: barHeight)
                    Spacer()
                    Text("\(title) \(ratioText)")
                        .font(.figure(.footnote, weight: .bold))
                        .foregroundStyle(fillRatio > 0.7 ? Color.white : Color.primary)
                        .padding(.trailing, 16)
                }
            }
        }
        .frame(height: barHeight)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func comparisonIcon(_ image: ComparisonImage, color: Color, size: CGFloat) -> some View {
        switch image {
        case .symbol(let name):
            Image(systemName: name)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(color, in: Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.9), lineWidth: 2))
        case .asset(let name):
            Image(name)
                .resizable()
                .scaledToFill()
                .frame(width: size, height: size)
                .clipShape(Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.9), lineWidth: 2))
        }
    }

    // MARK: Weekday chart

    private var weekdayChart: some View {
        let counts = tripsPerWeekday
        let peak = max(1, counts.max() ?? 1)
        let symbols = ["월", "화", "수", "목", "금", "토", "일"]
        let accent = WaytraceTheme.accent(for: colorScheme)

        return VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "요일별 이동", trailing: "기록된 날 기준")

            HStack(alignment: .bottom, spacing: 10) {
                ForEach(Array(counts.enumerated()), id: \.offset) { index, count in
                    VStack(spacing: 6) {
                        Text(count > 0 ? "\(count)" : " ")
                            .font(.figure(.caption2, weight: .semibold))
                            .foregroundStyle(.secondary)
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .fill(count == peak && count > 0 ? accent : accent.opacity(0.28))
                            .frame(height: max(4, 90 * CGFloat(count) / CGFloat(peak)))
                        Text(symbols[index])
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 130, alignment: .bottom)
        }
        .waytraceCard()
    }

    // MARK: Mode share

    private func modeShareSection(stats: ComputedStats) -> some View {
        let shares: [(mode: TransportMode, count: Int)] = [
            (.subway, stats.subwayCount),
            (.bus, stats.busCount),
            (.train, stats.trainCount),
            (.flight, stats.flightCount),
        ]
        let total = max(1, shares.reduce(0) { $0 + $1.count })

        return VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "이동 수단 비율", trailing: "탑승 횟수 기준")

            GeometryReader { geo in
                HStack(spacing: 3) {
                    ForEach(shares, id: \.mode) { share in
                        if share.count > 0 {
                            RoundedRectangle(cornerRadius: 4, style: .continuous)
                                .fill(WaytraceTheme.modeColor(share.mode, scheme: colorScheme))
                                .frame(width: max(6, geo.size.width * CGFloat(share.count) / CGFloat(total)))
                        }
                    }
                }
            }
            .frame(height: 12)

            HStack(spacing: 16) {
                ForEach(shares, id: \.mode) { share in
                    HStack(spacing: 5) {
                        Circle()
                            .fill(WaytraceTheme.modeColor(share.mode, scheme: colorScheme))
                            .frame(width: 8, height: 8)
                        Text("\(share.mode.label) \(share.count)")
                            .font(.figure(.caption, weight: .medium))
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .waytraceCard()
    }

    private func modeRows(stats: ComputedStats) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionHeader(title: "교통수단별")
                .padding(.bottom, 6)
            modeRow(mode: .bus, title: "버스 탑승", value: "\(stats.busCount)회")
            modeRow(mode: .train, title: "철도 탑승", value: "\(stats.trainCount)회")
            modeRow(mode: .flight, title: "항공편 탑승", value: "\(stats.flightCount)회")
            modeRow(mode: .subway, title: "지하철 탑승", value: "\(stats.subwayCount)회")
            modeRow(mode: .car, title: "자동차 이동 거리", value: GeoUtils.formatDistance(stats.carDistanceKm, unit: store.settings.distanceUnit))
            modeRow(mode: .walk, title: "도보 이동 거리", value: GeoUtils.formatDistance(stats.walkDistanceKm, unit: store.settings.distanceUnit), showsDivider: false)
        }
        .waytraceCard()
    }

    private func modeRow(mode: TransportMode, title: String, value: String, showsDivider: Bool = true) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: mode.sfSymbol)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(WaytraceTheme.modeColor(mode, scheme: colorScheme))
                    .frame(width: 24)
                Text(title)
                    .font(.body)
                Spacer()
                Text(value)
                    .font(.figure(.body, weight: .semibold))
            }
            .padding(.vertical, 13)

            if showsDivider {
                Divider().padding(.leading, 36)
            }
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Rankings and records

    private func busRanking(stats: ComputedStats) -> some View {
        let maxCount = max(1, stats.topBusRoutes.first?.count ?? 1)
        let busColor = WaytraceTheme.modeColor(.bus, scheme: colorScheme)

        return VStack(alignment: .leading, spacing: 16) {
            SectionHeader(title: "가장 많이 탄 버스")

            ForEach(Array(stats.topBusRoutes.enumerated()), id: \.element.id) { index, item in
                VStack(spacing: 7) {
                    HStack(spacing: 10) {
                        Text("\(index + 1)")
                            .font(.figure(.footnote, weight: .bold))
                            .foregroundStyle(.secondary)
                            .frame(width: 16, alignment: .leading)
                        Text(item.route)
                            .font(.system(size: 10, weight: .heavy).monospacedDigit())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .frame(minHeight: 20)
                            .background(busColor, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        Text(item.region)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("\(item.count)회")
                            .font(.figure(.subheadline, weight: .semibold))
                    }

                    GeometryReader { barGeo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.primary.opacity(0.1))
                            Capsule()
                                .fill(busColor)
                                .frame(width: barGeo.size.width * CGFloat(item.count) / CGFloat(maxCount))
                        }
                    }
                    .frame(height: 6)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .waytraceCard()
    }

    private func records(stats: ComputedStats) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionHeader(title: "기록")
                .padding(.bottom, 6)

            recordRow(label: "많이 이용한 철도 노선", value: stats.topRailLine)
            recordRow(label: "많이 이용한 열차 종류", value: stats.topTrainType)
            recordRow(label: "많이 이용한 항공사", value: stats.topAirline)
            recordRow(label: "많이 이용한 기종", value: stats.topAircraftModel)
            recordRow(label: "가장 긴 비행", value: stats.longestFlight)
            recordRow(label: "가장 긴 철도 이동", value: stats.longestTrain, showsDivider: false)
        }
        .waytraceCard()
    }

    private func recordRow(label: String, value: String, showsDivider: Bool = true) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text(label)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 12)
                Text(value)
                    .font(.figure(.subheadline))
                    .multilineTextAlignment(.trailing)
            }
            .padding(.vertical, 12)

            if showsDivider {
                Divider()
            }
        }
        .accessibilityElement(children: .combine)
    }
}
