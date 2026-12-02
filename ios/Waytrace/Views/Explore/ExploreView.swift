import SwiftUI

struct ExploreView: View {
    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    enum Granularity: String, CaseIterable, Identifiable {
        case day = "일별"
        case month = "월별"
        case year = "연도별"
        var id: String { rawValue }
    }

    @State private var granularity: Granularity = .day
    @State private var query: String = ""
    @State private var modeFilter: TransportMode? = nil
    @State private var isSearchPresented: Bool = false

    private let filterModes: [TransportMode] = [.flight, .train, .bus, .subway, .car, .walk]

    private var filteredDays: [DayTimeline] {
        let normalizedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return store.days.filter { day in
            if let modeFilter, !day.journeys.contains(where: { $0.mode == modeFilter }) {
                return false
            }
            return normalizedQuery.isEmpty || searchableText(for: day).contains(normalizedQuery)
        }
    }

    /// Days grouped by month, newest month first, in the order they were recorded within a month.
    private var daysByMonth: [(monthKey: String, days: [DayTimeline])] {
        let grouped = Dictionary(grouping: filteredDays) { String($0.date.prefix(7)) }
        return grouped.keys.sorted(by: >).map { monthKey in
            (monthKey, (grouped[monthKey] ?? []).sorted { $0.date > $1.date })
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 14) {
                    Picker("탐색 단위", selection: $granularity) {
                        ForEach(Granularity.allCases) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)

                    if granularity == .day {
                        filterBar
                    }

                    LazyVStack(alignment: .leading, spacing: 0) {
                        switch granularity {
                        case .day:
                            dayList
                        case .month:
                            VStack(spacing: 0) {
                                ForEach(Array(MockData.monthlyArchives.enumerated()), id: \.element.id) { index, archive in
                                    monthRow(archive, isCurrentNov: index == 0)
                                }
                            }
                            .padding(.horizontal, 16)
                            .cardSurface()
                        case .year:
                            VStack(spacing: 0) {
                                ForEach(MockData.yearlyArchives) { archive in
                                    yearRow(archive)
                                }
                            }
                            .padding(.horizontal, 16)
                            .cardSurface()
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 40)
            }
            .background(GlowBackground())
            .navigationTitle("기록")
            .searchable(text: $query, isPresented: $isSearchPresented, prompt: "장소, 도시, 노선번호, 편명 검색")
            .onAppear { consumeSearchRequest() }
            .onChange(of: store.exploreSearchRequested) { _, _ in
                consumeSearchRequest()
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("가져오기") {
                        store.showImporter = true
                    }
                }
            }
        }
    }

    // MARK: Search

    /// Opens the search field when the timeline sheet asked for it.
    private func consumeSearchRequest() {
        guard store.exploreSearchRequested else { return }
        store.exploreSearchRequested = false
        isSearchPresented = true
    }

    private func searchableText(for day: DayTimeline) -> String {
        var fields = [day.title, day.summaryRoute]
        fields.append(contentsOf: day.cities)
        fields.append(contentsOf: day.countries)
        for stay in day.stays {
            fields.append(stay.placeName)
            fields.append(stay.subtitle ?? "")
        }
        for journey in day.journeys {
            fields.append(contentsOf: searchFields(for: journey))
        }
        return fields.joined(separator: " ").lowercased()
    }

    private func searchFields(for journey: JourneySegment) -> [String] {
        var fields = [journey.originName, journey.destinationName]
        if let bus = journey.bus {
            fields.append(contentsOf: [bus.routeNumber, bus.boardingStop, bus.alightingStop])
        }
        if let train = journey.train {
            fields.append(contentsOf: [train.trainType.rawValue, train.trainNumber, train.departureStation, train.arrivalStation])
        }
        if let flight = journey.flight {
            fields.append(contentsOf: [flight.airlineName, flight.flightNumber, flight.originCode, flight.destinationCode])
        }
        if let subway = journey.subway {
            fields.append(contentsOf: [subway.lineName, subway.boardingStation, subway.alightingStation])
        }
        return fields
    }

    // MARK: Filters

    private var filterBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                FilterChip(title: "전체", isSelected: modeFilter == nil) {
                    modeFilter = nil
                }
                ForEach(filterModes) { mode in
                    FilterChip(
                        title: mode.label,
                        tint: WaytraceTheme.modeColor(mode, scheme: colorScheme),
                        isSelected: modeFilter == mode
                    ) {
                        modeFilter = (modeFilter == mode) ? nil : mode
                    }
                }
            }
        }
        .padding(.horizontal, -6)
    }

    // MARK: Day list

    @ViewBuilder
    private var dayList: some View {
        if filteredDays.isEmpty {
            VStack(spacing: 6) {
                Text("일치하는 기록이 없습니다")
                    .font(.headline)
                Text("검색어나 교통수단 필터를 변경해 보세요.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 48)
        } else {
            ForEach(daysByMonth, id: \.monthKey) { group in
                SectionHeader(title: monthTitle(group.monthKey), trailing: "\(group.days.count)일")
                    .padding(.horizontal, 4)
                    .padding(.top, 18)
                    .padding(.bottom, 10)
                VStack(spacing: 0) {
                    ForEach(group.days) { day in
                        DayRow(day: day, distanceUnit: store.settings.distanceUnit) {
                            store.navigateToDayOnTimeline(day.date)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .cardSurface()
            }
        }
    }

    private func monthTitle(_ monthKey: String) -> String {
        let parts = monthKey.split(separator: "-")
        guard parts.count == 2, let month = Int(parts[1]) else { return monthKey }
        return "\(parts[0])년 \(month)월"
    }

    // MARK: Month and year rows

    private func monthRow(_ archive: MonthlyArchiveSummary, isCurrentNov: Bool) -> some View {
        let hasLiveDays = isCurrentNov && !store.days.isEmpty
        let totalKm = hasLiveDays ? store.days.reduce(0.0) { $0 + $1.totalDistanceKm } : archive.totalDistanceKm
        let count = hasLiveDays ? store.days.reduce(0) { $0 + $1.journeys.count } : archive.journeyCount
        let cities = hasLiveDays ? Array(Set(store.days.flatMap(\.cities))).sorted() : archive.cities
        let monthNumber = Int(archive.monthKey.suffix(2)) ?? 0

        return Button {
            if let first = store.days.first {
                store.navigateToDayOnTimeline(first.date)
            }
        } label: {
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 0) {
                    Text("\(monthNumber)")
                        .font(.figure(.title, weight: .semibold))
                    Text("월")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                .frame(width: 46, alignment: .leading)

                VStack(alignment: .leading, spacing: 6) {
                    Text(archive.label)
                        .font(.body.weight(.bold))
                    Text(archive.highlights)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    HStack(alignment: .top, spacing: 12) {
                        DataField(label: "거리", value: GeoUtils.formatDistance(totalKm, unit: store.settings.distanceUnit), valueFont: .figure(.subheadline))
                        DataField(label: "이동", value: "\(count)회", valueFont: .figure(.subheadline))
                        DataField(label: "도시", value: "\(cities.count)곳", valueFont: .figure(.subheadline))
                    }
                    .padding(.top, 4)
                }
            }
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Divider().padding(.leading, 60)
        }
    }

    private func yearRow(_ archive: YearlyArchiveSummary) -> some View {
        Button {
            if let first = store.days.first {
                store.navigateToDayOnTimeline(first.date)
            }
        } label: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    Text(archive.year)
                        .font(.figure(.largeTitle, weight: .semibold))
                    Text("주요 교통수단 · \(archive.topModeLabel)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                }
                HStack(alignment: .top, spacing: 12) {
                    DataField(label: "거리", value: GeoUtils.formatDistance(archive.totalDistanceKm, unit: store.settings.distanceUnit), valueFont: .figure(.subheadline))
                    DataField(label: "이동", value: "\(archive.journeyCount)회", valueFont: .figure(.subheadline))
                    DataField(label: "도시", value: "\(archive.cityCount)곳", valueFont: .figure(.subheadline))
                    DataField(label: "국가", value: "\(archive.countryCount)개국", valueFont: .figure(.subheadline))
                }
            }
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Divider()
        }
    }
}
