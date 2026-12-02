import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  AppSettings,
  AppTab,
  DayTimeline,
  JourneySegment,
  MyPlace,
  TimelineViewMode,
} from '../types/waytrace'
import { DEFAULT_SETTINGS, INITIAL_DAYS } from '../data/mockData'
import { isSampleDay } from '../data/importMerge'
import { getModeInk, getPalette } from '../data/palettes'
import { useBusRouteEstimation } from './useBusRouteEstimation'
import { useRailEstimation } from './useRailEstimation'
import { useAccount } from './AccountContext'
import { useServerTimeline } from './useServerTimeline'
import type { JourneyChange, OriginalTimelineFile } from '../data/serverApi'
import { applyDaylineAppearance, getDaylineAccent } from '../data/daylineTheme'
import type { PlaceDraft } from '../data/myPlaces'
import type { MapPlace, MapServices } from '../data/mapServices'
import { reviewItems } from '../data/reviewQueue'

interface WaytraceContextValue {
  days: DayTimeline[]
  selectedDate: string
  currentDay: DayTimeline | undefined
  timelineViewMode: TimelineViewMode
  selectedSegmentId: string | null
  activeTab: AppTab
  activeDetailSegmentId: string | null
  activeDetailSegment: JourneySegment | null
  importerOpen: boolean
  paletteOpen: boolean
  hasImportedGoogleTimeline: boolean
  settings: AppSettings
  toastMessage: string | null
  isDark: boolean
  syncSaving: boolean
  syncError: string | null
  lastSavedAt: string
  hasSource: boolean
  refreshTimeline: () => Promise<void>
  busEstimation: ReturnType<typeof useBusRouteEstimation>
  railEstimation: ReturnType<typeof useRailEstimation>
  places: MyPlace[]
  /** The place being named in the editor, or null while the editor is closed. */
  placeDraft: PlaceDraft | null
  mapServices: MapServices
  mapSearchTarget: MapPlace | null
  focusMapPlace: (place: MapPlace) => void
  clearMapSearchTarget: () => void
  /** How many rides wait for the owner to look at them. */
  reviewCount: number

  setActiveTab: (tab: AppTab) => void
  setTimelineViewMode: (mode: TimelineViewMode) => void
  selectDate: (date: string) => void
  stepDate: (direction: -1 | 1) => void
  navigateToDayOnTimeline: (date: string) => void
  setSelectedSegmentId: (id: string | null) => void
  openSegmentDetail: (segmentId: string) => void
  closeSegmentDetail: () => void
  openImporter: () => void
  setPaletteOpen: (open: boolean | ((open: boolean) => boolean)) => void
  closeImporter: () => void
  updateJourney: (
    date: string,
    segmentId: string,
    updater: (prev: JourneySegment) => JourneySegment
  ) => Promise<void>
  updateJourneys: (changes: JourneyChange[]) => Promise<void>
  mergeImportedDays: (importedDays: DayTimeline[], source?: OriginalTimelineFile) => Promise<{ mergedCount: number; keptCount: number }>
  clearAllData: () => Promise<void>
  restoreDemoData: () => Promise<void>
  updateSettings: (partial: Partial<AppSettings>) => void
  showToast: (message: string) => void
  openPlaceEditor: (draft: PlaceDraft) => void
  closePlaceEditor: () => void
  /** Saves a place and renames every stay inside it. Resolves to the number of stays that changed. */
  savePlace: (place: MyPlace) => Promise<number>
  deletePlace: (placeId: string) => Promise<void>
}

const WaytraceContext = createContext<WaytraceContextValue | null>(null)

const STORAGE_KEY = 'waytrace.web.v1'
const SETTINGS_KEY = 'waytrace.settings.v2'

interface StoredState {
  days: DayTimeline[]
  settings: AppSettings
  hasImportedGoogleTimeline: boolean
}

/** Reads the records and settings this browser saved on an earlier visit. */
function loadStoredState(): StoredState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    let preferences = parsed.settings
    try { preferences = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || 'null') ?? preferences } catch { /* Keep older preferences. */ }
    return {
      days: Array.isArray(parsed.days) ? parsed.days : [],
      settings: {
        ...DEFAULT_SETTINGS,
        ...preferences,
        theme: preferences?.theme === 'light' ? 'light' : preferences?.theme === 'dark' ? 'dark' : DEFAULT_SETTINGS.theme,
        surfaceMode: preferences?.surfaceMode === 'liquid' ? 'liquid' : 'standard',
        accent: getDaylineAccent(preferences?.accent ?? DEFAULT_SETTINGS.accent).id,
        palette: getPalette(preferences?.palette).id,
      },
      hasImportedGoogleTimeline: Boolean(parsed.hasImportedGoogleTimeline),
    }
  } catch {
    return null
  }
}

interface RouteState {
  tab: AppTab
  date: string | null
  journeyId: string | null
}

const TABS: AppTab[] = ['timeline', 'explore', 'stats', 'settings', 'review']

/** "#/timeline/2026-11-14/journey-id" becomes the tab, the day and the open journey. */
function parseHash(hash: string): RouteState {
  const [tabPart, datePart, journeyPart] = hash.replace(/^#\/?/, '').split('/')
  const tab = TABS.find((candidate) => candidate === tabPart) ?? 'timeline'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(datePart ?? '') ? datePart : null
  const journeyId = journeyPart ? decodeURIComponent(journeyPart) : null
  return { tab, date: tab === 'timeline' ? date : null, journeyId: tab === 'timeline' && date ? journeyId : null }
}

function buildHash({ tab, date, journeyId }: RouteState): string {
  if (tab !== 'timeline') return `#/${tab}`
  if (!date) return '#/timeline'
  return journeyId ? `#/timeline/${date}/${encodeURIComponent(journeyId)}` : `#/timeline/${date}`
}

export function WaytraceProvider({ children }: { children: React.ReactNode }) {
  const { session, expireSession } = useAccount()
  const [storedState] = useState<StoredState | null>(loadStoredState)
  const [initialRoute] = useState<RouteState>(() => parseHash(window.location.hash))
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const showToast = useCallback((message: string) => { setToastMessage(message) }, [])
  const shared = useServerTimeline(session!.timeline, expireSession, showToast)
  const { days, hasImportedGoogleTimeline, places } = shared.snapshot
  const [placeDraft, setPlaceDraft] = useState<PlaceDraft | null>(null)
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const knownDays = session!.timeline.days
    return initialRoute.date && knownDays.some((day) => day.date === initialRoute.date) ? initialRoute.date : knownDays[0]?.date ?? INITIAL_DAYS[0].date
  })
  const [timelineViewMode, setTimelineViewMode] = useState<TimelineViewMode>(
    storedState?.settings.defaultTimelineView ?? DEFAULT_SETTINGS.defaultTimelineView
  )
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(initialRoute.journeyId)
  const [activeTab, setActiveTabState] = useState<AppTab>(initialRoute.tab)
  const [activeDetailSegmentId, setActiveDetailSegmentId] = useState<string | null>(initialRoute.journeyId)
  const [importerOpen, setImporterOpen] = useState<boolean>(false)
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false)
  const [mapServices, setMapServices] = useState<MapServices>({ search: false, imagery: false })
  const [mapSearchTarget, setMapSearchTarget] = useState<MapPlace | null>(null)
  const clearMapSearchTarget = useCallback(() => setMapSearchTarget(null), [])
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/map/vworld/config', { credentials: 'same-origin', signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const data = await response.json()
      if (!controller.signal.aborted) setMapServices({ search: data.search === true, imagery: data.imagery === true })
    }).catch(() => {})
    return () => controller.abort()
  }, [])
  const [settings, setSettings] = useState<AppSettings>(storedState?.settings ?? DEFAULT_SETTINGS)

  const isDark = settings.theme === 'dark'

  useLayoutEffect(() => {
    const root = document.documentElement
    const palette = getPalette(settings.palette)
    applyDaylineAppearance(settings.theme, settings.accent, settings.surfaceMode)
    root.setAttribute('data-palette', palette.id)
    for (const [mode, color] of Object.entries(palette.modeColors[settings.theme])) {
      root.style.setProperty(`--wt-mode-${mode}`, color)
      root.style.setProperty(`--wt-mode-${mode}-on`, getModeInk(color, palette))
    }
  }, [settings.theme, settings.accent, settings.palette, settings.surfaceMode])

  useEffect(() => {
    if (!toastMessage) return
    const timer = window.setTimeout(() => setToastMessage(null), 2600)
    return () => window.clearTimeout(timer)
  }, [toastMessage])

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      showToast('화면 설정을 이 브라우저에 저장하지 못했습니다.')
    }
  }, [settings, showToast])

  const migrationStarted = useRef(false)
  useEffect(() => {
    if (migrationStarted.current) return
    migrationStarted.current = true
    const legacyDays = storedState?.days.filter(day => !isSampleDay(day)) ?? []
    const finish = () => {
      try { window.localStorage.removeItem(STORAGE_KEY); window.localStorage.removeItem('waytrace.tago-key.v1') } catch { /* Server data is already saved. */ }
    }
    if (legacyDays.length === 0) { finish(); return }
    void shared.mutate({ kind: 'import', days: legacyDays }).then(() => {
      finish()
      showToast('이 브라우저에 있던 기록을 서버에 보관했습니다.')
    }).catch(() => { /* The old browser copy remains available for another attempt. */ })
  }, [storedState, shared.mutate, showToast])

  const isFirstAddressSync = useRef(true)

  // The address follows the tab, the day and the open journey, so reload and the back button return to the same screen.
  useEffect(() => {
    const wanted = buildHash({ tab: activeTab, date: activeTab === 'timeline' ? selectedDate : null, journeyId: activeDetailSegmentId })
    if (window.location.hash === wanted) return
    // The first address is rewritten in place so the page does not start with an extra history entry.
    if (isFirstAddressSync.current) window.history.replaceState(null, '', wanted)
    else window.history.pushState(null, '', wanted)
  }, [activeTab, selectedDate, activeDetailSegmentId])

  useEffect(() => {
    isFirstAddressSync.current = false
  }, [])

  useEffect(() => {
    const followAddress = () => {
      const route = parseHash(window.location.hash)
      setActiveTabState(route.tab)
      if (route.date) setSelectedDate(route.date)
      setActiveDetailSegmentId(route.journeyId)
      setSelectedSegmentId(route.journeyId)
    }
    window.addEventListener('popstate', followAddress)
    return () => window.removeEventListener('popstate', followAddress)
  }, [])

  const currentDay = useMemo(
    () => days.find((d) => d.date === selectedDate) ?? days[0],
    [days, selectedDate]
  )

  const activeDetailSegment = useMemo(() => {
    if (!activeDetailSegmentId) return null
    const item = currentDay?.items.find(item => item.kind === 'journey' && item.journey.id === activeDetailSegmentId)
    return item?.kind === 'journey' ? item.journey : null
  }, [currentDay, activeDetailSegmentId])

  const setActiveTab = useCallback((tab: AppTab) => {
    setActiveDetailSegmentId(null)
    setActiveTabState(tab)
  }, [])

  const focusMapPlace = useCallback((place: MapPlace) => {
    setSelectedSegmentId(null)
    setActiveDetailSegmentId(null)
    setActiveTabState('timeline')
    setMapSearchTarget({ ...place })
  }, [])

  const selectDate = useCallback((date: string) => {
    setSelectedDate(date)
    setSelectedSegmentId(null)
    setActiveDetailSegmentId(null)
  }, [])

  const stepDate = useCallback(
    (direction: -1 | 1) => {
      if (days.length === 0) return
      const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
      const idx = sorted.findIndex((d) => d.date === selectedDate)
      if (idx === -1) {
        selectDate(sorted[0].date)
        return
      }
      const nextIdx = (idx + direction + sorted.length) % sorted.length
      selectDate(sorted[nextIdx].date)
    },
    [days, selectedDate, selectDate]
  )

  const navigateToDayOnTimeline = useCallback((date: string) => {
    setSelectedDate(date)
    setTimelineViewMode('day')
    setSelectedSegmentId(null)
    setActiveDetailSegmentId(null)
    setActiveTabState('timeline')
  }, [])

  const openSegmentDetail = useCallback((segmentId: string) => {
    setSelectedSegmentId(segmentId)
    setActiveDetailSegmentId(segmentId)
  }, [])

  const closeSegmentDetail = useCallback(() => {
    setActiveDetailSegmentId(null)
  }, [])

  const openImporter = useCallback(() => setImporterOpen(true), [])
  const closeImporter = useCallback(() => setImporterOpen(false), [])

  const updateJourney = useCallback(
    async (date: string, segmentId: string, updater: (prev: JourneySegment) => JourneySegment) => {
      const item = shared.current.current.days.find(day => day.date === date)?.items.find(item => item.kind === 'journey' && item.journey.id === segmentId)
      if (!item || item.kind !== 'journey') throw new Error('수정할 기록을 찾지 못했습니다. 최신 기록을 확인해 주세요.')
      const updated = updater(item.journey)
      if (JSON.stringify(updated) === JSON.stringify(item.journey)) return
      await shared.mutate({ kind: 'journey', date, segmentId, before: item.journey, journey: updated })
    },
    [shared.current, shared.mutate]
  )

  const updateJourneys = useCallback(async (changes: JourneyChange[]) => {
    if (changes.length) await shared.mutate({ kind: 'journeys', changes })
  }, [shared.mutate])

  /** Adds imported days. They replace sample days and earlier imports of the same date and keep the routes already found. */
  const mergeImportedDays = useCallback(
    async (importedDays: DayTimeline[], source?: OriginalTimelineFile) => {
      const { mergedCount, keptCount } = await shared.mutate({ kind: 'import', days: importedDays, source })
      showToast(
        keptCount > 0
          ? `${mergedCount}일 기록을 서버에 저장했고 직접 만든 기록이 있는 ${keptCount}일은 유지했습니다.`
          : `${mergedCount}일 기록이 서버에 저장되었습니다.`
      )
      return { mergedCount, keptCount }
    },
    [shared.mutate, showToast]
  )

  const clearAllData = useCallback(async () => {
    await shared.mutate({ kind: 'clear', revision: shared.current.current.revision })
    setSelectedSegmentId(null)
    setActiveDetailSegmentId(null)
    showToast('서버에 보관된 모든 이동 기록과 원본 파일이 삭제되었습니다.')
  }, [shared.current, shared.mutate, showToast])

  const restoreDemoData = useCallback(async () => {
    await shared.mutate({ kind: 'demo', days: INITIAL_DAYS })
    setSelectedSegmentId(null)
    setActiveDetailSegmentId(null)
    showToast('시연용 이동 기록을 추가했습니다.')
  }, [shared.mutate, showToast])

  const updateSettings = useCallback(
    (partial: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...partial }
        if (partial.defaultTimelineView) {
          setTimelineViewMode(partial.defaultTimelineView)
        }
        return next
      })
    },
    []
  )

  const openPlaceEditor = useCallback((draft: PlaceDraft) => setPlaceDraft(draft), [])
  const closePlaceEditor = useCallback(() => setPlaceDraft(null), [])

  const savePlace = useCallback(async (place: MyPlace) => {
    const { staysChanged } = await shared.mutate({ kind: 'place', place })
    return staysChanged
  }, [shared.mutate])

  const deletePlace = useCallback(async (placeId: string) => {
    await shared.mutate({ kind: 'place-delete', placeId })
  }, [shared.mutate])

  const reviewCount = useMemo(() => reviewItems(days, false).length, [days])

  const busEstimation = useBusRouteEstimation({ days, serverAvailable: session!.providers.tago, codexAvailable: Boolean(session!.providers.codex), updateJourneys, showToast })
  const railEstimation = useRailEstimation({ days, available: Boolean(session!.providers.codex), updateJourneys, showToast })

  const value: WaytraceContextValue = {
    days,
    selectedDate,
    currentDay,
    timelineViewMode,
    selectedSegmentId,
    activeTab,
    activeDetailSegmentId,
    activeDetailSegment,
    importerOpen,
    paletteOpen,
    hasImportedGoogleTimeline,
    settings,
    toastMessage,
    isDark,
    syncSaving: shared.saving,
    syncError: shared.syncError,
    lastSavedAt: shared.snapshot.updatedAt,
    hasSource: shared.snapshot.hasSource,
    refreshTimeline: shared.refresh,
    busEstimation,
    railEstimation,
    places,
    placeDraft,
    mapServices,
    mapSearchTarget,
    focusMapPlace,
    clearMapSearchTarget,
    reviewCount,
    setActiveTab,
    setTimelineViewMode,
    selectDate,
    stepDate,
    navigateToDayOnTimeline,
    setSelectedSegmentId,
    openSegmentDetail,
    closeSegmentDetail,
    openImporter,
    setPaletteOpen,
    closeImporter,
    updateJourney,
    updateJourneys,
    mergeImportedDays,
    clearAllData,
    restoreDemoData,
    updateSettings,
    showToast,
    openPlaceEditor,
    closePlaceEditor,
    savePlace,
    deletePlace,
  }

  return <WaytraceContext.Provider value={value}>{children}</WaytraceContext.Provider>
}

export function useWaytrace(): WaytraceContextValue {
  const ctx = useContext(WaytraceContext)
  if (!ctx) throw new Error('useWaytrace must be used within WaytraceProvider')
  return ctx
}
