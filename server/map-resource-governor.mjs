import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { availableParallelism, homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mapCpuBudget, mapWorkload } from './map-resource-policy.mjs'

const execute = promisify(execFile), cores = availableParallelism()
const units = ['waytrace-precache.service', 'waytrace-archive.service']
const directory = join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'waytrace')
await mkdir(directory, { recursive: true, mode: 0o700 })
let precacheDirectory = join(homedir(),'.local/share/waytrace/korea-precache')
try {
  const config = JSON.parse(await readFile(process.env.WAYTRACE_CONFIG || join(homedir(),'.config/waytrace/server.json'),'utf8'))
  precacheDirectory = config.koreaPrecache?.directory ?? join(dirname(config.databasePath),'korea-precache')
} catch { /* The ordinary default directory remains usable. */ }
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
let previous = await sample(), quota = 0, applied = '', apiLimited = null
for (;;) {
  await new Promise(resolve => setTimeout(resolve, 5000))
  try {
    const next = await sample(), ticks = next.total - previous.total
    if (ticks <= 0) { previous = next; continue }
    const hostUsage = cores * (1 - (next.idle - previous.idle) / ticks)
    const mapUsage = next.group.reduce((sum,n,i) => sum + Math.max(0,n-previous.group[i]),0) / ((next.time-previous.time)*1000)
    let progress = null
    try { progress = JSON.parse(await readFile(join(precacheDirectory,'status.json'),'utf8')) } catch {}
    const workload = mapWorkload(progress), archiveFirst = workload.archiveFirst
    // API cache maintenance is outside the two worker cgroups. Bound it while
    // uploads have priority so it cannot consume the workers' entire CPU margin.
    if (apiLimited !== archiveFirst) {
      await execute('systemctl',['--user','set-property','--runtime','waytrace-api.service',`CPUQuota=${archiveFirst?'20%':''}`],{timeout:5000})
      apiLimited = archiveFirst
    }
    const budget = mapCpuBudget({ cores, hostUsage, mapUsage, previous: quota, archiveFirst, collectorShare:workload.collectorShare, collectorPaused:workload.collectorPaused })
    const key = `${budget.collector}/${budget.archive}`
    if (key !== applied) {
      // Apply reductions first so the combined budget never overshoots on a rebalance.
      await execute('systemctl', ['--user','set-property','--runtime',units[0],`CPUQuota=1%`], { timeout: 5000 })
      await execute('systemctl', ['--user','set-property','--runtime',units[1],`CPUQuota=${budget.archive}%`], { timeout: 5000 })
      await execute('systemctl', ['--user','set-property','--runtime',units[0],`CPUQuota=${budget.collector}%`], { timeout: 5000 })
      applied = key
    }
    quota = budget.total
    const status = { updatedAt:new Date().toISOString(), targetHostPercent:80, hostPercent:hostUsage/cores*100, workload, ...budget }
    await writeFile(join(directory,'resource-budget.next.json'), JSON.stringify(status)+'\n', { mode:0o600 })
    await rename(join(directory,'resource-budget.next.json'),join(directory,'resource-budget.json'))
    previous = next
  } catch { console.error('Map CPU budget sample failed; last applied limits retained') }
}
