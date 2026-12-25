import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { Plus, X } from 'lucide-react'
import ChatInfo from '../components/ChatInfo'
import ChatView, { type LoadState } from '../components/ChatView'
import type { ChatMsg } from '../components/Thread'
import InviteAsk from '../components/InviteAsk'
import InviteCard from '../components/InviteCard'
import NewChat from '../components/NewChat'
import RecoveryCode from '../components/RecoveryCode'
import ReportForm from '../components/ReportForm'
import Settings from '../components/Settings'
import Block from '../components/Block'
import { supabase } from '../lib/supabase'
import { blockUser, connectUser, contactError, myConversations, type Conversation } from '../lib/contacts'
import {
  conversationTimer, decryptRow, latestMessage, loadRows, sendEncrypted, setTimer, unreadCount,
  type Msg, type Row,
} from '../lib/messages'
import { defaultRoom, isRoom, paintStatusBar, pickedRooms, setRoom, type Room } from '../lib/rooms'
import { chatRing, keyState, recoveryState, type RecoveryState, type Ring } from '../lib/identity'
import { clearInvite, useInvite } from '../lib/invite'
import { openCrowd, startsWhen, useCrowd, useCrowdNight } from '../lib/crowd'
import { evidence, reportChat } from '../lib/report'
import { refreshPush } from '../lib/push'
import { checkPeer, markReadNow, setVerified, type PeerState } from '../lib/local'

type Toast = { id: number; text: string; open?: Conversation; sticky?: boolean }
type Peer = { key: string | null; state: PeerState | null }

const NO_PEER: Peer = { key: null, state: null }
const isLive = (m: Msg, now: number) => !m.expires_at || new Date(m.expires_at).getTime() > now

/** Before there are any chats: your own room, with the one thing to do in it. */
function MyRoom({ username, accepting, onAccepting }: { username: string; accepting: boolean; onAccepting: (on: boolean) => void }) {
  return (
    <section className="my-room room" data-room={defaultRoom(username)}>
      <h2>It’s quiet in here, {username}</h2>
      <p>Send a friend your link, or let them scan this. Your chat opens on both sides.</p>
      <InviteCard username={username} accepting={accepting} onAccepting={onAccepting} />
    </section>
  )
}

function when(iso: string) {
  const d = new Date(iso)
  const days = (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000
  if (days < 1) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** The way back to a crowd's night. Lights up in the crowd's colour while it's on. */
function NightRow() {
  const slug = useCrowd()?.slug
  const { data } = useCrowdNight(slug)
  const crowd = data?.crowd
  if (!crowd?.night) return null
  const on = new Date(crowd.night.starts_at).getTime() <= new Date(crowd.now).getTime()
  return (
    <button type="button" className={`row night-row${on ? ' row-unread room' : ''}`} data-room={on ? crowd.room : undefined} onClick={openCrowd}>
      <Block name={crowd.name} room={crowd.room} />
      <span className="row-name">{crowd.name}</span>
      <span className="row-text">{on ? 'On now. Meet someone' : startsWhen(crowd.night.starts_at)}</span>
    </button>
  )
}

export default function Shell({ session, notice, openWith, onStaleKey }: { session: Session; notice?: string; /** a chat to open straight away */ openWith?: string; onStaleKey: () => void }) {
  const me = session.user.id
  const [username, setUsername] = useState<string>(session.user.user_metadata?.username ?? '')
  const [accepting, setAcceptingState] = useState(true)
  const [convs, setConvs] = useState<Conversation[] | null>(null)
  const [listError, setListError] = useState('')
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [previews, setPreviews] = useState<Record<string, Msg | null>>({})
  const [rooms, setRooms] = useState<Record<string, Room>>({})
  const [chat, setChat] = useState<Conversation | null>(null)
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [peer, setPeer] = useState<Peer>(NO_PEER)
  const [vanish, setVanish] = useState<number | null>(null)
  const [typing, setTyping] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [panel, setPanel] = useState<'new' | 'you' | 'info' | 'code' | 'report' | null>(null)
  const [recovery, setRecovery] = useState<RecoveryState | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const invite = useInvite()

  const convsRef = useRef<Conversation[]>([])
  const unreadRef = useRef<Record<string, number>>({})
  const previewed = useRef(new Set<string>())
  const known = useRef<Set<string> | null>(null)
  const started = useRef(false)
  const seq = useRef(0)
  const ring = useRef<Ring | null>(null)
  const chatRef = useRef<Conversation | null>(null)
  const opening = useRef(0)
  const ready = useRef(false)
  const queued = useRef<Row[]>([])
  const drafts = useRef<Record<string, string>>({})
  const channel = useRef<RealtimeChannel | null>(null)
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastTypingSent = useRef(0)

  const say = useCallback((text: string, extra: Partial<Toast> = {}) => {
    setToast({ id: ++seq.current, text, ...extra })
  }, [])

  useEffect(() => {
    if (!toast || toast.sticky) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  // The key check finishes after the screen opens, so show its result when it arrives.
  useEffect(() => { if (notice) say(notice, { sticky: true }) }, [notice, say])

  const loadRecovery = useCallback(() => { recoveryState(me).then(setRecovery).catch(() => {}) }, [me])

  /** Fetch a chat's keys again. Shows the warning if the friend's key is not the one we had. */
  const refreshRing = useCallback(async (c: Conversation) => {
    const next = await chatRing(me, c.partner_username)
    if (chatRef.current?.conversation_id === c.conversation_id) {
      ring.current = next
      const state = next.theirs ? checkPeer(me, c.partner_username, next.theirs) : null
      setPeer((p) => ({ key: next.theirs, state: state === 'unverified' && p.state === 'changed' ? 'changed' : state }))
    }
    return next
  }, [me])

  const loadPreview = useCallback(async (c: Conversation) => {
    try {
      const m = await latestMessage(c.conversation_id, c.partner_username, me)
      previewed.current.add(c.conversation_id)
      setPreviews((p) => ({ ...p, [c.conversation_id]: m }))
    } catch { /* the list still works without a preview, and the next poll tries again */ }
  }, [me])

  const refresh = useCallback(async () => {
    try {
      const list = await myConversations()
      const open = chatRef.current?.conversation_id
      const counts = await Promise.all(list.map((c) => (c.conversation_id === open ? 0 : unreadCount(me, c.conversation_id))))
      const before = unreadRef.current
      convsRef.current = list
      unreadRef.current = Object.fromEntries(list.map((c, i) => [c.conversation_id, counts[i]]))
      setConvs(list)
      setUnread(unreadRef.current)
      setListError('')
      void pickedRooms().then((r) => { if (r) setRooms(r) })
      const prev = known.current
      known.current = new Set(list.map((c) => c.conversation_id))
      const added = prev && list.find((c) => !prev.has(c.conversation_id))
      if (added && added.conversation_id !== open) say(`@${added.partner_username} added you`, { open: added })
      list.forEach((c, i) => {
        if (!previewed.current.has(c.conversation_id) || counts[i] !== (before[c.conversation_id] ?? 0)) void loadPreview(c)
      })
      return list
    } catch (e) {
      setListError(contactError(e))
      return null
    }
  }, [me, say, loadPreview])

  useEffect(() => {
    if (started.current) return // StrictMode runs effects twice in dev
    started.current = true
    supabase.from('profiles').select('username, accepting_requests').eq('id', me).single()
      .then(({ data: p }) => {
        if (p?.username) setUsername(p.username)
        if (p) setAcceptingState(p.accepting_requests)
      })
    void refresh()
    loadRecovery()
    void refreshPush()
  }, [me, refresh, loadRecovery])

  useEffect(() => {
    const poll = setInterval(refresh, 15000)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(poll); clearInterval(tick)
      if (channel.current) supabase.removeChannel(channel.current)
    }
  }, [refresh])

  // Tab title shows the total unread.
  useEffect(() => {
    const total = Object.values(unread).reduce((a, b) => a + b, 0)
    document.title = total ? `(${total}) Backline` : 'Backline'
  }, [unread])

  const roomOf = (c: Conversation) => rooms[c.conversation_id] ?? defaultRoom(c.conversation_id)
  const openRoom = chat && roomOf(chat)

  // The phone's status bar takes the colour of the room you're in.
  useEffect(() => {
    const paint = () => paintStatusBar(document.querySelector('.chat') ?? document.body)
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    paint()
    scheme.addEventListener('change', paint)
    return () => scheme.removeEventListener('change', paint)
  }, [openRoom])

  const addMsg = useCallback((conv: string, m: Msg) => {
    setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]))
    setPreviews((p) => ({ ...p, [conv]: m }))
  }, [])

  // One live listener for every chat: show open chats, count the rest.
  useEffect(() => {
    const ch = supabase.channel('inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async (p) => {
        const row = p.new as Row & { conversation_id: string }
        if (row.sender === me) return
        const open = chatRef.current
        if (open && open.conversation_id === row.conversation_id) {
          if (!ready.current) { queued.current.push(row); return }
          let m = await decryptRow(row, me, open.partner_username, ring.current!)
          if (!m.ok) {
            // Someone's key changed while this chat was open.
            const fresh = await refreshRing(open).catch(() => null)
            if (fresh) m = await decryptRow(row, me, open.partner_username, fresh)
            if (!m.ok && (await keyState(me, true).catch(() => null))?.kind === 'locked') { onStaleKey(); return }
          }
          if (chatRef.current?.conversation_id !== row.conversation_id) return
          addMsg(row.conversation_id, m)
          markReadNow(me, open.conversation_id)
          setTyping(false)
          return
        }
        const c = convsRef.current.find((x) => x.conversation_id === row.conversation_id)
        if (!c) { void refresh(); return }
        unreadRef.current = { ...unreadRef.current, [c.conversation_id]: (unreadRef.current[c.conversation_id] ?? 0) + 1 }
        setUnread(unreadRef.current)
        void loadPreview(c)
        if (open) say(`New message from @${c.partner_username}`, { open: c })
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me, addMsg, say, refresh, loadPreview, refreshRing, onStaleKey])

  // ---------- chat ----------

  const leave = useCallback(() => {
    if (channel.current) supabase.removeChannel(channel.current)
    channel.current = null
    if (chatRef.current && ready.current) markReadNow(me, chatRef.current.conversation_id)
    opening.current++
    chatRef.current = null
    ring.current = null
    ready.current = false
    clearTimeout(typingTimer.current)
    setTyping(false)
    setPanel(null)
    setChat(null)
  }, [me])

  // The phone's back button leaves the chat instead of the app.
  useEffect(() => {
    const onPop = () => { if (chatRef.current) { leave(); void refresh() } }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [leave, refresh])

  const goBack = () => (history.state?.chat ? history.back() : leave())

  async function openChat(c: Conversation) {
    leave()
    const token = ++opening.current
    const stale = () => token !== opening.current
    chatRef.current = c
    queued.current = []
    setChat(c)
    setMsgs([])
    setPeer(NO_PEER)
    setVanish(null)
    setLoadState('loading')
    setToast((t) => (t?.sticky ? t : null))
    if (!history.state?.chat) history.pushState({ chat: true }, '')
    try {
      const keys = await chatRing(me, c.partner_username)
      const { theirs } = keys
      const [timer, rows] = await Promise.all([conversationTimer(c.conversation_id), loadRows(c.conversation_id)])
      const decoded = await Promise.all(rows.map((r) => decryptRow(r, me, c.partner_username, keys)))
      // Anything that arrived live while the history was loading.
      while (queued.current.length && !stale()) {
        const m = await decryptRow(queued.current.shift()!, me, c.partner_username, keys)
        if (!decoded.some((x) => x.id === m.id)) decoded.push(m)
      }
      if (stale()) return
      ring.current = keys
      ready.current = true
      setPeer({ key: theirs, state: theirs ? checkPeer(me, c.partner_username, theirs) : null })
      setVanish(timer)
      setMsgs(decoded)
      setPreviews((p) => ({ ...p, [c.conversation_id]: decoded.at(-1) ?? null }))
      setLoadState('ready')
      markReadNow(me, c.conversation_id)
      unreadRef.current = { ...unreadRef.current, [c.conversation_id]: 0 }
      setUnread(unreadRef.current)

      // "is typing" goes over a live broadcast. Nothing is stored.
      channel.current = supabase.channel(`typing:${c.conversation_id}`)
        .on('broadcast', { event: 'typing' }, () => {
          setTyping(true)
          clearTimeout(typingTimer.current)
          typingTimer.current = setTimeout(() => setTyping(false), 4000)
        })
        .on('broadcast', { event: 'room' }, ({ payload }) => {
          if (isRoom(payload?.room)) setRooms((r) => ({ ...r, [c.conversation_id]: payload.room }))
        })
        .subscribe()
    } catch {
      if (!stale()) setLoadState('error')
    }
  }

  async function deliver(c: Conversation, had: Ring, m: ChatMsg, timer: number | null) {
    const conv = c.conversation_id
    const mark = (patch: Partial<ChatMsg>) => setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, ...patch } : x)))
    try {
      // Never lock a message to a key the person hasn't been told about: stop, show the warning, let them retry.
      const now = await refreshRing(c)
      if (now.theirs !== had.theirs || !now.current) throw new Error(`${c.partner_username}’s key changed. Open the chat to check.`)
      const id = await sendEncrypted(conv, now.current, m.text)
      const sent = {
        id, created_at: new Date().toISOString(),
        expires_at: timer ? new Date(Date.now() + timer * 1000).toISOString() : null,
      }
      mark({ ...sent, status: undefined })
      setPreviews((p) => ({ ...p, [conv]: { ...m, ...sent } }))
    } catch (e) {
      mark({ status: 'failed' })
      // The open chat shows this on the message itself.
      if (chatRef.current?.conversation_id !== conv) say(`Message not sent. ${contactError(e)}`)
    }
  }

  function send(text: string) {
    const c = chatRef.current
    if (!c || !ring.current?.current) return
    const m: ChatMsg = {
      id: `local-${++seq.current}`, mine: true, text, ok: true, status: 'sending',
      created_at: new Date().toISOString(), expires_at: null,
    }
    setMsgs((l) => [...l, m])
    void deliver(c, ring.current, m, vanish)
  }

  function retry(m: ChatMsg) {
    const c = chatRef.current
    if (!c || !ring.current?.current) return
    setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, status: 'sending' } : x)))
    void deliver(c, ring.current, m, vanish)
  }

  function onDraft(text: string) {
    if (!chat) return
    drafts.current[chat.conversation_id] = text
    if (channel.current && text && Date.now() - lastTypingSent.current > 2000) {
      lastTypingSent.current = Date.now()
      channel.current.send({ type: 'broadcast', event: 'typing', payload: {} })
    }
  }

  async function repaint(c: Conversation, room: Room) {
    const before = roomOf(c)
    setRooms((r) => ({ ...r, [c.conversation_id]: room }))
    try {
      await setRoom(c.conversation_id, room)
      channel.current?.send({ type: 'broadcast', event: 'room', payload: { room } })
    } catch (e) {
      setRooms((r) => ({ ...r, [c.conversation_id]: before }))
      throw e
    }
  }

  const wanted = useRef(openWith)
  const openWanted = useEffectEvent(() => {
    const c = wanted.current && convs?.find((x) => x.partner_username === wanted.current)
    if (!c) return
    wanted.current = undefined
    void openChat(c)
  })
  useEffect(() => { if (convs) openWanted() }, [convs])

  async function connect(name: string) {
    const r = await connectUser(name)
    known.current?.add(r.conversation_id) // you added them, so no "added you" message
    const list = await refresh()
    setPanel(null)
    const c = list?.find((x) => x.conversation_id === r.conversation_id)
    if (c) await openChat(c)
  }

  async function block() {
    const c = chatRef.current!
    await blockUser(c.partner_username)
    goBack()
    say(`Blocked @${c.partner_username}`)
    await refresh()
  }

  const newest = (c: Conversation) => previews[c.conversation_id]?.created_at ?? c.created_at
  const sorted = convs && [...convs].sort((a, b) => newest(b).localeCompare(newest(a)))

  function previewText(c: Conversation) {
    const m = previews[c.conversation_id]
    if (m === undefined) return ''
    if (!m) return 'No messages yet'
    if (!isLive(m, now)) return 'Message disappeared'
    return m.mine ? `You: ${m.text}` : m.text
  }

  return (
    <div className="app" data-chat={chat ? 'open' : undefined}>
      <aside className="sidebar">
        <header className="side-head">
          <h1 className="wordmark">Backline</h1>
          <button type="button" className="me" aria-label="Your account and settings" onClick={() => setPanel('you')}>
            <Block name={username} room={defaultRoom(username)} className="block-sm" />
          </button>
        </header>
        <nav className="chat-list" aria-label="Chats">
          {listError && (
            <div className="notice" role="alert">
              <p>Can’t reach Backline right now. {listError}</p>
              <button type="button" className="btn btn-small" onClick={() => void refresh()}>Try again</button>
            </div>
          )}
          {(recovery === 'unsaved' || recovery === 'none') && (
            <div className="notice">
              <p>{recovery === 'unsaved' ? 'Save your recovery code. It opens your chats on a new phone.' : 'Lose this device and you lose your chats. A recovery code fixes that.'}</p>
              <button type="button" className="btn btn-small" onClick={() => setPanel('code')}>{recovery === 'unsaved' ? 'Save it' : 'Make one'}</button>
            </div>
          )}
          <NightRow />
          {!sorted && !listError && <div className="skeleton skeleton-list" aria-label="Loading chats"><i /><i /><i /></div>}
          {sorted?.length === 0 && (
            <MyRoom username={username} accepting={accepting} onAccepting={setAcceptingState} />
          )}
          {!!sorted?.length && (
            <ul>
              {sorted.map((c) => {
                const n = unread[c.conversation_id] ?? 0
                const m = previews[c.conversation_id]
                return (
                  <li key={c.conversation_id}>
                    <button type="button" className={`row${n ? ' row-unread room' : ''}`} data-room={n ? roomOf(c) : undefined} aria-current={chat?.conversation_id === c.conversation_id || undefined}
                      onClick={(e) => {
                        if (chatRef.current?.conversation_id === c.conversation_id) return
                        const box = e.currentTarget.getBoundingClientRect()
                        document.documentElement.style.setProperty('--from-y', `${Math.round(box.top + box.height / 2)}px`)
                        void openChat(c)
                      }}>
                      <Block name={c.partner_username} room={roomOf(c)} />
                      <span className="row-name">{c.partner_username}</span>
                      {m && <time className="row-time" dateTime={m.created_at}>{when(m.created_at)}</time>}
                      <span className="row-text">{previewText(c)}</span>
                      {n > 0 && <span className="count" aria-label={`${n} unread`}>{n > 99 ? '99+' : n}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </nav>
        <div className="side-foot">
          <button type="button" className="btn btn-primary" onClick={() => setPanel('new')}><Plus aria-hidden="true" />Add a friend</button>
        </div>
      </aside>

      <main className="main">
        {chat ? (
          <ChatView key={chat.conversation_id} partner={chat.partner_username} room={roomOf(chat)}
            msgs={msgs.filter((m) => isLive(m, now))} state={loadState} typing={typing} peer={peer.state} hasKey={!!peer.key}
            timer={vanish} now={now} getDraft={() => drafts.current[chat.conversation_id] ?? ''}
            onDraft={onDraft} onSend={send} onRetry={retry} onReload={() => void openChat(chat)} onBack={goBack} onInfo={() => setPanel('info')} />
        ) : sorted?.length === 0 ? <MyRoom username={username} accepting={accepting} onAccepting={setAcceptingState} /> : <div className="note"><p>{sorted ? 'Pick a chat to open its room' : ''}</p></div>}
      </main>

      <div className="toasts" role="status">
        {toast && (
          <div className="toast" key={toast.id}>
            <p>{toast.text}</p>
            {toast.open && <button type="button" className="btn btn-small" onClick={() => void openChat(toast.open!)}>Open</button>}
            <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setToast(null)}><X aria-hidden="true" /></button>
          </div>
        )}
      </div>

      {panel === 'new' && <NewChat username={username} accepting={accepting} onAccepting={setAcceptingState} onConnect={connect} onClose={() => setPanel(null)} />}
      {panel === 'you' && (
        <Settings me={me} username={username} accepting={accepting} convs={convs ?? []} recovery={recovery} onRecovery={() => setPanel('code')} onAccepting={setAcceptingState} onClose={() => setPanel(null)} />
      )}
      {invite && convs && username && (
        <InviteAsk key={invite.name} name={invite.name} agreed={invite.agreed} own={invite.name === username} onConnect={connect} onDone={clearInvite} />
      )}
      {panel === 'code' && (
        <RecoveryCode me={me} onClose={() => setPanel(null)}
          onChanged={(rekeyed) => { loadRecovery(); if (rekeyed && chatRef.current) void refreshRing(chatRef.current) }} />
      )}
      {panel === 'info' && chat && (
        <ChatInfo me={me} partner={chat.partner_username} room={roomOf(chat)} theirKey={peer.key} peer={peer.state} timer={vanish}
          onRoom={(r) => repaint(chat, r)}
          onTimer={async (secs) => { await setTimer(chat.conversation_id, secs); setVanish(secs) }}
          onVerified={(ok) => {
            if (!peer.key) return
            setVerified(me, chat.partner_username, peer.key, ok)
            setPeer({ ...peer, state: ok ? 'verified' : 'unverified' })
          }}
          onBlock={block} onReport={() => setPanel('report')} onClose={() => setPanel((p) => (p === 'info' ? null : p))} />
      )}
      {panel === 'report' && chat && (
        <ReportForm name={chat.partner_username} items={evidence(msgs.filter((m) => !m.status && isLive(m, now)))} onClose={() => setPanel(null)}
          onSend={async (why, words, items) => {
            await reportChat(chat.conversation_id, why, words, items)
            goBack()
            say(`Reported and blocked @${chat.partner_username}`)
            await refresh()
          }} />
      )}
    </div>
  )
}
