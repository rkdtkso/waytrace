import SwiftUI

enum WaytraceTheme {
    static let appleBlue = Color(hex: "#007AFF")
    static let darkBlue = Color(hex: "#0A84FF")
    static let deepNavy = Color(hex: "#10243E")
    static let emerald = Color(hex: "#22A06B")
    static let amber = Color(hex: "#D97706")

    static func accent(for scheme: ColorScheme) -> Color {
        scheme == .dark ? darkBlue : appleBlue
    }

    /// Page background under the white light patches. Neutral grey in light mode and near black in dark mode.
    static func baseBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: "#0A0B0F") : Color(hex: "#E9EAEE")
    }

    /// Tile placed inside a panel.
    static func secondaryBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color.white.opacity(0.07) : Color.white.opacity(0.6)
    }

    /// Fill colour of a frosted panel before its opacity is applied.
    static func cardBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(hex: "#16181E") : Color.white
    }

    static func hairlineBorder(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color.white.opacity(0.12) : Color.black.opacity(0.10)
    }

    /// Colour of the identification status, shown as small coloured text.
    static func confidenceColor(_ level: ConfidenceLevel, scheme: ColorScheme) -> Color {
        switch level {
        case .confirmed: return emerald
        case .high: return accent(for: scheme)
        case .estimated: return amber
        case .unconfirmed: return Color.secondary
        }
    }

    /// Deep tone of the confidence colour, used as the background of the detail banner.
    static func confidenceBannerColor(_ level: ConfidenceLevel) -> Color {
        switch level {
        case .confirmed: return Color(hex: "#0E6B47")
        case .high: return Color(hex: "#0B4FB3")
        case .estimated: return Color(hex: "#9A5204")
        case .unconfirmed: return Color(hex: "#4B5563")
        }
    }

    static func bannerColor(for journey: JourneySegment) -> Color {
        confidenceBannerColor(journey.userCorrected ? .confirmed : journey.confidence)
    }

    static func modeColor(_ mode: TransportMode, subwayHex: String? = nil, scheme: ColorScheme = .light) -> Color {
        switch mode {
        case .walk, .unknown:
            return scheme == .dark ? Color(hex: "#98989F") : Color(hex: "#8E8E93")
        case .bus:
            return scheme == .dark ? Color(hex: "#2997FF") : Color(hex: "#007AFF")
        case .train:
            return scheme == .dark ? Color(hex: "#9B7BFF") : Color(hex: "#7B4DFF")
        case .subway:
            if let hex = subwayHex {
                return Color(hex: hex)
            }
            return scheme == .dark ? Color(hex: "#22C55E") : Color(hex: "#00A84D")
        case .flight:
            return scheme == .dark ? Color(hex: "#38D4F5") : Color(hex: "#00B4D8")
        case .car:
            return scheme == .dark ? Color(hex: "#2DD4BF") : Color(hex: "#0D9488")
        }
    }
}

extension Color {
    init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        let a, r, g, b: UInt64
        switch cleaned.count {
        case 6:
            (a, r, g, b) = (255, int >> 16, (int >> 8) & 0xFF, int & 0xFF)
        case 8:
            (a, r, g, b) = (int >> 24, (int >> 16) & 0xFF, (int >> 8) & 0xFF, int & 0xFF)
        default:
            (a, r, g, b) = (255, 0, 122, 255)
        }
        self.init(
            .sRGB,
            red: Double(r) / 255.0,
            green: Double(g) / 255.0,
            blue: Double(b) / 255.0,
            opacity: Double(a) / 255.0
        )
    }
}
