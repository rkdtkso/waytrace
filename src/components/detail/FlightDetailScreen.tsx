import { useMemo, useState } from 'react'
import { CheckCircle2, Gauge, Mountain, Plane, ShieldAlert } from 'lucide-react'
import type { FlightTelemetryPoint, JourneySegment } from '../../types/waytrace'
import { formatDistance, formatDuration, getBannerColor, getModeColor, getStatusColor, getStatusLabel } from '../../data/geoUtils'
import { useWaytrace } from '../../context/WaytraceContext'
import { Panel, SectionHeader } from '../ui/Panel'
import { DataField } from '../ui/DataField'
import { DetailBanner, DetailScaffold, JourneyItinerary } from './DetailParts'
import { FlightRoutePlayer, interpolateTelemetry } from './FlightRoutePlayer'

interface FlightDetailScreenProps {
  journey: JourneySegment
  dateLabel: string
  onBack: () => void
  onEdit: () => void
}

function FlightTelemetryChart({
  points,
  valueKey,
  maxValue,
  unit,
  color,
  progress,
  label,
  icon,
  isDark,
  onScrub,
}: {
  points: FlightTelemetryPoint[]
  valueKey: 'altitudeFt' | 'speedKmh'
  maxValue: number
  unit: string
  color: string
  progress: number
  label: string
  icon: React.ReactNode
  isDark: boolean
  onScrub: (p: number) => void
}) {
  const width = 320
  const height = 74
  const padX = 4
  const padY = 8
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const pathData = useMemo(() => {
    if (points.length === 0) return { line: '', area: '' }
    const coords = points.map((pt) => {
      const x = padX + pt.progress * innerW
      const y = padY + innerH - (pt[valueKey] / maxValue) * innerH
      return [x, y] as const
    })
    const line = coords
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ')
    const area = `${line} L${coords[coords.length - 1][0].toFixed(1)},${(padY + innerH).toFixed(
      1
    )} L${coords[0][0].toFixed(1)},${(padY + innerH).toFixed(1)} Z`
    return { line, area }
  }, [points, valueKey, maxValue, innerW, innerH])

  const live = interpolateTelemetry(points, progress)
  const cursorX = padX + progress * innerW
  const cursorY = padY + innerH - (live[valueKey] / maxValue) * innerH

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = (e.clientX - rect.left) / rect.width
    onScrub(Math.max(0, Math.min(1, relX)))
  }

  return (
    <div
      className="frosted rounded-2xl p-3.5"
    >
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <span style={{ color }}>{icon}</span>
          <span>{label}</span>
        </div>
        <span className="text-[13px] font-bold tabular-nums" style={{ color }}>
          {live[valueKey].toLocaleString()} {unit}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={handlePointer}
        onPointerMove={(e) => {
          if (e.buttons === 1) handlePointer(e)
        }}
        className="w-full h-[74px] cursor-ew-resize touch-none"
      >
        <defs>
          <linearGradient id={`grad-${valueKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Reference grid lines */}
        {[0.25, 0.5, 0.75].map((r) => (
          <line
            key={r}
            x1={padX}
            y1={padY + innerH * r}
            x2={width - padX}
            y2={padY + innerH * r}
            stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(20,20,22,0.06)'}
            strokeDasharray="3 3"
          />
        ))}

        <path d={pathData.area} fill={`url(#grad-${valueKey})`} />
        <path
          d={pathData.line}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Interactive Progress Marker */}
        <line
          x1={cursorX}
          y1={padY}
          x2={cursorX}
          y2={padY + innerH}
          stroke={color}
          strokeWidth="1.2"
          opacity="0.55"
        />
        <circle cx={cursorX} cy={cursorY} r="4" fill={color} stroke="#FFFFFF" strokeWidth="1.5" />
      </svg>
    </div>
  )
}

export function FlightDetailScreen({ journey, dateLabel, onBack, onEdit }: FlightDetailScreenProps) {
  const { settings, isDark } = useWaytrace()
  const flight = journey.flight
  const [progress, setProgress] = useState(0.42)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 4>(1)

  if (!flight) return null
  const flightColor = getModeColor('flight', undefined, isDark)
  const statusColor = getStatusColor(journey)
  const liveTelemetry = interpolateTelemetry(flight.telemetry, progress)
  const scrubTo = (next: number) => {
    setIsPlaying(false)
    setProgress(next)
  }

  return (
    <DetailScaffold
      eyebrow={`${flight.airlineName} ${flight.flightNumber} · ${dateLabel} · 시연 데이터`}
      title={`${flight.originCity} → ${flight.destinationCity}`}
      subtitle={`${flight.originCode} ${flight.originName} → ${flight.destinationCode} ${flight.destinationName}`}
      onBack={onBack}
      onEdit={onEdit}
      mapContent={
        <FlightRoutePlayer
          paletteId={settings.palette}
          journey={journey}
          progress={progress}
          isPlaying={isPlaying}
          speedMultiplier={speedMultiplier}
          isDark={isDark}
          onProgressChange={setProgress}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onCycleSpeed={() => setSpeedMultiplier((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
        />
      }
    >
      <DetailBanner
        eyebrow="신뢰도"
        title={getStatusLabel(journey)}
        status={`도착 완료 · ${formatDuration(journey.durationMinutes)} 비행`}
        statusIcon={CheckCircle2}
        color={getBannerColor(journey)}
      />

      <JourneyItinerary
        origin={{
          code: flight.originCode,
          name: flight.originName,
          detail: flight.originTerminal,
          time: journey.startTime,
          zone: flight.departureTz,
          status: '출발 완료',
        }}
        destination={{
          code: flight.destinationCode,
          name: flight.destinationName,
          detail: flight.destinationTerminal,
          time: journey.endTime,
          zone: flight.arrivalTz,
          status: '도착 완료',
        }}
        connectorText={`${formatDuration(journey.durationMinutes)} · ${formatDistance(journey.distanceKm, settings.distanceUnit)}`}
        color={flightColor}
        statusColor={statusColor}
        vehicle={<Plane className="w-3.5 h-3.5 rotate-45" strokeWidth={2.6} />}
        progress={progress}
      />

      <Panel>
        <div className="flex gap-3">
          <DataField label="비행 단계" value={liveTelemetry.phase} valueClassName="text-[15px]" />
          <DataField label="현재 고도" value={`${liveTelemetry.altitudeFt.toLocaleString()} ft`} valueClassName="text-[15px]" />
          <DataField label="대지 속도" value={`${liveTelemetry.speedKmh} km/h`} valueClassName="text-[15px]" />
        </div>
      </Panel>

      <FlightTelemetryChart
        points={flight.telemetry}
        valueKey="altitudeFt"
        maxValue={40000}
        unit="ft"
        color={flightColor}
        progress={progress}
        label="고도 변화"
        icon={<Mountain className="w-3.5 h-3.5" />}
        isDark={isDark}
        onScrub={scrubTo}
      />
      <FlightTelemetryChart
        points={flight.telemetry}
        valueKey="speedKmh"
        maxValue={950}
        unit="km/h"
        color="var(--wt-accent)"
        progress={progress}
        label="속도 변화"
        icon={<Gauge className="w-3.5 h-3.5" />}
        isDark={isDark}
        onScrub={scrubTo}
      />

      <Panel>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[19px] font-bold">항공기</h2>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: flight.aircraftConfirmed ? flightColor : 'var(--wt-text-secondary)' }}>
            {flight.aircraftConfirmed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
            {flight.aircraftConfirmed ? '실제 기체 확인됨' : '추정 기체 정보'}
          </span>
        </div>
        <img src="/art/AirlinerSideView.png" alt="" className="w-full h-auto max-h-[110px] object-contain" />
        <div className="mt-3 text-[20px] font-bold">
          {flight.aircraftManufacturer} {flight.aircraftModel}
        </div>
        <div className="mt-0.5 text-[13px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
          등록번호 {flight.registration}
        </div>
        {!flight.aircraftConfirmed && (
          <p className="mt-2.5 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            항공사 정기 스케줄과 노선 투입 패턴을 기반으로 추정한 시연용 기체 정보입니다.
          </p>
        )}
      </Panel>

      <Panel>
        <SectionHeader title="비행 단계" trailing="누르면 해당 시점으로 이동" />
        <div className="space-y-3">
          {flight.phases.map((phase, index) => {
            const isPassed = progress >= phase.progress
            return (
              <button key={phase.label} type="button" onClick={() => scrubTo(phase.progress)} className="w-full text-left flex items-start gap-3 cursor-pointer">
                <div className="flex flex-col items-center pt-1">
                  <span className="w-2.5 h-2.5 rounded-full transition-colors" style={{ backgroundColor: isPassed ? flightColor : 'transparent', border: `2px solid ${isPassed ? flightColor : 'var(--wt-text-tertiary)'}` }} />
                  {index < flight.phases.length - 1 && <span className="w-[1.5px] h-6 mt-1" style={{ backgroundColor: isPassed ? flightColor : 'var(--wt-border-strong)' }} />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold">{phase.label}</span>
                    <span className="text-[12px] font-medium tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                      {phase.time}
                    </span>
                  </div>
                  <p className="text-[12px] mt-0.5" style={{ color: 'var(--wt-text-secondary)' }}>
                    {phase.description}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      </Panel>
    </DetailScaffold>
  )
}
