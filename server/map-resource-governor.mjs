import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mapCpuBudget } from './map-resource-policy.mjs'

const execute = promisify(execFile), cores = availableParallelism()
const units = ['waytrace-precache.service', 'waytrace-archive.service']
const directory = join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'waytrace')
await mkdir(directory, { recursive: true, mode: 0o700 })
async function sample() {
  const cpu = (await readFile('/proc/stat', 'utf8')).split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number)
  const group = await Promise.all(units.map(async unit => {
    try {
      const { stdout } = await execute('systemctl', ['--user', 'show', unit, '-p', 'ControlGroup', '--value'], { timeout: 5000 })
      const text = await readFile(join('/sys/fs/cgroup', stdout.trim(), 'cpu.stat'), 'utf8')
      return Number(/^usage_usec (\d+)$/m.exec(text)?.[1]) || 0
    } catch { return 0 }
  }))
  return { time: performance.now(), total: cpu.reduce((a,b) => a+b,0), idle: cpu[3]+cpu[4], group }
}
let previous = await sample(), quota = 0, applied = ''
for (;;) {
  await new Promise(resolve => setTimeout(resolve, 5000))
  try {
    const next = await sample(), ticks = next.total - previous.total
    if (ticks <= 0) { previous = next; continue }
    const hostUsage = cores * (1 - (next.idle - previous.idle) / ticks)
    const mapUsage = next.group.reduce((sum,n,i) => sum + Math.max(0,n-previous.group[i]),0) / ((next.time-previous.time)*1000)
    const budget = mapCpuBudget({ cores, hostUsage, mapUsage, previous: quota })
    const key = `${budget.collector}/${budget.archive}`
    if (key !== applied) {
      // Apply reductions first so the combined budget never overshoots on a rebalance.
      await execute('systemctl', ['--user','set-property','--runtime',units[0],`CPUQuota=1%`], { timeout: 5000 })
      await execute('systemctl', ['--user','set-property','--runtime',units[1],`CPUQuota=${budget.archive}%`], { timeout: 5000 })
      await execute('systemctl', ['--user','set-property','--runtime',units[0],`CPUQuota=${budget.collector}%`], { timeout: 5000 })
      applied = key
    }
    quota = budget.total
    const status = { updatedAt:new Date().toISOString(), targetHostPercent:80, hostPercent:hostUsage/cores*100, ...budget }
    await writeFile(join(directory,'resource-budget.next.json'), JSON.stringify(status)+'\n', { mode:0o600 })
    await rename(join(directory,'resource-budget.next.json'),join(directory,'resource-budget.json'))
    previous = next
  } catch { console.error('Map CPU budget sample failed; last applied limits retained') }
}
