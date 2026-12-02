import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Maximize2, Minus, Navigation, Pause, Play, Plus, Route, Satellite, Search, X } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { useWaytrace } from '../../context/WaytraceContext'
import { ESRI_IMAGERY_ENABLED } from '../../data/mapServices'
import { pendingBusTargets } from '../../context/useBusRouteEstimation'
import { pendingRailTargets } from '../../data/railReview'
import { formatDistance, formatDuration, formatMonthDayWeekday, getDayJourneys, getModeColor, getModeLabel, interpolatePolyline } from '../../data/geoUtils'
import type { Coordinate, StayRecord, TransportMode } from '../../types/waytrace'
import type { PlaybackMarkerState, TimelineMapHandle } from '../map/FallbackMap'
import { TimelineMap } from '../map/TimelineMap'
import { MapLayout, type SheetSnap } from '../ui/MapLayout'
import { Segmented } from '../ui/Segmented'
import type { ImagerySource, MapPlace } from '../../data/mapServices'
import { DayPanel, DaySummary } from './DayPanel'
import { journeyHeadline, ModeIcon } from './TimelineRows'
import { BasemapPicker, MapToolbar, MapToolButton } from './MapToolbar'
import { TimelineCalendar } from './TimelineCalendar'
import { journeyPaths } from '../../data/journeyGeometry'
import { withChangedMode } from '../../data/journeyInsights'
import { draftFromStay } from '../../data/myPlaces'
import { useJourneyGeometry } from '../../context/useJourneyGeometry'

const PLAYBACK_SPEED_PER_SECOND = 0.085

export function TimelinePage({ active = true }: { active?: boolean }) {
  const {
    days,
    currentDay,
    selectedDate,
    timelineViewMode,
    setTimelineViewMode,
    selectDate,
    stepDate,
    setActiveTab,
    selectedSegmentId,
    setSelectedSegmentId,
    openSegmentDetail,
    openImporter,
    settings,
    busEstimation,
    railEstimation,
    isDark,
    showToast,
    setPaletteOpen,
    updateJourney,
    places,
    openPlaceEditor,
    mapServices,
    mapSearchTarget,
    clearMapSearchTarget,
  } = useWaytrace()

  const mapRef = useRef<TimelineMapHandle | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek')
  const [highlightedCoord, setHighlightedCoord] = useState<Coordinate | null>(null)
  const [playbackActive, setPlaybackActive] = useState(false)
  const [playbackPlaying, setPlaybackPlaying] = useState(false)
  const [playbackProgress, setPlaybackProgress] = useState(0)
  useEffect(() => {
    if (!active) { setPlaybackPlaying(false); setCalendarOpen(false) }
  }, [active])
  const [satellite, setSatellite] = useState(() => {
    try { return localStorage.getItem('waytrace.basemap') !== 'street' } catch { return true }
  })
  const [tilted, setTilted] = useState(satellite)
  useEffect(() => { try { localStorage.setItem('waytrace.basemap', satellite ? 'satellite' : 'street') } catch {} }, [satellite])
  const [searchedPlace, setSearchedPlace] = useState<MapPlace | null>(null)
  const [preferredImagery, setPreferredImagery] = useState<ImagerySource>(() => {
    try { return localStorage.getItem('waytrace.imagery-source') === 'vworld' ? 'vworld' : 'esri' } catch { return 'esri' }
  })
  const imagerySource = !ESRI_IMAGERY_ENABLED ? 'vworld' : mapServices.imagery ? preferredImagery : 'esri'
  useEffect(() => { try { localStorage.setItem('waytrace.imagery-source', preferredImagery) } catch {} }, [preferredImagery])

  const isAllDays = timelineViewMode === 'month'

  // Playback stops when another day or view is chosen.
  useEffect(() => {
    setPlaybackActive(false)
    setPlaybackPlaying(false)
    setPlaybackProgress(0)
    setHighlightedCoord(null)
    setSearchedPlace(null)
  }, [selectedDate])

  useEffect(() => {
    if (timelineViewMode !== 'month') return
    setPlaybackActive(false)
    setPlaybackPlaying(false)
    setPlaybackProgress(0)
    setHighlightedCoord(null)
    setSearchedPlace(null)
  }, [timelineViewMode])

  useEffect(() => {
    if (!mapSearchTarget) return
    setSearchedPlace(mapSearchTarget)
    setHighlightedCoord(null)
    setPlaybackActive(false); setPlaybackPlaying(false)
    clearMapSearchTarget()
  }, [mapSearchTarget, clearMapSearchTarget])

  useEffect(() => {
    if (!playbackActive || !playbackPlaying) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const elapsedSeconds = (now - last) / 1000
      last = now
      setPlaybackProgress((previous) => {
        const next = previous + elapsedSeconds * PLAYBACK_SPEED_PER_SECOND
        if (next >= 1) {
          setPlaybackPlaying(false)
          return 1
        }
        return next
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playbackActive, playbackPlaying])

  const rawMapSegments = useMemo(() => (isAllDays ? days.flatMap((d) => getDayJourneys(d)) : currentDay ? getDayJourneys(currentDay) : []), [isAllDays, days, currentDay])
  const { segments: mapSegments } = useJourneyGeometry(rawMapSegments, selectedSegmentId)

  useEffect(() => {
    if (!playbackActive) return
    setTilted(false)
    mapRef.current?.fitAll()
  }, [playbackActive, mapSegments])

  const mapStays: StayRecord[] = useMemo(() => {
    if (isAllDays || !currentDay) return []
    return currentDay.items.flatMap((item) => (item.kind === 'stay' ? [item.stay] : []))
  }, [isAllDays, currentDay])

  const playbackInfo = useMemo(() => {
    const none = { marker: null as PlaybackMarkerState | null, label: '', time: '' }
    if (!playbackActive || !currentDay) return none
    const journeys = getDayJourneys(currentDay).map(journey => mapSegments.find(segment => segment.id === journey.id) ?? journey)
    if (journeys.length === 0) return none
    const totalMinutes = journeys.reduce((sum, j) => sum + Math.max(1, j.durationMinutes), 0)
    const targetMinutes = playbackProgress * totalMinutes
    let elapsed = 0
    for (const journey of journeys) {
      const minutes = Math.max(1, journey.durationMinutes)
      if (elapsed + minutes >= targetMinutes || journey === journeys[journeys.length - 1]) {
        const local = Math.max(0, Math.min(1, (targetMinutes - elapsed) / minutes))
        const paths = journeyPaths(journey)
        if (paths.length !== 1) return none
        const position = interpolatePolyline(paths[0], local)
        const label = journey.flight
          ? `${journey.flight.airlineName} ${journey.flight.flightNumber}`
          : journey.train
          ? `${journey.train.trainType} ${journey.train.trainNumber}`
          : journey.bus
          ? `${journey.bus.routeNumber}번 버스`
          : `${getModeLabel(journey.mode)} 이동`
        return {
          marker: { coordinate: position.coordinate, bearing: position.bearing, isFlight: journey.mode === 'flight', mode: journey.mode },
          label,
          time: local < 0.5 ? journey.startTime : journey.endTime,
        }
      }
      elapsed += minutes
    }
    return none
  }, [playbackActive, playbackProgress, currentDay, mapSegments])

  const modeCounts = useMemo(() => {
    const counts = new Map<TransportMode, number>()
    for (const journey of mapSegments) counts.set(journey.mode, (counts.get(journey.mode) ?? 0) + 1)
    return Array.from(counts.entries())
  }, [mapSegments])

  /** Lines drawn from roads, rails or stops are estimates and appear dashed on the map. */
  const hasEstimatedLine = useMemo(() => mapSegments.some((journey) => ['road', 'rail', 'stops'].includes(journey.geometry?.source ?? '')), [mapSegments])

  const pendingBusCount = currentDay ? pendingBusTargets([currentDay]).length : 0
  const pendingRailCount = currentDay ? pendingRailTargets([currentDay]).length : 0

  /** The estimate needs the user's key. Without one, the settings page opens. */
  const withKey = (action: () => void) => {
    if (busEstimation.hasKey) {
      action()
      return
    }
    showToast('서버의 버스 API 연결을 확인해 주세요.')
    setActiveTab('settings')
  }

  const estimateJourney = (journeyId: string) => {
    const journey = currentDay ? getDayJourneys(currentDay).find((candidate) => candidate.id === journeyId) : undefined
    if (!currentDay || !journey) return
    if (['train', 'subway'].includes(journey.mode)) void railEstimation.estimateJourney(currentDay.date, journey)
    else withKey(() => void busEstimation.estimateJourney(currentDay.date, journey))
  }

  const changeJourneyMode = (journeyId: string, mode: TransportMode) => {
    if (!currentDay) return
    void updateJourney(currentDay.date, journeyId, (previous) => withChangedMode(previous, mode))
      .then(() => showToast(`${getModeLabel(mode)}(으)로 바꿨습니다.`))
      .catch(() => undefined)
  }

  /** Moves the map to the last place the selected day ended at. */
  const locateLastStay = () => {
    setSearchedPlace(null)
    const lastStay = mapStays[mapStays.length - 1]
    if (!lastStay) {
      showToast('이 날에는 체류 기록이 없습니다.')
      return
    }
    setSelectedSegmentId(null)
    setHighlightedCoord(lastStay.coordinate)
    mapRef.current?.flyToCoordinate(lastStay.coordinate, 13.4)
    showToast(`마지막 체류 · ${lastStay.placeName}`)
  }

  const togglePlayback = () => {
    if (!currentDay || getDayJourneys(currentDay).length === 0) return
    if (isAllDays) setTimelineViewMode('day')
    if (playbackActive) {
      setPlaybackActive(false)
      setPlaybackPlaying(false)
      return
    }
    setPlaybackActive(true)
    setPlaybackProgress(0)
    setPlaybackPlaying(true)
    setSelectedSegmentId(null)
  }

  const title = isAllDays ? '전체 기록' : currentDay ? formatMonthDayWeekday(currentDay.date) : '기록 없음'
  const caption = isAllDays ? '기록한 모든 이동' : `${selectedDate.slice(0, 4)}년`

  // Picking a route reveals it on the map. A list that covers the map is lowered, and a lowered list is raised to show the choice.
  const lowerSheet = () => setSheetSnap((snap) => (snap === 'full' ? 'half' : snap))
  const raiseSheet = () => setSheetSnap((snap) => (snap === 'peek' ? 'half' : snap))

  const stepButton = 'press flex h-11 w-11 shrink-0 items-center justify-center rounded-full cursor-pointer'

  const topBar = (
    <div className="workspace-date-controls flex items-center gap-2">
      <div className="workspace-date map-chip flex h-[52px] min-w-0 flex-1 items-center gap-0.5 p-1 lg:flex-none">
        {!isAllDays && (
          <button type="button" onClick={() => stepDate(-1)} aria-label="이전 기록일" className={stepButton}>
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setCalendarOpen(true)}
          disabled={isAllDays}
          aria-label={isAllDays ? undefined : `${title} ${caption} 날짜 선택`}
          className="flex h-11 min-w-0 flex-1 flex-col justify-center px-2 text-center cursor-pointer disabled:cursor-default lg:min-w-[176px]"
        >
          <span className="flex items-center justify-center gap-1.5 text-[15px] font-semibold leading-tight">
            <span className="truncate">{title}</span>
            {!isAllDays && <CalendarDays className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--wt-control-fg, var(--wt-text-tertiary))' }} />}
          </span>
          <span className="block truncate text-[12px] leading-tight" style={{ color: 'var(--wt-text-secondary)' }}>
            {caption}
          </span>
        </button>
        {!isAllDays && (
          <button type="button" onClick={() => stepDate(1)} aria-label="다음 기록일" className={stepButton}>
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="map-chip hidden w-[132px] p-1 lg:block" style={{ '--r': '16px' } as React.CSSProperties}>
        <Segmented
          options={[
            { id: 'day', label: '일별' },
            { id: 'month', label: '전체' },
          ]}
          value={timelineViewMode}
          onChange={setTimelineViewMode}
        />
      </div>
      <button
        type="button"
        onClick={() => setTimelineViewMode(isAllDays ? 'day' : 'month')}
        aria-label={isAllDays ? '일별 기록 보기' : '전체 기록 보기'}
        aria-pressed={isAllDays}
        className="map-chip press flex h-[52px] w-[52px] shrink-0 items-center justify-center cursor-pointer lg:hidden"
        style={{ color: isAllDays ? 'var(--wt-accent)' : undefined }}
      >
        <Route className="h-5 w-5" />
      </button>
      <button type="button" onClick={() => setPaletteOpen(true)} aria-label="검색" className="dayline-landscape-search map-chip press h-[52px] w-[52px] shrink-0 items-center justify-center cursor-pointer"><Search className="h-5 w-5" /></button>
    </div>
  )

  const tools = (
    <MapToolbar
      groups={[
        {
          key: 'basemap',
          content: <BasemapPicker satellite={satellite} onChange={value => { setSatellite(value); if (!value) setTilted(false) }} />,
        },
        {
          key: 'zoom',
          desktopOnly: true,
          content: (
            <>
              <MapToolButton label="지도 확대" onClick={() => mapRef.current?.zoomIn()}>
                <Plus className="h-[18px] w-[18px]" />
              </MapToolButton>
              <MapToolButton label="지도 축소" onClick={() => mapRef.current?.zoomOut()}>
                <Minus className="h-[18px] w-[18px]" />
              </MapToolButton>
            </>
          ),
        },
        {
          key: 'view',
          content: (
            <>
              <MapToolButton
                label="전체 경로 보기"
                onClick={() => {
                  setSelectedSegmentId(null)
                  setHighlightedCoord(null)
                  setSearchedPlace(null)
                  setTilted(false)
                  mapRef.current?.fitAll()
                }}
              >
                <Maximize2 className="h-[18px] w-[18px]" />
              </MapToolButton>
              <MapToolButton label="마지막 체류 위치" onClick={locateLastStay}>
                <Navigation className="h-[18px] w-[18px]" />
              </MapToolButton>
              {satellite && mapServices.imagery && ESRI_IMAGERY_ENABLED && <MapToolButton label="브이월드 위성사진 사용" onClick={() => setPreferredImagery(value => value === 'vworld' ? 'esri' : 'vworld')} isActive={imagerySource === 'vworld'}><Satellite className="h-[18px] w-[18px]" /></MapToolButton>}
              <MapToolButton label={tilted ? '평면 보기' : '입체 보기'} onClick={() => {
                setTilted(value => !value)
                const stay = mapStays.at(-1)
                const focus = searchedPlace?.coordinate ?? stay?.coordinate
                if (!tilted && satellite && focus) mapRef.current?.flyToCoordinate(focus, searchedPlace ? 16 : 14.6)
              }} isActive={tilted}><span className="text-[11px] font-semibold">{tilted ? '3D' : '2D'}</span></MapToolButton>
              <MapToolButton label="위치 기록 재생" onClick={togglePlayback} isActive={playbackActive}>
                {playbackActive && playbackPlaying ? <Pause className="h-[18px] w-[18px]" /> : <Play className="ml-0.5 h-[18px] w-[18px]" />}
              </MapToolButton>
            </>
          ),
        },
      ]}
    />
  )

  const playback = (
    <AnimatePresence>
      {playbackActive && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="map-chip w-full max-w-[520px] px-4 py-3"
          style={{ '--r': '20px' } as React.CSSProperties}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (playbackProgress >= 1) setPlaybackProgress(0)
                setPlaybackPlaying((playing) => !playing)
              }}
              aria-label={playbackPlaying ? '재생 일시정지' : '재생 시작'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full cursor-pointer"
              style={{ backgroundColor: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}
            >
              {playbackPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">{playbackInfo.label || '경로 재생'}</div>
              <div className="text-[12px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                {playbackInfo.time} · {Math.round(playbackProgress * 100)}%
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPlaybackActive(false)
                setPlaybackPlaying(false)
              }}
              aria-label="재생 닫기"
              className="flex h-10 w-10 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--wt-text-tertiary)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(playbackProgress * 100)}
            onChange={(event) => {
              setPlaybackPlaying(false)
              setPlaybackProgress(Number(event.target.value) / 100)
            }}
            aria-label="위치 기록 재생 진행률"
            className="mt-2 h-6 w-full cursor-pointer"
            style={{ accentColor: 'var(--wt-accent)' }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )

  const selectedJourney = currentDay ? getDayJourneys(currentDay).find((journey) => journey.id === selectedSegmentId) : undefined

  const sheetHeader = selectedJourney ? (
    <div className="flex items-center gap-3 px-4 pb-3 pr-12">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: getModeColor(selectedJourney.mode, undefined, isDark), color: `var(--wt-mode-${selectedJourney.mode}-on)` }}>
        <ModeIcon mode={selectedJourney.mode} className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">{journeyHeadline(selectedJourney)}</div>
        <div className="truncate text-[13px] tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
          {selectedJourney.startTime}–{selectedJourney.endTime} · {formatDuration(selectedJourney.durationMinutes)} · {formatDistance(selectedJourney.distanceKm, settings.distanceUnit)}
        </div>
      </div>
      <button type="button" onClick={() => setSelectedSegmentId(null)} aria-label="선택 해제" className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full cursor-pointer" style={{ color: 'var(--wt-control-fg, var(--wt-text-secondary))' }}>
        <X className="h-5 w-5" />
      </button>
    </div>
  ) : (
    <div className="px-4 pb-3">
      <DaySummary day={currentDay} allDays={days} isAllDays={isAllDays} distanceUnit={settings.distanceUnit} />
      {modeCounts.length > 0 && (
        <div data-no-drag role="group" aria-label="이동 수단별 횟수" tabIndex={0} className="no-scrollbar mt-2.5 flex gap-x-4 overflow-x-auto text-[13px] font-medium" style={{ touchAction: 'pan-x' }}>
          {modeCounts.map(([mode, count]) => (
            <span key={mode} className="inline-flex shrink-0 items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getModeColor(mode, undefined, isDark) }} />
              {getModeLabel(mode)}
              <span className="tabular-nums" style={{ color: 'var(--wt-text-secondary)' }}>
                {count}
              </span>
            </span>
          ))}
          {hasEstimatedLine && (
            <span className="inline-flex shrink-0 items-center gap-1.5" style={{ color: 'var(--wt-text-secondary)' }}>
              <span aria-hidden="true" className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: 'currentColor' }} />
              추정 경로
            </span>
          )}
        </div>
      )}
    </div>
  )

  return (
    <>
      <MapLayout
        liveGlass
        attribution={satellite ? `위성 © ${imagerySource === 'vworld' ? (ESRI_IMAGERY_ENABLED ? '브이월드 / Esri' : '브이월드') : 'Esri'} · 지면 FABDEM · 지형 Mapterhorn · 실사 3D 제공 구역 © 브이월드` : undefined}
        snap={sheetSnap}
        onSnapChange={setSheetSnap}
        topBar={topBar}
        tools={tools}
        floating={playbackActive ? playback : undefined}
        sheetHeader={sheetHeader}
        collapsedLabel={isAllDays ? `${days.length}일 · 전체 기록` : `${formatDistance(currentDay?.totalDistanceKm ?? 0, settings.distanceUnit)} · ${currentDay ? getDayJourneys(currentDay).length : 0}회`}
        map={
          <TimelineMap
            ref={mapRef}
            active={active}
            workspace
            satellite={satellite}
            imagerySource={imagerySource}
            focusedPlace={searchedPlace}
            tilted={tilted}
            paletteId={settings.palette}
            segments={mapSegments}
            stays={mapStays}
            onSelectMarker={(id) => { const stay = mapStays.find(candidate => candidate.id === id); if (stay) { setSearchedPlace(null); setHighlightedCoord(stay.coordinate) } }}
            selectedSegmentId={selectedSegmentId}
            onSelectSegment={(id) => {
              setSelectedSegmentId(id === selectedSegmentId ? null : id)
              setHighlightedCoord(null)
              setSearchedPlace(null)
              if (id !== selectedSegmentId) raiseSheet()
            }}
            playbackMarker={playbackInfo.marker}
            highlightedCoordinate={searchedPlace?.coordinate ?? highlightedCoord}
            isDark={isDark}
            mapStyle={settings.mapStyle}
            thinOverviewMode={isAllDays}
          />
        }
      >
        <DayPanel
          day={currentDay}
          allDays={days}
          isAllDays={isAllDays}
          selectedSegmentId={selectedSegmentId}
          distanceUnit={settings.distanceUnit}
          isDark={isDark}
          onSelectSegment={(id) => {
            setSelectedSegmentId(id)
            setHighlightedCoord(null)
            lowerSheet()
          }}
          onOpenDetail={openSegmentDetail}
          onSelectDayFromList={(date) => {
            selectDate(date)
            setTimelineViewMode('day')
          }}
          onFocusCoordinate={(coordinate) => {
            setHighlightedCoord(coordinate)
            lowerSheet()
            mapRef.current?.flyToCoordinate(coordinate, 13.6)
          }}
          onOpenImporter={openImporter}
          pendingBusCount={pendingBusCount}
          pendingRailCount={pendingRailCount}
          onEstimateRailDay={() => currentDay && void railEstimation.estimateDays([currentDay.date])}
          isEstimatingRoutes={busEstimation.progress.isRunning || railEstimation.progress.isRunning}
          estimatingJourneyId={busEstimation.estimatingJourneyId ?? railEstimation.estimatingJourneyId}
          onEstimateDay={() => currentDay && withKey(() => void busEstimation.estimateDays([currentDay.date]))}
          onEstimateJourney={estimateJourney}
          onChangeJourneyMode={changeJourneyMode}
          onRenameStay={(stay) => openPlaceEditor(draftFromStay(stay, places))}
        />
      </MapLayout>

      <TimelineCalendar
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        days={days}
        selectedDate={selectedDate}
        isDark={isDark}
        onSelectDate={(date) => {
          selectDate(date)
          setTimelineViewMode('day')
        }}
      />
    </>
  )
}
