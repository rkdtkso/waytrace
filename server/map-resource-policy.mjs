/** CPU quotas use percentages of one core; host utilization is a fraction. */
export function mapCpuBudget({ cores, hostUsage, mapUsage, previous = 0, archiveFirst = false }) {
  if (![cores, hostUsage, mapUsage, previous].every(Number.isFinite) || cores < 1) throw Error('Invalid CPU sample')
  const other = Math.max(0, hostUsage - mapUsage)
  // Aim slightly below 80% to allow for sampling and the controller itself.
  const available = Math.max(2, Math.min(cores * 80, (cores * .78 - other) * 100))
  const total = Math.floor(Math.min(available, previous + cores * 5))
  const archive = archiveFirst ? total - Math.min(5,total-1) : Math.max(1, Math.floor(Math.min(100, total / 2)))
  return { collector: Math.max(1, total - archive), archive, total, archiveFirst, otherPercent: other / cores * 100 }
}
