import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Flag } from 'lucide-react'
import { contactError } from '../lib/contacts'
import { countdown } from '../lib/crowd'
import { readNight, sendNight, type NightMsg, type Paired } from '../lib/night'
import { defaultRoom } from '../lib/rooms'
import Composer from './Composer'
import Thread, { type ChatMsg } from './Thread'

const POLL = 1500

/** One short chat with a stranger. The bar under the name empties as the time runs out. */
export default function NightChat({ uid, view, seconds, now, offline, busy, onMsgs, onKeep, onSkip, onReport }: {
  uid: string
  view: Paired
  seconds: number
  /** the server's clock */
  now: number
  offline: boolean
  busy: boolean
  onMsgs: (msgs: NightMsg[]) => void
  onKeep: () => void
  onSkip: () => void
  onReport: () => void
}) {
  const [rows, setRows] = useState<NightMsg[]>([])
  const [pending, setPending] = useState<ChatMsg[]>([])
  const [error, setError] = useState('')
  const [first] = useState(view) // the parent hands over a new object on every check; the chat itself never changes
  const sending = useRef(0)
  const seq = useRef(0)
  const newest = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const left = new Date(view.ends_at).getTime() - now
  const over = left <= 0

  useEffect(() => {
    let live = true
    let t: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        // Look back a little: two messages sent together can be saved out of order.
        const got = await readNight(uid, first, Math.max(0, newest.current - 20))
        if (!live) return
        setError('')
        // Your own message shows as "sending" until its own request finishes.
        const fresh = got.filter((m) => !m.mine || !sending.current)
        newest.current = Math.max(newest.current, ...fresh.map((m) => m.id))
        setRows((l) => (fresh.every((m) => l.some((x) => x.id === m.id)) ? l : merge(l, fresh)))
      } catch (e) { if (live && /another device/.test(String(e))) setError(contactError(e)) }
      if (live) t = setTimeout(poll, POLL)
    }
    void poll()
    return () => { live = false; clearTimeout(t) }
  }, [uid, first])

  useEffect(() => { onMsgs(rows) }, [rows, onMsgs])

  const lastPending = pending.at(-1)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && (atEnd.current || lastPending?.status === 'sending') && (rows.length || lastPending)) el.scrollTop = el.scrollHeight
  }, [rows, lastPending, over])

  async function deliver(m: ChatMsg) {
    sending.current++
    try {
      const id = await sendNight(uid, first, m.text)
      setRows((l) => merge(l, [{ id, mine: true, text: m.text, ok: true, created_at: m.created_at }]))
      setPending((l) => l.filter((x) => x.id !== m.id))
    } catch { setPending((l) => l.map((x) => (x.id === m.id ? { ...x, status: 'failed' } : x))) } finally { sending.current-- }
  }
  function send(text: string) {
    const m: ChatMsg = { id: `local-${++seq.current}`, mine: true, text, ok: true, status: 'sending', created_at: new Date(now).toISOString(), expires_at: null }
    setPending((l) => [...l, m])
    void deliver(m)
  }
  function retry(m: ChatMsg) {
    setPending((l) => l.map((x) => (x.id === m.id ? { ...x, status: 'sending' } : x)))
    void deliver(m)
  }

  const msgs: ChatMsg[] = [...rows.map((m) => ({ ...m, id: String(m.id), expires_at: null })), ...pending]

  return (
    <main className="chat night-chat room" data-room={defaultRoom(view.pair)}>
      <header className="chat-head">
        <h1 className="chat-name">{view.nick}</h1>
        <button type="button" className="icon-btn" aria-label={`Report ${view.nick}`} onClick={onReport}><Flag aria-hidden="true" /></button>
        <button type="button" className="btn btn-small" disabled={busy} onClick={onSkip}>Skip</button>
      </header>
      <div className="night-time">
        <div className="fuse" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, Math.max(0, left / 1000 / seconds))})` }} /></div>
        <p role="timer">{countdown(left)}</p>
      </div>
      {(offline || error) && <div className="notice" role="alert"><p>{error || 'You’re offline. If it lasts more than 15 seconds, this chat ends.'}</p></div>}

      <div ref={scroller} className="messages" role="log" aria-label="Messages" tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
        <div className="question">
          <p>You both got this one</p>
          <h2>{view.question}</h2>
          <p>You’re {view.my_nick} tonight. {view.nick} can’t see your username.</p>
        </div>
        {msgs.length > 0 && <Thread msgs={msgs} partner={view.nick} now={now} onRetry={retry} />}
      </div>

      <div className={over ? 'keep keep-over' : 'keep'}>
        {over && <h2 role="alert">Time’s up</h2>}
        <p>{view.i_kept
          ? `You tapped Keep. ${view.nick} only finds out if they keep it too.`
          : over ? 'Keep it and you both get names. If one of you doesn’t, it’s deleted.' : 'Want to keep talking after this?'}</p>
        {!view.i_kept && <button type="button" className="btn btn-primary" disabled={busy} onClick={onKeep}>Keep this chat</button>}
        {over && !view.i_kept && <button type="button" className="btn" disabled={busy} onClick={onSkip}>Let it go</button>}
      </div>
      {!over && <Composer label={`Message ${view.nick}`} disabled={!!error} onSend={send} />}
    </main>
  )
}

const merge = (a: NightMsg[], b: NightMsg[]) =>
  [...a, ...b.filter((m) => !a.some((x) => x.id === m.id))].sort((x, y) => x.id - y.id)
