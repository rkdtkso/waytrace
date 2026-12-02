import { useState } from 'react'
import { Loader2, LockKeyhole } from 'lucide-react'
import { useAccount } from '../../context/AccountContext'
import { WaytraceMark } from './WaytraceMark'

export function AccountGate({ children }: { children: React.ReactNode }) {
  const { status, error, login, reload } = useAccount()
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (status === 'ready') return children
  return (
    <div className="relative grid min-h-dvh place-items-center p-6">
      <main className="card relative z-10 w-full max-w-[430px] p-8 sm:p-10">
        <div className="mb-8 flex items-center gap-3"><WaytraceMark className="h-9 w-9" /><span className="numeral text-[24px]">Waytrace</span></div>
        {status === 'loading' ? (
          <p role="status" className="flex items-center gap-3 text-[15px]"><Loader2 size={18} className="animate-spin" />기록을 불러오고 있어요.</p>
        ) : status === 'error' ? (
          <div className="space-y-5">
            <p role="alert" className="text-[15px]">{error}</p>
            <button type="button" onClick={() => void reload()} className="press w-full cursor-pointer rounded-2xl py-3 font-semibold" style={{ background: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>다시 연결</button>
          </div>
        ) : (
          <form onSubmit={async event => {
            event.preventDefault()
            if (busy) return
            setBusy(true)
            setLoginError(null)
            try { await login(password); setPassword('') }
            catch (error) { setLoginError(error instanceof Error ? error.message : '로그인하지 못했습니다.') }
            finally { setBusy(false) }
          }}>
            <h1 className="text-[26px] font-semibold tracking-tight">나의 이동 기록</h1>
            <p className="mb-7 mt-2 text-[15px] leading-relaxed" style={{ color: 'var(--wt-text-secondary)' }}>내 서버에 설정한 비밀번호로 로그인하세요.<br />어느 기기에서든 같은 기록을 볼 수 있어요.</p>
            <label className="block text-[14px] font-semibold" htmlFor="waytrace-password">비밀번호</label>
            <input id="waytrace-password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} className="mb-3 mt-2 w-full rounded-2xl border px-4 py-3.5 text-[16px]" style={{ background: 'var(--wt-bg-secondary)', borderColor: 'var(--wt-border-strong)' }} />
            {loginError && <p role="alert" className="mb-4 text-[14px]" style={{ color: 'rgb(var(--danger))' }}>{loginError}</p>}
            <button type="submit" disabled={busy} className="press flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl py-3.5 text-[15px] font-semibold disabled:opacity-50" style={{ background: 'var(--wt-accent)', color: 'var(--wt-on-accent)' }}>
              {busy ? <Loader2 size={17} className="animate-spin" /> : <LockKeyhole size={17} />} {busy ? '확인 중' : '로그인'}
            </button>
          </form>
        )}
      </main>
    </div>
  )
}
