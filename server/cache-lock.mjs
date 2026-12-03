import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:net'

const localLocks=new Map()

// Linux abstract sockets are released by the kernel on process exit, even after
// a crash. Canonical directory + key gives each cache entry its own lock.
export async function withCacheLock(directory, key, action, { timeoutMs = 5000 } = {}) {
  const identity = `${await realpath(directory)}\0${key}`
  // Preserve ordinary single-process disk caching on other server platforms.
  // The optional multi-process Drive archive requires Linux kernel locks.
  if(process.platform!=='linux') {
    const operation=(localLocks.get(identity)??Promise.resolve()).catch(()=>{}).then(action)
    localLocks.set(identity,operation)
    try { return await operation }
    finally { if(localLocks.get(identity)===operation)localLocks.delete(identity) }
  }
  const path = `\0waytrace-cache-${createHash('sha256').update(identity).digest('hex')}`
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const server = createServer()
    const acquired = await new Promise((resolve, reject) => {
      server.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error))
      server.listen({ path }, () => resolve(true))
    })
    if (acquired) {
      try { return await action() }
      finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
    }
    if (Date.now() >= deadline) throw new Error('Cache entry lock timed out')
    await new Promise(resolve => setTimeout(resolve, Math.min(20, deadline - Date.now())))
  }
}
