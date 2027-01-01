import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { MessageCircleQuestionMark, Plus, Search, X } from 'lucide-react'
import AskFriend from '../components/AskFriend'
import ChatInfo from '../components/ChatInfo'
import ChatView, { type LoadState } from '../components/ChatView'
import type { ChatMsg } from '../components/Thread'
import InviteAsk from '../components/InviteAsk'
import InviteCard from '../components/InviteCard'
import NewChat from '../components/NewChat'
import Question from '../components/Question'
import RecoveryCode from '../components/RecoveryCode'
import ReportForm from '../components/ReportForm'
import Settings from '../components/Settings'
import Block from '../components/Block'
import { supabase } from '../lib/supabase'
import { blockUser, connectUser, contactError, isLimit, type Conversation } from '../lib/contacts'
import {
  conversationTimer, decryptRow, decryptRows, isCopy, latestMessage, latestMessages, loadRows, sendEncrypted, setTimer,
  type Msg, type Row,
} from '../lib/messages'
import { loadInbox, type InboxChat } from '../lib/inbox'
import { defaultRoom, isRoom, paintStatusBar, setRoom, type Room } from '../lib/rooms'
import { chatRing, keyState, recentRing, recoveryState, type RecoveryState, type Ring } from '../lib/identity'
import { loadTurns, type Turn } from '../lib/questions'
import { loadReactions, sendReaction, type Reactions } from '../lib/reactions'
import { clearInvite, useInvite } from '../lib/invite'
import { openCrowd, startsWhen, useCrowd, useCrowdNight } from '../lib/crowd'
import { evidence, reportChat } from '../lib/report'
import { refreshPush } from '../lib/push'
import { checkPeer, markRead, NOTHING_READ, setVerified, type PeerState } from '../lib/local'

type Toast = { id: number; text: string; open?: Conversation; sticky?: boolean }
type Filter = 'all' | 'unread' | 'questions'
type Peer = { key: string | null; state: PeerState | null }

const NO_PEER: Peer = { key: null, state: null }
const time = (m: { created_at: string }) => new Date(m.created_at).getTime()
const onScreen = () => document.visibilityState === 'visible'
const isLive = (m: Msg, now: number) => !m.expires_at || new Date(m.expires_at).getTime() > now

/** Before there are any chats: your own room, with the one thing to do in it. */
function MyRoom({ username, accepting, onAccepting, onAdd, onAsk }: { /** missing when questions aren't switched on */ onAsk?: () => void; username: string; accepting: boolean; onAccepting: (on: boolean) => void; onAdd: () => void }) {
  return (
    <section className="my-room room" data-room={defaultRoom(username)}>
      <h2>It’s quiet in here, {username}</h2>
      {onAsk && (
        <>
          <p>Answer a question about a friend and send it to them. They have to answer too before either of you sees anything.</p>
          <button type="button" className="btn" onClick={onAsk}><MessageCircleQuestionMark aria-hidden="true" />Ask a friend</button>
        </>
      )}
      <p>{onAsk ? 'Or let them scan this. Your chat opens on both sides.' : 'Send a friend your link, or let them scan this. Your chat opens on both sides.'}</p>
      <InviteCard username={username} accepting={accepting} onAccepting={onAccepting} />
      <button type="button" className="btn btn-quiet" onClick={onAdd}>I know their username</button>
    </section>
  )
}

/** On a big screen with no chat open: every room as a painted door. The handle turns into the unread count. */
function Doors({ rooms }: { rooms: { id: string; name: string; room: Room; unread: number; /** something to answer or look at */ turn: string; onOpen: () => void }[] }) {
  return (
    <section className="doors" aria-labelledby="doors-title">
      <h2 id="doors-title">Whose room?</h2>
      <ul>
        {rooms.map((r) => (
          <li key={r.id}>
            <button type="button" className="door room" data-room={r.room} onClick={r.onOpen}>
              <span className="door-name">{r.name}{r.turn && <small>{r.turn}</small>}</span>
              {r.unread > 0 ? <span className="count" aria-label={`${r.unread} unread`}>{r.unread > 99 ? '99+' : r.unread}</span> : <i aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** What the server has, around anything only this device knows about: older messages, and ones still being sent. */
function mergeHistory(shown: ChatMsg[], history: Msg[]): ChatMsg[] {
  const have = new Set(shown.map((m) => m.id))
  if (history.every((m) => have.has(m.id))) return shown
  const ids = new Set(history.map((m) => m.id))
  const rest = shown.filter((m) => !ids.has(m.id))
  const older = (m: ChatMsg) => !m.status && time(m) < time(history[0])
  return [...rest.filter(older), ...history, ...rest.filter((m) => !older(m))]
}

const turnText = (t: Turn | undefined) => (t?.state === 'turn' ? 'Answered your question. Your turn' : t?.state === 'ready' ? 'You both answered. Take a look' : '')

const isToday = (iso: string) => new Date(iso).setHours(0, 0, 0, 0) === new Date().setHours(0, 0, 0, 0)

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
  const [turns, setTurns] = useState<Record<string, Turn> | null>(null)
  const [rooms, setRooms] = useState<Record<string, Room>>({})
  const [chat, setChat] = useState<Conversation | null>(null)
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [reactions, setReactions] = useState<Reactions | null>(null)
  const [newFrom, setNewFrom] = useState<string | null>(null)
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [peer, setPeer] = useState<Peer>(NO_PEER)
  const [vanish, setVanish] = useState<number | null>(null)
  const [typing, setTyping] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [panel, setPanel] = useState<'new' | 'ask' | 'you' | 'info' | 'code' | 'report' | null>(null)
  const [recovery, setRecovery] = useState<RecoveryState | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const invite = useInvite()

  const convsRef = useRef<Conversation[]>([])
  const unreadRef = useRef<Record<string, number>>({})
  const previewed = useRef(new Map<string, string | null>()) // the newest message each preview was made from
  const known = useRef<Set<string> | null>(null)
  const started = useRef(false)
  const seq = useRef(0)
  const ring = useRef<Ring | null>(null)
  const chatRef = useRef<Conversation | null>(null)
  const opening = useRef(0)
  const ready = useRef(false)
  const queued = useRef<Row[]>([])
  const newestShown = useRef<string | null>(null) // server time of the friend's newest message in the open chat
  const reacting = useRef(0) // goes up with every reaction of mine, so an older answer can't undo it
  const catching = useRef(false)
  const behind = useRef(false) // the last catch-up didn't finish, so the next poll must do it
  const timer = useRef<number | null>(null) // the disappearing timer this screen is showing
  const drafts = useRef<Record<string, string>>({})
  const channel = useRef<RealtimeChannel | null>(null)
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastTypingSent = useRef(0)
  const live = useRef(false) // the live listener is connected, so polling can slow right down
  const lastRefresh = useRef(0)
  // The last few chats you had open, kept in memory (never saved) so going back to one is instant.
  const recent = useRef(new Map<string, { msgs: ChatMsg[]; reactions: Reactions | null; timer: number | null; ring: Ring }>())
  const shown = useRef<{ msgs: ChatMsg[]; reactions: Reactions | null }>({ msgs: [], reactions: null })
  useEffect(() => { shown.current = { msgs, reactions } }, [msgs, reactions])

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
      setPeer({ key: next.theirs, state: next.theirs ? checkPeer(me, c.partner_username, next.theirs) : null })
    }
    return next
  }, [me])

  const loadPreview = useCallback(async (c: Conversation) => {
    try {
      const m = await latestMessage(c.conversation_id, c.partner_username, me)
      previewed.current.set(c.conversation_id, m?.id ?? null)
      setPreviews((p) => ({ ...p, [c.conversation_id]: m }))
    } catch { /* the list still works without a preview, and the next poll tries again */ }
  }, [me])

  /** Many previews in one request: the inbox already says which message is newest in each chat. */
  const loadPreviews = useCallback(async (list: (InboxChat & { last_id: string })[]) => {
    try {
      const got = await latestMessages(list, me)
      for (const c of list) previewed.current.set(c.conversation_id, c.last_id)
      setPreviews((p) => ({ ...p, ...Object.fromEntries(got.map((g) => [g.conv, g.msg])) }))
    } catch { /* the list still works without previews, and the next poll tries again */ }
  }, [me])

  /** Call after putting messages in the open chat. They only count as read while the page is actually visible. */
  const markSeen = useCallback((shown: Msg[] = []) => {
    const conv = chatRef.current?.conversation_id
    for (const m of shown) if (!m.mine && (!newestShown.current || time(m) >= new Date(newestShown.current).getTime())) newestShown.current = m.created_at
    if (!conv || !ready.current || !onScreen()) return
    markRead(me, conv, newestShown.current ?? NOTHING_READ) // even with nothing to read, so this device knows it's been opened
    unreadRef.current = { ...unreadRef.current, [conv]: 0 }
    setUnread(unreadRef.current)
  }, [me])

  const showTimer = useCallback((secs: number | null) => { timer.current = secs; setVanish(secs) }, [])

  /** Ask the server for a chat's timer. If the open chat was showing something else, correct it and say so. */
  const syncTimer = useCallback(async (c: Conversation) => {
    const secs = await conversationTimer(c.conversation_id)
    if (chatRef.current?.conversation_id === c.conversation_id && ready.current && secs !== timer.current) {
      say(secs === null ? 'Disappearing messages are now off in this chat' : `Disappearing messages are ${timer.current === null ? 'now on' : 'on a new timer'} in this chat`)
      showTimer(secs)
    }
    return secs
  }, [say, showTimer])

  /** Fetch the open chat's reactions again. */
  const syncReactions = useCallback(async () => {
    const c = chatRef.current
    if (!c || !ready.current || !ring.current) return
    const token = opening.current
    const mine = reacting.current
    const next = await loadReactions(c.conversation_id, me, ring.current).catch(() => undefined)
    if (next === undefined || token !== opening.current || mine !== reacting.current) return
    setReactions((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
  }, [me])

  /** Live updates stop while a phone sleeps and aren't sent again, so fetch whatever the open chat missed. */
  const catchUp = useCallback(async () => {
    const c = chatRef.current
    if (!c || !ready.current) return
    if (catching.current) { behind.current = true; return }
    catching.current = true
    behind.current = false
    const token = opening.current
    try {
      const [keys, rows] = await Promise.all([refreshRing(c), loadRows(c.conversation_id), syncTimer(c)])
      const history = await decryptRows(rows, c.conversation_id, me, c.partner_username, keys)
      if (token !== opening.current) return
      const last = history.at(-1)
      if (last && !last.ok && (await keyState(me, true).catch(() => null))?.kind === 'locked') { onStaleKey(); return }
      if (token !== opening.current) return
      setMsgs((l) => mergeHistory(l, history))
      if (last) setPreviews((p) => { const p0 = p[c.conversation_id]; return p0 && time(p0) > time(last) ? p : { ...p, [c.conversation_id]: last } })
      markSeen(history)
      void syncReactions()
    } catch { behind.current = true } finally { catching.current = false }
  }, [me, refreshRing, syncTimer, syncReactions, markSeen, onStaleKey])

  const refresh = useCallback(async () => {
    lastRefresh.current = Date.now()
    try {
      const { chats: list, rooms: picked } = await loadInbox(me)
      const open = chatRef.current?.conversation_id
      const counts = list.map((c) => c.unread)
      const at = list.findIndex((c) => c.conversation_id === open)
      if (counts[at] > 0 || behind.current) void catchUp() // the open chat is missing something
      if (counts[at] && onScreen()) counts[at] = 0
      if (onScreen()) void syncReactions()
      const before = unreadRef.current
      convsRef.current = list
      unreadRef.current = Object.fromEntries(list.map((c, i) => [c.conversation_id, counts[i]]))
      setConvs(list)
      setUnread(unreadRef.current)
      setListError('')
      if (picked) setRooms(picked)
      void loadTurns(me).then(setTurns).catch(() => {})
      const prev = known.current
      known.current = new Set(list.map((c) => c.conversation_id))
      const added = prev && list.find((c) => !prev.has(c.conversation_id))
      if (added && added.conversation_id !== open) say(`@${added.partner_username} added you`, { open: added })
      const batch: (InboxChat & { last_id: string })[] = []
      list.forEach((c, i) => {
        const id = c.conversation_id
        const changed = c.last_id === undefined ? counts[i] !== (before[id] ?? 0) : c.last_id && c.last_id !== previewed.current.get(id)
        if (previewed.current.has(id) && !changed) return
        if (typeof c.last_id === 'string') batch.push({ ...c, last_id: c.last_id })
        else if (c.last_id === null) { previewed.current.set(id, null); setPreviews((p) => ({ ...p, [id]: null })) }
        else void loadPreview(c)
      })
      if (batch.length) void loadPreviews(batch)
      return list
    } catch (e) {
      setListError(contactError(e))
      return null
    }
  }, [me, say, loadPreview, loadPreviews, catchUp, syncReactions])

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
    // While the live listener is connected it brings new messages, so only check in once a minute as a safety net.
    const poll = setInterval(() => { if (!live.current || Date.now() - lastRefresh.current > 60_000) void refresh() }, 15000)
    return () => {
      clearInterval(poll)
      if (channel.current) supabase.removeChannel(channel.current)
    }
  }, [refresh])

  // The clock only needs to run every second while a disappearing message is counting down on screen.
  const counting = msgs.some((m) => m.expires_at)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), counting ? 1000 : 30_000)
    return () => clearInterval(tick)
  }, [counting])

  // Back from sleep, another tab or no signal: get up to date now instead of at the next poll.
  const wake = useCallback(() => {
    if (!onScreen()) return
    markSeen()
    void catchUp()
    void refresh()
  }, [markSeen, catchUp, refresh])
  useEffect(() => {
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => { document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake) }
  }, [wake])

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
    setMsgs((l) => (l.some((x) => x.id === m.id) || isCopy(m, l) ? l : [...l, m]))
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
          let m = await decryptRow(row, row.conversation_id, me, open.partner_username, ring.current!)
          if (!m.ok) {
            // Someone's key changed while this chat was open.
            const fresh = await refreshRing(open).catch(() => null)
            if (fresh) m = await decryptRow(row, row.conversation_id, me, open.partner_username, fresh)
            if (!m.ok && (await keyState(me, true).catch(() => null))?.kind === 'locked') { onStaleKey(); return }
          }
          if (chatRef.current?.conversation_id !== row.conversation_id) return
          addMsg(row.conversation_id, m)
          setTyping(false)
          markSeen([m])
          if (onScreen()) return
          unreadRef.current = { ...unreadRef.current, [row.conversation_id]: (unreadRef.current[row.conversation_id] ?? 0) + 1 }
          setUnread(unreadRef.current)
          return
        }
        const c = convsRef.current.find((x) => x.conversation_id === row.conversation_id)
        if (!c) { void refresh(); return }
        unreadRef.current = { ...unreadRef.current, [c.conversation_id]: (unreadRef.current[c.conversation_id] ?? 0) + 1 }
        setUnread(unreadRef.current)
        void loadPreview(c)
        if (open) say(`New message from @${c.partner_username}`, { open: c })
      })
      .subscribe((status) => { live.current = status === 'SUBSCRIBED'; if (live.current) void catchUp() }) // also after every reconnect
    return () => { live.current = false; supabase.removeChannel(ch) }
  }, [me, addMsg, say, refresh, loadPreview, refreshRing, catchUp, markSeen, onStaleKey])

  // ---------- chat ----------

  const leave = useCallback(() => {
    const was = chatRef.current
    if (was && ready.current && ring.current) {
      recent.current.delete(was.conversation_id)
      recent.current.set(was.conversation_id, { ...shown.current, timer: timer.current, ring: ring.current })
      if (recent.current.size > 6) recent.current.delete(recent.current.keys().next().value!)
    }
    if (channel.current) supabase.removeChannel(channel.current)
    channel.current = null
    opening.current++
    chatRef.current = null
    ring.current = null
    ready.current = false
    newestShown.current = null
    behind.current = false
    clearTimeout(typingTimer.current)
    setTyping(false)
    setPanel(null)
    setChat(null)
  }, [])

  // The phone's back button leaves the chat instead of the app.
  useEffect(() => {
    const onPop = () => { if (chatRef.current) { leave(); void refresh() } }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [leave, refresh])

  const goBack = () => (history.state?.chat ? history.back() : leave())

  async function openChat(c: Conversation) {
    leave()
    const unseen = unreadRef.current[c.conversation_id] ?? 0
    const token = ++opening.current
    const stale = () => token !== opening.current
    chatRef.current = c
    queued.current = []
    setChat(c)
    setMsgs([])
    setReactions(null)
    setPeer(NO_PEER)
    showTimer(null)
    setLoadState('loading')
    setToast((t) => (t?.sticky ? t : null))
    if (!history.state?.chat) history.pushState({ chat: true }, '')
    // "is typing" goes over a live broadcast. Nothing is stored.
    const listen = () => {
      channel.current = supabase.channel(`typing:${c.conversation_id}`)
        .on('broadcast', { event: 'typing' }, () => {
          setTyping(true)
          clearTimeout(typingTimer.current)
          typingTimer.current = setTimeout(() => setTyping(false), 4000)
        })
        .on('broadcast', { event: 'room' }, ({ payload }) => {
          if (isRoom(payload?.room)) setRooms((r) => ({ ...r, [c.conversation_id]: payload.room }))
        })
        // Only a nudge: the timer itself always comes from the server.
        .on('broadcast', { event: 'question' }, () => { void refresh() })
        .on('broadcast', { event: 'react' }, () => { void syncReactions() })
        .on('broadcast', { event: 'timer' }, () => { void syncTimer(c).catch(() => {}) })
        .subscribe()
    }

    // Opened a moment ago and nothing new since: show it straight away, then catch up in the background.
    const kept = unseen ? undefined : recent.current.get(c.conversation_id)
    if (kept) {
      ring.current = kept.ring
      ready.current = true
      setPeer({ key: kept.ring.theirs, state: kept.ring.theirs ? checkPeer(me, c.partner_username, kept.ring.theirs) : null })
      showTimer(kept.timer)
      setReactions(kept.reactions)
      setMsgs(kept.msgs)
      setNewFrom(null)
      setLoadState('ready')
      markSeen(kept.msgs)
      listen()
      void catchUp() // fresh keys (and the changed-key check), messages and timer
      return
    }

    try {
      // Keys, timer and messages all at once instead of one after the other.
      const ringNow = recentRing(me, c.partner_username)
      const [cached, secs, rows, reacts] = await Promise.all([
        ringNow, conversationTimer(c.conversation_id), loadRows(c.conversation_id),
        ringNow.then((k) => loadReactions(c.conversation_id, me, k)).catch(() => ({})),
      ])
      let keys = cached
      let decoded = await decryptRows(rows, c.conversation_id, me, c.partner_username, keys)
      // Keys from a minute ago can miss a brand-new key of theirs: fetch fresh ones and try again.
      if (decoded.some((m) => !m.ok)) {
        keys = await chatRing(me, c.partner_username)
        decoded = await decryptRows(rows, c.conversation_id, me, c.partner_username, keys)
      }
      // Anything that arrived live while the history was loading.
      while (queued.current.length && !stale()) {
        const m = await decryptRow(queued.current.shift()!, c.conversation_id, me, c.partner_username, keys)
        if (!decoded.some((x) => x.id === m.id) && !isCopy(m, decoded)) decoded.push(m)
      }
      if (stale()) return
      const { theirs } = keys
      ring.current = keys
      ready.current = true
      setPeer({ key: theirs, state: theirs ? checkPeer(me, c.partner_username, theirs) : null })
      showTimer(secs)
      setReactions(reacts)
      setMsgs(decoded)
      const first = unseen ? decoded.filter((m) => !m.mine).slice(-unseen)[0]?.id : undefined
      setNewFrom(first && first !== decoded[0].id ? first : null) // a chat that's all new needs no line
      setPreviews((p) => ({ ...p, [c.conversation_id]: decoded.at(-1) ?? null }))
      setLoadState('ready')
      markSeen(decoded)
      listen()
      if (keys === cached) void refreshRing(c).catch(() => {}) // the changed-key check always uses fresh keys
    } catch {
      if (!stale()) setLoadState('error')
    }
  }

  async function deliver(c: Conversation, had: Ring, m: ChatMsg, hadTimer: number | null) {
    const conv = c.conversation_id
    const mark = (patch: Partial<ChatMsg>) => setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, ...patch } : x)))
    try {
      // Never lock a message to a key the person hasn't been told about: stop, show the warning, let them retry.
      const [now, secs] = await Promise.all([refreshRing(c), syncTimer(c)])
      if (now.theirs !== had.theirs || !now.current) throw new Error(`${c.partner_username}’s key changed. Open the chat to check.`)
      // The same goes for a message they expect to disappear sooner than it now would.
      if (hadTimer !== null && (secs === null || secs > hadTimer)) throw new Error(`The disappearing timer in your chat with ${c.partner_username} changed.`)
      const id = await sendEncrypted(conv, me, now.current, m.text, m.reply)
      const sent = {
        id, created_at: new Date().toISOString(),
        expires_at: secs ? new Date(Date.now() + secs * 1000).toISOString() : null,
      }
      setMsgs((l) => l.filter((x) => x.id !== id)) // a catch-up may have fetched it already
      mark({ ...sent, status: undefined })
      setPreviews((p) => ({ ...p, [conv]: { ...m, ...sent } }))
    } catch (e) {
      mark({ status: 'failed' })
      // The open chat shows this on the message itself.
      if (chatRef.current?.conversation_id !== conv || isLimit(e)) say(`Message not sent. ${contactError(e)}`)
    }
  }

  function send(text: string, reply?: string) {
    const c = chatRef.current
    if (!c || !ring.current?.current) return
    const m: ChatMsg = {
      id: `local-${++seq.current}`, mine: true, text, reply, ok: true, status: 'sending',
      created_at: new Date().toISOString(), expires_at: null,
    }
    setMsgs((l) => [...l, m])
    setNewFrom(null) // answering means they've caught up
    void deliver(c, ring.current, m, vanish)
  }

  async function react(m: ChatMsg, pick: number | undefined) {
    const c = chatRef.current
    const key = ring.current?.current
    if (!c || !key) return
    const show = (p: number | undefined) => setReactions((r) => ({ ...r, [m.id]: { ...r?.[m.id], mine: p } }))
    const before = reactions?.[m.id]?.mine
    const turn = ++reacting.current
    show(pick)
    try {
      await sendReaction(c.conversation_id, me, m.id, key, pick)
      channel.current?.send({ type: 'broadcast', event: 'react', payload: {} })
    } catch (e) {
      if (chatRef.current?.conversation_id === c.conversation_id && turn === reacting.current) show(before)
      say(`Reaction not sent. ${contactError(e)}`)
    } finally { reacting.current++ }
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

  /** They compared numbers (or took that back), or dismissed the key warning. */
  function trust(verified: boolean) {
    if (!chat || !peer.key) return
    setVerified(me, chat.partner_username, peer.key, verified)
    setPeer({ ...peer, state: verified ? 'verified' : 'unverified' })
  }

  async function retime(c: Conversation, secs: number | null) {
    await setTimer(c.conversation_id, secs)
    if (chatRef.current?.conversation_id !== c.conversation_id) return
    showTimer(secs)
    channel.current?.send({ type: 'broadcast', event: 'timer', payload: {} })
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

  const onAsk = turns ? () => setPanel('ask') : undefined
  const newest = (c: Conversation) => previews[c.conversation_id]?.created_at ?? c.created_at
  const sorted = convs && [...convs].sort((a, b) => newest(b).localeCompare(newest(a)))

  // Search and the filter chips narrow the list; Today and Earlier split it.
  const q = query.trim().replace(/^@/, '').toLowerCase()
  const isUnread = (c: Conversation) => (unread[c.conversation_id] ?? 0) > 0
  const isTurn = (c: Conversation) => !!turnText(turns?.[c.conversation_id])
  const unreadCount = sorted?.filter(isUnread).length ?? 0
  const turnCount = sorted?.filter(isTurn).length ?? 0
  const narrowed = !!q || filter !== 'all'
  const visible = sorted?.filter((c) => (!q || c.partner_username.toLowerCase().includes(q))
    && (filter === 'all' || (filter === 'unread' ? isUnread(c) : isTurn(c))))
  const groups = visible
    ? [
      { id: 'today', label: 'Today', items: visible.filter((c) => isToday(newest(c))) },
      { id: 'earlier', label: 'Earlier', items: visible.filter((c) => !isToday(newest(c))) },
    ].filter((g) => g.items.length)
    : []
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: unreadCount ? `Unread · ${unreadCount}` : 'Unread' },
    ...(turnCount || filter === 'questions' ? [{ id: 'questions' as const, label: turnCount ? `Questions · ${turnCount}` : 'Questions' }] : []),
  ]

  function previewText(c: Conversation) {
    const m = previews[c.conversation_id]
    const turn = turnText(turns?.[c.conversation_id])
    if (turn && !unread[c.conversation_id]) return turn
    if (m === undefined) return ''
    if (!m) return 'No messages yet'
    if (!isLive(m, now)) return 'Message disappeared'
    return m.mine ? `You: ${m.text}` : m.text
  }

  return (
    <div className="app" data-chat={chat ? 'open' : undefined}>
      <aside className="sidebar">
        <header className="side-head">
          <div className="side-top">
            <span className="brand" aria-hidden="true">backline<i /></span>
            <button type="button" className="me" aria-label="Your account and settings" onClick={() => setPanel('you')}>
              <Block name={username} room={defaultRoom(username)} className="block-xs" />
              <span className="handle">@{username}</span>
            </button>
          </div>
          <h1>Chats</h1>
          {!!sorted?.length && (
            <div className="list-tools">
              <label className="search">
                <Search aria-hidden="true" />
                <input type="search" placeholder="Search friends" aria-label="Search friends" value={query}
                  autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="search"
                  onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }} />
              </label>
              <div className="chips" role="group" aria-label="Show">
                {chips.map((f) => (
                  <button key={f.id} type="button" className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
                ))}
              </div>
            </div>
          )}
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
          {!narrowed && <NightRow />}
          {onAsk && !!sorted?.length && !narrowed && (
            <button type="button" className="row ask-row" data-room="pine" onClick={onAsk}>
              <span className="ask-mark" aria-hidden="true"><MessageCircleQuestionMark /></span>
              <span className="row-name">Ask a friend</span>
              <span className="row-text">You answer, they answer, then you both see</span>
            </button>
          )}
          {!sorted && !listError && <div className="skeleton skeleton-list" aria-label="Loading chats"><i /><i /><i /></div>}
          {sorted?.length === 0 && (
            <MyRoom username={username} accepting={accepting} onAccepting={setAcceptingState} onAdd={() => setPanel('new')} onAsk={onAsk} />
          )}
          {!!sorted?.length && visible?.length === 0 && (
            <div className="list-empty">
              <p>{q ? `No friend called “${query.trim()}”` : filter === 'unread' ? 'All caught up. Nothing unread.' : 'No questions waiting on you.'}</p>
              {q
                ? <button type="button" className="btn btn-small" onClick={() => setPanel('new')}>Add a friend</button>
                : <button type="button" className="btn btn-small" onClick={() => setFilter('all')}>Show all chats</button>}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.id} className="list-group" aria-labelledby={`list-${g.id}`}>
              <h2 id={`list-${g.id}`} className="list-label">{g.label}</h2>
              <ul>
              {g.items.map((c) => {
                const n = unread[c.conversation_id] ?? 0
                const lit = n > 0 || !!turnText(turns?.[c.conversation_id])
                const m = previews[c.conversation_id]
                const at = m === undefined ? undefined : m?.created_at ?? c.created_at
                return (
                  <li key={c.conversation_id}>
                    <button type="button" className={`row${lit ? ' row-unread room' : ''}`} data-room={lit ? roomOf(c) : undefined} aria-current={chat?.conversation_id === c.conversation_id || undefined}
                      onClick={(e) => {
                        if (chatRef.current?.conversation_id === c.conversation_id) return
                        const box = e.currentTarget.getBoundingClientRect()
                        document.documentElement.style.setProperty('--from-y', `${Math.round(box.top + box.height / 2)}px`)
                        void openChat(c)
                      }}>
                      <Block name={c.partner_username} room={roomOf(c)} />
                      <span className="row-name">{c.partner_username}</span>
                      {at && <time className="row-time" dateTime={at}>{when(at)}</time>}
                      <span className="row-text">{previewText(c)}</span>
                      {n > 0 && <span key={n} className="count" aria-label={`${n} unread`}>{n > 99 ? '99+' : n}</span>}
                    </button>
                  </li>
                )
              })}
              </ul>
            </section>
          ))}
        </nav>
        {!!sorted?.length && (
          <button type="button" className="fab" aria-label="Add a friend" title="Add a friend" onClick={() => setPanel('new')}><Plus aria-hidden="true" /></button>
        )}
      </aside>

      <main className="main">
        {chat ? (
          <ChatView key={chat.conversation_id} partner={chat.partner_username} room={roomOf(chat)}
            question={turns && (
              <Question me={me} conv={chat.conversation_id} partner={chat.partner_username}
                signal={`${turns[chat.conversation_id]?.id}:${turns[chat.conversation_id]?.state === 'ready' ? 'seen' : turns[chat.conversation_id]?.state}`}
                canNudge={!!peer.key} onNudge={() => send('I answered today’s question. Your turn')}
                onChange={(answered) => { if (answered) channel.current?.send({ type: 'broadcast', event: 'question', payload: {} }); void refresh() }} />
            )}
            msgs={msgs.filter((m) => isLive(m, now))} newFrom={newFrom} reactions={reactions} state={loadState} typing={typing} peer={peer.state} hasKey={!!peer.key}
            timer={vanish} now={now} getDraft={() => drafts.current[chat.conversation_id] ?? ''}
            onDraft={onDraft} onSend={send} onReact={(m, pick) => void react(m, pick)} onRetry={retry} onReload={() => void openChat(chat)} onBack={goBack} onInfo={() => setPanel('info')} onAcceptKey={() => trust(false)} />
        ) : sorted?.length === 0 ? <MyRoom username={username} accepting={accepting} onAccepting={setAcceptingState} onAdd={() => setPanel('new')} onAsk={onAsk} /> : sorted && (
          <Doors rooms={sorted.slice(0, 8).map((c) => ({
            id: c.conversation_id, name: c.partner_username, room: roomOf(c), unread: unread[c.conversation_id] ?? 0, turn: turnText(turns?.[c.conversation_id]), onOpen: () => void openChat(c),
          }))} />
        )}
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
      {panel === 'ask' && <AskFriend me={me} username={username} onClose={() => setPanel(null)} />}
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
          onTimer={(secs) => retime(chat, secs)}
          onVerified={trust}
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
