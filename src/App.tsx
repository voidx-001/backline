import { useCallback, useEffect, useState } from 'react'
import Boot from './screens/Boot'
import Auth from './screens/Auth'
import Shell from './screens/Shell'
import { useSession } from './lib/useSession'
import { supabaseConfigured } from './lib/supabase'
import { ensureIdentity } from './lib/messages'

export default function App() {
  const [booted, setBooted] = useState(false)
  const done = useCallback(() => setBooted(true), [])
  const { session, loading } = useSession()
  const [notice, setNotice] = useState('')
  const uid = session?.user.id

  // Make sure this device has a key (and the server has its public half) right after login.
  useEffect(() => {
    if (!uid) return
    ensureIdentity(uid)
      .then((r) => { if (r.reset) setNotice('new device: keys reset. old messages cannot be read here') })
      .catch((e) => setNotice(`key setup failed: ${(e?.message ?? String(e)).toLowerCase()}`))
  }, [uid])

  let screen
  if (!booted) screen = <Boot onDone={done} />
  else if (!supabaseConfigured)
    screen = <div className="p-6 text-sm text-danger">[ ERR ] supabase not configured: create .env.local</div>
  else if (loading) screen = <div className="p-6 text-xs text-term-dim">&gt; verifying session<span className="cursor ml-1" /></div>
  else if (!session) screen = <Auth />
  else screen = <Shell session={session} notice={notice} />

  return <div className="crt h-full">{screen}</div>
}
