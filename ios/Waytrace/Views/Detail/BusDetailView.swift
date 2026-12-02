import SwiftUI

struct BusDetailView: View {
    let journey: JourneySegment
    let onBack: () -> Void
    let onEdit: () -> Void

    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    private enum CompareMode: Int {
        case officialRoute
        case gpsTrace
    }

    @State private var compareMode: CompareMode = .gpsTrace
    @State private var selectedStopIndex: Int? = nil

    var body: some View {
        if let bus = journey.bus {
            detail(bus: bus)
        }
    }

    private func detail(bus: BusDetails) -> some View {
        let color = WaytraceTheme.modeColor(.bus, scheme: colorScheme)
        let gpsLine = ExtraMapLine(id: "bus-gps", coordinates: bus.gpsTrace, colorHex: "#F59E0B", dashed: true, width: 3.2, opacity: 0.92)
        let extraLines: [ExtraMapLine] = (compareMode == .gpsTrace && bus.gpsTrace.count >= 2) ? [gpsLine] : []

        let markers: [MapPinMarker] = bus.stops.enumerated().map { index, stop in
            let kind: MapPinMarker.Kind
            if selectedStopIndex == index { kind = .highlight }
            else if stop.isBoarding { kind = .origin }
            else if stop.isAlighting { kind = .destination }
            else { kind = .stop }
            return MapPinMarker(id: "bus-stop-\(index)", coordinate: stop.coordinate, label: stop.name, colorHex: "#007AFF", kind: kind)
        }
        let highlighted = selectedStopIndex.flatMap { bus.stops.indices.contains($0) ? bus.stops[$0].coordinate : nil }
        let date = GeoUtils.formatDateShortKorean(store.ownerDate(for: journey.id))

        return DetailScaffold(
            mapHeight: 320,
            onBack: onBack,
            onEdit: onEdit
        ) {
            ZStack(alignment: .bottom) {
                WaytraceMapView(
                    segments: [journey],
                    markers: markers,
                    extraLines: extraLines,
                    highlightedCoordinate: highlighted,
                    mapStylePreference: store.settings.mapStyle,
                    bottomOffsetFactor: 0.18,
                    topOffsetFactor: 0.34,
                    dimUnselected: false,
                    fitKey: journey.id
                )

                compareControls(bus: bus)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 44)
            }
        } content: {
            DetailBanner(
                eyebrow: "\(bus.routeNumber)번 · \(bus.region) \(bus.busType)버스 · \(date)",
                title: "\(bus.boardingStop) → \(bus.alightingStop)",
                status: journey.statusLabel + (bus.gpsMatchPercent.map { String(format: " · GPS 일치 %.1f%%", $0) } ?? ""),
                statusSymbol: journey.statusSymbol,
                color: WaytraceTheme.bannerColor(for: journey)
            )

            JourneyItinerary(
                origin: ItineraryEndpoint(
                    code: nil,
                    name: bus.boardingStop,
                    detail: nil,
                    time: journey.startTime,
                    zone: nil,
                    status: "승차"
                ),
                destination: ItineraryEndpoint(
                    code: nil,
                    name: bus.alightingStop,
                    detail: nil,
                    time: journey.endTime,
                    zone: nil,
                    status: "하차"
                ),
                connectorText: "\(GeoUtils.formatDuration(journey.durationMinutes)) · \(GeoUtils.formatDistance(journey.distanceKm, unit: store.settings.distanceUnit)) · 정류장 \(bus.stops.count)개",
                color: color,
                statusColor: color,
                vehicleSymbol: "bus.fill",
                progress: 0.5
            )

            JourneyLookupButton(journey: journey, title: "TAGO 노선·정류소 조회")
            vehicleSection(bus: bus)
            analysisSection(bus: bus, color: color)
            stopsSection(bus: bus, color: color)
        }
    }

    // MARK: Map overlay

    private func compareControls(bus: BusDetails) -> some View {
        GlassGroup {
            HStack(spacing: 10) {
                Picker("노선 비교", selection: $compareMode) {
                    Text("공식 노선").tag(CompareMode.officialRoute)
                    Text("GPS 궤적").tag(CompareMode.gpsTrace)
                }
                .pickerStyle(.segmented)
                .frame(width: 200)
                .padding(5)
                .glassSurface(in: Capsule())

                Spacer(minLength: 0)

                if compareMode == .gpsTrace, let percent = bus.gpsMatchPercent {
                    Text("일치 \(String(format: "%.1f", percent))%")
                        .font(.figure(.footnote, weight: .bold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 14)
                        .frame(height: 44)
                        .glassSurface(in: Capsule())
                }
            }
        }
    }

    // MARK: Sections

    private func vehicleSection(bus: BusDetails) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "차량")

            Image("CoachBusSideView")
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 84)
                .padding(.vertical, 6)
                .accessibilityHidden(true)

            HStack(alignment: .firstTextBaseline) {
                Text("\(bus.region) \(bus.busType)버스")
                    .font(.title3.weight(.bold))
                Spacer()
                StatusDot(
                    text: bus.vehiclePlate.map { "차량번호 \($0)" } ?? "차량번호 미확인",
                    color: bus.vehiclePlate == nil ? Color.secondary : WaytraceTheme.emerald
                )
            }
        }
        .waytraceCard()
    }

    private func analysisSection(bus: BusDetails, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "GPS 궤적 분석")

            HStack(alignment: .top, spacing: 12) {
                DataField(label: "노선 일치율", value: bus.gpsMatchPercent.map { String(format: "%.1f%%", $0) } ?? "미측정", valueFont: .figure(.headline))
                DataField(label: "평균 오차", value: bus.avgDeviationMeters.map { "\($0)m" } ?? "미측정", valueFont: .figure(.headline))
                DataField(label: "탑승 시간", value: GeoUtils.formatDuration(journey.durationMinutes), valueFont: .figure(.headline))
            }

            HStack(spacing: 16) {
                legendItem(color: color, title: "공식 노선")
                legendItem(color: WaytraceTheme.amber, title: "실제 GPS")
                Spacer()
                Button("운행편 수정", action: onEdit)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(color)
            }
        }
        .waytraceCard()
    }

    private func legendItem(color: Color, title: String) -> some View {
        HStack(spacing: 6) {
            Capsule().fill(color).frame(width: 16, height: 4)
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func stopsSection(bus: BusDetails, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SectionHeader(title: "경유 정류장", trailing: "누르면 지도에서 보기")
                .padding(.bottom, 8)

            ForEach(Array(bus.stops.enumerated()), id: \.element.id) { index, stop in
                StopRailRow(
                    title: stop.name,
                    tags: (stop.isBoarding ? ["승차"] : []) + (stop.isAlighting ? ["하차"] : []),
                    time: stop.time,
                    color: color,
                    isFirst: index == 0,
                    isLast: index == bus.stops.count - 1,
                    isEmphasized: stop.isBoarding || stop.isAlighting,
                    isSelected: selectedStopIndex == index
                ) {
                    selectedStopIndex = (selectedStopIndex == index) ? nil : index
                }
            }
        }
        .waytraceCard()
    }
}
