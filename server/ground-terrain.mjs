import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { HttpError } from './store-errors.mjs'

/** One local raster worker; no dataset download or unbounded process spawning in requests. */
export function createGroundTerrain(options = {}) {
  let manifest = null
  if (options.enabled === true) {
    try {
      manifest = JSON.parse(readFileSync(join(options.directory, 'manifest.json'), 'utf8'))
      if (!/^fabdem12-korea-v1-[a-f0-9]{16}$/.test(manifest.version) || manifest.license !== 'CC-BY-NC-SA-4.0' || manifest.overview?.file !== 'ground-low.tif' || manifest.overview.maxZoom !== 8 || !Array.isArray(manifest.bounds) || manifest.bounds.length !== 4 || !manifest.bounds.every(Number.isFinite) || manifest.bounds[0] >= manifest.bounds[2] || manifest.bounds[1] >= manifest.bounds[3]) throw new Error('Invalid terrain manifest')
    } catch { throw new Error('National ground terrain is enabled but its prepared dataset is invalid') }
  }
  let childProcess = null, ready = false, active = null, sequence = 0, closed = false, cooldown = 0, timer, lastFailure = null
  const queue = []
  const fail = (reason = 'closed') => {
    lastFailure = reason
    const child = childProcess; childProcess = null; ready = false; clearTimeout(timer)
    cooldown = Date.now() + 30000
    child?.kill('SIGTERM')
    const error = new HttpError(503, '지면 고도 자료를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', `GROUND_${reason.replaceAll('-', '_').toUpperCase()}`)
    active?.reject(error); active = null
    for (const task of queue.splice(0)) task.reject(error)
  }
  const pump = () => {
    if (closed || !ready || active || !queue.length) return
    active = queue.shift()
    timer = setTimeout(() => fail('processing-timeout'), 20000)
    childProcess.stdin.write(JSON.stringify({ id: active.id, ...active.input }) + '\n', error => { if (error) fail('input-error') })
  }
  const start = () => {
    if (childProcess || closed) return
    childProcess = spawn(options.pythonPath || 'python3', [fileURLToPath(new URL('./terrain/worker.py', import.meta.url)), options.directory], {
      stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONNOUSERSITE: '1', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', GDAL_NUM_THREADS: '1' },
    })
    const child = childProcess
    timer = setTimeout(() => fail('startup-timeout'), 20000)
    child.on('error', () => { if (childProcess === child) fail('spawn-error') })
    child.on('exit', () => { if (childProcess === child) fail('worker-exit') })
    child.stdin.on('error', () => { if (childProcess === child) fail('input-error') })
    const lines = createInterface({ input: child.stdout })
    let received = 0
    child.stdout.on('data', bytes => { received += bytes.length; if (received > 8 * 1024 * 1024) fail('output-limit') })
    lines.on('line', line => {
      if (childProcess !== child) return
      received = 0
      try {
        const message = JSON.parse(line)
        if (message.ready === true && !active) { clearTimeout(timer); ready = true; pump(); return }
        if (message.error) { fail('raster-error'); return }
        if (!active || message.id !== active.id || typeof message.image !== 'string') { fail('protocol-error'); return }
        const body = Buffer.from(message.image, 'base64')
        if (body.length > 4 * 1024 * 1024 || !body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) { fail('image-error'); return }
        clearTimeout(timer); active.resolve(body); active = null; pump()
      } catch { fail('protocol-error') }
    })
  }
  const intersects = ({ z, x, y }) => {
    const n = 2 ** z, latitude = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI
    const bounds = [x / n * 360 - 180, latitude(y + 1), (x + 1) / n * 360 - 180, latitude(y)]
    const [w, s, e, north] = manifest.bounds
    return bounds[0] < e && bounds[2] > w && bounds[1] < north && bounds[3] > s
  }
  return {
    version: manifest?.version ?? 'mapterhorn-v1',
    enabled: Boolean(manifest),
    stats: () => ({ ready, queued: queue.length, active: Boolean(active), lastFailure }),
    transform(tile, body) {
      if (!manifest || !intersects(tile)) return Promise.resolve(body)
      if (closed || cooldown > Date.now() || queue.length >= 32) return Promise.reject(new HttpError(503, '지면 고도 자료가 준비 중입니다. 잠시 후 다시 시도해 주세요.'))
      return new Promise((resolve, reject) => {
        queue.push({ id: ++sequence, input: { z: tile.z, x: tile.x, y: tile.y, image: body.toString('base64') }, resolve, reject })
        start(); pump()
      })
    },
    close() { closed = true; fail() },
  }
}
