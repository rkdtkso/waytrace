import SwiftUI

struct TrainDetailView: View {
    let journey: JourneySegment
    let onBack: () -> Void
    let onEdit: () -> Void

    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedStopIndex: Int? = nil

    var body: some View {
        if let train = journey.train {
            detail(train: train)
        }
    }

    private func detail(train: TrainDetails) -> some View {
        let color = WaytraceTheme.modeColor(.train, scheme: colorScheme)
        let markers: [MapPinMarker] = train.stops.enumerated().map { index, stop in
            let kind: MapPinMarker.Kind
            if selectedStopIndex == index { kind = .highlight }
            else if stop.isBoarding { kind = .origin }
            else if stop.isAlighting { kind = .destination }
            else { kind = .stop }
            return MapPinMarker(id: "stop-\(index)", coordinate: stop.coordinate, label: stop.name, colorHex: "#7B4DFF", kind: kind)
        }
        let highlighted = selectedStopIndex.flatMap { train.stops.indices.contains($0) ? train.stops[$0].coordinate : nil }
        let date = GeoUtils.formatDateShortKorean(store.ownerDate(for: journey.id))

        return DetailScaffold(
            mapHeight: 320,
            showsDemoBadge: train.isDemoData,
            onBack: onBack,
            onEdit: onEdit
        ) {
            ZStack(alignment: .bottomTrailing) {
                WaytraceMapView(
                    segments: [journey],
                    markers: markers,
                    highlightedCoordinate: highlighted,
                    mapStylePreference: store.settings.mapStyle,
                    bottomOffsetFactor: 0.1,
                    topOffsetFactor: 0.34,
                    dimUnselected: false,
                    fitKey: journey.id
                )

                if selectedStopIndex != nil {
                    Button {
                        selectedStopIndex = nil
                    } label: {
                        Text("전체 노선 보기")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(.primary)
                            .padding(.horizontal, 16)
                            .frame(height: 44)
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .glassSurface(in: Capsule(), interactive: true)
                    .padding(.trailing, 16)
                    .padding(.bottom, 44)
                }
            }
        } content: {
            DetailBanner(
                eyebrow: "\(train.trainType.rawValue) \(train.trainNumber) · \(date)",
                title: "\(train.departureStation) → \(train.arrivalStation)",
                status: "\(journey.statusLabel) · 운행 완료 · \(train.lineName)",
                statusSymbol: journey.statusSymbol,
                color: WaytraceTheme.bannerColor(for: journey)
            )

            JourneyItinerary(
                origin: ItineraryEndpoint(
                    code: nil,
                    name: train.departureStation,
                    detail: train.departurePlatform,
                    time: journey.startTime,
                    zone: nil,
                    status: "출발 완료"
                ),
                destination: ItineraryEndpoint(
                    code: nil,
                    name: train.arrivalStation,
                    detail: train.arrivalPlatform,
                    time: journey.endTime,
                    zone: nil,
                    status: "도착 완료"
                ),
                connectorText: "\(GeoUtils.formatDuration(journey.durationMinutes)) · \(GeoUtils.formatDistance(journey.distanceKm, unit: store.settings.distanceUnit))",
                color: color,
                statusColor: WaytraceTheme.emerald,
                vehicleSymbol: "train.side.front.car",
                progress: 0.5
            )

            JourneyLookupButton(journey: journey, title: "코레일 운행정보 조회")
            rollingStockSection(train: train)
            stopsSection(train: train, color: color)
        }
    }

    private func rollingStockSection(train: TrainDetails) -> some View {
        let statusColor = train.rollingStockConfirmed ? WaytraceTheme.emerald : Color.secondary

        return VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "차량")

            Image("BulletTrainSideView")
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 84)
                .padding(.vertical, 6)
                .accessibilityHidden(true)

            HStack(alignment: .firstTextBaseline) {
                Text(train.rollingStockConfirmed ? (train.rollingStockModel ?? "편성 확인됨") : "차량 종류 미확인")
                    .font(.title3.weight(.bold))
                Spacer()
                StatusDot(
                    text: train.rollingStockConfirmed ? "편성 확인됨" : "미확인",
                    color: statusColor
                )
            }

            if !train.rollingStockConfirmed {
                Text("운행 열차 편성 정보가 확인되지 않아 확정 표시하지 않았습니다.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .waytraceCard()
    }

    private func stopsSection(train: TrainDetails, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SectionHeader(title: "정차역", trailing: "누르면 지도에서 보기")
                .padding(.bottom, 8)

            ForEach(Array(train.stops.enumerated()), id: \.element.id) { index, stop in
                let isFirst = index == 0
                let isLast = index == train.stops.count - 1
                let stationTitle = stop.name.hasSuffix("역") ? stop.name : "\(stop.name)역"

                StopRailRow(
                    title: stationTitle,
                    tags: (stop.isBoarding ? ["승차"] : []) + (stop.isAlighting ? ["하차"] : []),
                    subtitle: stop.dwellMinutes.map { "정차 \(GeoUtils.formatDuration($0))" },
                    time: stop.departureTime ?? stop.arrivalTime ?? "",
                    secondaryTime: (stop.departureTime != nil) ? stop.arrivalTime.map { "도착 \($0)" } : nil,
                    color: color,
                    isFirst: isFirst,
                    isLast: isLast,
                    isEmphasized: isFirst || isLast || stop.isBoarding || stop.isAlighting,
                    isSelected: selectedStopIndex == index
                ) {
                    selectedStopIndex = (selectedStopIndex == index) ? nil : index
                }
            }
        }
        .waytraceCard()
    }
}
