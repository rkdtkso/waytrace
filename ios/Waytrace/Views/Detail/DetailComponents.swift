import SwiftUI

/// Shared layout for the bus, train and flight detail screens.
/// A map fills the top of the screen and the content slides over it as a rounded sheet.
/// Back and edit buttons live in the navigation bar, which gets Liquid Glass buttons and a
/// scroll edge effect on iOS 26 and a material background on earlier releases once content scrolls under it.
struct DetailScaffold<MapContent: View, Content: View>: View {
    let mapHeight: CGFloat
    var showsDemoBadge: Bool = false
    let onBack: () -> Void
    let onEdit: () -> Void
    @ViewBuilder let mapContent: MapContent
    @ViewBuilder let content: Content

    @Environment(\.colorScheme) private var colorScheme

    private let overlap: CGFloat = 28

    var body: some View {
        NavigationStack {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 0) {
                    mapContent
                        .frame(height: mapHeight)

                    VStack(alignment: .leading, spacing: 16) {
                        content
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 20)
                    .padding(.bottom, 56)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background {
                        GlowBackground()
                            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous))
                    }
                    .padding(.top, -overlap)
                }
            }
            #if DEBUG
            .defaultScrollAnchor(ProcessInfo.processInfo.environment["WAYTRACE_PREVIEW_SCROLL"] == "bottom" ? .bottom : .top)
            #endif
            .hardTopScrollEdge()
            .ignoresSafeArea(edges: .top)
            .background(WaytraceTheme.baseBackground(for: colorScheme))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: onBack) {
                        Image(systemName: "chevron.left")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(.primary)
                    }
                    .accessibilityLabel("타임라인으로 돌아가기")
                }
                if showsDemoBadge {
                    ToolbarItem(placement: .principal) {
                        Text("시연 데이터")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: onEdit) {
                        Text("수정")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(.primary)
                    }
                }
            }
        }
    }
}

/// Colour slab that opens the detail sheet. Its colour follows the identification status,
/// the way Flighty colours its banner by flight status.
struct DetailBanner: View {
    let eyebrow: String
    let title: String
    let status: String
    let statusSymbol: String
    let color: Color

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(eyebrow)
                .font(.caption.weight(.bold))
                .foregroundStyle(.white.opacity(0.78))
            Text(title)
                .font(.title2.weight(.bold))
                .foregroundStyle(.white)
            Label(status, systemImage: statusSymbol)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white.opacity(0.92))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(color, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .glossyEdge(in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.4 : 0.14), radius: 20, y: 8)
    }
}

struct ItineraryEndpoint {
    let code: String?
    let name: String
    let detail: String?
    let time: String
    let zone: String?
    let status: String
}

/// Origin and destination as large times on a vertical line, with a vehicle marker that travels along the line.
struct JourneyItinerary: View {
    let origin: ItineraryEndpoint
    let destination: ItineraryEndpoint
    let connectorText: String
    let color: Color
    let statusColor: Color
    let vehicleSymbol: String
    var vehicleRotation: Double = 0
    /// Position of the vehicle along the line from 0 to 1.
    var progress: Double = 0.5

    @Environment(\.colorScheme) private var colorScheme
    @ScaledMetric(relativeTo: .largeTitle) private var timeSize: CGFloat = 42

    private let dotSize: CGFloat = 12
    private let railWidth: CGFloat = 14
    private let connectorHeight: CGFloat = 84
    private let vehicleSize: CGFloat = 26

    var body: some View {
        let clampedProgress = max(0, min(1, progress))

        VStack(alignment: .leading, spacing: 0) {
            endpointRow(origin, isOrigin: true)

            HStack(alignment: .top, spacing: 16) {
                ZStack(alignment: .top) {
                    Rectangle()
                        .fill(Color.secondary.opacity(0.3))
                        .frame(width: 3)
                    Rectangle()
                        .fill(color)
                        .frame(width: 3, height: connectorHeight * clampedProgress)
                        .frame(maxHeight: .infinity, alignment: .top)
                    Image(systemName: vehicleSymbol)
                        .font(.system(size: 12, weight: .bold))
                        .rotationEffect(.degrees(vehicleRotation))
                        .foregroundStyle(.white)
                        .frame(width: vehicleSize, height: vehicleSize)
                        .background(color, in: Circle())
                        .offset(y: (connectorHeight - vehicleSize) * clampedProgress)
                }
                .frame(width: railWidth, height: connectorHeight)

                Text(connectorText)
                    .font(.figure(.footnote, weight: .medium))
                    .foregroundStyle(.secondary)
                    .frame(maxHeight: .infinity, alignment: .center)
            }
            .frame(height: connectorHeight)

            endpointRow(destination, isOrigin: false)
        }
        .waytraceCard()
    }

    private func endpointRow(_ endpoint: ItineraryEndpoint, isOrigin: Bool) -> some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(spacing: 0) {
                Circle()
                    .fill(isOrigin || progress >= 0.999 ? color : WaytraceTheme.cardBackground(for: colorScheme))
                    .overlay(Circle().stroke(color, lineWidth: 3))
                    .frame(width: dotSize, height: dotSize)
                    .padding(.top, 4)
                if isOrigin {
                    Rectangle()
                        .fill(color)
                        .frame(width: 3)
                        .frame(maxHeight: .infinity)
                }
            }
            .frame(width: railWidth)

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    if let code = endpoint.code {
                        Text(code)
                            .font(.footnote.weight(.bold))
                    }
                    Text(endpoint.name)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(endpoint.time)
                        .font(.system(size: timeSize, weight: .semibold).monospacedDigit())
                    if let zone = endpoint.zone {
                        Text(zone)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                }

                HStack(spacing: 8) {
                    StatusDot(text: endpoint.status, color: statusColor)
                    if let detail = endpoint.detail {
                        Text(detail)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Row of labelled values on a flat panel, like the terminal and gate panel in Flighty.
struct InfoPanel: View {
    let fields: [(label: String, value: String)]

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
                DataField(
                    label: field.label,
                    value: field.value,
                    valueFont: .figure(.headline, weight: .semibold)
                )
            }
        }
        .padding(18)
        .cardSurface()
    }
}

/// Selectable station or stop row on a vertical line, used by the bus and train detail screens.
struct StopRailRow: View {
    let title: String
    var tags: [String] = []
    var subtitle: String? = nil
    let time: String
    var secondaryTime: String? = nil
    let color: Color
    let isFirst: Bool
    let isLast: Bool
    let isEmphasized: Bool
    let isSelected: Bool
    let action: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Button(action: action) {
            HStack(spacing: 16) {
                VStack(spacing: 0) {
                    Rectangle()
                        .fill(isFirst ? Color.clear : color)
                        .frame(width: 3)
                    Circle()
                        .fill(isEmphasized ? color : WaytraceTheme.cardBackground(for: colorScheme))
                        .frame(width: isEmphasized ? 12 : 9, height: isEmphasized ? 12 : 9)
                        .overlay(Circle().stroke(color, lineWidth: 2.5))
                    Rectangle()
                        .fill(isLast ? Color.clear : color)
                        .frame(width: 3)
                }
                .frame(width: 14)

                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 8) {
                            Text(title)
                                .font(.body.weight(isEmphasized || isSelected ? .bold : .regular))
                                .foregroundStyle(isEmphasized || isSelected ? Color.primary : Color.secondary)
                            ForEach(tags, id: \.self) { tag in
                                Text(tag)
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(color)
                            }
                        }
                        if let subtitle {
                            Text(subtitle)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 8)
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(time)
                            .font(.figure(.subheadline, weight: isEmphasized ? .bold : .medium))
                            .foregroundStyle(isEmphasized ? Color.primary : Color.secondary)
                        if let secondaryTime {
                            Text(secondaryTime)
                                .font(.figure(.caption2, weight: .medium))
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.vertical, 11)
            }
            .padding(.horizontal, 6)
            .background(
                isSelected ? color.opacity(0.12) : Color.clear,
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

struct JourneyLookupButton: View {
    let journey: JourneySegment
    let title: String
    @Environment(WaytraceStore.self) private var store
    @State private var loading = false
    @State private var result: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                loading = true
                Task {
                    result = await store.enrichJourney(journey)
                    loading = false
                }
            } label: {
                HStack {
                    Text(title)
                    if loading { ProgressView() }
                }
            }
            .disabled(loading)
            if let result { Text(result).font(.footnote).foregroundStyle(.secondary) }
        }
    }
}
