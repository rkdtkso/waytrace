import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { TimelineStore } from './store.mjs'
import { createApiServer } from './app.mjs'
import { createMaintenance } from './maintenance.mjs'
import { loadConfig } from './config.mjs'

process.umask(0o077)
const config = loadConfig()
mkdirSync(dirname(config.databasePath), { recursive: true, mode: 0o700 })
const store = new TimelineStore(config.databasePath)
chmodSync(config.databasePath, 0o600)
const server = createApiServer({ config, store })
if (config.maintenance !== false) createMaintenance({ store, config, log: message => console.error(`maintenance: ${message}`) }).start()
server.requestTimeout = 60000
server.listen(config.port || 5207, config.host || '127.0.0.1', () => console.log('Waytrace API ready.'))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { store.close(); process.exit(0) }))
