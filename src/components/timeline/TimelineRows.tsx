import { AlertTriangle, ArrowDownRight, ArrowUpRight, Bus, Car, Check, ChevronDown, ChevronRight, Footprints, Loader2, Pencil, Plane, Route, TrainFront, TramFront } from 'lucide-react'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { DistanceUnit, JourneySegment, StayRecord, TransportMode } from '../../types/waytrace'
import { railServiceMark } from '../../data/railReview'
import { crossesMidnight, isPlaceholderName, journeyWarnings } from '../../data/journeyInsights'
import {
  formatDistance,
  formatDuration,
  getModeColor,
  getModeLabel,
  getStatusColor,
  getStatusLabel,
  getTrainShortCode,
} from '../../data/geoUtils'

const MODE_ICONS: Record<TransportMode, typeof Bus> = {
  walk: Footprints,
  bus: Bus,
  train: TrainFront,
  subway: TramFront,
  flight: Plane,
  car: Car,
  unknown: Route,
}

export function ModeIcon({ mode, className }: { mode: TransportMode; className?: string }) {
  const Icon = MODE_ICONS[mode]
  return <Icon className={className} strokeWidth={2.4} />
}

// MARK: Stay row

interface StayTimelineRowProps {
  stay: StayRecord
  isFirst: boolean
  isLast: boolean
  onClick: () => void
  /** Opens the window that names this place. */
  onRename: () => void
}

/** A place the user stayed at, written as a plain line with the time on the left. */
export function StayTimelineRow({ stay, isFirst, isLast, onClick, onRename }: StayTimelineRowProps) {
  const timeText = isFirst ? stay.departureTime : stay.arrivalTime
  const staysBetween = !isFirst && !isLast
  const lineColor = 'color-mix(in srgb, var(--wt-text-tertiary) 45%, transparent)'

  return (
    <div className="flex items-stretch gap-[14px]">
      <div className="w-[10px] shrink-0 flex flex-col items-center">
        <div className="w-[2px] h-[14px]" style={{ backgroundColor: isFirst ? 'transparent' : lineColor }} />
        <div
          className="w-[10px] h-[10px] rounded-full shrink-0"
          style={{ border: `2.5px solid var(--wt-text-tertiary)` }}
        />
        <div className="w-[2px] flex-1" style={{ backgroundColor: isLast ? 'transparent' : lineColor }} />
      </div>

      <button type="button" onClick={onClick} className="flex-1 min-w-0 flex gap-[14px] py-3 text-left cursor-pointer">
        <div className="w-[64px] shrink-0" style={{ color: 'var(--wt-text-secondary)' }}>
          <div className="text-[14.5px] font-medium tabular-nums">{timeText}</div>
          <div className="text-[12px] leading-tight">
            {/* A long stay such as "13h 33min" is wider than one word, so the label goes on its own line. */}
            {staysBetween ? (<><div className="whitespace-nowrap tabular-nums">{formatDuration(stay.durationMinutes)}</div><div>체류</div></>) : isFirst ? '출발' : '도착'}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[14.5px] font-semibold truncate">{stay.placeName}</div>
          <div className="text-[12px] truncate" style={{ color: 'var(--wt-text-secondary)' }}>
            {stay.subtitle ?? stay.city}
          </div>
        </div>
      </button>
      <button type="button" onClick={onRename} aria-label={`${stay.placeName} 이름 바꾸기`} className="press flex h-10 w-10 shrink-0 items-center justify-center self-center rounded-full cursor-pointer" style={{ color: 'var(--wt-text-tertiary)' }}>
        <Pencil className="h-4 w-4" />
      </button>
    </div>
  )
}

// MARK: Journey row

function identityText(journey: JourneySegment): string {
  if (journey.trainRun) return `${journey.trainRun.family ? 'KTX ' : ''}${journey.trainRun.trainNo}번 · ${journey.trainRun.mainLine}`
  if (journey.transit) return journey.transit.lineName
  if (journey.flight) return journey.flight.flightNumber
  if (journey.train) return journey.train.trainNumber
  if (journey.bus) {
    const region = journey.bus.region.replace('광역시', '').replace('특별시', '')
    return `${region} ${journey.bus.busType}`
  }
  if (journey.subway) return journey.subway.direction
  return getModeLabel(journey.mode)
}

function routeEnds(journey: JourneySegment): { origin: string; destination: string } | null {
  if (journey.trainRun) return { origin: journey.trainRun.boarding.name, destination: journey.trainRun.alighting.name }
  if (journey.transit?.legs.length) return { origin: journey.transit.legs[0].from.name, destination: journey.transit.legs.at(-1)!.to.name }
  if (journey.flight) return { origin: journey.flight.originCity, destination: journey.flight.destinationCity }
  if (journey.train) return { origin: journey.train.departureStation, destination: journey.train.arrivalStation }
  if (journey.bus) return { origin: journey.bus.boardingStop, destination: journey.bus.alightingStop }
  if (journey.subway) {
    return { origin: `${journey.subway.boardingStation}역`, destination: `${journey.subway.alightingStation}역` }
  }
  if (!isPlaceholderName(journey.originName) && !isPlaceholderName(journey.destinationName)) {
    return { origin: journey.originName, destination: journey.destinationName }
  }
  return null
}

/** The one-line title of a ride, for places that have no room for the full row. */
export function journeyHeadline(journey: JourneySegment): string {
  const ends = routeEnds(journey)
  if (ends) return `${ends.origin} → ${ends.destination}`
  return journey.mode === 'bus' ? '버스 · 노선 미확인' : `${getModeLabel(journey.mode)} 이동`
}

export function hasTransportDetail(journey: JourneySegment): boolean {
  return Boolean(journey.bus || journey.train || journey.flight || ['train', 'subway'].includes(journey.mode))
}

/** Small identity mark in front of the trip number. It stands in for the airline logo in Flighty. */
function ModeMark({ journey, color }: { journey: JourneySegment; color: string }) {
  let markText: string | null = null
  if (journey.flight) markText = journey.flight.airlineCode
  else if (journey.train) markText = getTrainShortCode(journey.train.trainType)
  else if (journey.trainRun) markText = journey.trainRun.trainNo
  else if (journey.transit) markText = railServiceMark(journey)
  else if (journey.bus) markText = journey.bus.routeNumber
  else if (journey.subway) markText = journey.subway.lineName.replace(/\D/g, '') || 'M'

  if (!markText) {
    return (
      <span className="w-5 h-5 flex items-center justify-center" style={{ color }}>
        <ModeIcon mode={journey.mode} className="w-[14px] h-[14px]" />
      </span>
    )
  }

  return (
    <span
      className="mode-badge min-w-5 h-[22px] px-1.5 rounded-[7px] flex items-center justify-center text-[12px] font-bold tabular-nums"
      style={{ '--mode-color': color } as CSSProperties}
    >
      {markText}
    </span>
  )
}

/** Large duration with a small unit, like the hour count at the left of a Flighty row. */
function DurationColumn({ minutes }: { minutes: number }) {
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60

  return (
    <div className="w-[64px] shrink-0">
      <div className="flex items-baseline gap-0.5">
        <span className="text-[22px] font-semibold tabular-nums leading-none">{hours > 0 ? hours : remainder}</span>
        <span className="text-[13px] font-medium" style={{ color: 'var(--wt-text-secondary)' }}>
          {hours > 0 ? 'h' : 'min'}
        </span>
      </div>
      {hours > 0 && remainder > 0 && (
        <div className="mt-[3px] text-[12px] font-semibold tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
          {remainder} min
        </div>
      )}
    </div>
  )
}

function Endpoint({ label, time, nextDay = false, arrow, color }: { label: string; time: string; nextDay?: boolean; arrow: 'up' | 'down'; color: string }) {
  const Arrow = arrow === 'up' ? ArrowUpRight : ArrowDownRight
  return (
    <span className="inline-flex shrink-0 items-center gap-[5px] whitespace-nowrap text-[12px]">
      <span className="w-4 h-4 shrink-0 rounded-full flex items-center justify-center" style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
        <Arrow className="w-[10px] h-[10px]" strokeWidth={3} />
      </span>
      <span style={{ color: 'var(--wt-text-secondary)' }}>{label}</span>
      <span className="font-bold tabular-nums" style={{ color }}>
        {time}
        {nextDay && <span className="ml-0.5 text-[12px] font-semibold">+1일</span>}
      </span>
    </span>
  )
}

const PICKABLE_MODES: TransportMode[] = ['walk', 'bus', 'subway', 'train', 'car', 'flight']

interface JourneyTimelineRowProps {
  journey: JourneySegment
  distanceUnit: DistanceUnit
  isSelected: boolean
  isDark: boolean
  onSelect: () => void
  onOpenDetail: () => void
  /** Looks up the bus route of a bus ride that has none yet. */
  onEstimateRoute: () => void
  isEstimatingRoute: boolean
  /** Replaces the way of travelling of a ride that was recorded wrongly. */
  onChangeMode: (mode: TransportMode) => void
}

/** One trip, laid out like a row in Flighty's flight list. The duration sits on the left,
 *  the route is the headline and the identification status is written at the top right. */
export function JourneyTimelineRow({
  journey,
  distanceUnit,
  isSelected,
  isDark,
  onSelect,
  onOpenDetail,
  onEstimateRoute,
  isEstimatingRoute,
  onChangeMode,
}: JourneyTimelineRowProps) {
  const [pickingMode, setPickingMode] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const color = getModeColor(journey.mode, journey.subway?.lineColor, isDark)
  const statusColor = getStatusColor(journey)
  const ends = routeEnds(journey)
  const showDetailLink = isSelected && hasTransportDetail(journey)
  const showEstimateButton = isSelected && !journey.userCorrected && ((journey.mode === 'bus' && !journey.bus) || (['train', 'subway'].includes(journey.mode) && !journey.transit))
  const review = journey.busRouteReview ?? journey.transitReview
  const shownReview = review && !journey.userCorrected ? review : null
  const warnings = journeyWarnings(journey)

  const handleTap = () => {
    if (showDetailLink) onOpenDetail()
    else onSelect()
  }

  return (
    <div className="relative flex items-stretch gap-[14px]">
      <div className="w-[10px] shrink-0 flex justify-center">
        <div
          className="w-[4px] rounded-full"
          style={
            journey.mode === 'walk'
              ? {
                  backgroundImage: `radial-gradient(circle, ${color} 1.6px, transparent 1.8px)`,
                  backgroundSize: '4px 8px',
                  backgroundRepeat: 'repeat-y',
                  backgroundPosition: 'center',
                }
              : { backgroundColor: color }
          }
        />
      </div>

      <div className="relative flex-1 min-w-0">
        {isSelected && (
          <div
            className="absolute inset-y-0 -inset-x-[10px] rounded-[14px]"
            style={{ backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)` }}
          />
        )}

        <button type="button" onClick={handleTap} className="relative w-full flex gap-[14px] py-[13px] text-left cursor-pointer">
          <DurationColumn minutes={journey.durationMinutes} />

          <div className="flex-1 min-w-0 space-y-[5px]">
            <div className="flex items-center gap-1.5">
              <ModeMark journey={journey} color={color} />
              <span className="text-[12px] font-semibold truncate" style={{ color: 'var(--wt-text-secondary)' }}>
                {identityText(journey)}
              </span>
              <span className="flex-1" />
              {warnings.length > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold" style={{ color: 'var(--wt-amber)' }}>
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {warnings[0].label}
                </span>
              )}
              {journey.dwellSplit && (
                <span className="shrink-0 text-[12px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
                  체류 분리
                </span>
              )}
              {shownReview ? (
                // The label opens the reasoning. It is a plain span so the row stays one button, and a real button for the keyboard sits under the selected row.
                <span
                  onClick={(event) => {
                    event.stopPropagation()
                    setReviewOpen((open) => !open)
                  }}
                  className="-my-2 inline-flex shrink-0 cursor-pointer items-center gap-0.5 py-2 pl-1.5 text-[12px] font-semibold"
                  style={{ color: statusColor }}
                >
                  {getStatusLabel(journey)}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${reviewOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </span>
              ) : (
                <span className="shrink-0 text-[12px] font-semibold" style={{ color: statusColor }}>
                  {getStatusLabel(journey)}
                </span>
              )}
            </div>

            <div className="text-[15px] font-semibold leading-snug line-clamp-2">
              {ends ? (
                <>
                  {ends.origin}{' '}
                  <span className="font-normal" style={{ color: 'var(--wt-text-secondary)' }}>
                    →
                  </span>{' '}
                  {ends.destination}
                </>
              ) : journey.mode === 'bus' ? (
                '버스 · 노선 미확인'
              ) : (
                `${getModeLabel(journey.mode)} 이동`
              )}
            </div>

            {/* On a narrow screen the distance drops to its own line instead of squeezing the times into broken words. */}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <Endpoint label={journey.flight?.originCode ?? '출발'} time={journey.startTime} arrow="up" color={color} />
              <Endpoint label={journey.flight?.destinationCode ?? '도착'} time={journey.endTime} nextDay={crossesMidnight(journey)} arrow="down" color={color} />
              <span className="ml-auto whitespace-nowrap text-[12px] font-medium tabular-nums shrink-0" style={{ color: 'var(--wt-text-secondary)' }}>
                {formatDistance(journey.distanceKm, distanceUnit)}
              </span>
            </div>
          </div>
        </button>

        {shownReview && reviewOpen && (
          <p className="pb-3 pl-[78px] pr-3 text-[12.5px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            <span className="font-semibold">{shownReview.provider === 'codex' ? 'Codex 검토' : '노선 자료 검토'}</span> · {shownReview.reason}
          </p>
        )}

        {isSelected && journey.dwellSplit && (
          <p className="relative pb-2 pl-[78px] pr-3 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            기록에는 {formatDuration(journey.dwellSplit.recordedMinutes)} {journey.mode === 'car' ? '운전한' : '걸은'} 것으로 남아 있었습니다. {journey.mode === 'car' ? '차로' : '걸어서'} {formatDuration(journey.durationMinutes)}이면 가는 거리라서
            나머지 {formatDuration(journey.dwellSplit.stayMinutes)}은 {journey.dwellSplit.placedAt === 'before' ? '출발한' : '도착한'} 곳에 머문 시간으로 나눴습니다. 길찾기 서비스의 {journey.mode === 'car' ? '자동차' : '도보'} 소요 시간으로 계산한 추정입니다.
            {journey.dwellSplit.review && ` Codex 판단 · ${journey.dwellSplit.review.reason}`}
          </p>
        )}

        {isSelected && journey.inferred && (
          <p className="relative pb-2 pl-[78px] pr-3 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            Google 기록에 없던 이동입니다. {journey.inferred.reason}
          </p>
        )}

        {isSelected && journey.modeReview && journey.modeReview.recordedMode !== journey.mode && !journey.userCorrected && (
          <p className="relative pb-2 pl-[78px] pr-3 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            Google 기록에는 {getModeLabel(journey.modeReview.recordedMode)}로 남아 있었습니다. Codex 판단 · {journey.modeReview.reason}
          </p>
        )}

        {isSelected && shownReview && (
          <div className="relative pb-2 pl-[78px] pr-3">
            <button type="button" onClick={() => setReviewOpen((open) => !open)} aria-expanded={reviewOpen} className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 text-[13px] font-semibold" style={{ color: 'var(--wt-text-secondary)' }}>
              판단 근거 {reviewOpen ? '숨기기' : '보기'}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${reviewOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          </div>
        )}

        {isSelected && warnings.map((warning) => (
          <p key={warning.id} className="relative pb-2 pl-[78px] pr-3 text-[13px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>
            {warning.detail}
          </p>
        ))}

        {isSelected && (
          <div className="relative pb-[13px] pl-[78px] pr-3">
            {pickingMode ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="이동 수단 선택">
                {PICKABLE_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setPickingMode(false)
                      if (mode !== journey.mode) onChangeMode(mode)
                    }}
                    aria-pressed={mode === journey.mode}
                    className="map-chip inline-flex h-9 items-center gap-1.5 px-3 text-[13px] font-semibold cursor-pointer"
                    style={mode === journey.mode ? { boxShadow: `inset 0 0 0 1.5px ${getModeColor(mode, undefined, isDark)}` } : undefined}
                  >
                    {mode === journey.mode && <Check className="h-3.5 w-3.5" />}
                    {getModeLabel(mode)}
                  </button>
                ))}
              </div>
            ) : (
              <button type="button" onClick={() => setPickingMode(true)} className="inline-flex min-h-[36px] items-center gap-1.5 text-[13.5px] font-semibold cursor-pointer" style={{ color: 'var(--wt-text-secondary)' }}>
                <Pencil className="h-3.5 w-3.5" />
                이동 수단 바꾸기
              </button>
            )}
          </div>
        )}

        {showDetailLink && (
          <button
            type="button"
            onClick={onOpenDetail}
            className="relative flex items-center gap-1 pb-[13px] pl-[78px] text-[14px] font-semibold cursor-pointer"
            style={{ color }}
          >
            상세 보기
            <ChevronRight className="w-3.5 h-3.5" strokeWidth={3} />
          </button>
        )}

        {showEstimateButton && (
          <button
            type="button"
            onClick={onEstimateRoute}
            disabled={isEstimatingRoute}
            className="relative flex items-center gap-1.5 pb-[13px] pl-[78px] text-[14px] font-semibold cursor-pointer disabled:opacity-60"
            style={{ color }}
          >
            {isEstimatingRoute ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ModeIcon mode={journey.mode} className="w-3.5 h-3.5" />}
            {isEstimatingRoute ? '노선 찾는 중' : `${getModeLabel(journey.mode)} 노선 추정`}
          </button>
        )}

        {!isSelected && <div className="absolute bottom-0 inset-x-0 h-px" style={{ backgroundColor: 'var(--wt-border)' }} />}
      </div>
    </div>
  )
}
