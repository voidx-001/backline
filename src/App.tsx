import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import Boot from './screens/Boot'
import Auth from './screens/Auth'
import Shell from './screens/Shell'
import Unlock from './screens/Unlock'
import { useSession } from './lib/useSession'
import { supabaseConfigured } from './lib/supabase'
import { contactError } from './lib/contacts'
import { useAsk } from './lib/ask'
import { closeCrowd, useCrowd } from './lib/crowd'
import { keyState, type KeyState } from './lib/identity'
import { setSplash } from './lib/splash'

// Only people who open a question or crowd-night link need these, so they load when used.
// The app opens from the saved copy, so after a deploy that copy can ask for a file that's gone. Reload once:
// by then the service worker has saved the new version.
const later = <T,>(load: () => Promise<T>) => () => load().catch((e) => {
  if (sessionStorage.getItem('backline:reloaded')) throw e
  sessionStorage.setItem('backline:reloaded', '1')
  location.reload()
  return new Promise<T>(() => {})
})
const Ask = lazy(later(() => import('./screens/Ask')))
const Night = lazy(later(() => import('./screens/Night')))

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
  if (!session) return ask && !ask.answer ? <Suspense fallback={<Boot />}><Ask key={ask.id} ask={ask} onDone={() => {}} /></Suspense> : <Auth />
  if (keys?.uid !== uid) return <Boot />
  if (keys?.state?.kind === 'locked') return <Unlock me={session.user.id} hasBackup={keys.state.hasBackup} onDone={recheck} />
  if (ask) return <Suspense fallback={<Boot />}><Ask key={ask.id} ask={ask} uid={session.user.id} onDone={setOpenWith} /></Suspense>
  if (crowd?.open) return <Suspense fallback={<Boot />}><Night key={`${uid}:${crowd.slug}`} uid={session.user.id} slug={crowd.slug} onLeave={(name) => { setOpenWith(name); closeCrowd() }} /></Suspense>
  return <Shell key={uid} session={session} notice={keys?.notice} openWith={openWith} onStaleKey={recheck} />
}
