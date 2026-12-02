import { useMemo, useState } from 'react'
import { CheckCircle2, MapPin } from 'lucide-react'
import { useWaytrace } from '../../context/WaytraceContext'
import { formatDateKorean, formatDistance, formatDuration, getModeColor, getModeLabel } from '../../data/geoUtils'
import { journeyWarnings, withChangedMode } from '../../data/journeyInsights'
import { reviewItems, type ReviewItem, type ReviewReason } from '../../data/reviewQueue'
import type { TransportMode } from '../../types/waytrace'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { journeyHeadline, ModeIcon } from '../timeline/TimelineRows'

type Filter = 'all' | ReviewReason

const PAGE_SIZE = 30
/** The server takes this many changes in one save. */
const SAVE_BATCH_SIZE = 200
const CHANGEABLE_MODES: TransportMode[] = ['walk', 'car', 'bus', 'subway', 'train', 'flight']

const buttonClass = 'min-h-[40px] rounded-full px-4 text-[13.5px] font-semibold cursor-pointer disabled:opacity-50'
const buttonStyle = { backgroundColor: 'var(--wt-bg-secondary)' }

function reasonText(item: ReviewItem): string {
  if (item.reason === 'route') return `${getModeLabel(item.journey.mode)} 노선을 아직 알 수 없습니다.`
  const [warning] = journeyWarnings(item.journey)
  return `${warning.label} · ${warning.detail}`
}

/** A list of the rides that still wait for the owner. Each one can be opened on the map, changed to another way of travelling or skipped. */
export function ReviewScreen() {
  const { days, settings, updateJourney, updateJourneys, navigateToDayOnTimeline, setSelectedSegmentId, showToast, setActiveTab } = useWaytrace()
  const [filter, setFilter] = useState<Filter>('all')
  const [showSkipped, setShowSkipped] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [confirmingSkipAll, setConfirmingSkipAll] = useState(false)

  const open = useMemo(() => reviewItems(days, false), [days])
  const skipped = useMemo(() => reviewItems(days, true), [days])
  const source = showSkipped ? skipped : open
  const filtered = source.filter((item) => filter === 'all' || item.reason === filter)
  const shown = filtered.slice(0, visibleCount)
  const routeCount = source.filter((item) => item.reason === 'route').length

  const viewOnMap = (item: ReviewItem) => {
    navigateToDayOnTimeline(item.date)
    setSelectedSegmentId(item.journey.id)
  }

  const change = (item: ReviewItem, mode: TransportMode) => {
    void updateJourney(item.date, item.journey.id, (previous) => withChangedMode(previous, mode))
      .then(() => showToast(`${getModeLabel(mode)}(으)로 바꿨습니다.`))
      .catch(() => undefined)
  }

  const setSkipped = (item: ReviewItem, skip: boolean) => {
    void updateJourney(item.date, item.journey.id, (previous) => {
      const { reviewDismissed: _removed, ...rest } = previous
      return skip ? { ...previous, reviewDismissed: true } : rest
    })
      .then(() => showToast(skip ? '건너뛰었습니다. 아래의 건너뛴 이동에서 되돌릴 수 있어요.' : '다시 확인 목록에 넣었습니다.'))
      .catch(() => undefined)
  }

  /** Skips every ride of the chosen list. They save in batches the server accepts. */
  const skipAll = async () => {
    setConfirmingSkipAll(false)
    const changes = filtered.map((item) => ({ date: item.date, segmentId: item.journey.id, before: item.journey, journey: { ...item.journey, reviewDismissed: true } }))
    try {
      for (let start = 0; start < changes.length; start += SAVE_BATCH_SIZE) await updateJourneys(changes.slice(start, start + SAVE_BATCH_SIZE))
      showToast(`${changes.length}건을 건너뛰었습니다. 건너뛴 이동에서 되돌릴 수 있어요.`)
    } catch {
      // The save already showed why it failed.
    }
  }

  const goBack = () => (window.history.length > 1 ? window.history.back() : setActiveTab('settings'))

  return (
    <div>
      <PageHeader
        title={showSkipped ? '건너뛴 이동' : '확인이 필요한 이동'}
        subtitle={showSkipped ? `${skipped.length}건 · 되돌리면 다시 확인 목록에 나타납니다.` : `${open.length}건 · 노선을 알 수 없거나 기록이 이상한 이동입니다.`}
        back={{ label: '뒤로', onClick: goBack }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full max-w-[420px]">
          <Segmented
            options={[
              { id: 'all' as Filter, label: `전체 ${source.length}` },
              { id: 'route' as Filter, label: `노선 미확인 ${routeCount}` },
              { id: 'record' as Filter, label: `기록 이상 ${source.length - routeCount}` },
            ]}
            value={filter}
            onChange={(next) => {
              setFilter(next)
              setVisibleCount(PAGE_SIZE)
              setConfirmingSkipAll(false)
            }}
          />
        </div>
        {!showSkipped && filter !== 'all' && filtered.length > 1 && (
          confirmingSkipAll ? (
            <span role="group" aria-label="모두 건너뛰기 확인" className="inline-flex items-center gap-2 text-[13.5px]">
              {filtered.length}건을 모두 건너뛸까요?
              <button type="button" onClick={() => void skipAll()} className={buttonClass} style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>
                건너뛰기
              </button>
              <button type="button" onClick={() => setConfirmingSkipAll(false)} className={buttonClass} style={buttonStyle}>
                취소
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmingSkipAll(true)} className="min-h-[40px] px-2 text-[13.5px] font-semibold cursor-pointer" style={{ color: 'var(--wt-accent-ink)' }}>
              {filtered.length}건 모두 건너뛰기
            </button>
          )
        )}
        {(skipped.length > 0 || showSkipped) && (
          <button
            type="button"
            onClick={() => {
              setShowSkipped(!showSkipped)
              setVisibleCount(PAGE_SIZE)
            }}
            className="min-h-[40px] px-2 text-[13.5px] font-semibold cursor-pointer"
            style={{ color: 'var(--wt-accent-ink)' }}
          >
            {showSkipped ? '확인 목록으로' : `건너뛴 이동 ${skipped.length}건`}
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="card py-14 text-center">
          <CheckCircle2 className="mx-auto mb-3 h-8 w-8" style={{ color: 'var(--wt-text-tertiary)' }} />
          <p className="text-[15px] font-semibold">{showSkipped ? '건너뛴 이동이 없습니다' : '확인이 필요한 이동이 없습니다'}</p>
        </div>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {shown.map((item) => {
            const { journey } = item
            const color = getModeColor(journey.mode)
            return (
              <li key={`${item.date}/${journey.id}`} className="card p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: color, color: `var(--wt-mode-${journey.mode}-on, #fff)` }}>
                    <ModeIcon mode={journey.mode} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{journeyHeadline(journey)}</p>
                    <p className="text-[13px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                      {formatDateKorean(item.date)} · {journey.startTime}–{journey.endTime} · {formatDistance(journey.distanceKm, settings.distanceUnit)} · {formatDuration(journey.durationMinutes)}
                    </p>
                    <p className="mt-1.5 text-[13px] leading-snug">{reasonText(item)}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => viewOnMap(item)} className={`${buttonClass} inline-flex items-center gap-1.5`} style={buttonStyle}>
                    <MapPin className="h-4 w-4" />
                    지도에서 보기
                  </button>
                  {!showSkipped && (
                    <select
                      aria-label={`${journeyHeadline(journey)} 이동 수단 바꾸기`}
                      value=""
                      onChange={(event) => change(item, event.target.value as TransportMode)}
                      className={buttonClass}
                      style={buttonStyle}
                    >
                      <option value="" disabled>
                        수단 바꾸기
                      </option>
                      {CHANGEABLE_MODES.filter((mode) => mode !== journey.mode).map((mode) => (
                        <option key={mode} value={mode}>
                          {getModeLabel(mode)}
                        </option>
                      ))}
                    </select>
                  )}
                  <button type="button" onClick={() => setSkipped(item, !showSkipped)} className={buttonClass} style={{ ...buttonStyle, color: 'var(--wt-text-secondary)' }}>
                    {showSkipped ? '되돌리기' : '건너뛰기'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {filtered.length > shown.length && (
        <div className="mt-4 text-center">
          <button type="button" onClick={() => setVisibleCount(visibleCount + PAGE_SIZE)} className={buttonClass} style={buttonStyle}>
            더 보기 ({filtered.length - shown.length}건 남음)
          </button>
        </div>
      )}
    </div>
  )
}
