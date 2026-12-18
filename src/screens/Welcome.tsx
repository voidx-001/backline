import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import Terminal, { LockIcon } from './Terminal'

function Row({ k, v, ok }: { k: string; v: string; ok?: boolean }) {
  return (
    <div className="flex justify-between text-xs py-1 border-b border-term-faint/60">
      <span className="text-term-dim">{k}</span>
      <span className={ok ? 'glow' : 'text-term-dim'}>{v}</span>
    </div>
  )
}

export default function Welcome({ session }: { session: Session }) {
  const [username, setUsername] = useState<string>(session.user.user_metadata?.username ?? '')

  useEffect(() => {
    supabase.from('profiles').select('username').eq('id', session.user.id).single()
      .then(({ data }) => { if (data?.username) setUsername(data.username) })
  }, [session.user.id])

  return (
    <Terminal title="session_active" footer="end-to-end encrypted · server sees ciphertext only">
      <div>
        <p className="text-[10px] uppercase tracking-widest text-term-dim">identity</p>
        <h1 className="text-2xl font-bold glow">@{username}</h1>
      </div>

      <div>
        <Row k="status" v="ONLINE" ok />
        <Row k="encryption" v="READY" ok />
        <Row k="channels" v="0" />
        <Row k="identifiers stored" v="NONE" ok />
      </div>

      <div className="border border-dashed border-term-faint p-4 text-center space-y-2">
        <LockIcon className="w-6 h-6 mx-auto text-term-dim" />
        <p className="text-xs text-term-dim">No channels yet.<br />Invite codes unlock in Phase 2.</p>
      </div>

      <button onClick={() => supabase.auth.signOut()}
        className="w-full border border-term-dim text-term-dim hover:border-term hover:text-term py-3 text-xs tracking-widest transition">
        [ DISCONNECT ]
      </button>
    </Terminal>
  )
}
