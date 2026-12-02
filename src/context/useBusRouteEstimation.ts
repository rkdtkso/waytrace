import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DayTimeline, JourneySegment } from '../types/waytrace'
import { estimateBusRoute, type RouteCandidate } from '../data/busRouteEstimator'
import { applyReviewedBusEstimate, reviewCandidate, type BusReviewResponse } from '../data/busRouteReview'
import { serverRequest, type JourneyChange } from '../data/serverApi'
import type { BusRouteReview } from '../types/waytrace'
import { loadCityIndex } from '../data/routeIndex'
import { createRouteIndexStore } from '../data/routeIndexStore'
import { citiesNear, cityName } from '../data/tagoCities'
import { createTagoClient, TagoError, type IndexedRoute } from '../data/tagoClient'

export interface BusEstimationProgress {
  isRunning: boolean
  /** What the run is doing now. */
  label: string
  done: number
  total: number
  /** Why the last run stopped early, or null. */
  stoppedReason: string | null
}

const IDLE: BusEstimationProgress = { isRunning: false, label: '', done: 0, total: 0, stoppedReason: null }

interface EstimationTarget {
  date: string
  journey: JourneySegment
}

interface Options {
  days: DayTimeline[]
  serverAvailable: boolean
  codexAvailable: boolean
  updateJourneys: (changes: JourneyChange[]) => Promise<void>
  showToast: (message: string) => void
}

/** Bus rides recorded as a bus but still without a route. */
export function pendingBusTargets(days: DayTimeline[]): EstimationTarget[] {
  return days.flatMap((day) =>
    day.items.flatMap((item) => (item.kind === 'journey' && item.journey.mode === 'bus' && !item.journey.bus && !item.journey.userCorrected && !item.journey.reviewDismissed ? [{ date: day.date, journey: item.journey }] : []))
  )
}

function citiesOf(targets: EstimationTarget[]): string[] {
  const codes = new Set<string>()
  for (const { journey } of targets) {
    const start = journey.coordinates[0]
    const end = journey.coordinates[journey.coordinates.length - 1]
    for (const point of [start, end]) if (point) citiesNear(point).forEach((code) => codes.add(code))
  }
  return Array.from(codes)
}

function unreviewedBusTargets(days: DayTimeline[]): EstimationTarget[] {
  return days.flatMap(day => day.items.flatMap(item => item.kind === 'journey' && item.journey.mode === 'bus' && item.journey.bus && !item.journey.busRouteReview && !item.journey.userCorrected && !item.journey.reviewDismissed ? [{ date: day.date, journey: item.journey }] : []))
}

/** Looks up bus routes for bus rides with the user's data.go.kr key and writes the best match into each ride. */
export function useBusRouteEstimation({ days, serverAvailable, codexAvailable, updateJourneys, showToast }: Options) {
  const [progress, setProgress] = useState<BusEstimationProgress>(IDLE)
  const [estimatingJourneyId, setEstimatingJourneyId] = useState<string | null>(null)
  const stopRequested = useRef(false)
  const running = useRef(false)
  const reviewAbort = useRef<AbortController | null>(null)
  const store = useMemo(() => createRouteIndexStore(), [])

  const client = useMemo(() => (serverAvailable ? createTagoClient({ serverProxy: true }) : null), [serverAvailable])

  const hasKey = client !== null
  const pendingCount = useMemo(() => pendingBusTargets(days).length, [days])
  const unreviewedCount = useMemo(() => unreviewedBusTargets(days).length, [days])
  const estimatedCount = useMemo(
    () => days.reduce((sum, day) => sum + day.items.filter((item) => item.kind === 'journey' && item.journey.mode === 'bus' && item.journey.bus).length, 0),
    [days]
  )

  useEffect(() => {
    stopRequested.current = true
    return () => { stopRequested.current = true; reviewAbort.current?.abort() }
  }, [client])

  const run = useCallback(
    async (targets: EstimationTarget[]) => {
      if (!client) {
        showToast('서버의 버스 API 연결을 확인해 주세요.')
        return
      }
      if (targets.length === 0) {
        showToast('노선을 추정할 버스 구간이 없습니다.')
        return
      }

      if (running.current) return
      running.current = true
      stopRequested.current = false
      let stoppedReason: string | null = null
      let resolved = 0
      let modelCalls = 0, cachedCount = 0
      const markStopped = (reason: string) => {
        stoppedReason = reason
      }

      const indexes: IndexedRoute[] = []
      const cityCodes = citiesOf(targets)
      try {
        for (const cityCode of cityCodes) {
          setProgress({ isRunning: true, label: `${cityName(cityCode)} 노선 정보 받는 중`, done: 0, total: 1, stoppedReason: null })
          const loaded = await loadCityIndex(client, store, cityCode, {
            shouldStop: () => stopRequested.current,
            onProgress: ({ done, total }) => setProgress({ isRunning: true, label: `${cityName(cityCode)} 노선 정보 받는 중`, done, total, stoppedReason: null }),
          })
          if (!loaded.complete) {
            markStopped('중지했습니다. 받은 노선 정보는 저장되어 다음에 이어서 받습니다.')
            break
          }
          indexes.push(...loaded.routes)
        }
      } catch (error) {
        // A rejected key or an exhausted quota fails every following request too. Routes already downloaded are kept.
        markStopped(error instanceof TagoError ? error.message : '노선 정보를 받는 중 알 수 없는 오류가 났습니다.')
      }

      if (stoppedReason === null) {
        try {
          const prepared: (EstimationTarget & { candidates: RouteCandidate[] })[] = targets.flatMap(target => {
            const outcome = estimateBusRoute(target.journey, indexes)
            return outcome.status === 'estimated' ? [{ ...target, candidates: outcome.candidates }] : []
          })
          const reviews = new Map<string, BusRouteReview>()
          if (codexAvailable && prepared.length) {
            reviewAbort.current = new AbortController()
            for (let offset = 0; offset < prepared.length; offset += 96) {
              if (stopRequested.current) break
              const batch = prepared.slice(offset, offset + 96)
              setProgress({ isRunning: true, label: `Codex로 ${batch.length}개 구간 함께 검토`, done: offset, total: prepared.length, stoppedReason: null })
              const result = await serverRequest<BusReviewResponse>('/api/bus-routes/review', { method: 'POST', signal: AbortSignal.any([reviewAbort.current.signal, AbortSignal.timeout(300000)]),
                body: JSON.stringify({ tasks: batch.map(({ date, journey, candidates }) => ({ date, journeyId: journey.id, before: journey, candidates: candidates.map(candidate => reviewCandidate(journey, candidate)) })) }) })
              for (const entry of result.reviews) reviews.set(`${entry.date}/${entry.journeyId}`, entry.review)
              modelCalls += result.modelCalls; cachedCount += result.cachedCount
            }
          }
          if (stopRequested.current) markStopped('중지했습니다. 기존 기록은 유지됩니다.')
          else {
            const changes = prepared.flatMap(({ date, journey, candidates }) => {
              const review = reviews.get(`${date}/${journey.id}`)
              if (codexAvailable && !review) throw new Error('일부 구간의 Codex 검토가 누락됐습니다. 결과를 저장하지 않았습니다.')
              const next = applyReviewedBusEstimate(journey, candidates, review)
              if (next.bus) resolved++
              return JSON.stringify(next) === JSON.stringify(journey) ? [] : [{ date, segmentId: journey.id, before: journey, journey: next }]
            })
            setProgress({ isRunning: true, label: '추정 결과 한 번에 저장', done: prepared.length, total: prepared.length, stoppedReason: null })
            await updateJourneys(changes)
          }
        } catch (error) { markStopped(stopRequested.current ? '중지했습니다. 기존 기록은 유지됩니다.' : error instanceof Error ? error.message : '노선 검토 결과를 저장하지 못했습니다.') }
        finally { reviewAbort.current = null }
      }

      setProgress({ isRunning: false, label: '', done: targets.length, total: targets.length, stoppedReason })
      running.current = false
      showToast(
        stoppedReason ??
          `버스 ${targets.length}건 중 ${resolved}건의 노선을 추정했습니다.${codexAvailable ? ` Codex 요청 ${modelCalls}회 · 결과 재사용 ${cachedCount}건.` : ''}${resolved < targets.length ? ' 근거가 부족한 구간은 미확인으로 남겼습니다.' : ''}`
      )
    },
    [client, codexAvailable, showToast, store, updateJourneys]
  )

  const estimateAll = useCallback(() => run(pendingBusTargets(days)), [days, run])
  const reviewExisting = useCallback(() => run(unreviewedBusTargets(days)), [days, run])

  const estimateDays = useCallback((dates: string[]) => run(pendingBusTargets(days.filter((day) => dates.includes(day.date)))), [days, run])

  const estimateJourney = useCallback(
    async (date: string, journey: JourneySegment) => {
      setEstimatingJourneyId(journey.id)
      try {
        await run([{ date, journey }])
      } finally {
        setEstimatingJourneyId(null)
      }
    },
    [run]
  )

  const stop = useCallback(() => {
    stopRequested.current = true
    reviewAbort.current?.abort()
  }, [])

  const testConnection = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    if (!client) return { ok: false, message: '서버에 버스 API가 설정되지 않았습니다.' }
    try {
      return { ok: true, message: await client.testConnection() }
    } catch (error) {
      return { ok: false, message: error instanceof TagoError ? error.message : '연결 테스트에 실패했습니다.' }
    }
  }, [client])

  return { hasKey, progress, pendingCount, unreviewedCount, estimatedCount, estimatingJourneyId, estimateAll, reviewExisting, estimateDays, estimateJourney, stop, testConnection }
}
