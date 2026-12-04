import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, realpathSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const MAX_RANGE = 65 * 1024 * 1024
const TIMEOUT = 10 * 60 * 1000
const HTTP_TIMEOUT = 30 * 1000
const MAX_MANIFEST = 4 * 1024 * 1024
const safeName = /^(?:packs\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pack|manifests\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json)$/

function existingPath(p) {
  let current = p
  const tail = []
  while (true) {
    try { return path.join(realpathSync(current), ...tail.reverse()) } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Invalid archive directory')
      const parent = path.dirname(current)
      if (parent === current) throw new Error('Invalid archive directory')
      tail.push(path.basename(current)); current = parent
    }
  }
}

export function validateArchiveOptions(options) {
  if (!options || options.enabled !== true) throw new Error('Archive must be enabled')
  if (typeof options.remote !== 'string' || !/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(options.remote)) throw new Error('Invalid archive remote')
  const rclonePath = options.rclonePath ?? 'rclone'
  if (typeof rclonePath !== 'string' || (rclonePath !== 'rclone' && (!path.isAbsolute(rclonePath) || /[\x00-\x1f\x7f]/.test(rclonePath)))) throw new Error('Invalid rclone path')
  let origin
  try { origin = new URL(options.httpOrigin) } catch { throw new Error('Invalid archive HTTP origin') }
  if (typeof options.httpOrigin !== 'string' || !/^http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost):[0-9]+\/?$/.test(options.httpOrigin) || origin.protocol !== 'http:' || !origin.port || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid archive HTTP origin')
  if (typeof options.directory !== 'string' || !path.isAbsolute(options.directory) || /[\x00-\x1f\x7f]/.test(options.directory)) throw new Error('Invalid archive directory')
  const dir = existingPath(path.resolve(options.directory))
  if (dir === repo || dir.startsWith(repo + path.sep)) throw new Error('Archive directory must be outside repository')
  for (const key of ['packBytes', 'maxStagingBytes', 'minFreeBytes']) {
    if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw new Error(`Invalid ${key}`)
  }
  if (options.packBytes < 1024 * 1024 || options.packBytes > 512 * 1024 * 1024) throw new Error('Invalid packBytes')
  if (options.maxStagingBytes < options.packBytes + MAX_RANGE) throw new Error('Invalid staging capacity')
  if (options.uploadSpool !== undefined && (!options.uploadSpool || !Number.isSafeInteger(options.uploadSpool.maxBytes) || options.uploadSpool.maxBytes < options.maxStagingBytes)) throw new Error('Invalid shared upload spool capacity')
  return { ...options, rclonePath, httpOrigin: origin.origin, directory: dir }
}

function validateName(name) {
  if (typeof name !== 'string' || !safeName.test(name) || name.includes('..')) throw new Error('Invalid archive name')
}

function abortError() { return Object.assign(new Error('Archive operation aborted'), { name: 'AbortError' }) }

export function rcloneServeArgs(options) {
  const config = validateArchiveOptions(options)
  const origin = new URL(config.httpOrigin)
  return ['serve', 'http', config.remote, '--addr', origin.host, '--read-only', '--vfs-cache-mode', 'off', '--buffer-size', '1M', '--dir-cache-time', '5s']
}

export function createArchiveRemote(options, { execFileImpl = execFile, fetchImpl = fetch } = {}) {
  const config = validateArchiveOptions(options)
  let active = 0
  const queue = []
  function release() {
    active--
    while (queue.length) {
      const waiter = queue.shift()
      waiter.signal?.removeEventListener('abort', waiter.abort)
      if (waiter.signal?.aborted) { waiter.reject(abortError()); continue }
      active++; waiter.resolve(); break
    }
  }
  function acquire(signal) {
    if (signal?.aborted) return Promise.reject(abortError())
    if (active < 2) { active++; return Promise.resolve() }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, abort: null }
      waiter.abort = () => { const i = queue.indexOf(waiter); if (i !== -1) queue.splice(i, 1); reject(abortError()) }
      signal?.addEventListener('abort', waiter.abort, { once: true })
      queue.push(waiter)
    })
  }
  function run(args, signal) {
    if (signal?.aborted) return Promise.reject(abortError())
    return new Promise((resolve, reject) => {
      try {
        execFileImpl(config.rclonePath, args, { timeout: TIMEOUT, maxBuffer: 1024 * 1024, signal, windowsHide: true }, (error, stdout) => {
          if (signal?.aborted || error?.name === 'AbortError') return reject(abortError())
          if (error) return reject(new Error('Archive command failed'))
          resolve(stdout)
        })
      } catch { reject(new Error('Archive command failed')) }
    })
  }
  async function upload(localPath, name, { signal } = {}) {
    validateName(name)
    if (typeof localPath !== 'string' || !path.isAbsolute(localPath)) throw new Error('Invalid local archive path')
    if (signal?.aborted) throw abortError()
    let size, md5
    try {
      const info = await stat(localPath)
      if (!info.isFile()) throw new Error('Not a file')
      size = info.size
      const hash = createHash('md5')
      for await (const chunk of createReadStream(localPath, { signal })) hash.update(chunk)
      md5 = hash.digest('hex')
    } catch (error) { if (signal?.aborted || error.name === 'AbortError') throw abortError(); throw new Error('Unable to read local archive') }
    const remote = `${config.remote}/${name}`
    await run(['copyto', localPath, remote, '--immutable', '--checksum', '--retries', '3', '--low-level-retries', '3'], signal)
    const output = await run(['lsjson', remote, '--stat', '--hash'], signal)
    let info
    try { info = JSON.parse(output) } catch { throw new Error('Invalid archive metadata') }
    const remoteMd5 = Object.entries(info?.Hashes ?? {}).find(([name]) => name.toLowerCase() === 'md5')?.[1]
    if (!info || info.IsDir || info.Size !== size || typeof remoteMd5 !== 'string' || remoteMd5.toLowerCase() !== md5) throw new Error('Archive verification failed')
    return { size, md5 }
  }
  async function readRange(name, offset, length, { signal } = {}) {
    validateName(name)
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > MAX_RANGE || !Number.isSafeInteger(offset + length - 1)) throw new Error('Invalid archive range')
    await acquire(signal)
    const timeout = AbortSignal.timeout(HTTP_TIMEOUT)
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    let reader, response
    try {
      const end = offset + length - 1
      response = await fetchImpl(`${config.httpOrigin}/${name}`, { headers: { Range: `bytes=${offset}-${end}`, 'Accept-Encoding': 'identity' }, signal: requestSignal, redirect: 'error' })
      const range = response.headers.get('content-range')
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range ?? '')
      const total = match ? Number(match[3]) : NaN
      const contentLength = response.headers.get('content-length')
      if (response.status !== 206 || !match || match[1] !== String(offset) || match[2] !== String(end) || !Number.isSafeInteger(total) || total <= end || (contentLength !== null && contentLength !== String(length)) || (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') || !response.body) throw new Error('Invalid archive response')
      reader = response.body.getReader()
      const chunks = []; let received = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > length) throw new Error('Invalid archive response')
        chunks.push(value)
      }
      if (received !== length) throw new Error('Invalid archive response')
      return Buffer.concat(chunks, length)
    } catch (error) {
      if (signal?.aborted) throw abortError()
      throw new Error('Archive range read failed')
    } finally {
      if (reader) await reader.cancel().catch(() => {})
      else if (response?.body) await response.body.cancel().catch(() => {})
      release()
    }
  }
  async function downloadManifest(name, { signal } = {}) {
    validateName(name)
    if (!name.startsWith('manifests/')) throw new Error('Invalid manifest name')
    await acquire(signal)
    const timeout = AbortSignal.timeout(HTTP_TIMEOUT)
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    let response, reader
    try {
      response = await fetchImpl(`${config.httpOrigin}/${name}`, { headers: { 'Accept-Encoding': 'identity' }, signal: requestSignal, redirect: 'error' })
      const length = response.headers.get('content-length')
      if (response.status !== 200 || !response.body || (length !== null && (!/^(0|[1-9]\d*)$/.test(length) || Number(length) > MAX_MANIFEST)) || (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity')) throw new Error('Invalid manifest response')
      reader = response.body.getReader()
      const chunks = []; let size = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_MANIFEST) throw new Error('Invalid manifest response')
        chunks.push(value)
      }
      if (length !== null && size !== Number(length)) throw new Error('Invalid manifest response')
      return Buffer.concat(chunks, size)
    } catch {
      if (signal?.aborted) throw abortError()
      throw new Error('Archive manifest download failed')
    } finally {
      if (reader) await reader.cancel().catch(() => {})
      else if (response?.body) await response.body.cancel().catch(() => {})
      release()
    }
  }
  return { ensure: async ({signal}={}) => { await run(['mkdir', `${config.remote}/packs`],signal); await run(['mkdir', `${config.remote}/manifests`],signal) }, upload, readRange, downloadManifest, serveArgs: () => rcloneServeArgs(config) }
}
