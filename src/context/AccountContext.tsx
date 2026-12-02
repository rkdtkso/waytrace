import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { ServerError, serverRequest, type ServerSession } from '../data/serverApi'

interface AccountValue {
  status: 'loading' | 'signedOut' | 'ready' | 'error'
  session: ServerSession | null
  error: string | null
  login: (password: string) => Promise<void>
  logout: () => Promise<void>
  reload: () => Promise<void>
  expireSession: () => void
}
const AccountContext = createContext<AccountValue | null>(null)

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AccountValue['status']>('loading')
  const [session, setSession] = useState<ServerSession | null>(null)
  const [error, setError] = useState<string | null>(null)
  const expireSession = useCallback(() => { setSession(null); setStatus('signedOut') }, [])
  const reload = useCallback(async () => {
    try {
      const next = await serverRequest<ServerSession>('/api/session')
      setSession(next)
      setStatus('ready')
      setError(null)
    } catch (error) {
      if (error instanceof ServerError && error.status === 401) expireSession()
      else { setError(error instanceof Error ? error.message : '서버에 연결하지 못했습니다.'); setStatus('error') }
    }
  }, [expireSession])
  useEffect(() => { void reload() }, [reload])
  const login = useCallback(async (password: string) => {
    const next = await serverRequest<ServerSession>('/api/session', { method: 'POST', body: JSON.stringify({ password }) })
    setSession(next)
    setError(null)
    setStatus('ready')
  }, [])
  const logout = useCallback(async () => {
    await serverRequest('/api/session', { method: 'DELETE' })
    expireSession()
  }, [expireSession])
  return <AccountContext.Provider value={{ status, session, error, login, logout, reload, expireSession }}>{children}</AccountContext.Provider>
}
export function useAccount() {
  const value = useContext(AccountContext)
  if (!value) throw new Error('AccountProvider is missing')
  return value
}
