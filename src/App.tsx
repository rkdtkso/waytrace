import { lazy, Suspense, useEffect, useState } from 'react'
import { WaytraceProvider, useWaytrace } from './context/WaytraceContext'
import { AppShell } from './components/shell/AppShell'
import { TimelinePage } from './components/timeline/TimelinePage'
import { AccountProvider } from './context/AccountContext'
import { AccountGate } from './components/shell/AccountGate'

// Screens other than the map open on demand, so the first visit downloads less.
const TransportDetailPage = lazy(() => import('./components/detail/TransportDetailPage').then((module) => ({ default: module.TransportDetailPage })))
const ExploreScreen = lazy(() => import('./components/explore/ExploreScreen').then((module) => ({ default: module.ExploreScreen })))
const JourneyStatistics = lazy(() => import('./components/stats/JourneyStatistics').then((module) => ({ default: module.JourneyStatistics })))
const SettingsScreen = lazy(() => import('./components/settings/SettingsScreen').then((module) => ({ default: module.SettingsScreen })))
const ReviewScreen = lazy(() => import('./components/review/ReviewScreen').then((module) => ({ default: module.ReviewScreen })))
const PlaceEditor = lazy(() => import('./components/places/PlaceEditor').then((module) => ({ default: module.PlaceEditor })))
const GoogleTimelineImporter = lazy(() => import('./components/importer/GoogleTimelineImporter').then((module) => ({ default: module.GoogleTimelineImporter })))

function Loading() {
  return (
    <p role="status" className="py-16 text-center text-[14px]" style={{ color: 'var(--wt-text-secondary)' }}>
      불러오는 중
    </p>
  )
}

function Pages() {
  const { activeTab, activeDetailSegment, importerOpen, placeDraft } = useWaytrace()
  // The importer and the place editor load on their first use and then stay mounted so their closing animation can play.
  const [importerLoaded, setImporterLoaded] = useState(false)
  const [placeEditorLoaded, setPlaceEditorLoaded] = useState(false)
  const showTimeline = activeTab === 'timeline' && !activeDetailSegment
  const [timelineLoaded, setTimelineLoaded] = useState(showTimeline)
  useEffect(() => { if (showTimeline) setTimelineLoaded(true) }, [showTimeline])
  useEffect(() => {
    if (importerOpen) setImporterLoaded(true)
  }, [importerOpen])
  useEffect(() => {
    if (placeDraft) setPlaceEditorLoaded(true)
  }, [placeDraft])

  return (
    <AppShell>
      {(timelineLoaded || showTimeline) && (
        <div className="timeline-cache" aria-hidden={!showTimeline} inert={!showTimeline}>
          <TimelinePage active={showTimeline} />
        </div>
      )}
      <Suspense fallback={<Loading />}>
        {activeTab === 'timeline' && activeDetailSegment && <TransportDetailPage journey={activeDetailSegment} />}
        {activeTab === 'explore' && <ExploreScreen />}
        {activeTab === 'stats' && <JourneyStatistics />}
        {activeTab === 'settings' && <SettingsScreen />}
        {activeTab === 'review' && <ReviewScreen />}
        {importerLoaded && <GoogleTimelineImporter />}
        {placeEditorLoaded && <PlaceEditor />}
      </Suspense>
    </AppShell>
  )
}

export default function App() {
  return (
    <AccountProvider>
      <AccountGate>
        <WaytraceProvider><Pages /></WaytraceProvider>
      </AccountGate>
    </AccountProvider>
  )
}
