import { railLines } from './rail-candidates.mjs'

/** A KTX candidate is only trusted as the default for a ride that long, which is a trip on the high-speed line. */
const KTX_MIN_KM = 40
/** The ITX and Mugunghwa trains of the conventional lines take about twice as long as the KTX, so a ride slower than this over the straight distance of its stations is not taken for the KTX when a conventional line is a candidate too. */
const KTX_MIN_KMH = 100
const KTX_NOTE = 'KTX와 SRT가 같은 선로를 달려 가를 근거는 없지만, 장거리 고속철도 구간이라 KTX로 봅니다.'

/**
 * KTX and SRT run the same tracks between most of their stations, so the recording cannot tell which one the owner took. A long
 * ride that Codex left without a line, or doubted, is taken for the KTX when it is one of the candidates, as it is the one that
 * runs from Seoul, Yongsan and the stations in between, and the SRT only from Suseo, Dongtan and Jije.
 * A line that Codex chose with confidence, or that the owner confirmed, is never replaced.
 */
export function defaultToKtx(review, candidates, durationMinutes) {
  const undecided = review.candidateIndex === null || review.confidence === 'low'
  const index = candidates.findIndex(candidate => candidate.legs.length === 1 && candidate.legs[0].lineId === 'KTX' && candidate.minimumDistanceKm >= KTX_MIN_KM)
  if (!undecided || index < 0) return review
  const conventionalOption = candidates.some(candidate => candidate.legs.some(leg => railLines.get(leg.lineId)?.kind === 'conventional'))
  if (conventionalOption && candidates[index].minimumDistanceKm / (durationMinutes / 60) < KTX_MIN_KMH) return review
  return { ...review, candidateIndex: index, confidence: 'medium', reason: `${KTX_NOTE} ${review.reason}`.slice(0, 240), defaultedTo: 'KTX' }
}
