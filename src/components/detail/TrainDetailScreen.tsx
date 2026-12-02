import { useMemo, useState } from 'react'
import { CheckCircle2, HelpCircle, TrainFront } from 'lucide-react'
import type { Coordinate, JourneySegment } from '../../types/waytrace'
import { formatDistance, formatDuration, getBannerColor, getModeColor, getStatusColor, getStatusLabel } from '../../data/geoUtils'
import { useWaytrace } from '../../context/WaytraceContext'
import type { MapMarkerPin } from '../map/FallbackMap'
import { TimelineMap } from '../map/TimelineMap'
import { Panel, SectionHeader } from '../ui/Panel'
import { DetailBanner, DetailScaffold, JourneyItinerary } from './DetailParts'

interface TrainDetailScreenProps {
  journey: JourneySegment
  dateLabel: string
  onBack: () => void
  onEdit: () => void
}

export function TrainDetailScreen({ journey, dateLabel, onBack, onEdit }: TrainDetailScreenProps) {
  const { settings, isDark } = useWaytrace()
  const train = journey.train
  const [selectedStopIndex, setSelectedStopIndex] = useState<number | null>(null)

  if (!train) return null
  const trainColor = getModeColor('train', undefined, isDark)

  const markers: MapMarkerPin[] = useMemo(
    () =>
      train.stops.map((stop, index) => ({
        id: `stop-${index}`,
        coordinate: stop.coordinate,
        label: stop.name,
        color: trainColor,
        kind: selectedStopIndex === index ? 'highlight' : stop.isBoarding ? 'origin' : stop.isAlighting ? 'destination' : 'stop',
      })),
    [train.stops, selectedStopIndex, trainColor]
  )

  const highlightedCoordinate: Coordinate | null = selectedStopIndex !== null ? train.stops[selectedStopIndex]?.coordinate ?? null : null

  return (
    <DetailScaffold
      eyebrow={`${train.trainType} ${train.trainNumber} · ${dateLabel} · 시연 데이터`}
      title={`${train.departureStation} → ${train.arrivalStation}`}
      subtitle={train.lineName}
      onBack={onBack}
      onEdit={onEdit}
      mapContent={
        <>
          <TimelineMap
            paletteId={settings.palette}
            segments={[journey]}
            markers={markers}
            highlightedCoordinate={highlightedCoordinate}
            isDark={isDark}
            mapStyle={settings.mapStyle}
            dimUnselected={false}
          />
          {selectedStopIndex !== null && (
            <button
              type="button"
              onClick={() => setSelectedStopIndex(null)}
              className="map-chip map-overlay-bottom !left-auto px-4 py-3 text-[13px] font-semibold cursor-pointer"
            >
              전체 노선 보기
            </button>
          )}
        </>
      }
    >
      <DetailBanner
        eyebrow="신뢰도"
        title={getStatusLabel(journey)}
        status={`운행 완료 · ${formatDuration(journey.durationMinutes)}`}
        statusIcon={CheckCircle2}
        color={getBannerColor(journey)}
      />

      <JourneyItinerary
        origin={{
          name: train.departureStation,
          detail: train.departurePlatform,
          time: journey.startTime,
          status: '출발 완료',
        }}
        destination={{
          name: train.arrivalStation,
          detail: train.arrivalPlatform,
          time: journey.endTime,
          status: '도착 완료',
        }}
        connectorText={`${formatDuration(journey.durationMinutes)} · ${formatDistance(journey.distanceKm, settings.distanceUnit)}`}
        color={trainColor}
        statusColor={getStatusColor(journey)}
        vehicle={<TrainFront className="w-3.5 h-3.5" strokeWidth={2.6} />}
      />

      <Panel>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[19px] font-bold">차량</h2>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: train.rollingStockConfirmed ? trainColor : 'var(--wt-text-secondary)' }}>
            {train.rollingStockConfirmed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <HelpCircle className="w-3.5 h-3.5" />}
            {train.rollingStockConfirmed ? '편성 확인됨' : '차량 종류 미확인'}
          </span>
        </div>
        <img src="/art/BulletTrainSideView.png" alt="" className="w-full h-auto max-h-[96px] object-contain" />
        <div className="mt-3 text-[20px] font-bold">
          {train.rollingStockConfirmed && train.rollingStockModel ? train.rollingStockModel : '차량 종류 미확인'}
        </div>
        <p className="mt-1 text-[12px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
          {train.rollingStockConfirmed ? `${train.trainType} 실제 편성 기록` : '운행 열차 편성 정보가 확인되지 않아 확정 표시하지 않았습니다.'}
        </p>
      </Panel>

      <Panel>
        <SectionHeader title="정차역" trailing="누르면 지도가 이동합니다" />
        {train.stops.map((stop, index) => {
          const isFirst = index === 0
          const isLast = index === train.stops.length - 1
          const isEndpoint = isFirst || isLast
          const isSelected = selectedStopIndex === index
          const dotSize = isEndpoint || isSelected ? 11 : 8

          return (
            <button
              key={`${stop.name}-${index}`}
              type="button"
              onClick={() => setSelectedStopIndex(isSelected ? null : index)}
              className="w-full text-left flex items-stretch gap-3 rounded-xl px-2 transition-colors cursor-pointer"
              style={{ backgroundColor: isSelected ? 'color-mix(in srgb, var(--wt-mode-train) 12%, transparent)' : 'transparent' }}
            >
              <div className="w-5 flex flex-col items-center shrink-0">
                <div className="w-[3px] flex-1" style={{ backgroundColor: isFirst ? 'transparent' : trainColor }} />
                <div
                  className="rounded-full shrink-0"
                  style={{
                    width: dotSize,
                    height: dotSize,
                    backgroundColor: isEndpoint || isSelected ? trainColor : 'var(--wt-panel-fill-strong)',
                    border: `2px solid ${trainColor}`,
                  }}
                />
                <div className="w-[3px] flex-1" style={{ backgroundColor: isLast ? 'transparent' : trainColor }} />
              </div>

              <div className="flex-1 py-2.5 flex items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className={`text-[15px] truncate ${isEndpoint || isSelected ? 'font-bold' : 'font-medium'}`} style={{ color: isEndpoint || isSelected ? undefined : 'var(--wt-text-secondary)' }}>
                    {stop.name.endsWith('역') ? stop.name : `${stop.name}역`}
                    {(stop.isBoarding || stop.isAlighting) && (
                      <span className="ml-1.5 text-[12px] font-semibold" style={{ color: trainColor }}>
                        {stop.isBoarding ? '승차' : '하차'}
                      </span>
                    )}
                  </div>
                  {stop.dwellMinutes && (
                    <div className="text-[12px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                      정차 {stop.dwellMinutes}min
                    </div>
                  )}
                </div>
                <div className="text-right tabular-nums shrink-0">
                  <div className="text-[14px] font-semibold">{stop.departureTime || stop.arrivalTime}</div>
                  {stop.arrivalTime && stop.departureTime && (
                    <div className="text-[12px]" style={{ color: 'var(--wt-text-secondary)' }}>
                      도착 {stop.arrivalTime}
                    </div>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </Panel>
    </DetailScaffold>
  )
}
