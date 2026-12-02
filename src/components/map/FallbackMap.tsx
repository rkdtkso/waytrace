import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Coordinate, JourneySegment, PaletteId, StayRecord, TransportMode } from '../../types/waytrace'
import { getModeColor } from '../../data/geoUtils'
import { journeyPaths, journeyMapCoordinates, roadExtentKey, routeLineWidth } from '../../data/journeyGeometry'

export interface PlaybackMarkerState {
  coordinate: Coordinate
  bearing: number
  isFlight: boolean
  mode?: TransportMode
  label?: string
}

export interface ExtraOverlayLine {
  id: string
  coordinates: Coordinate[]
  color: string
  dashed?: boolean
  width?: number
  opacity?: number
}

export interface MapMarkerPin {
  id: string
  coordinate: Coordinate
  label?: string
  color?: string
  kind?: 'origin' | 'destination' | 'stop' | 'stay' | 'highlight' | 'live'
}

export interface TimelineMapHandle {
  zoomIn: () => void
  zoomOut: () => void
  fitAll: () => void
  flyToCoordinate: (coord: Coordinate, zoom?: number) => void
}

export interface TimelineMapProps {
  segments: JourneySegment[]
  stays?: StayRecord[]
  markers?: MapMarkerPin[]
  extraLines?: ExtraOverlayLine[]
  selectedSegmentId?: string | null
  onSelectSegment?: (segmentId: string) => void
  onSelectMarker?: (markerId: string) => void
  bottomPadding?: number
  /** Space for a control the page floats above the map, added to the space the layout already reserves. */
  extraBottomPadding?: number
  topPadding?: number
  leftPadding?: number
  rightPadding?: number
  playbackMarker?: PlaybackMarkerState | null
  highlightedCoordinate?: Coordinate | null
  focusedPlace?: { title: string; coordinate: Coordinate } | null
  imagerySource?: 'esri' | 'vworld'
  /** Keep a cached map mounted without background navigation or playback. */
  active?: boolean
  isDark?: boolean
  paletteId?: PaletteId
  mapStyle?: 'minimal' | 'standard' | 'dark'
  /** Forest/sage basemap for the timeline workspace; detail maps keep their normal style. */
  workspace?: boolean
  satellite?: boolean
  tilted?: boolean
  dimUnselected?: boolean
  thinOverviewMode?: boolean
  interactive?: boolean
  fitCoordinates?: Coordinate[]
  fitKey?: string
}

// Simplified authentic Korea + Japan coastlines for offline/non-WebGL fallback
const KOREA_COAST: Coordinate[] = [
  [126.7, 37.8],
  [126.3, 37.45],
  [126.55, 36.9],
  [126.15, 36.65],
  [126.45, 36.1],
  [126.35, 35.15],
  [126.25, 34.55],
  [127.05, 34.45],
  [127.85, 34.78],
  [128.65, 35.05],
  [129.18, 35.16],
  [129.45, 35.5],
  [129.55, 36.05],
  [129.4, 36.85],
  [129.1, 37.45],
  [128.6, 38.25],
  [127.6, 38.35],
  [126.7, 37.8],
]

const JEJU_COAST: Coordinate[] = [
  [126.18, 33.3],
  [126.55, 33.52],
  [126.95, 33.48],
  [126.85, 33.24],
  [126.45, 33.22],
  [126.18, 33.3],
]

const JAPAN_WEST_COAST: Coordinate[] = [
  [130.3, 33.6],
  [130.9, 34.0],
  [132.4, 34.35],
  [133.9, 34.55],
  [135.18, 34.68],
  [135.48, 34.65],
  [135.2, 34.3],
  [135.15, 33.9],
  [135.8, 33.45],
  [136.8, 34.65],
  [137.7, 34.7],
  [139.7, 35.6],
  [140.4, 36.4],
  [139.0, 37.9],
  [136.9, 37.1],
  [135.3, 35.6],
  [133.1, 35.5],
  [131.0, 34.4],
  [130.3, 33.6],
]

const SHIKOKU_COAST: Coordinate[] = [
  [132.1, 33.4],
  [133.0, 34.0],
  [134.5, 34.2],
  [134.7, 33.7],
  [133.5, 33.4],
  [132.4, 33.0],
  [132.1, 33.4],
]

const KYUSHU_COAST: Coordinate[] = [
  [130.1, 33.4],
  [130.9, 33.9],
  [131.6, 33.2],
  [131.4, 31.8],
  [130.6, 31.2],
  [129.8, 32.5],
  [130.1, 33.4],
]

const CITY_ANCHORS: { name: string; coord: Coordinate; minSpan?: number }[] = [
  { name: '서울', coord: [126.978, 37.5665] },
  { name: '인천', coord: [126.44, 37.46] },
  { name: '대전', coord: [127.434, 36.332] },
  { name: '대구', coord: [128.628, 35.879] },
  { name: '울산', coord: [129.311, 35.538] },
  { name: '부산', coord: [129.075, 35.179] },
  { name: '오사카', coord: [135.502, 34.693] },
]

function lngToMercX(lng: number): number {
  return (lng + 180) / 360
}

function latToMercY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180)
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin))
  return 0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)
}

export const FallbackMap = forwardRef<TimelineMapHandle, TimelineMapProps>(function FallbackMap(
  {
    segments,
    stays = [],
    markers = [],
    extraLines = [],
    selectedSegmentId,
    onSelectSegment,
    onSelectMarker,
    bottomPadding = 0,
    topPadding = 56,
    playbackMarker,
    highlightedCoordinate,
    isDark = false,
    dimUnselected = true,
    thinOverviewMode = false,
    interactive = true,
    fitCoordinates,
    fitKey,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 393, height: 500 })
  const [view, setView] = useState({ centerLng: 127.8, centerLat: 36.4, zoom: 7 })
  const dragRef = useRef<{ active: boolean; x: number; y: number; lng: number; lat: number }>({
    active: false,
    x: 0,
    y: 0,
    lng: 127.8,
    lat: 36.4,
  })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height })
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const collectPoints = useCallback((): Coordinate[] => {
    const pts: Coordinate[] = []
    if (selectedSegmentId) {
      const seg = segments.find((s) => s.id === selectedSegmentId)
      if (seg) pts.push(...journeyMapCoordinates(seg))
    }
    if (pts.length === 0) {
      segments.forEach((s) => pts.push(...journeyMapCoordinates(s)))
      stays.forEach((st) => pts.push(st.coordinate))
      markers.forEach((m) => pts.push(m.coordinate))
      extraLines.forEach((l) => pts.push(...l.coordinates))
    }
    if (pts.length === 0) {
      pts.push([126.97, 37.55], [129.13, 35.55])
    }
    return pts
  }, [segments, stays, markers, extraLines, selectedSegmentId])

  const fitBoundsToPoints = useCallback(
    (pts: Coordinate[]) => {
      if (pts.length === 0) return
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const [lng, lat] of pts) {
        const mx = lngToMercX(lng)
        const my = latToMercY(lat)
        if (mx < minX) minX = mx
        if (mx > maxX) maxX = mx
        if (my < minY) minY = my
        if (my > maxY) maxY = my
      }

      const availW = Math.max(120, size.width - 72)
      const availH = Math.max(120, size.height - topPadding - bottomPadding - 52)

      const dx = Math.max(0.00018, maxX - minX)
      const dy = Math.max(0.00018, maxY - minY)

      const scaleX = availW / (dx * 256)
      const scaleY = availH / (dy * 256)
      const scale = Math.min(scaleX, scaleY)
      const zoom = Math.max(4.4, Math.min(15.2, Math.log2(scale)))

      const midX = (minX + maxX) / 2
      const midY = (minY + maxY) / 2

      // Shift visual center upward when bottomPadding is large
      const worldSize = 256 * Math.pow(2, zoom)
      const verticalShiftPx = (bottomPadding - topPadding) / 2
      const shiftedY = midY + verticalShiftPx / worldSize

      const centerLng = midX * 360 - 180
      const n = Math.PI - 2 * Math.PI * shiftedY
      const centerLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))

      setView({ centerLng, centerLat, zoom })
    },
    [size.width, size.height, topPadding, bottomPadding]
  )

  const boundsTargetKey = useMemo(
    () =>
      [fitKey ?? `${segments.map((s) => s.id).join(',')}|${stays.map((st) => st.id).join(',')}|${selectedSegmentId ?? ''}|${bottomPadding}|${size.width}x${size.height}`, roadExtentKey(segments)].join('|'),
    [fitKey, segments, stays, selectedSegmentId, bottomPadding, size.width, size.height]
  )

  useEffect(() => {
    const pts = fitCoordinates && fitCoordinates.length > 0 ? fitCoordinates : collectPoints()
    fitBoundsToPoints(pts)
  }, [boundsTargetKey])

  useEffect(() => {
    if (!highlightedCoordinate) return
    setView((prev) => ({
      ...prev,
      centerLng: highlightedCoordinate[0],
      centerLat: highlightedCoordinate[1],
      zoom: Math.max(prev.zoom, 10.5),
    }))
  }, [highlightedCoordinate])

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => setView((v) => ({ ...v, zoom: Math.min(17, v.zoom + 0.9) })),
      zoomOut: () => setView((v) => ({ ...v, zoom: Math.max(3.5, v.zoom - 0.9) })),
      fitAll: () => {
        const allPts: Coordinate[] = []
        segments.forEach((s) => allPts.push(...journeyMapCoordinates(s)))
        stays.forEach((st) => allPts.push(st.coordinate))
        fitBoundsToPoints(allPts.length ? allPts : collectPoints())
      },
      flyToCoordinate: (coord: Coordinate, zoom = 13) => {
        setView({ centerLng: coord[0], centerLat: coord[1], zoom })
      },
    }),
    [segments, stays, fitBoundsToPoints, collectPoints]
  )

  const project = useCallback(
    (coord: Coordinate): [number, number] => {
      const worldSize = 256 * Math.pow(2, view.zoom)
      const cx = lngToMercX(view.centerLng) * worldSize
      const cy = latToMercY(view.centerLat) * worldSize
      const px = lngToMercX(coord[0]) * worldSize - cx + size.width / 2
      const py = latToMercY(coord[1]) * worldSize - cy + size.height / 2
      return [px, py]
    },
    [view, size.width, size.height]
  )

  const toPath = useCallback(
    (coords: Coordinate[], close = false) => {
      if (coords.length === 0) return ''
      return (
        coords
          .map((c, idx) => {
            const [x, y] = project(c)
            return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(' ') + (close ? ' Z' : '')
      )
    },
    [project]
  )

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!interactive) return
    dragRef.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      lng: view.centerLng,
      lat: view.centerLat,
    }
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!interactive || !dragRef.current.active) return
    const dx = e.clientX - dragRef.current.x
    const dy = e.clientY - dragRef.current.y
    const worldSize = 256 * Math.pow(2, view.zoom)
    const startX = lngToMercX(dragRef.current.lng) * worldSize
    const startY = latToMercY(dragRef.current.lat) * worldSize
    const nx = (startX - dx) / worldSize
    const ny = (startY - dy) / worldSize
    const nextLng = nx * 360 - 180
    const n = Math.PI - 2 * Math.PI * ny
    const nextLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
    setView((v) => ({ ...v, centerLng: nextLng, centerLat: nextLat }))
  }

  const handlePointerUp = () => {
    dragRef.current.active = false
  }

  const coastPaths = useMemo(
    () => [
      toPath(KOREA_COAST, true),
      toPath(JEJU_COAST, true),
      toPath(JAPAN_WEST_COAST, true),
      toPath(SHIKOKU_COAST, true),
      toPath(KYUSHU_COAST, true),
    ],
    [toPath]
  )

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onWheel={(e) => {
        if (!interactive) return
        const delta = e.deltaY > 0 ? -0.45 : 0.45
        setView((v) => ({ ...v, zoom: Math.max(3.5, Math.min(17, v.zoom + delta)) }))
      }}
      className="relative w-full h-full overflow-hidden touch-none"
      style={{ backgroundColor: 'var(--wt-map-water)' }}
    >
      <svg width={size.width} height={size.height} className="block w-full h-full">
        {/* Subtle Cartographic Grid */}
        <defs>
          <pattern id="wt-map-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path
              d="M 48 0 L 0 0 0 48"
              fill="none"
              stroke="var(--wt-map-grid)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width={size.width} height={size.height} fill="url(#wt-map-grid)" />

        {/* Simplified Korea & Japan Landmasses */}
        {coastPaths.map((d, idx) => (
          <path
            key={idx}
            d={d}
            fill="var(--wt-map-land)"
            stroke="var(--wt-map-coast)"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        ))}

        {/* City reference labels */}
        {CITY_ANCHORS.map((city) => {
          const [cx, cy] = project(city.coord)
          if (cx < -30 || cx > size.width + 30 || cy < -30 || cy > size.height + 30) {
            return null
          }
          return (
            <g key={city.name} transform={`translate(${cx}, ${cy})`} className="pointer-events-none">
              <circle r="2" fill={isDark ? 'rgba(255,255,255,0.28)' : 'rgba(20,20,22,0.24)'} />
              <text
                x="5"
                y="3"
                fontSize="12"
                fontWeight="600"
                fill={isDark ? 'rgba(255,255,255,0.42)' : 'rgba(20,20,22,0.42)'}
              >
                {city.name}
              </text>
            </g>
          )
        })}

        {/* Extra overlay lines (e.g. GPS trace comparison or remaining dashed flight arc) */}
        {extraLines.map((line) => (
          <path
            key={line.id}
            d={toPath(line.coordinates)}
            fill="none"
            stroke={line.color}
            strokeWidth={line.width ?? 3}
            strokeDasharray={line.dashed ? '6 5' : undefined}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={line.opacity ?? 0.9}
          />
        ))}

        {/* Journey Route Casings + Polylines */}
        {segments.map((seg) => {
          const isSelected = selectedSegmentId === seg.id
          const hasSelection = Boolean(selectedSegmentId)
          const opacity = thinOverviewMode
            ? 0.82
            : dimUnselected && hasSelection && !isSelected
            ? 0.22
            : 0.96
          const color = getModeColor(seg.mode, seg.subway?.lineColor, isDark)
          const strokeWidth = routeLineWidth(seg.mode, { selected: isSelected, overview: thinOverviewMode })
          const d = journeyPaths(seg).map(path => toPath(path)).join(' ')
          if (!d) return null
          return (
            <g
              key={seg.id}
              data-journey-id={seg.id}
              data-route-source={seg.geometry?.source ?? 'legacy'}
              onClick={(e) => {
                e.stopPropagation()
                onSelectSegment?.(seg.id)
              }}
              className={onSelectSegment ? 'cursor-pointer' : undefined}
            >
              {/* Invisible wider hit target for reliable mobile touch */}
              <path d={d} fill="none" stroke="transparent" strokeWidth="18" />
              {!thinOverviewMode && seg.mode !== 'walk' && (
                <path
                  d={d}
                  fill="none"
                  stroke={isDark ? 'rgba(11,12,15,0.85)' : 'rgba(255,255,255,0.92)'}
                  strokeWidth={strokeWidth + 3.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={opacity}
                />
              )}
              <path
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={strokeWidth}
                strokeDasharray={seg.mode === 'walk' ? '0.1 6' : seg.geometry?.source === 'road' || seg.geometry?.source === 'rail' ? '8 5' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={opacity}
              />
              {/* A train carries a dashed line down its middle, like a railway on a map. */}
              {seg.mode === 'train' && !(seg.geometry?.source === 'road' || seg.geometry?.source === 'rail') && (
                <path
                  d={d}
                  fill="none"
                  stroke={isDark ? 'rgba(22,24,30,0.9)' : 'rgba(255,255,255,0.9)'}
                  strokeWidth={strokeWidth * 0.42}
                  strokeDasharray="5 5"
                  strokeLinejoin="round"
                  opacity={opacity}
                />
              )}
            </g>
          )
        })}

        {/* Stay / Origin / Stop Markers */}
        {stays.map((st, idx) => {
          const [x, y] = project(st.coordinate)
          const isEndpoint = idx === 0 || idx === stays.length - 1
          return (
            <g key={st.id} transform={`translate(${x}, ${y})`}>
              <circle
                r={isEndpoint ? 5.5 : 4}
                fill="var(--wt-bg-card)"
                stroke={isEndpoint ? 'var(--wt-text-secondary)' : 'var(--wt-text-tertiary)'}
                strokeWidth={isEndpoint ? 2.5 : 2}
              />
              {view.zoom >= 6.2 && (
                <text
                  x="8"
                  y="3"
                  fontSize="12"
                  fontWeight="600"
                  fill="var(--wt-text-primary)"
                  stroke="var(--wt-bg-card)"
                  strokeWidth="2.5"
                  paintOrder="stroke"
                >
                  {st.placeName.split(' (')[0]}
                </text>
              )}
            </g>
          )
        })}

        {markers.map((m) => {
          const [x, y] = project(m.coordinate)
          const isSpecial = m.kind === 'origin' || m.kind === 'destination' || m.kind === 'highlight' || m.kind === 'live'
          return (
            <g
              key={m.id}
              transform={`translate(${x}, ${y})`}
              onClick={(e) => {
                e.stopPropagation()
                onSelectMarker?.(m.id)
              }}
              className={onSelectMarker ? 'cursor-pointer' : undefined}
            >
              <circle
                r={isSpecial ? 6 : 4}
                fill={m.kind === 'highlight' || m.kind === 'live' ? m.color || 'var(--wt-text-secondary)' : 'var(--wt-bg-card)'}
                stroke={m.color || 'var(--wt-text-secondary)'}
                strokeWidth={isSpecial ? 2.5 : 2}
              />
              {m.label && isSpecial && (
                <text
                  x="9"
                  y="3.5"
                  fontSize="12"
                  fontWeight="600"
                  fill={isDark ? '#F5F5F7' : '#141416'}
                  stroke={isDark ? '#0B0C0F' : '#FFFFFF'}
                  strokeWidth="2.8"
                  paintOrder="stroke"
                >
                  {m.label}
                </text>
              )}
            </g>
          )
        })}

        {/* Highlighted coordinate ring */}
        {highlightedCoordinate && (
          <g transform={`translate(${project(highlightedCoordinate)[0]}, ${project(highlightedCoordinate)[1]})`}>
            <circle r="11" fill="var(--wt-text-secondary)" opacity="0.18" />
            <circle r="5" fill="var(--wt-text-secondary)" stroke="var(--wt-bg-card)" strokeWidth="2" />
          </g>
        )}

        {/* Animated Playback Marker (Aircraft or Beacon) */}
        {playbackMarker && (
          <g
            transform={`translate(${project(playbackMarker.coordinate)[0]}, ${project(playbackMarker.coordinate)[1]})`}
          >
            {playbackMarker.isFlight ? (
              <g transform={`rotate(${playbackMarker.bearing})`}>
                <circle r="14" fill="var(--wt-mode-flight)" opacity="0.2" />
                <path
                  d="M0,-10 L2.3,-3 L9.5,1.5 L9.5,3.8 L2.3,1.8 L2.3,7 L4.8,8.8 L4.8,10.4 L0,9.3 L-4.8,10.4 L-4.8,8.8 L-2.3,7 L-2.3,1.8 L-9.5,3.8 L-9.5,1.5 L-2.3,-3 Z"
                  fill="var(--wt-mode-flight)"
                  stroke="var(--wt-bg-card)"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
              </g>
            ) : (
              <g>
                <circle r="11" fill={getModeColor(playbackMarker.mode ?? 'bus')} opacity="0.22" />
                <circle r="5.5" fill={getModeColor(playbackMarker.mode ?? 'bus')} stroke="var(--wt-bg-card)" strokeWidth="2" />
              </g>
            )}
          </g>
        )}
      </svg>
    </div>
  )
})
