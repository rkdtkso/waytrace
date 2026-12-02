import { useMemo, useState } from 'react'
import { CheckCircle2, Radio } from 'lucide-react'
import type { Coordinate, JourneySegment } from '../../types/waytrace'
import { formatDistance, formatDuration, getBannerColor, getModeColor, getStatusLabel } from '../../data/geoUtils'
import { useWaytrace } from '../../context/WaytraceContext'
import type { ExtraOverlayLine, MapMarkerPin } from '../map/FallbackMap'
import { TimelineMap } from '../map/TimelineMap'
import { DataField } from '../ui/DataField'
import { Panel, SectionHeader } from '../ui/Panel'
import { Segmented } from '../ui/Segmented'
import { DetailBanner, DetailScaffold } from './DetailParts'
import { journeyPaths } from '../../data/journeyGeometry'
import { useLiveBusRoute } from '../../context/useLiveBusRoute'

interface BusDetailScreenProps {
  journey: JourneySegment
  dateLabel: string
  onBack: () => void
  onEdit: () => void
}

const GPS_TRACE_COLOR = 'var(--wt-text-tertiary)'

export function BusDetailScreen({ journey, dateLabel, onBack, onEdit }: BusDetailScreenProps) {
  const { settings, isDark } = useWaytrace()
  const bus = journey.bus
  const [compareMode, setCompareMode] = useState<'route' | 'gps'>('gps')
  const [selectedStopIndex, setSelectedStopIndex] = useState<number | null>(null)
  const live = useLiveBusRoute(bus)

  if (!bus) return null
  const busColor = getModeColor('bus', undefined, isDark)

  const extraLines: ExtraOverlayLine[] = useMemo(() => {
    if (compareMode !== 'gps' || bus.gpsTrace.length < 3) return []
    return journeyPaths({ ...journey, coordinates: bus.gpsTrace, geometry: bus.gpsGeometry, bus: undefined }).map((coordinates, i) => ({ id: `bus-gps-trace-${i}`, coordinates, color: GPS_TRACE_COLOR, dashed: true, width: 3.2, opacity: 0.92 }))
  }, [compareMode, journey, bus.gpsTrace, bus.gpsGeometry])

  const markers: MapMarkerPin[] = useMemo(
    () => [
      ...bus.stops.map((stop, index): MapMarkerPin => ({
        id: `bus-stop-${index}`,
        coordinate: stop.coordinate,
        label: stop.name,
        color: busColor,
        kind: selectedStopIndex === index ? 'highlight' : stop.isBoarding ? 'origin' : stop.isAlighting ? 'destination' : 'stop',
      })),
      ...(live.route?.buses ?? []).map((liveBus): MapMarkerPin => ({ id: `live-${liveBus.vehicleNo}`, coordinate: liveBus.coordinate, label: liveBus.vehicleNo.slice(-4), color: busColor, kind: 'live' })),
    ],
    [bus.stops, selectedStopIndex, busColor, live.route]
  )

  const highlightedCoordinate: Coordinate | null = selectedStopIndex !== null ? bus.stops[selectedStopIndex]?.coordinate ?? null : null

  return (
    <DetailScaffold
      eyebrow={`${bus.region} ${bus.busType}버스 ${bus.routeNumber} · ${dateLabel}`}
      title={`${bus.boardingStop} → ${bus.alightingStop}`}
      subtitle={bus.vehiclePlate ? `차량번호 ${bus.vehiclePlate}` : undefined}
      onBack={onBack}
      onEdit={onEdit}
      mapContent={
        <>
          <TimelineMap
            paletteId={settings.palette}
            segments={[journey]}
            extraLines={extraLines}
            markers={markers}
            highlightedCoordinate={highlightedCoordinate}
            extraBottomPadding={56}
            isDark={isDark}
            mapStyle={settings.mapStyle}
            dimUnselected={false}
          />
          <div className="map-overlay-bottom flex items-center justify-between gap-2">
            <div className="map-chip w-[240px] p-1" style={{ '--r': '16px' } as React.CSSProperties}>
              <Segmented
                options={[
                  { id: 'route', label: '공식 노선' },
                  { id: 'gps', label: 'GPS 궤적 비교' },
                ]}
                value={compareMode}
                onChange={setCompareMode}
              />
            </div>
            {compareMode === 'gps' && (
              <span className="map-chip px-4 py-2.5 text-[12.5px] font-semibold tabular-nums" style={{ '--r': '16px' } as React.CSSProperties}>일치 {bus.gpsMatchPercent}%</span>
            )}
          </div>
        </>
      }
    >
      <DetailBanner
        eyebrow="신뢰도"
        title={getStatusLabel(journey)}
        status={`${formatDuration(journey.durationMinutes)} 이동`}
        statusIcon={CheckCircle2}
        color={getBannerColor(journey)}
        reasoning={journey.busRouteReview && !journey.userCorrected ? { label: 'Codex 노선 검토', text: journey.busRouteReview.reason } : undefined}
      />

      {bus.candidateRoutes.length > 0 && (
        <Panel>
          <SectionHeader title="후보 노선" trailing={journey.busRouteReview && !journey.userCorrected ? 'Codex 검토순' : '일치율 순'} />
          {bus.candidateRoutes.map((candidate, index) => {
            const isSelected = candidate.routeNumber === bus.routeNumber
            return (
              <div key={`${candidate.routeNumber}-${index}`} className="relative flex items-center gap-3 py-3">
                <span
                  className="mode-badge min-w-[44px] h-6 px-1.5 rounded-[7px] flex items-center justify-center text-[12px] font-bold tabular-nums shrink-0"
                  style={{ '--mode-color': isSelected ? busColor : 'var(--wt-text-secondary)' } as React.CSSProperties}
                >
                  {candidate.routeNumber}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-semibold">
                    {candidate.region} {candidate.busType}
                  </div>
                  <div className="text-[12px] truncate" style={{ color: 'var(--wt-text-secondary)' }}>
                    {candidate.description}
                  </div>
                </div>
                <span className="text-[14px] font-semibold tabular-nums" style={{ color: isSelected ? busColor : 'var(--wt-text-secondary)' }}>
                  {candidate.matchScore}%
                </span>
                {index < bus.candidateRoutes.length - 1 && <span className="absolute bottom-0 right-0 left-0 h-px" style={{ backgroundColor: 'var(--wt-border)' }} />}
              </div>
            )
          })}
          <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            출발·도착 지점 근처 정류소와 진행 방향, 이동 거리로 추정한 결과입니다. 실제로 탄 노선이 다르면 오른쪽 위 수정에서 고를 수 있습니다.
          </p>
        </Panel>
      )}

      <Panel>
        <img src="/art/CoachBusSideView.png" alt="" className="w-full h-auto max-h-[110px] object-contain" />
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="text-[19px] font-bold">
            {bus.region} {bus.busType}버스
          </div>
          <span className="text-[12px] font-semibold" style={{ color: bus.vehiclePlate ? busColor : 'var(--wt-text-secondary)' }}>
            {bus.vehiclePlate ? `차량번호 ${bus.vehiclePlate}` : '차량번호 미확인'}
          </span>
        </div>
        <div className="mt-4 flex gap-3">
          <DataField label="탑승 시각" value={`${journey.startTime}–${journey.endTime}`} valueClassName="text-[14px]" />
          <DataField label="이동 시간" value={formatDuration(journey.durationMinutes)} valueClassName="text-[15px]" />
          <DataField label="이동 거리" value={formatDistance(journey.distanceKm, settings.distanceUnit)} valueClassName="text-[15px]" />
        </div>
      </Panel>

      <Panel>
        <SectionHeader title="GPS 궤적 분석" />
        <div className="flex gap-3">
          <DataField label="노선 일치율" value={`${bus.gpsMatchPercent}%`} valueClassName="text-[20px]" />
          <DataField label="평균 오차" value={`${bus.avgDeviationMeters}m`} valueClassName="text-[20px]" />
          <DataField label="탑승 시간" value={formatDuration(journey.durationMinutes)} valueClassName="text-[20px]" />
        </div>
        <div className="mt-4 flex items-center gap-4 text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[3px] rounded-full" style={{ backgroundColor: busColor }} />
            공식 노선
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4" style={{ borderTop: `3px dashed ${GPS_TRACE_COLOR}` }} />
            실제 GPS
          </span>
          <span className="flex-1" />
          <button type="button" onClick={onEdit} className="text-[13px] font-semibold cursor-pointer" style={{ color: 'var(--wt-accent)' }}>
            운행편 수정
          </button>
        </div>
      </Panel>

      <Panel>
        <SectionHeader title="지금 운행 중인 버스" trailing={live.route ? `${live.route.fetchedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} 기준` : '참고용'} />
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
          이 노선을 지금 달리는 버스를 지도에 표시합니다. 탑승한 날의 운행과는 다를 수 있습니다.
        </p>
        <button
          type="button"
          onClick={live.toggle}
          aria-pressed={live.enabled}
          className="mt-3 inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-5 text-[14px] font-semibold"
          style={live.enabled ? { backgroundColor: busColor, color: 'var(--wt-mode-bus-on)' } : { backgroundColor: 'var(--wt-bg-secondary)' }}
        >
          <Radio className="h-4 w-4" />
          {live.enabled ? (live.loading && !live.route ? '불러오는 중' : '실시간 끄기') : '실시간 보기'}
        </button>
        {live.error && <p role="alert" className="mt-3 text-[13px] font-medium" style={{ color: 'rgb(var(--danger))' }}>{live.error}</p>}
        {live.route && (
          <div className="mt-3" aria-live="polite">
            <p className="text-[14px] font-semibold">{live.route.buses.length > 0 ? `${live.route.buses.length}대 운행 중` : '지금 운행 중인 버스가 없습니다'}</p>
            {live.route.buses.map((liveBus) => (
              <p key={liveBus.vehicleNo} className="mt-1 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>
                {liveBus.vehicleNo} · {liveBus.stopName}
              </p>
            ))}
            <p className="mt-3 text-[13px] font-semibold">{live.route.boardingStop} 도착 예정</p>
            {live.route.arrivals === null
              ? <p className="mt-1 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>이 정류장을 지금 노선 정보에서 찾지 못했습니다.</p>
              : live.route.arrivals.length > 0
              ? live.route.arrivals.slice(0, 4).map((arrival, index) => (
                  <p key={index} className="mt-1 text-[13px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                    {arrival.routeNo}번 · {arrival.minutes}분 후 · {arrival.stopsAway}정거장 전
                  </p>
                ))
              : <p className="mt-1 text-[13px]" style={{ color: 'var(--wt-text-secondary)' }}>곧 도착하는 버스가 없습니다.</p>}
            <a href="https://www.data.go.kr/data/15098533/openapi.do" target="_blank" rel="noreferrer" className="mt-3 block text-[12px] underline" style={{ color: 'var(--wt-text-secondary)' }}>
              국토교통부 TAGO 버스위치정보·버스도착정보
            </a>
          </div>
        )}
      </Panel>

      <Panel>
        <SectionHeader title="경유 정류장" trailing="누르면 지도가 이동합니다" />
        {bus.stops.map((stop, index) => {
          const isFirst = index === 0
          const isLast = index === bus.stops.length - 1
          const isEndpoint = stop.isBoarding || stop.isAlighting
          const isSelected = selectedStopIndex === index
          const dotSize = isEndpoint ? 11 : 7

          return (
            <button
              key={`${stop.name}-${index}`}
              type="button"
              onClick={() => setSelectedStopIndex(isSelected ? null : index)}
              className="w-full text-left flex items-stretch gap-3 rounded-xl px-2 transition-colors cursor-pointer"
              style={{ backgroundColor: isSelected ? 'color-mix(in srgb, var(--wt-mode-bus) 12%, transparent)' : 'transparent' }}
            >
              <div className="w-5 flex flex-col items-center shrink-0">
                <div className="w-[3px] flex-1" style={{ backgroundColor: isFirst ? 'transparent' : busColor }} />
                <div
                  className="rounded-full shrink-0"
                  style={{ width: dotSize, height: dotSize, backgroundColor: isEndpoint ? busColor : 'var(--wt-panel-fill-strong)', border: `2px solid ${busColor}` }}
                />
                <div className="w-[3px] flex-1" style={{ backgroundColor: isLast ? 'transparent' : busColor }} />
              </div>

              <div className="flex-1 py-2.5 flex items-center justify-between gap-2 min-w-0">
                <div className="min-w-0 flex items-center gap-1.5">
                  <span className={`text-[15px] truncate ${isEndpoint ? 'font-bold' : 'font-normal'}`} style={{ color: isEndpoint ? undefined : 'var(--wt-text-secondary)' }}>
                    {stop.name}
                  </span>
                  {(stop.isBoarding || stop.isAlighting) && (
                    <span className="text-[12px] font-semibold shrink-0" style={{ color: busColor }}>
                      {stop.isBoarding ? '승차' : '하차'}
                    </span>
                  )}
                </div>
                <span className="text-[13px] tabular-nums shrink-0" style={{ color: isEndpoint ? undefined : 'var(--wt-text-secondary)', fontWeight: isEndpoint ? 600 : 400 }}>
                  {stop.time}
                </span>
              </div>
            </button>
          )
        })}
      </Panel>
    </DetailScaffold>
  )
}
