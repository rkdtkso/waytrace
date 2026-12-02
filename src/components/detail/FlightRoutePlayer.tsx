import { useEffect, useMemo, useRef } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import type { FlightTelemetryPoint, JourneySegment, PaletteId } from '../../types/waytrace'
import { formatDuration, getModeColor, interpolatePolyline } from '../../data/geoUtils'
import type { ExtraOverlayLine, MapMarkerPin, PlaybackMarkerState } from '../map/FallbackMap'
import { TimelineMap } from '../map/TimelineMap'

interface FlightRoutePlayerProps {
  journey: JourneySegment
  progress: number
  isPlaying: boolean
  speedMultiplier: 1 | 2 | 4
  isDark: boolean
  paletteId: PaletteId
  onProgressChange: (p: number) => void
  onTogglePlay: () => void
  onCycleSpeed: () => void
}

export function interpolateTelemetry(
  telemetry: FlightTelemetryPoint[],
  progress: number
): FlightTelemetryPoint {
  if (telemetry.length === 0) {
    return {
      progress: 0,
      elapsedMinutes: 0,
      altitudeFt: 0,
      speedKmh: 0,
      speedKt: 0,
      phase: '대기',
    }
  }
  const p = Math.max(0, Math.min(1, progress))
  for (let i = 0; i < telemetry.length - 1; i++) {
    const a = telemetry[i]
    const b = telemetry[i + 1]
    if (p >= a.progress && p <= b.progress) {
      const span = b.progress - a.progress
      const t = span > 0 ? (p - a.progress) / span : 0
      return {
        progress: p,
        elapsedMinutes: Math.round(a.elapsedMinutes + (b.elapsedMinutes - a.elapsedMinutes) * t),
        altitudeFt: Math.round(a.altitudeFt + (b.altitudeFt - a.altitudeFt) * t),
        speedKmh: Math.round(a.speedKmh + (b.speedKmh - a.speedKmh) * t),
        speedKt: Math.round(a.speedKt + (b.speedKt - a.speedKt) * t),
        phase: t < 0.5 ? a.phase : b.phase,
      }
    }
  }
  return telemetry[telemetry.length - 1]
}

export function FlightRoutePlayer({
  journey,
  progress,
  isPlaying,
  speedMultiplier,
  isDark,
  paletteId,
  onProgressChange,
  onTogglePlay,
  onCycleSpeed,
}: FlightRoutePlayerProps) {
  const flight = journey.flight
  if (!flight) return null

  const flightColor = getModeColor('flight', undefined, isDark)
  const progressRef = useRef(progress)
  progressRef.current = progress

  useEffect(() => {
    if (!isPlaying) return
    let rafId = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      const next = progressRef.current + dt * 0.065 * speedMultiplier
      if (next >= 1) {
        onProgressChange(1)
        onTogglePlay()
        return
      }
      onProgressChange(next)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, speedMultiplier, onProgressChange, onTogglePlay])

  const pos = useMemo(
    () => interpolatePolyline(journey.coordinates, progress),
    [journey.coordinates, progress]
  )

  const currentTelemetry = useMemo(
    () => interpolateTelemetry(flight.telemetry, progress),
    [flight.telemetry, progress]
  )

  // Split flown arc vs remaining dashed arc
  const { flownSegment, extraLines } = useMemo(() => {
    const coords = journey.coordinates
    const idx = Math.max(1, Math.min(coords.length - 1, pos.splitIndex))
    const flownCoords = [...coords.slice(0, idx), pos.coordinate]
    const remainingCoords = [pos.coordinate, ...coords.slice(idx)]

    const activeSeg: JourneySegment = {
      ...journey,
      id: `${journey.id}-flown`,
      coordinates: flownCoords.length >= 2 ? flownCoords : [coords[0], coords[0]],
      // Trim the display geometry along with the flown coordinates.
      geometry: flownCoords.length >= 3 ? { source: 'imported', paths: [flownCoords] } : { source: 'unavailable', paths: [] },
    }

    const lines: ExtraOverlayLine[] = []
    if (remainingCoords.length >= 2) {
      lines.push({
        id: 'remaining-arc',
        coordinates: remainingCoords,
        color: 'var(--wt-text-tertiary)',
        dashed: true,
        width: 2.4,
        opacity: isDark ? 0.38 : 0.24,
      })
    }
    return { flownSegment: activeSeg, extraLines: lines }
  }, [journey, pos, isDark])

  const markers: MapMarkerPin[] = useMemo(() => {
    const coords = journey.coordinates
    return [
      {
        id: 'origin',
        coordinate: coords[0],
        label: flight.originCode,
        color: flightColor,
        kind: 'origin',
      },
      {
        id: 'destination',
        coordinate: coords[coords.length - 1],
        label: flight.destinationCode,
        color: flightColor,
        kind: 'destination',
      },
    ]
  }, [journey.coordinates, flight.originCode, flight.destinationCode, flightColor])

  const playbackMarker: PlaybackMarkerState = useMemo(
    () => ({
      coordinate: pos.coordinate,
      bearing: pos.bearing,
      isFlight: true,
    }),
    [pos.coordinate, pos.bearing]
  )

  return (
    <div className="relative w-full h-full overflow-hidden">
      <TimelineMap
        paletteId={paletteId}
        segments={[flownSegment]}
        extraLines={extraLines}
        markers={markers}
        playbackMarker={playbackMarker}
        fitCoordinates={journey.coordinates}
        fitKey={journey.id}
        extraBottomPadding={96}
        isDark={isDark}
        mapStyle={isDark ? 'dark' : 'minimal'}
        dimUnselected={false}
      />

      {/* Bottom Floating Liquid Glass Flight Playback Controls */}
      <div className="map-chip map-overlay-bottom px-4 py-3" style={{ '--r': '20px' } as React.CSSProperties}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (progress >= 0.999 && !isPlaying) {
                  onProgressChange(0)
                }
                onTogglePlay()
              }}
              aria-label={isPlaying ? '비행 재생 일시정지' : '비행 경로 재생'}
              className="w-8 h-8 rounded-full flex items-center justify-center text-white cursor-pointer transition-transform active:scale-95"
              style={{ backgroundColor: flightColor, color: 'var(--wt-mode-flight-on)' }}
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5" />
              ) : progress >= 0.999 ? (
                <RotateCcw className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5 ml-0.5" />
              )}
            </button>

            <div className="min-w-0">
              <div className="text-[12px] font-semibold tracking-tight truncate">
                {currentTelemetry.phase}
              </div>
              <div
                className="text-[12px] tabular-nums"
                style={{ color: 'var(--wt-text-secondary)' }}
              >
                고도 {currentTelemetry.altitudeFt.toLocaleString()} ft · 속도{' '}
                {currentTelemetry.speedKmh} km/h
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="text-[12px] font-medium tabular-nums"
              style={{ color: 'var(--wt-text-tertiary)' }}
            >
              {formatDuration(currentTelemetry.elapsedMinutes)}
            </span>
            <button
              type="button"
              onClick={onCycleSpeed}
              aria-label="재생 배속 변경"
              className="px-2 py-1 rounded-lg text-[12px] font-bold tabular-nums cursor-pointer"
              style={{
                backgroundColor: isDark ? 'rgba(255,255,255,0.09)' : 'rgba(20,20,22,0.06)',
                color: 'var(--wt-text-primary)',
              }}
            >
              {speedMultiplier}x
            </button>
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(progress * 1000)}
          onChange={(e) => onProgressChange(Number(e.target.value) / 1000)}
          aria-label="비행 경로 진행 슬라이더"
          className="w-full mt-2 cursor-pointer h-1.5"
          style={{ accentColor: flightColor }}
        />
      </div>
    </div>
  )
}
