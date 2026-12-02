import SwiftUI

private let spineWidth: CGFloat = 10
private let leadColumnWidth: CGFloat = 58
private let rowSpacing: CGFloat = 14

// MARK: - Stay row

/// A place the user stayed at. Written as a plain line with the time on the left.
struct StayTimelineRow: View {
    let stay: StayRecord
    let isFirst: Bool
    let isLast: Bool
    let onTap: () -> Void

    private var timeText: String {
        isFirst ? stay.departureTime : stay.arrivalTime
    }

    private var timeCaption: String {
        if isFirst { return "출발" }
        if isLast { return "도착" }
        return "\(GeoUtils.formatDuration(stay.durationMinutes)) 체류"
    }

    var body: some View {
        let ringColor = Color.secondary.opacity(0.7)
        let lineColor = Color.secondary.opacity(0.3)

        HStack(alignment: .top, spacing: rowSpacing) {
            VStack(spacing: 0) {
                Rectangle()
                    .fill(isFirst ? Color.clear : lineColor)
                    .frame(width: 2, height: 14)
                Circle()
                    .stroke(ringColor, lineWidth: 2.5)
                    .frame(width: 10, height: 10)
                Rectangle()
                    .fill(isLast ? Color.clear : lineColor)
                    .frame(width: 2)
                    .frame(maxHeight: .infinity)
            }
            .frame(width: spineWidth)

            Button(action: onTap) {
                HStack(alignment: .top, spacing: rowSpacing) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(timeText)
                            .font(.figure(.subheadline, weight: .medium))
                        Text(timeCaption)
                            .font(.caption2)
                            .lineLimit(1)
                            .minimumScaleFactor(0.75)
                    }
                    .foregroundStyle(.secondary)
                    .frame(width: leadColumnWidth, alignment: .leading)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(stay.placeName)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Text(stay.subtitle ?? stay.city)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Journey row

/// One trip, laid out like a row in Flighty's flight list. The duration sits on the left,
/// the route is the headline, and the identification status is written at the top right.
/// Times take the colour of the identification status.
struct JourneyTimelineRow: View {
    let journey: JourneySegment
    let distanceUnit: DistanceUnit
    let isSelected: Bool
    let onSelect: () -> Void
    let onOpenDetail: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    private var hasDetail: Bool {
        switch journey.mode {
        case .bus: return journey.bus != nil
        case .train: return journey.train != nil
        case .flight: return journey.flight != nil
        default: return false
        }
    }

    private var statusColor: Color {
        journey.userCorrected
            ? WaytraceTheme.accent(for: colorScheme)
            : WaytraceTheme.confidenceColor(journey.confidence, scheme: colorScheme)
    }

    private var identityText: String {
        if let flight = journey.flight { return flight.flightNumber }
        if let train = journey.train { return train.trainNumber }
        if let bus = journey.bus {
            let region = bus.region.replacingOccurrences(of: "광역시", with: "").replacingOccurrences(of: "특별시", with: "")
            return "\(region) \(bus.busType)"
        }
        if let subway = journey.subway { return subway.direction }
        return journey.mode.label
    }

    private var routeEnds: (origin: String, destination: String)? {
        if let flight = journey.flight { return (flight.originCity, flight.destinationCity) }
        if let train = journey.train { return (train.departureStation, train.arrivalStation) }
        if let bus = journey.bus { return (bus.boardingStop, bus.alightingStop) }
        if let subway = journey.subway { return ("\(subway.boardingStation)역", "\(subway.alightingStation)역") }
        return nil
    }

    private var titleText: Text {
        guard let ends = routeEnds else {
            return Text("\(journey.mode.label) · \(journey.destinationName)")
        }
        return Text("\(ends.origin) \(Text("→").foregroundStyle(.secondary).fontWeight(.regular)) \(ends.destination)")
    }

    private var originLabel: String {
        journey.flight?.originCode ?? "출발"
    }

    private var destinationLabel: String {
        journey.flight?.destinationCode ?? "도착"
    }

    var body: some View {
        let color = WaytraceTheme.modeColor(journey.mode, subwayHex: journey.subway?.lineColorHex, scheme: colorScheme)

        HStack(alignment: .top, spacing: rowSpacing) {
            Group {
                if journey.mode == .walk {
                    DashedVerticalLine(color: color)
                } else {
                    Capsule().fill(color)
                }
            }
            .frame(width: 4)
            .frame(maxHeight: .infinity)
            .frame(width: spineWidth)

            VStack(alignment: .leading, spacing: 0) {
                Button {
                    if isSelected && hasDetail { onOpenDetail() } else { onSelect() }
                } label: {
                    HStack(alignment: .top, spacing: rowSpacing) {
                        DurationColumn(minutes: journey.durationMinutes)

                        VStack(alignment: .leading, spacing: 5) {
                            HStack(spacing: 6) {
                                ModeMark(journey: journey, color: color)
                                Text(identityText)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                Spacer(minLength: 6)
                                Text("식별 \(Text(journey.statusLabel).foregroundStyle(statusColor).fontWeight(.bold))")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }

                            titleText
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(.primary)
                                .multilineTextAlignment(.leading)
                                .lineLimit(2)

                            HStack(spacing: 14) {
                                endpoint(label: originLabel, time: journey.startTime, arrow: "arrow.up.right")
                                endpoint(label: destinationLabel, time: journey.endTime, arrow: "arrow.down.right")
                                Spacer(minLength: 0)
                                Text(GeoUtils.formatDistance(journey.distanceKm, unit: distanceUnit))
                                    .font(.figure(.caption, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(.vertical, 13)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if isSelected && hasDetail {
                    Button(action: onOpenDetail) {
                        HStack(spacing: 4) {
                            Text("상세 보기")
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.bold))
                        }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(color)
                        .padding(.leading, leadColumnWidth + rowSpacing)
                        .padding(.bottom, 13)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .background {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(isSelected ? color.opacity(0.10) : Color.clear)
                    .padding(.horizontal, -10)
            }
            .overlay(alignment: .bottom) {
                if !isSelected {
                    Divider()
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: isSelected)
    }

    private func endpoint(label: String, time: String, arrow: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: arrow)
                .font(.system(size: 8, weight: .heavy))
                .foregroundStyle(.white)
                .frame(width: 16, height: 16)
                .background(statusColor, in: Circle())
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(time)
                .font(.figure(.caption, weight: .bold))
                .foregroundStyle(statusColor)
        }
    }
}

// MARK: - Pieces

/// Small identity mark in front of the trip number, standing in for the airline logo in Flighty.
/// Flights show the airline code, trains the service code, buses the route number and subway the line number.
private struct ModeMark: View {
    let journey: JourneySegment
    let color: Color

    private var markText: String? {
        if let flight = journey.flight { return flight.airlineCode }
        if let train = journey.train { return train.trainType.shortCode }
        if let bus = journey.bus { return bus.routeNumber }
        if let subway = journey.subway {
            let digits = subway.lineName.filter(\.isNumber)
            return digits.isEmpty ? "M" : digits
        }
        return nil
    }

    private var markColor: Color {
        journey.flight != nil ? WaytraceTheme.deepNavy : color
    }

    var body: some View {
        if let markText {
            Text(markText)
                .font(.system(size: 10, weight: .heavy).monospacedDigit())
                .foregroundStyle(.white)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 4)
                .frame(minWidth: 20, minHeight: 20)
                .background(markColor, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        } else {
            Image(systemName: journey.mode.sfSymbol)
                .font(.caption.weight(.bold))
                .foregroundStyle(color)
                .frame(minWidth: 20, minHeight: 20)
        }
    }
}

/// Large duration with a small unit, like the hour count at the left of a Flighty row.
private struct DurationColumn: View {
    let minutes: Int

    var body: some View {
        let hours = minutes / 60
        let remainder = minutes % 60

        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text("\(hours > 0 ? hours : remainder)")
                    .font(.figure(.title2, weight: .semibold))
                Text(hours > 0 ? "h" : "min")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            if hours > 0 && remainder > 0 {
                Text("\(remainder) min")
                    .font(.figure(.caption2, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
            }
        }
        .frame(width: leadColumnWidth, alignment: .leading)
    }
}

private struct DashedVerticalLine: View {
    let color: Color

    var body: some View {
        GeometryReader { geo in
            Path { path in
                path.move(to: CGPoint(x: geo.size.width / 2, y: 0))
                path.addLine(to: CGPoint(x: geo.size.width / 2, y: geo.size.height))
            }
            .stroke(color, style: StrokeStyle(lineWidth: 3, lineCap: .round, dash: [0.1, 7]))
        }
    }
}
