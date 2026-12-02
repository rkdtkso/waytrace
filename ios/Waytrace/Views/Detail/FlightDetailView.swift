import SwiftUI

struct FlightDetailView: View {
    let journey: JourneySegment
    let onBack: () -> Void
    let onEdit: () -> Void

    @Environment(WaytraceStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var progress: Double = 0.42
    @State private var isPlaying: Bool = false
    @State private var speedMultiplier: Int = 1

    var body: some View {
        if let flight = journey.flight, journey.coordinates.count >= 2 {
            detail(flight: flight)
                .task(id: isPlaying) {
                    guard isPlaying else { return }
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .milliseconds(33))
                        advancePlayback()
                    }
                }
        }
    }

    private func detail(flight: FlightDetails) -> some View {
        let color = WaytraceTheme.modeColor(.flight, scheme: colorScheme)
        let position = GeoUtils.interpolatePolyline(points: journey.coordinates, progress: progress)
        let splitIndex = max(1, min(journey.coordinates.count - 1, position.splitIndex))
        let flownCoordinates = Array(journey.coordinates.prefix(splitIndex)) + [position.coordinate]
        let remainingCoordinates = [position.coordinate] + Array(journey.coordinates.suffix(from: splitIndex))

        var flownSegment = journey
        flownSegment.id = "\(journey.id)-flown"
        flownSegment.coordinates = flownCoordinates.count >= 2 ? flownCoordinates : [journey.coordinates[0], journey.coordinates[0]]

        let remainingLine = ExtraMapLine(
            id: "remaining-arc",
            coordinates: remainingCoordinates,
            colorHex: colorScheme == .dark ? "#94A3B8" : "#64748B",
            dashed: true,
            width: 2.5,
            opacity: 0.65
        )

        let markers: [MapPinMarker] = [
            MapPinMarker(id: "origin", coordinate: journey.coordinates[0], label: flight.originCode, colorHex: "#00B4D8", kind: .origin),
            MapPinMarker(id: "dest", coordinate: journey.coordinates[journey.coordinates.count - 1], label: flight.destinationCode, colorHex: "#00B4D8", kind: .destination),
        ]

        let liveTelemetry = GeoUtils.interpolateTelemetry(flight.telemetry, progress: progress)

        return DetailScaffold(
            mapHeight: 360,
            showsDemoBadge: flight.isDemoData,
            onBack: onBack,
            onEdit: onEdit
        ) {
            ZStack(alignment: .bottom) {
                WaytraceMapView(
                    segments: [flownSegment],
                    markers: markers,
                    extraLines: remainingCoordinates.count >= 2 ? [remainingLine] : [],
                    playbackMarker: PlaybackMapMarker(coordinate: position.coordinate, bearing: position.bearing, isFlight: true),
                    mapStylePreference: store.settings.mapStyle,
                    bottomOffsetFactor: 0.32,
                    topOffsetFactor: 0.3,
                    dimUnselected: false,
                    fitCoordinatesOverride: journey.coordinates,
                    fitKey: journey.id
                )

                playbackPanel(telemetry: liveTelemetry, color: color)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 40)
            }
        } content: {
            banner(flight: flight)

            JourneyItinerary(
                origin: ItineraryEndpoint(
                    code: flight.originCode,
                    name: "\(flight.originName) · \(flight.originTerminal)",
                    detail: nil,
                    time: journey.startTime,
                    zone: flight.departureTz,
                    status: "출발 완료"
                ),
                destination: ItineraryEndpoint(
                    code: flight.destinationCode,
                    name: "\(flight.destinationName) · \(flight.destinationTerminal)",
                    detail: nil,
                    time: journey.endTime,
                    zone: flight.arrivalTz,
                    status: "도착 완료"
                ),
                connectorText: "\(GeoUtils.formatDuration(journey.durationMinutes)) · \(GeoUtils.formatDistance(journey.distanceKm, unit: store.settings.distanceUnit))",
                color: color,
                statusColor: WaytraceTheme.emerald,
                vehicleSymbol: "airplane",
                vehicleRotation: 90,
                progress: progress
            )

            InfoPanel(fields: [
                (label: "비행 단계", value: liveTelemetry.phase),
                (label: "현재 고도", value: "\(liveTelemetry.altitudeFt.formatted()) ft"),
                (label: "대지 속도", value: "\(liveTelemetry.speedKmh) km/h"),
            ])

            VStack(alignment: .leading, spacing: 22) {
                FlightTelemetryChart(
                    title: "고도",
                    valueText: "\(liveTelemetry.altitudeFt.formatted()) ft",
                    color: color,
                    points: flight.telemetry,
                    valueProvider: { Double($0.altitudeFt) },
                    progress: progress
                ) { scrubbed in
                    isPlaying = false
                    progress = scrubbed
                }

                FlightTelemetryChart(
                    title: "속도",
                    valueText: "\(liveTelemetry.speedKmh) km/h",
                    color: WaytraceTheme.accent(for: colorScheme),
                    points: flight.telemetry,
                    valueProvider: { Double($0.speedKmh) },
                    progress: progress
                ) { scrubbed in
                    isPlaying = false
                    progress = scrubbed
                }
            }
            .waytraceCard()

            JourneyLookupButton(journey: journey, title: "OpenSky 항적 조회")
            aircraftSection(flight: flight)
            phasesSection(flight: flight, color: color)
        }
    }

    // MARK: Playback

    private func playbackPanel(telemetry: FlightTelemetryPoint, color: Color) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 12) {
                Button {
                    if progress >= 0.999 && !isPlaying { progress = 0 }
                    isPlaying.toggle()
                } label: {
                    Image(systemName: isPlaying ? "pause.fill" : (progress >= 0.999 ? "arrow.counterclockwise" : "play.fill"))
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(color, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isPlaying ? "일시정지" : "재생")

                VStack(alignment: .leading, spacing: 1) {
                    Text(telemetry.phase)
                        .font(.subheadline.weight(.semibold))
                    Text("\(GeoUtils.formatDuration(telemetry.elapsedMinutes)) 경과")
                        .font(.figure(.caption, weight: .medium))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Button {
                    speedMultiplier = speedMultiplier == 1 ? 2 : (speedMultiplier == 2 ? 4 : 1)
                } label: {
                    Text("\(speedMultiplier)x")
                        .font(.figure(.footnote, weight: .bold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.primary.opacity(0.1), in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("재생 속도 \(speedMultiplier)배")
            }

            Slider(value: $progress, in: 0...1) { editing in
                if editing { isPlaying = false }
            }
            .tint(color)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassSurface(in: RoundedRectangle(cornerRadius: 26, style: .continuous), fallback: .regularMaterial)
    }

    private func advancePlayback() {
        let nextProgress = progress + (1.0 / 30.0) * 0.065 * Double(speedMultiplier)
        if nextProgress >= 1.0 {
            progress = 1.0
            isPlaying = false
        } else {
            progress = nextProgress
        }
    }

    // MARK: Sections

    private func banner(flight: FlightDetails) -> some View {
        let date = GeoUtils.formatDateShortKorean(store.ownerDate(for: journey.id))

        return DetailBanner(
            eyebrow: "\(flight.airlineName) \(flight.flightNumber) · \(date)",
            title: "\(flight.originCity) → \(flight.destinationCity)",
            status: "\(journey.statusLabel) · 도착 완료 · \(GeoUtils.formatDuration(journey.durationMinutes)) 비행",
            statusSymbol: journey.statusSymbol,
            color: WaytraceTheme.bannerColor(for: journey)
        )
    }

    private func aircraftSection(flight: FlightDetails) -> some View {
        let statusColor = flight.aircraftConfirmed ? WaytraceTheme.emerald : WaytraceTheme.amber

        return VStack(alignment: .leading, spacing: 14) {
            SectionHeader(title: "항공기")

            Image("AirlinerSideView")
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 84)
                .padding(.vertical, 6)
                .accessibilityHidden(true)

            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("\(flight.aircraftManufacturer) \(flight.aircraftModel)")
                        .font(.title3.weight(.bold))
                    Text("등록번호 \(flight.registration)")
                        .font(.figure(.footnote, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                StatusDot(text: flight.aircraftConfirmed ? "실제 기체 확인됨" : "추정 기체 정보", color: statusColor)
            }

            if !flight.aircraftConfirmed {
                Text(flight.isDemoData
                    ? "항공사 정기 스케줄과 노선 투입 패턴을 기반으로 추정한 시연용 기체 정보입니다."
                    : "항공사 정기 스케줄과 노선 투입 패턴을 기반으로 추정한 기체 정보입니다.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .waytraceCard()
    }

    private func phasesSection(flight: FlightDetails, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SectionHeader(title: "비행 단계", trailing: "누르면 해당 시점으로 이동")
                .padding(.bottom, 10)

            ForEach(Array(flight.phases.enumerated()), id: \.element.id) { index, phase in
                let isPassed = progress >= phase.progress

                Button {
                    isPlaying = false
                    progress = phase.progress
                } label: {
                    HStack(alignment: .top, spacing: 16) {
                        VStack(spacing: 0) {
                            Circle()
                                .fill(isPassed ? color : WaytraceTheme.cardBackground(for: colorScheme))
                                .frame(width: 12, height: 12)
                                .overlay(Circle().stroke(isPassed ? color : Color.secondary.opacity(0.45), lineWidth: 2.5))
                                .padding(.top, 4)
                            if index < flight.phases.count - 1 {
                                Rectangle()
                                    .fill(isPassed ? color : Color.secondary.opacity(0.25))
                                    .frame(width: 3)
                                    .frame(maxHeight: .infinity)
                            }
                        }
                        .frame(width: 14)

                        VStack(alignment: .leading, spacing: 3) {
                            HStack {
                                Text(phase.label)
                                    .font(.body.weight(.semibold))
                                    .foregroundStyle(.primary)
                                Spacer()
                                Text(phase.time)
                                    .font(.figure(.subheadline, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                            Text(phase.description)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.bottom, 16)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .waytraceCard()
    }
}

// MARK: - Telemetry chart

private struct FlightTelemetryChart: View {
    let title: String
    let valueText: String
    let color: Color
    let points: [FlightTelemetryPoint]
    let valueProvider: (FlightTelemetryPoint) -> Double
    let progress: Double
    let onScrub: (Double) -> Void

    private let horizontalPadding: CGFloat = 4

    private var peakValue: Double {
        max(1, points.map(valueProvider).max() ?? 1) * 1.1
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                FieldLabel(text: title)
                Spacer()
                Text(valueText)
                    .font(.figure(.title3, weight: .semibold))
            }

            GeometryReader { geo in
                Canvas { context, size in
                    drawChart(in: &context, size: size)
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            let usableWidth = max(1, geo.size.width - horizontalPadding * 2)
                            onScrub(max(0, min(1, (value.location.x - horizontalPadding) / usableWidth)))
                        }
                )
            }
            .frame(height: 84)
            .accessibilityElement()
            .accessibilityLabel(title)
            .accessibilityValue(valueText)
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: onScrub(min(1, progress + 0.05))
                case .decrement: onScrub(max(0, progress - 0.05))
                @unknown default: break
                }
            }
        }
    }

    private func drawChart(in context: inout GraphicsContext, size: CGSize) {
        let verticalPadding: CGFloat = 8
        let width = max(1, size.width - horizontalPadding * 2)
        let height = max(1, size.height - verticalPadding * 2)

        var baseline = Path()
        baseline.move(to: CGPoint(x: horizontalPadding, y: verticalPadding + height))
        baseline.addLine(to: CGPoint(x: size.width - horizontalPadding, y: verticalPadding + height))
        context.stroke(baseline, with: .color(Color.secondary.opacity(0.35)), lineWidth: 1)

        guard points.count >= 2 else { return }

        var line = Path()
        var area = Path()
        for (index, point) in points.enumerated() {
            let x = horizontalPadding + point.progress * width
            let y = verticalPadding + height - max(0, min(1, valueProvider(point) / peakValue)) * height
            if index == 0 {
                line.move(to: CGPoint(x: x, y: y))
                area.move(to: CGPoint(x: x, y: verticalPadding + height))
                area.addLine(to: CGPoint(x: x, y: y))
            } else {
                line.addLine(to: CGPoint(x: x, y: y))
                area.addLine(to: CGPoint(x: x, y: y))
            }
        }
        if let last = points.last {
            area.addLine(to: CGPoint(x: horizontalPadding + last.progress * width, y: verticalPadding + height))
            area.closeSubpath()
        }

        context.fill(
            area,
            with: .linearGradient(
                Gradient(colors: [color.opacity(0.28), color.opacity(0.02)]),
                startPoint: CGPoint(x: 0, y: verticalPadding),
                endPoint: CGPoint(x: 0, y: verticalPadding + height)
            )
        )
        context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))

        let cursorX = horizontalPadding + progress * width
        var cursor = Path()
        cursor.move(to: CGPoint(x: cursorX, y: verticalPadding))
        cursor.addLine(to: CGPoint(x: cursorX, y: verticalPadding + height))
        context.stroke(cursor, with: .color(color.opacity(0.55)), lineWidth: 1.2)

        let current = GeoUtils.interpolateTelemetry(points, progress: progress)
        let cursorY = verticalPadding + height - max(0, min(1, valueProvider(current) / peakValue)) * height
        let dotRect = CGRect(x: cursorX - 5, y: cursorY - 5, width: 10, height: 10)
        context.fill(Path(ellipseIn: dotRect), with: .color(color))
        context.stroke(Path(ellipseIn: dotRect), with: .color(.white), lineWidth: 2)
    }
}
