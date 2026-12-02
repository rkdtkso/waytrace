import CoreLocation
import MapKit
import SwiftUI

struct ExtraMapLine: Identifiable, Hashable {
    var id: String
    var coordinates: [GeoPoint]
    var colorHex: String
    var dashed: Bool = false
    var width: CGFloat = 3.0
    var opacity: Double = 0.92
}

struct MapPinMarker: Identifiable, Hashable {
    enum Kind: Hashable {
        case origin
        case destination
        case stop
        case highlight
    }

    var id: String
    var coordinate: GeoPoint
    var label: String
    var colorHex: String
    var kind: Kind
}

struct PlaybackMapMarker: Equatable {
    var coordinate: GeoPoint
    var bearing: Double
    var isFlight: Bool
}

struct WaytraceMapView: View {
    @Environment(\.colorScheme) private var colorScheme

    var segments: [JourneySegment]
    var stays: [StayRecord] = []
    var markers: [MapPinMarker] = []
    var extraLines: [ExtraMapLine] = []
    var selectedSegmentId: String? = nil
    var highlightedCoordinate: GeoPoint? = nil
    var playbackMarker: PlaybackMapMarker? = nil
    var mapStylePreference: MapStylePreference = .minimal
    var bottomOffsetFactor: Double = 0.0
    var topOffsetFactor: Double = 0.0
    var thinOverviewMode: Bool = false
    var dimUnselected: Bool = true
    var showUserLocation: Bool = false

    var fitCoordinatesOverride: [GeoPoint]? = nil
    var fitKey: String = ""
    var fitAllTrigger: Int = 0
    var focusCoordinateTrigger: (id: Int, coordinate: GeoPoint)? = nil

    var onSelectSegment: ((String) -> Void)? = nil
    var onSelectMarker: ((String) -> Void)? = nil

    @State private var cameraPosition: MapCameraPosition = .automatic
    @State private var currentRegion: MKCoordinateRegion?

    private var resolvedMapStyle: MapStyle {
        switch mapStylePreference {
        case .minimal:
            return .standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll)
        case .standard:
            return .standard(elevation: .realistic, emphasis: .automatic)
        case .hybrid:
            return .hybrid(elevation: .realistic)
        }
    }

    private var computedFitKey: String {
        if !fitKey.isEmpty {
            return "\(fitKey)-\(Int((bottomOffsetFactor * 100).rounded()))"
        }
        let segIds = segments.map(\.id).joined(separator: ",")
        return "\(segIds)|\(selectedSegmentId ?? "")|\(Int((bottomOffsetFactor * 100).rounded()))"
    }

    var body: some View {
        MapReader { mapProxy in
            Map(position: $cameraPosition) {
                if showUserLocation {
                    UserAnnotation()
                }

                // Route halo casings (non-walk, non-overview)
                if !thinOverviewMode {
                    ForEach(segments.filter { $0.mode != .walk && $0.coordinates.count >= 2 }) { seg in
                        MapPolyline(coordinates: seg.coordinates.map(\.clCoordinate))
                            .stroke(
                                casingColor.opacity(segmentOpacity(for: seg)),
                                style: StrokeStyle(
                                    lineWidth: segmentWidth(for: seg) + 3.4,
                                    lineCap: .round,
                                    lineJoin: .round
                                )
                            )
                    }
                }

                // Main colored multi-modal polylines
                ForEach(segments.filter { $0.coordinates.count >= 2 }) { seg in
                    MapPolyline(coordinates: seg.coordinates.map(\.clCoordinate))
                        .stroke(
                            segmentColor(for: seg).opacity(segmentOpacity(for: seg)),
                            style: StrokeStyle(
                                lineWidth: segmentWidth(for: seg),
                                lineCap: .round,
                                lineJoin: .round,
                                dash: seg.mode == .walk ? [5, 5] : []
                            )
                        )
                }

                // Extra overlay polylines (GPS trace comparison / remaining flight arc)
                ForEach(extraLines.filter { $0.coordinates.count >= 2 }) { line in
                    MapPolyline(coordinates: line.coordinates.map(\.clCoordinate))
                        .stroke(
                            Color(hex: line.colorHex).opacity(line.opacity),
                            style: StrokeStyle(
                                lineWidth: line.width,
                                lineCap: .round,
                                lineJoin: .round,
                                dash: line.dashed ? [6, 5] : []
                            )
                        )
                }

                // Stay dots
                ForEach(Array(stays.enumerated()), id: \.element.id) { idx, stay in
                    Annotation("", coordinate: stay.coordinate.clCoordinate, anchor: .center) {
                        Circle()
                            .fill(colorScheme == .dark ? Color(hex: "#1B1D24") : Color.white)
                            .frame(width: (idx == 0 || idx == stays.count - 1) ? 12 : 9, height: (idx == 0 || idx == stays.count - 1) ? 12 : 9)
                            .overlay(
                                Circle().stroke(
                                    (idx == 0 || idx == stays.count - 1) ? WaytraceTheme.accent(for: colorScheme) : WaytraceTheme.deepNavy,
                                    lineWidth: (idx == 0 || idx == stays.count - 1) ? 2.5 : 2
                                )
                            )
                            .shadow(color: .black.opacity(0.22), radius: 2, y: 1)
                    }
                }

                // Custom pins (stations, stops, airports)
                ForEach(markers) { marker in
                    Annotation("", coordinate: marker.coordinate.clCoordinate, anchor: .bottom) {
                        Button {
                            onSelectMarker?(marker.id)
                        } label: {
                            VStack(spacing: 3) {
                                if marker.kind != .stop && !marker.label.isEmpty {
                                    Text(marker.label)
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(.primary)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                                .stroke(WaytraceTheme.hairlineBorder(for: colorScheme), lineWidth: 0.5)
                                        )
                                }
                                Circle()
                                    .fill(
                                        marker.kind == .highlight
                                            ? Color(hex: marker.colorHex)
                                            : (colorScheme == .dark ? Color(hex: "#1B1D24") : Color.white)
                                    )
                                    .frame(width: marker.kind != .stop ? 12 : 8, height: marker.kind != .stop ? 12 : 8)
                                    .overlay(
                                        Circle().stroke(Color(hex: marker.colorHex), lineWidth: marker.kind != .stop ? 2.5 : 2)
                                    )
                                    .shadow(color: .black.opacity(0.22), radius: 2, y: 1)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }

                // Highlighted coordinate pulse
                if let highlighted = highlightedCoordinate {
                    Annotation("", coordinate: highlighted.clCoordinate, anchor: .center) {
                        ZStack {
                            Circle()
                                .fill(WaytraceTheme.accent(for: colorScheme).opacity(0.24))
                                .frame(width: 24, height: 24)
                            Circle()
                                .fill(WaytraceTheme.accent(for: colorScheme))
                                .frame(width: 11, height: 11)
                                .overlay(Circle().stroke(Color.white, lineWidth: 2))
                        }
                    }
                }

                // Playback moving marker (airplane or beacon)
                if let playback = playbackMarker {
                    Annotation("", coordinate: playback.coordinate.clCoordinate, anchor: .center) {
                        if playback.isFlight {
                            ZStack {
                                Circle()
                                    .fill(WaytraceTheme.modeColor(.flight, scheme: colorScheme).opacity(0.22))
                                    .frame(width: 34, height: 34)
                                Image(systemName: "airplane")
                                    .font(.system(size: 17, weight: .bold))
                                    .foregroundStyle(WaytraceTheme.modeColor(.flight, scheme: colorScheme))
                                    .shadow(color: .white.opacity(0.85), radius: 1.5)
                                    .rotationEffect(.degrees(playback.bearing - 90))
                            }
                        } else {
                            ZStack {
                                Circle()
                                    .fill(Color.white.opacity(0.35))
                                    .frame(width: 30, height: 30)
                                Circle()
                                    .fill(Color.white)
                                    .frame(width: 16, height: 16)
                                    .overlay(Circle().stroke(WaytraceTheme.accent(for: colorScheme), lineWidth: 4.5))
                                    .shadow(color: .black.opacity(0.28), radius: 3, y: 1)
                            }
                        }
                    }
                }
            }
            .mapStyle(resolvedMapStyle)
            .mapControlVisibility(.hidden)
            .onMapCameraChange(frequency: .onEnd) { context in
                currentRegion = context.region
            }
            .onAppear {
                fitRoutes(animated: false)
            }
            .onChange(of: computedFitKey) { _, _ in
                fitRoutes(animated: true)
            }
            .onChange(of: fitAllTrigger) { _, _ in
                fitAllRoutes(animated: true)
            }
            .onChange(of: focusCoordinateTrigger?.id) { _, _ in
                if let coord = focusCoordinateTrigger?.coordinate {
                    let region = MKCoordinateRegion(
                        center: coord.clCoordinate,
                        span: MKCoordinateSpan(latitudeDelta: 0.04, longitudeDelta: 0.04)
                    )
                    withAnimation(.easeInOut(duration: 0.45)) {
                        cameraPosition = .region(region)
                    }
                }
            }
            .onChange(of: highlightedCoordinate) { _, newCoord in
                if let coord = newCoord {
                    let region = MKCoordinateRegion(
                        center: coord.clCoordinate,
                        span: MKCoordinateSpan(latitudeDelta: 0.06, longitudeDelta: 0.06)
                    )
                    withAnimation(.easeInOut(duration: 0.4)) {
                        cameraPosition = .region(region)
                    }
                } else {
                    fitRoutes(animated: true)
                }
            }
            .onTapGesture { screenPoint in
                selectSegment(at: screenPoint, using: mapProxy)
            }
        }
    }

    private var casingColor: Color {
        colorScheme == .dark ? Color(hex: "#0B0C0F").opacity(0.88) : Color.white.opacity(0.92)
    }

    private func segmentColor(for seg: JourneySegment) -> Color {
        WaytraceTheme.modeColor(seg.mode, subwayHex: seg.subway?.lineColorHex, scheme: colorScheme)
    }

    private func segmentOpacity(for seg: JourneySegment) -> Double {
        if thinOverviewMode { return 0.58 }
        if dimUnselected, let selected = selectedSegmentId {
            return seg.id == selected ? 1.0 : 0.24
        }
        return 0.96
    }

    private func segmentWidth(for seg: JourneySegment) -> CGFloat {
        if thinOverviewMode {
            return seg.mode == .flight ? 2.4 : 2.6
        }
        if selectedSegmentId == seg.id {
            return 5.4
        }
        return seg.mode == .walk ? 2.8 : 4.0
    }

    private func fitRoutes(animated: Bool) {
        var pts: [CLLocationCoordinate2D] = []
        if let override = fitCoordinatesOverride, !override.isEmpty {
            pts = override.map(\.clCoordinate)
        } else {
            if let selId = selectedSegmentId,
               let seg = segments.first(where: { $0.id == selId }) {
                pts = seg.coordinates.map(\.clCoordinate)
            }
            if pts.isEmpty {
                pts = segments.flatMap { $0.coordinates.map(\.clCoordinate) }
                    + stays.map(\.coordinate.clCoordinate)
                    + markers.map(\.coordinate.clCoordinate)
            }
        }
        guard !pts.isEmpty else { return }

        let region = GeoUtils.regionFitting(
            coordinates: pts,
            bottomOffsetFactor: bottomOffsetFactor,
            topOffsetFactor: topOffsetFactor
        )
        if animated {
            withAnimation(.easeInOut(duration: 0.45)) {
                cameraPosition = .region(region)
            }
        } else {
            cameraPosition = .region(region)
        }
    }

    private func fitAllRoutes(animated: Bool) {
        let pts = segments.flatMap { $0.coordinates.map(\.clCoordinate) }
            + stays.map(\.coordinate.clCoordinate)
        guard !pts.isEmpty else { return }
        let region = GeoUtils.regionFitting(
            coordinates: pts,
            bottomOffsetFactor: bottomOffsetFactor,
            topOffsetFactor: topOffsetFactor
        )
        if animated {
            withAnimation(.easeInOut(duration: 0.45)) {
                cameraPosition = .region(region)
            }
        } else {
            cameraPosition = .region(region)
        }
    }

    private func selectSegment(at screenPoint: CGPoint, using mapProxy: MapProxy) {
        guard let onSelectSegment,
              let tappedCoordinate = mapProxy.convert(screenPoint, from: .local) else { return }

        let visibleLatitudeSpan = currentRegion?.span.latitudeDelta ?? 0.05
        let hitDistance = visibleLatitudeSpan * 0.035

        var nearestSegment: (id: String, distance: Double)?
        for segment in segments {
            let distance = GeoUtils.distanceInDegrees(from: tappedCoordinate, toPolyline: segment.coordinates)
            if distance < hitDistance && distance < (nearestSegment?.distance ?? .infinity) {
                nearestSegment = (segment.id, distance)
            }
        }
        if let nearestSegment {
            onSelectSegment(nearestSegment.id)
        }
    }
}
