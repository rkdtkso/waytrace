import SwiftUI

/// One recorded day, laid out like a row in Flighty's flight list.
struct DayRow: View {
    let day: DayTimeline
    let distanceUnit: DistanceUnit
    let action: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    private var dayNumber: String {
        String(day.date.suffix(2).drop(while: { $0 == "0" }))
    }

    private var modes: [TransportMode] {
        Array(Set(day.journeys.map(\.mode))).sorted { $0.rawValue < $1.rawValue }
    }

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(dayNumber)
                        .font(.figure(.title, weight: .semibold))
                    Text(day.weekdayLabel)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                .frame(width: 46, alignment: .leading)

                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Text("구간 \(day.journeys.count)개 · \(GeoUtils.formatDistance(day.totalDistanceKm, unit: distanceUnit)) · \(GeoUtils.formatDuration(day.totalDurationMinutes))")
                            .font(.figure(.caption, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer(minLength: 6)
                        ForEach(modes) { mode in
                            Image(systemName: mode.sfSymbol)
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(WaytraceTheme.modeColor(mode, scheme: colorScheme))
                        }
                    }

                    Text(day.title)
                        .font(.body.weight(.bold))
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)

                    Text(day.summaryRoute)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Divider().padding(.leading, 60).opacity(0.7)
        }
    }
}
