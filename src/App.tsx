import { useEffect, useState } from 'react'
import Boot from './screens/Boot'
import Auth from './screens/Auth'
import Shell from './screens/Shell'
import { useSession } from './lib/useSession'
import { supabaseConfigured } from './lib/supabase'
import { contactError } from './lib/contacts'
import { ensureIdentity } from './lib/messages'

export default function App() {
  const { session, loading } = useSession()
  const [notice, setNotice] = useState('')
  const uid = session?.user.id

  // Make sure this device has a key (and the server has its public half) right after login.
  useEffect(() => {
    if (!uid) return
    ensureIdentity(uid)
      .then((r) => { if (r.reset) setNotice('New device, new keys. Older messages can’t be opened here.') })
      .catch((e) => setNotice(`Your encryption key didn’t set up. ${contactError(e)}`))
  }, [uid])

  if (!supabaseConfigured) return <div className="note"><h1>Backline isn’t connected</h1><p>Supabase isn’t configured. Create .env.local first.</p></div>
  if (loading) return <Boot />
  if (!session) return <Auth />
  return <Shell key={uid} session={session} notice={notice} />
}
