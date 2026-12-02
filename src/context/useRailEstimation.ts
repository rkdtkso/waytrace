import { useCallback, useEffect, useRef, useState } from 'react'
import type { DayTimeline, JourneySegment } from '../types/waytrace'
import { serverRequest, type JourneyChange } from '../data/serverApi'
import { applyRailReview, pendingRailTargets, type RailReviewEntry } from '../data/railReview'

export function useRailEstimation({
  days,
  available,
  updateJourneys,
  showToast,
}: {
  days: DayTimeline[]
  available: boolean
  updateJourneys: (c: JourneyChange[]) => Promise<void>
  showToast: (s: string) => void
}) {
  const [progress, setProgress] = useState({ isRunning: false, label: '', done: 0, total: 0 })
  const [estimatingJourneyId, setId] = useState<string | null>(null)
  const active = useRef(false),
    abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const run = useCallback(
    async (targets: { date: string; journey: JourneySegment }[]) => {
      if (active.current) return
      if (!available) {
        showToast('서버의 Codex 연결을 확인해 주세요.')
        return
      }
      if (!targets.length) {
        showToast('검토할 철도·지하철 구간이 없습니다.')
        return
      }
      active.current = true
      abort.current = new AbortController()
      const changes: JourneyChange[] = []
      let calls = 0,
        cached = 0,
        selected = 0
      try {
        for (let i = 0; i < targets.length; i += 64) {
          const batch = targets.slice(i, i + 64)
          setProgress({
            isRunning: true,
            label: `철도·지하철 ${batch.length}개 함께 검토`,
            done: i,
            total: targets.length,
          })
          const result = await serverRequest<{ reviews: RailReviewEntry[]; modelCalls: number; cachedCount: number }>(
            '/api/rail-routes/review',
            {
              method: 'POST',
              signal: AbortSignal.any([abort.current.signal, AbortSignal.timeout(300000)]),
              body: JSON.stringify({
                tasks: batch.map(t => ({ date: t.date, journeyId: t.journey.id, before: t.journey })),
              }),
            },
          )
          if (result.reviews.length !== batch.length) throw new Error('일부 구간의 검토가 누락됐습니다.')
          for (const t of batch) {
            const entry = result.reviews.find(e => e.date === t.date && e.journeyId === t.journey.id)
            if (!entry) throw new Error('이동 구간의 검토가 누락됐습니다.')
            const next = applyRailReview(t.journey, entry)
            if (next.transit) selected++
            if (JSON.stringify(next) !== JSON.stringify(t.journey))
              changes.push({ date: t.date, segmentId: t.journey.id, before: t.journey, journey: next })
          }
          calls += result.modelCalls
          cached += result.cachedCount
        }
        if (abort.current.signal.aborted) return
        await updateJourneys(changes)
        showToast(
          `${targets.length}개 중 ${selected}개 노선 추정 · Codex ${calls}회 · 재사용 ${cached}개. 열차번호는 별도 운행자료가 필요합니다.`,
        )
      } catch (e) {
        showToast(
          abort.current?.signal.aborted
            ? '검토를 중지했습니다. 기존 기록은 유지됩니다.'
            : e instanceof Error
              ? e.message
              : '노선 검토에 실패했습니다.',
        )
      } finally {
        active.current = false
        abort.current = null
        setProgress({ isRunning: false, label: '', done: 0, total: 0 })
        setId(null)
      }
    },
    [available, updateJourneys, showToast],
  )
  return {
    progress,
    pendingCount: pendingRailTargets(days).length,
    estimatingJourneyId,
    estimateAll: () => run(pendingRailTargets(days)),
    estimateDays: (dates: string[]) => run(pendingRailTargets(days.filter(d => dates.includes(d.date)))),
    estimateJourney: async (date: string, journey: JourneySegment) => {
      if (journey.userCorrected) return
      setId(journey.id)
      try {
        await run([{ date, journey }])
      } finally {
        setId(null)
      }
    },
    stop: () => abort.current?.abort(),
  }
}
