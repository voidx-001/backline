import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { supabase, USERNAME_RE } from '../lib/supabase'
import {
  acceptRequest, blockUser, connectUser, contactError, declineRequest, incomingRequests, myBlocks, myConversations,
  setAccepting, unblockUser, type Conversation, type Request,
} from '../lib/contacts'
import {
  conversationTimer, decryptRow, ensureIdentity, loadRows, partnerKey, sendEncrypted, setTimer, sharedKey, unreadCount,
  type Msg, type Row,
} from '../lib/messages'
import { safetyNumber } from '../lib/crypto'
import { disablePush, enablePush, pushState, refreshPush } from '../lib/push'
import { checkPeer, forgetSent, markReadNow, rememberSent, sentRequests, setVerified } from '../lib/local'

type Kind = 'cmd' | 'out' | 'ok' | 'err' | 'warn' | 'dim' | 'head' | 'msg'
type Line = {
  id: number; kind: Kind; text: string
  prompt?: string; who?: string; mine?: boolean; ts?: string; expires?: string | null; bad?: boolean
}
type Chip = { label: string; cmd: string; fill?: boolean }

const HELP = [
  'just type a username to send them a request. or:',
  '  ls                  your channels',
  '  open <name|#>       open a chat',
  '  connect <username>  send a request (same as typing the name)',
  '  requests            requests waiting for you, and ones you sent',
  '  accept <name|#>     accept a request: opens the chat',
  '  decline <name|#>    decline quietly (they are not told)',
  '  block <name>        close the chat and stop their requests',
  '  unblock <name>      allow them again',
  '  blocked             who you blocked',
  '  accepting on|off    let new people send you requests',
  '  verify <name>       safety number: compare it with them',
  '  verify <name> ok    mark them verified',
  '  keys                check and fix your encryption keys',
  '  notify on|off       alerts when the app is closed (just "new message")',
  '  whoami · clear · logout',
  'inside a chat: just type to send',
  '  /exit  leave   /vanish off|1m|1h|1d   /verify   /block   /clear',
]
const COMMANDS = new Set([
  'help', 'keys', 'notify', 'verify', 'ls', 'open', 'connect', 'add', 'requests', 'accept', 'decline', 'block', 'unblock', 'blocked', 'accepting', 'whoami', 'clear', 'logout', 'exit',
])
const TIMERS: (number | null)[] = [null, 60, 3600, 86400]
const timerLabel = (s: number | null) => (s === null ? 'off' : s === 60 ? '1m' : s === 3600 ? '1h' : s === 86400 ? '1d' : `${s}s`)
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function pick<T>(arg: string | undefined, list: T[], name: (x: T) => string): T | undefined {
  if (!arg) return undefined
  if (/^\d+$/.test(arg)) return list[Number(arg) - 1]
  const a = arg.replace(/^@/, '').toLowerCase()
  return list.find((x) => name(x) === a)
}

export default function Shell({ session, notice }: { session: Session; notice?: string }) {
  const me = session.user.id
  const [lines, setLines] = useState<Line[]>([])
  const [input, setInput] = useState('')
  const [username, setUsername] = useState<string>(session.user.user_metadata?.username ?? '')
  const [chat, setChat] = useState<Conversation | null>(null)
  const [convs, setConvs] = useState<Conversation[]>([])
  const [reqs, setReqs] = useState<Request[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [typing, setTyping] = useState(false)

  const convsRef = useRef<Conversation[]>([])
  const unreadRef = useRef<Record<string, number>>({})
  const seq = useRef(0)
  const started = useRef(false)
  const busy = useRef(false)
  const known = useRef<Set<string> | null>(null)
  const knownReqs = useRef<Set<string> | null>(null)
  const reqsRef = useRef<Request[]>([])
  const seen = useRef(new Set<string>())
  const key = useRef<CryptoKey | null>(null)
  const chatRef = useRef<Conversation | null>(null)
  const channel = useRef<RealtimeChannel | null>(null)
  const timer = useRef<number | null>(null)
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastTypingSent = useRef(0)
  const accepting = useRef(true)
  const hist = useRef<string[]>([])
  const histI = useRef(-1)
  const scroller = useRef<HTMLDivElement>(null)
  const inputEl = useRef<HTMLInputElement>(null)

  const push = useCallback((kind: Kind, text: string, extra: Partial<Line> = {}) => {
    const id = ++seq.current
    setLines((l) => [...l.slice(-400), { id, kind, text, ...extra }])
  }, [])
  const pushAll = useCallback((kind: Kind, texts: string[]) => texts.forEach((t) => push(kind, t)), [push])

  const refresh = useCallback(async () => {
    try {
      const list = await myConversations()
      convsRef.current = list
      setConvs(list)
      const open = chatRef.current?.conversation_id
      const counts = await Promise.all(list.map((c) => (c.conversation_id === open ? 0 : unreadCount(me, c.conversation_id))))
      const u = Object.fromEntries(list.map((c, i) => [c.conversation_id, counts[i]]))
      unreadRef.current = u
      setUnread(u)
      const prev = known.current
      known.current = new Set(list.map((c) => c.conversation_id))
      // A request I sent that became a chat is no longer "waiting".
      const waiting = new Set(sentRequests(me).map((r) => r.name))
      forgetSent(me, list.map((c) => c.partner_username).filter((n) => waiting.has(n)))
      if (prev) {
        for (const c of list) {
          if (!prev.has(c.conversation_id)) {
            push('ok', waiting.has(c.partner_username)
              ? `[ NEW ] @${c.partner_username} accepted your request. type: open ${c.partner_username}`
              : `[ NEW ] @${c.partner_username} connected to you. type: open ${c.partner_username}`)
          }
        }
      }

      const incoming = await incomingRequests()
      reqsRef.current = incoming
      setReqs(incoming)
      const prevReqs = knownReqs.current
      knownReqs.current = new Set(incoming.map((r) => r.from_username))
      if (prevReqs) {
        for (const r of incoming) {
          if (!prevReqs.has(r.from_username)) push('ok', `[ NEW ] @${r.from_username} wants to chat. type: accept ${r.from_username} (or decline)`)
        }
      }
      return list
    } catch (e) {
      push('err', contactError(e))
      return null
    }
  }, [me, push])

  useEffect(() => {
    if (started.current) return // StrictMode runs effects twice in dev
    started.current = true
    push('head', 'BACKLINE v1.0')
    push('dim', 'end-to-end encrypted · no phone · no email')
    supabase.from('profiles').select('username, accepting_requests').eq('id', me).single()
      .then(({ data: p }) => {
        if (p?.username) setUsername(p.username)
        if (p) accepting.current = p.accepting_requests
      })
    refresh().then((list) => {
      if (!list) return
      if (list.length) {
        push('out', `your channels (${list.length})`)
        list.forEach((c, i) => push('out', `  ${i + 1}. @${c.partner_username}${unreadTag(c.conversation_id)}`))
      } else push('dim', 'no channels yet')
      const n = reqsRef.current.length
      if (n) push('ok', `${n} request${n > 1 ? 's' : ''} waiting. type: requests`)
      push('out', 'who do you want to connect with? type a username')
    })
  }, [me, push, refresh])

  // The key check finishes after the screen opens, so show its result when it arrives.
  useEffect(() => {
    if (notice) push(notice.startsWith('key setup failed') ? 'err' : 'ok', notice)
  }, [notice, push])

  useEffect(() => {
    const poll = setInterval(refresh, 15000)
    const tick = setInterval(() => setNow(Date.now()), 5000)
    return () => {
      clearInterval(poll); clearInterval(tick)
      if (channel.current) supabase.removeChannel(channel.current)
    }
  }, [refresh])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [lines.length, chat])

  const addMsg = useCallback((m: Msg, partner: string) => {
    if (seen.current.has(m.id)) return
    seen.current.add(m.id)
    push('msg', m.text, { mine: m.mine, who: m.mine ? 'you' : partner, ts: m.created_at, expires: m.expires_at, bad: !m.ok })
  }, [push])

  function unreadTag(id: string) {
    const n = unreadRef.current[id]
    return n ? ` (${n} unread)` : ''
  }

  // Tab title shows the total unread.
  useEffect(() => {
    const total = Object.values(unread).reduce((a, b) => a + b, 0)
    document.title = total ? `(${total}) BACKLINE` : 'BACKLINE'
  }, [unread])

  // One live listener for every chat: show open chats, count the rest.
  useEffect(() => {
    const ch = supabase.channel('inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async (p) => {
        const row = p.new as Row & { conversation_id: string }
        if (row.sender === me) return
        const open = chatRef.current
        if (open && open.conversation_id === row.conversation_id) {
          const m = await decryptRow(row, me, key.current)
          addMsg(m, open.partner_username)
          markReadNow(me, open.conversation_id)
          setTyping(false)
          return
        }
        const c = convsRef.current.find((x) => x.conversation_id === row.conversation_id)
        if (!c) { refresh(); return }
        unreadRef.current = { ...unreadRef.current, [c.conversation_id]: (unreadRef.current[c.conversation_id] ?? 0) + 1 }
        setUnread(unreadRef.current)
        push('ok', `[ NEW ] message from @${c.partner_username}. type: open ${c.partner_username}`)
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me, addMsg, push, refresh])

  // ---------- chat ----------

  useEffect(() => { void refreshPush() }, [])

  async function openChat(c: Conversation) {
    try {
      const { identity } = await ensureIdentity(me)
      const theirs = await partnerKey(c.partner_username)
      key.current = theirs ? await sharedKey(identity.privateKey, theirs) : null
      timer.current = await conversationTimer(c.conversation_id)
      const rows = await loadRows(c.conversation_id)
      const decoded = await Promise.all(rows.map((r) => decryptRow(r, me, key.current)))

      if (channel.current) supabase.removeChannel(channel.current)
      chatRef.current = c
      seen.current = new Set()
      setChat(c)
      setLines([])
      const peer = theirs ? checkPeer(me, c.partner_username, theirs) : null
      push('head', `secure channel · @${c.partner_username}${peer === 'verified' ? ' [verified]' : peer ? ' [unverified]' : ''}`)
      push('dim', `vanish: ${timerLabel(timer.current)} · /exit to leave · /help`)
      if (!theirs) push('err', `@${c.partner_username} has no key on the server. they must reload, log in, and run keys`)
      if (peer === 'changed') push('warn', `@${c.partner_username}'s key changed. could be a new phone, or someone faking them. type /verify and compare`)
      else if (peer === 'new' || peer === 'unverified') push('dim', 'tip: /verify to check this is really them')
      decoded.forEach((m) => addMsg(m, c.partner_username))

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
        .subscribe()
    } catch (e) { push('err', contactError(e)) }
  }

  function closeChat(msg = 'left chat') {
    if (channel.current) supabase.removeChannel(channel.current)
    channel.current = null
    if (chatRef.current) markReadNow(me, chatRef.current.conversation_id)
    chatRef.current = null
    key.current = null
    setChat(null)
    setTyping(false)
    push('dim', msg)
    push('out', 'who do you want to connect with? type a username')
    refresh()
  }

  async function doVerify(c: Conversation, arg?: string) {
    try {
      const { identity } = await ensureIdentity(me)
      const theirs = await partnerKey(c.partner_username)
      if (!theirs) return push('err', `@${c.partner_username} has no key on the server yet`)
      const a = arg?.toLowerCase()
      if (a === 'ok' || a === 'no') {
        setVerified(me, c.partner_username, theirs, a === 'ok')
        return push('ok', a === 'ok' ? `[ OK ] @${c.partner_username} marked verified` : `[ OK ] @${c.partner_username} marked unverified`)
      }
      push('out', `safety number with @${c.partner_username}`)
      push('head', await safetyNumber(identity.publicKey, theirs))
      push('dim', `read it to them by call or in person. if theirs is identical, type: ${chatRef.current ? '/verify ok' : `verify ${c.partner_username} ok`}`)
      push('dim', 'if it differs, do not trust this chat')
    } catch (e) { push('err', contactError(e)) }
  }

  async function doBlock(name: string) {
    try {
      await blockUser(name)
      push('ok', `[ OK ] blocked @${name}. chat closed`)
      return true
    } catch (e) { push('err', contactError(e)); return false }
  }

  async function runChat(t: string) {
    const c = chatRef.current!
    if (t.startsWith('/')) {
      const [cmd, arg] = t.slice(1).split(/\s+/)
      switch (cmd.toLowerCase()) {
        case 'exit': case 'back': case 'quit': return closeChat()
        case 'clear': return setLines([])
        case 'help': return pushAll('dim', ['/exit  leave chat', '/vanish off|1m|1h|1d  disappearing messages', '/verify  safety number (then /verify ok)', '/block  block this person', '/clear  clear screen'])
        case 'verify': return doVerify(c, arg)
        case 'block': {
          if (await doBlock(c.partner_username)) closeChat('chat closed')
          return
        }
        case 'vanish': {
          const map: Record<string, number | null> = { off: null, '1m': 60, '1h': 3600, '1d': 86400 }
          const next = arg && arg.toLowerCase() in map ? map[arg.toLowerCase()]
            : arg ? undefined : TIMERS[(TIMERS.indexOf(timer.current) + 1) % TIMERS.length]
          if (next === undefined) return push('err', 'use: /vanish off|1m|1h|1d')
          try { await setTimer(c.conversation_id, next); timer.current = next; push('ok', `[ OK ] vanish: ${timerLabel(next)}`) }
          catch (e) { push('err', contactError(e)) }
          return
        }
        default: return push('err', `unknown: /${cmd}. try /help`)
      }
    }
    if (!key.current) return push('err', `@${c.partner_username} has no keys yet`)
    try {
      const id = await sendEncrypted(c.conversation_id, key.current, t)
      addMsg({
        id, mine: true, text: t, ok: true, created_at: new Date().toISOString(),
        expires_at: timer.current ? new Date(Date.now() + timer.current * 1000).toISOString() : null,
      }, c.partner_username)
    } catch (e) { push('err', contactError(e)) }
  }

  // ---------- shell ----------

  async function connect(raw: string) {
    const u = raw.replace(/^@/, '').toLowerCase()
    if (!USERNAME_RE.test(u)) return push('err', 'username: 3-20 chars, a-z 0-9 _')
    try {
      const r = await connectUser(u)
      if (r.status === 'requested') {
        rememberSent(me, r.partner_username)
        push('ok', `[ OK ] request sent to @${r.partner_username}. the chat opens when they accept`)
        return
      }
      forgetSent(me, [r.partner_username])
      push('ok', `[ OK ] connected with @${r.partner_username}`)
      const list = await refresh()
      const c = list?.find((x) => x.conversation_id === r.conversation_id)
      if (c) await openChat(c)
    } catch (e) { push('err', contactError(e)) }
  }

  async function runShell(t: string) {
    push('cmd', t, { prompt: `@${username} $` })
    const [c0, ...args] = t.replace(/^\//, '').split(/\s+/)
    const arg = args[0]
    const name = c0.toLowerCase()

    // A single word that isn't a command is a username.
    if (!COMMANDS.has(name) && args.length === 0) return connect(c0)

    switch (name) {
      case 'help': return pushAll('out', HELP)
      case 'clear': return setLines([])
      case 'whoami': return push('out', `@${username}`)
      case 'verify': {
        const list = convsRef.current
        const c = !arg && list.length === 1 ? list[0] : pick(arg, list, (x) => x.partner_username)
        if (!c) return push('err', list.length ? 'use: verify <name|#>' : 'no channels yet')
        return doVerify(c, args[1])
      }
      case 'notify': {
        const a = args[0]?.toLowerCase()
        const st = await pushState()
        if (st === 'unsupported') return push('err', 'this browser cannot do push. on iPhone: Share > Add to Home Screen, then open from there')
        if (st === 'unconfigured') return push('err', 'push is not configured on this build')
        try {
          if (a === 'on') { await enablePush(); return push('ok', '[ OK ] notifications on. you will see "new message" only') }
          if (a === 'off') { await disablePush(); return push('ok', '[ OK ] notifications off') }
        } catch (e) { return push('err', (e as Error).message.toLowerCase()) }
        return push('out', `notifications: ${st}${st === 'blocked' ? ' (allow them in browser settings)' : ''}. use: notify on|off`)
      }
      case 'keys': {
        try {
          const { identity } = await ensureIdentity(me)
          push('out', 'this device: key found')
          const { data, error } = await supabase.from('profiles').select('public_key').eq('id', me).single()
          if (error) push('err', `server read failed: ${error.message.toLowerCase()}`)
          const state = data?.public_key === identity.publicKey ? 'matches' : data?.public_key ? 'DIFFERENT' : 'missing'
          push(state === 'matches' ? 'ok' : 'err', `server: ${state}`)
          if (state !== 'matches') {
            const { error: e2 } = await supabase.rpc('set_public_key', { k: identity.publicKey })
            push(e2 ? 'err' : 'ok', e2 ? `upload failed: ${e2.message.toLowerCase()}` : '[ OK ] key uploaded. run keys again to confirm')
          }
          for (const c of convsRef.current) {
            const theirs = await partnerKey(c.partner_username).catch(() => null)
            push(theirs ? 'out' : 'err', `@${c.partner_username}: ${theirs ? 'has a key' : 'no key on server. they must log in again, then run keys'}`)
          }
        } catch (e) { push('err', `key setup failed: ${contactError(e)}`) }
        return
      }
      case 'logout': case 'exit': return void supabase.auth.signOut()
      case 'connect': case 'add': return arg ? connect(arg) : push('err', 'use: connect <username>')
      case 'ls': {
        const list = await refresh()
        if (!list) return
        if (!list.length) return push('dim', 'no channels yet. type a username to connect')
        return list.forEach((c, i) => push('out', `  ${i + 1}. @${c.partner_username}${unreadTag(c.conversation_id)}`))
      }
      case 'open': {
        const list = convsRef.current
        const c = !arg && list.length === 1 ? list[0] : pick(arg, list, (x) => x.partner_username)
        if (!c) return push('err', list.length ? 'use: open <name|#>  (type ls)' : 'no channels yet')
        return openChat(c)
      }
      case 'block': {
        const u = (arg ?? '').replace(/^@/, '').toLowerCase()
        if (!u) return push('err', 'use: block <name>')
        if (await doBlock(u)) await refresh()
        return
      }
      case 'unblock': {
        const u = (arg ?? '').replace(/^@/, '').toLowerCase()
        if (!u) return push('err', 'use: unblock <name>')
        try { await unblockUser(u); push('ok', `[ OK ] unblocked @${u}`) } catch (e) { push('err', contactError(e)) }
        return
      }
      case 'requests': {
        await refresh()
        const inc = reqsRef.current
        const sent = sentRequests(me)
        if (!inc.length && !sent.length) return push('dim', 'no requests')
        if (inc.length) {
          push('out', `waiting for you (${inc.length}):`)
          inc.forEach((r, i) => push('out', `  ${i + 1}. @${r.from_username}`))
          push('dim', 'type: accept <name|#>  or  decline <name|#>')
        }
        if (sent.length) {
          push('out', `you sent (${sent.length}), waiting:`)
          sent.forEach((r) => push('out', `  @${r.name}`))
        }
        return
      }
      case 'accept': case 'decline': {
        const r = pick(arg, reqsRef.current, (x) => x.from_username) ??
          (!arg && reqsRef.current.length === 1 ? reqsRef.current[0] : undefined)
        const who = r?.from_username ?? arg?.replace(/^@/, '').toLowerCase()
        if (!who) return push('err', reqsRef.current.length ? `use: ${name} <name|#>  (type requests)` : 'no requests')
        try {
          if (name === 'decline') {
            await declineRequest(who)
            push('ok', `[ OK ] declined @${who}. they are not told`)
            await refresh()
            return
          }
          const res = await acceptRequest(who)
          push('ok', `[ OK ] accepted @${res.partner_username}`)
          const list = await refresh()
          const c = list?.find((x) => x.conversation_id === res.conversation_id)
          if (c) await openChat(c)
        } catch (e) { push('err', contactError(e)) }
        return
      }
      case 'blocked': {
        try {
          const list = await myBlocks()
          if (!list.length) return push('dim', 'nobody blocked')
          list.forEach((b) => push('out', `  @${b}`))
        } catch (e) { push('err', contactError(e)) }
        return
      }
      case 'accepting': {
        if (arg !== 'on' && arg !== 'off') return push('out', `new requests: ${accepting.current ? 'on' : 'off'}  (accepting on|off)`)
        try { await setAccepting(arg === 'on'); accepting.current = arg === 'on'; push('ok', `[ OK ] new requests ${arg}`) }
        catch (e) { push('err', contactError(e)) }
        return
      }
      default: return push('err', `unknown command: ${c0}. type help`)
    }
  }

  async function run(raw: string) {
    const t = raw.trim()
    if (!t || busy.current) return
    busy.current = true
    hist.current.unshift(t); histI.current = -1
    try { await (chatRef.current ? runChat(t) : runShell(t)) } finally { busy.current = false }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const t = input
    setInput('')
    run(t)
  }

  function onType(v: string) {
    setInput(v)
    if (chatRef.current && channel.current && v && Date.now() - lastTypingSent.current > 2000) {
      lastTypingSent.current = Date.now()
      channel.current.send({ type: 'broadcast', event: 'typing', payload: {} })
    }
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp' && hist.current.length) {
      e.preventDefault()
      histI.current = Math.min(histI.current + 1, hist.current.length - 1)
      setInput(hist.current[histI.current])
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      histI.current = Math.max(histI.current - 1, -1)
      setInput(histI.current === -1 ? '' : hist.current[histI.current])
    }
  }

  const chips: Chip[] = chat
    ? [{ label: '/exit', cmd: '/exit' }, { label: '/vanish', cmd: '/vanish' }, { label: '/verify', cmd: '/verify' }, { label: '/block', cmd: '/block' }, { label: '/clear', cmd: '/clear' }]
    : [
      { label: 'help', cmd: 'help' }, { label: 'ls', cmd: 'ls' },
      ...(reqs.length ? [{ label: `requests (${reqs.length})`, cmd: 'requests' }] : []),
      ...convs.slice(0, 6).map((c) => ({
        label: `open ${c.partner_username}${unread[c.conversation_id] ? ` (${unread[c.conversation_id]})` : ''}`,
        cmd: `open ${c.partner_username}`,
      })),
    ]

  const prompt = chat ? `@${chat.partner_username} >` : `@${username} $`

  return (
    <div className="h-[100dvh] flex flex-col text-[13px] leading-relaxed" onClick={() => {
      if (!window.getSelection()?.toString()) inputEl.current?.focus()
    }}>
      <div ref={scroller} className="flex-1 overflow-y-auto px-3 pt-4 pb-2 space-y-0.5 break-words whitespace-pre-wrap">
        {lines.filter((l) => !l.expires || new Date(l.expires).getTime() > now).map((l) => {
          switch (l.kind) {
            case 'head': return <p key={l.id} className="font-bold glow tracking-wider">{l.text}</p>
            case 'cmd': return <p key={l.id}><span className="text-term-dim">{l.prompt} </span>{l.text}</p>
            case 'ok': return <p key={l.id} className="glow">{l.text}</p>
            case 'err': return <p key={l.id} className="text-danger">[ ERR ] {l.text}</p>
            case 'warn': return <p key={l.id} className="text-warn">[ WARN ] {l.text}</p>
            case 'dim': return <p key={l.id} className="text-term-dim">{l.text}</p>
            case 'msg': return (
              <p key={l.id}>
                <span className="text-[10px] text-term-dim">{l.ts ? hhmm(l.ts) : ''} </span>
                <span className={l.mine ? 'text-term-dim' : 'font-bold'}>{l.who}&gt; </span>
                <span className={l.bad ? 'text-warn' : ''}>{l.text}</span>
                {l.expires && <span className="text-[10px] text-term-faint"> ⏱</span>}
              </p>
            )
            default: return <p key={l.id}>{l.text}</p>
          }
        })}
        {chat && typing && <p className="text-term-dim">@{chat.partner_username} is typing…</p>}
        <form onSubmit={submit} className="flex items-center gap-2 pt-1">
          <span className="text-term-dim shrink-0 max-w-[45%] truncate">{prompt}</span>
          <input ref={inputEl} value={input} onChange={(e) => onType(e.target.value)} onKeyDown={onKey}
            autoFocus autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="send"
            maxLength={2000} aria-label="command"
            className="flex-1 min-w-0 bg-transparent text-base text-term caret-term" />
        </form>
      </div>

      <div className="flex gap-2 overflow-x-auto px-3 py-2 border-t border-term-faint [scrollbar-width:none]">
        {chips.map((c) => (
          <button key={c.label} type="button"
            onClick={(e) => {
              e.stopPropagation()
              if (c.fill) { setInput(c.cmd); inputEl.current?.focus() } else run(c.cmd)
            }}
            className="shrink-0 border border-term-faint text-term-dim hover:text-term hover:border-term-dim active:bg-term/10 px-2.5 py-1 text-xs transition">
            {c.label}
          </button>
        ))}
      </div>
    </div>
  )
}
