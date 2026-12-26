import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import Boot from './screens/Boot'
import Ask from './screens/Ask'
import Auth from './screens/Auth'
import Night from './screens/Night'
import Shell from './screens/Shell'
import Unlock from './screens/Unlock'
import { useSession } from './lib/useSession'
import { supabaseConfigured } from './lib/supabase'
import { contactError } from './lib/contacts'
import { useAsk } from './lib/ask'
import { closeCrowd, useCrowd } from './lib/crowd'
import { keyState, type KeyState } from './lib/identity'
import { setSplash } from './lib/splash'

type Keys = { uid: string; state: KeyState | null; notice: string }

export default function App() {
  const { session, loading } = useSession()
  const [keys, setKeys] = useState<Keys | null>(null)
  const [openWith, setOpenWith] = useState<string>()
  const crowd = useCrowd()
  const ask = useAsk()
  const uid = session?.user.id

  // Find out whether this device holds the account's key before showing any chats.
  const check = useCallback((again: boolean) => {
    if (!uid) return
    keyState(uid, again)
      .then((state) => setKeys({ uid, state, notice: '' }))
      .catch((e) => setKeys({ uid, state: null, notice: `Your encryption key didn’t load. ${contactError(e)}` }))
  }, [uid])
  useEffect(() => check(false), [check])
  const recheck = useCallback(() => check(true), [check])

  // The splash stays up exactly while Boot would show, and goes the moment another screen has rendered.
  const booting = supabaseConfigured && (loading || (!!session && keys?.uid !== uid))
  useLayoutEffect(() => setSplash(booting), [booting])

  if (!supabaseConfigured) return <div className="note"><h1>Backline isn’t connected</h1><p>Supabase isn’t configured. Create .env.local first.</p></div>
  if (loading) return <Boot />
  if (!session) return ask && !ask.answer ? <Ask key={ask.id} ask={ask} onDone={() => {}} /> : <Auth />
  if (keys?.uid !== uid) return <Boot />
  if (keys?.state?.kind === 'locked') return <Unlock me={session.user.id} hasBackup={keys.state.hasBackup} onDone={recheck} />
  if (ask) return <Ask key={ask.id} ask={ask} uid={session.user.id} onDone={setOpenWith} />
  if (crowd?.open) return <Night key={`${uid}:${crowd.slug}`} uid={session.user.id} slug={crowd.slug} onLeave={(name) => { setOpenWith(name); closeCrowd() }} />
  return <Shell key={uid} session={session} notice={keys?.notice} openWith={openWith} onStaleKey={recheck} />
}
