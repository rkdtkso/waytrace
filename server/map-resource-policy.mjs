/** Use existing inventory estimates; never walk the cache from the governor. */
export function mapWorkload(progress, now = Date.now()) {
  const archiveFirst = progress?.archiveBacklog?.paused === true
  const backlogBytes = progress?.archiveBacklog?.bytes
  const used = [progress?.cacheBytes?.satellite, progress?.cacheBytes?.models, progress?.cachePool?.stagingBytes]
  const limit = progress?.cachePool?.maxBytes, age = now - Date.parse(progress?.updatedAt)
  const valid = Number.isFinite(age) && age >= -5000 && age <= 30000 &&
    used.every(n => Number.isFinite(n) && n >= 0) && Number.isFinite(limit) && limit > 0 &&
    Number.isFinite(backlogBytes) && backlogBytes >= 0 && Number.isFinite(progress?.cacheInventory?.completedAt)
  const fillRatio = valid ? Math.min(1, used.reduce((a,b)=>a+b,0)/limit) : null
  const base = { archiveFirst, valid, fillRatio, backlogBytes: Number.isFinite(backlogBytes) ? backlogBytes : null }
  // A previously recorded hard pause remains conservative even if status ages.
  if (archiveFirst) return { ...base, mode:'archive-first', collectorShare:.05, collectorPaused:true }
  if (!valid) return { ...base, mode:'balanced', collectorShare:.5, collectorPaused:false }
  const lanes = Object.values(progress.lanes ?? {})
  if (lanes.length && lanes.every(lane=>!['running','checking-cache'].includes(lane.state)) && backlogBytes > 0)
    return { ...base, mode:'upload-first', collectorShare:.05, collectorPaused:true }
  const pressure = Math.max(fillRatio, Math.min(1,backlogBytes/20_000_000_000))
  const urgency = Math.min(1,Math.max(0,(pressure-.2)/.6))
  const collectorShare = .85 - .65*urgency
  return { ...base, pressure, mode:collectorShare>=.7?'download-first':collectorShare<=.35?'upload-first':'balanced', collectorShare, collectorPaused:false }
}

/** CPU quotas use percentages of one core; host utilization is a fraction. */
export function mapCpuBudget({ cores, hostUsage, mapUsage, previous = 0, archiveFirst = false, collectorShare = .5, collectorPaused = false }) {
  if (![cores, hostUsage, mapUsage, previous, collectorShare].every(Number.isFinite) || cores < 1 || collectorShare <= 0 || collectorShare >= 1) throw Error('Invalid CPU sample')
  const other = Math.max(0, hostUsage - mapUsage)
  // Aim slightly below 80% to allow for sampling and the controller itself.
  const available = Math.max(2, Math.min(cores * 80, (cores * .78 - other) * 100))
  const total = Math.floor(Math.min(available, previous + cores * 5))
  const archive = archiveFirst || collectorPaused ? total - Math.min(5,total-1) : Math.max(1,Math.min(total-1,Math.floor(total*(1-collectorShare))))
  return { collector: Math.max(1, total - archive), archive, total, archiveFirst, otherPercent: other / cores * 100 }
}
