import SwiftUI

// MARK: - Typography

extension Font {
    /// Tabular digits so times, distances and codes line up in columns. Scales with Dynamic Type.
    static func figure(_ style: Font.TextStyle, weight: Font.Weight = .semibold) -> Font {
        Font.system(style, design: .default, weight: weight).monospacedDigit()
    }
}

/// Small grey label that sits above a value, like the field captions in Flighty.
struct FieldLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.secondary)
            .textCase(.uppercase)
    }
}

/// Label above a value.
struct DataField: View {
    let label: String
    let value: String
    var alignment: HorizontalAlignment = .leading
    var valueFont: Font = .figure(.title3, weight: .semibold)

    var body: some View {
        VStack(alignment: alignment, spacing: 3) {
            FieldLabel(text: label)
            Text(value)
                .font(valueFont)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
    }
}

/// Status written as a coloured dot and short text instead of a filled badge.
struct StatusDot: View {
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 5) {
            Circle()
                .fill(color)
                .frame(width: 7, height: 7)
            Text(text)
                .font(.caption.weight(.semibold))
                .foregroundStyle(color)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Heading above a group of rows.
struct SectionHeader: View {
    let title: String
    var trailing: String? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.title3.weight(.bold))
            Spacer()
            if let trailing {
                Text(trailing)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

// MARK: - Liquid Glass surfaces

extension View {
    /// Applies Liquid Glass on iOS 26 and later and a blurred material on earlier releases.
    @ViewBuilder
    func glassSurface<S: Shape>(
        in shape: S,
        tint: Color? = nil,
        interactive: Bool = false,
        fallback: Material = .ultraThinMaterial
    ) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(Glass.regular.tint(tint).interactive(interactive), in: shape)
        } else {
            self
                .background(fallback, in: shape)
                .overlay(shape.stroke(Color.primary.opacity(0.08), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.14), radius: 14, y: 5)
        }
    }
}

extension View {
    /// Uses the opaque scroll edge effect under the navigation bar on iOS 26 so scrolled text does not show through.
    @ViewBuilder
    func hardTopScrollEdge() -> some View {
        if #available(iOS 26.0, *) {
            self.scrollEdgeEffectStyle(.hard, for: .top)
        } else {
            self
        }
    }
}

/// Lets neighbouring glass elements blend and share one render pass on iOS 26.
struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder var content: Content

    var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
    }
}

/// Round glass button that floats above the map.
struct GlassCircleButton: View {
    let systemImage: String
    let accessibilityLabel: String
    var isActive: Bool = false
    var size: CGFloat = 44
    let action: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: size * 0.38, weight: .semibold))
                .foregroundStyle(isActive ? WaytraceTheme.accent(for: colorScheme) : Color.primary)
                .frame(width: size, height: size)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassSurface(in: Circle(), interactive: true)
        .accessibilityLabel(accessibilityLabel)
    }
}

// MARK: - Frosted panels

/// How opaque a frosted panel is. Panels that carry long text use `.strong`.
enum PanelStrength {
    case regular
    case strong
}

/// Frosted panel in the style of Dayline's glass: a translucent fill over a blur,
/// a light edge that is brighter at the top left and darker at the bottom right,
/// a soft highlight in the top left corner and a wide, faint shadow. No hue is added.
private struct FrostedPanelStyle<S: Shape>: ViewModifier {
    let shape: S
    let strength: PanelStrength

    @Environment(\.colorScheme) private var colorScheme

    private var isDark: Bool { colorScheme == .dark }

    private var fillOpacity: Double {
        switch (strength, isDark) {
        case (.regular, false): return 0.62
        case (.strong, false): return 0.78
        case (.regular, true): return 0.55
        case (.strong, true): return 0.72
        }
    }

    private var edgeLight: LinearGradient {
        LinearGradient(
            stops: [
                .init(color: .white.opacity(isDark ? 0.42 : 0.75), location: 0),
                .init(color: .white.opacity(0.12), location: 0.3),
                .init(color: .black.opacity(0), location: 0.58),
                .init(color: .black.opacity(isDark ? 0.45 : 0.2), location: 1),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    func body(content: Content) -> some View {
        content
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    shape.fill(WaytraceTheme.cardBackground(for: colorScheme).opacity(fillOpacity))
                    shape.fill(
                        RadialGradient(
                            colors: [.white.opacity(isDark ? 0.09 : 0.28), .clear],
                            center: UnitPoint(x: 0.22, y: -0.08),
                            startRadius: 0,
                            endRadius: 280
                        )
                    )
                }
                .shadow(color: .black.opacity(isDark ? 0.45 : 0.12), radius: isDark ? 26 : 22, y: isDark ? 12 : 10)
            }
            .overlay {
                shape.stroke(edgeLight, lineWidth: 1)
            }
    }
}

extension View {
    /// Frosted panel in any shape.
    func frostedPanel<S: Shape>(in shape: S, strength: PanelStrength = .regular) -> some View {
        modifier(FrostedPanelStyle(shape: shape, strength: strength))
    }

    /// Frosted rounded panel.
    func cardSurface(radius: CGFloat = 20, strength: PanelStrength = .regular) -> some View {
        frostedPanel(in: RoundedRectangle(cornerRadius: radius, style: .continuous), strength: strength)
    }

    /// Padded frosted rounded panel.
    func waytraceCard(padding: CGFloat = 18, radius: CGFloat = 20, strength: PanelStrength = .regular) -> some View {
        self.padding(padding).cardSurface(radius: radius, strength: strength)
    }

    /// Light edge and corner highlight for solid coloured surfaces such as the detail banner.
    func glossyEdge<S: Shape>(in shape: S) -> some View {
        overlay {
            ZStack {
                shape.fill(
                    RadialGradient(
                        colors: [.white.opacity(0.22), .clear],
                        center: UnitPoint(x: 0.2, y: -0.1),
                        startRadius: 0,
                        endRadius: 260
                    )
                )
                shape.stroke(
                    LinearGradient(
                        stops: [
                            .init(color: .white.opacity(0.6), location: 0),
                            .init(color: .white.opacity(0.1), location: 0.35),
                            .init(color: .black.opacity(0), location: 0.6),
                            .init(color: .black.opacity(0.25), location: 1),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 1
                )
            }
            .allowsHitTesting(false)
        }
    }
}

/// Page background: a neutral base with a few large patches of white light that slowly drift,
/// so frosted panels have something to blur. Dayline uses coloured blobs here; Waytrace keeps them colourless.
struct GlowBackground: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drift = false

    var body: some View {
        let isDark = colorScheme == .dark
        let lightOpacity = isDark ? 0.10 : 0.95

        GeometryReader { geo in
            let width = geo.size.width
            let height = geo.size.height
            ZStack(alignment: .topLeading) {
                WaytraceTheme.baseBackground(for: colorScheme)

                glowSpot(diameter: width * 1.3, opacity: lightOpacity)
                    .position(x: width * 0.1, y: min(height * 0.12, 160) + (drift ? 24 : 0))
                glowSpot(diameter: width * 1.1, opacity: lightOpacity * 0.85)
                    .position(x: width * (drift ? 0.98 : 0.9), y: min(height * 0.45, 520))
                glowSpot(diameter: width * 1.2, opacity: lightOpacity * 0.7)
                    .position(x: width * 0.2, y: min(height * 0.85, 900) - (drift ? 30 : 0))
            }
            .frame(width: width, height: height)
            .clipped()
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 14).repeatForever(autoreverses: true)) {
                drift = true
            }
        }
    }

    private func glowSpot(diameter: CGFloat, opacity: Double) -> some View {
        Circle()
            .fill(
                RadialGradient(
                    colors: [.white.opacity(opacity), .white.opacity(opacity * 0.35), .clear],
                    center: .center,
                    startRadius: 0,
                    endRadius: diameter / 2
                )
            )
            .frame(width: diameter, height: diameter)
    }
}

/// Selectable filter, with the selected state shown as a grey fill.
struct FilterChip: View {
    let title: String
    var tint: Color? = nil
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let tint {
                    Circle()
                        .fill(tint)
                        .frame(width: 8, height: 8)
                }
                Text(title)
                    .font(.subheadline.weight(isSelected ? .bold : .medium))
                    .foregroundStyle(isSelected ? Color.primary : Color.secondary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(isSelected ? Color.primary.opacity(0.1) : Color.clear, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
