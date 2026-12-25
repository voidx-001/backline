import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, BadgeCheck, Info, RotateCcw, Timer } from 'lucide-react'
import type { PeerState } from '../lib/local'
import type { Msg } from '../lib/messages'
import type { Room } from '../lib/rooms'

export type ChatMsg = Msg & { status?: 'sending' | 'failed' }
export type LoadState = 'loading' | 'ready' | 'error'

const GROUP_MS = 5 * 60_000
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s)+$/u

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function dayLabel(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}

function timeLeft(iso: string, now: number) {
  const s = Math.max(1, Math.round((new Date(iso).getTime() - now) / 1000))
  if (s < 60) return `${s}s left`
  if (s < 3600) return `${Math.round(s / 60)}m left`
  return `${Math.round(s / 3600)}h left`
}

/** One to three emoji on their own are shown big, without a bubble. */
const isBigEmoji = (t: string) => t.length <= 40 && EMOJI.test(t) &&
  [...new Intl.Segmenter().segment(t.replace(/\s/g, ''))].length <= 3

export default function ChatView({
  partner, room, msgs, state, typing, peer, hasKey, timer, now, getDraft, onDraft, onSend, onRetry, onReload, onBack, onInfo,
}: {
  partner: string
  room: Room
  msgs: ChatMsg[]
  state: LoadState
  typing: boolean
  peer: PeerState | null
  hasKey: boolean
  timer: number | null
  now: number
  getDraft: () => string
  onDraft: (text: string) => void
  onSend: (text: string) => void
  onRetry: (m: ChatMsg) => void
  onReload: () => void
  onBack: () => void
  onInfo: () => void
}) {
  const [text, setText] = useState(getDraft)
  const [away, setAway] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const atEnd = useRef(true)
  const last = msgs.at(-1)

  // Stay at the newest message unless the reader has scrolled up. Your own message always scrolls.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && (atEnd.current || last?.status === 'sending')) el.scrollTop = el.scrollHeight
  }, [last?.id, last?.status, typing, state])

  useEffect(() => {
    if (state === 'ready' && window.matchMedia('(pointer: fine)').matches) composer.current?.focus()
  }, [state])

  function onScroll() {
    const el = scroller.current!
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    atEnd.current = gap < 80
    setAway(gap > 300)
  }

  function change(v: string) { setText(v); onDraft(v) }

  function submit(e?: FormEvent) {
    e?.preventDefault()
    const t = text.trim()
    if (!t || !hasKey || state !== 'ready') return
    onSend(t)
    change('')
    composer.current?.focus()
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
  }

  return (
    <section className="chat room" data-room={room} aria-label={`Chat with @${partner}`}>
      <header className="chat-head">
        <button type="button" className="icon-btn back" aria-label="Back to chats" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
        <button type="button" className="chat-who" onClick={onInfo} disabled={state !== 'ready'}>
          <span className="chat-name">{partner}</span>
          {peer === 'verified' && <BadgeCheck role="img" aria-label="Verified" />}
        </button>
        {timer !== null && <span className="timer-tag"><Timer role="img" aria-label="Messages disappear after" />{timer < 3600 ? `${timer / 60}m` : timer < 86400 ? `${timer / 3600}h` : `${timer / 86400}d`}</span>}
        <button type="button" className="icon-btn" aria-label="Chat details" onClick={onInfo} disabled={state !== 'ready'}><Info aria-hidden="true" /></button>
      </header>

      {state === 'ready' && peer === 'changed' && (
        <div className="notice" role="alert">
          <p>@{partner}’s key changed. It could be a new phone, or someone pretending to be them.</p>
          <button type="button" className="btn btn-small" onClick={onInfo}>Compare numbers</button>
        </div>
      )}
      {state === 'ready' && !hasKey && (
        <div className="notice" role="alert"><p>@{partner} needs to log in to Backline before you can message them.</p></div>
      )}

      <div ref={scroller} className="messages" onScroll={onScroll} role="log" aria-label="Messages" aria-busy={state === 'loading'} tabIndex={0}>
        {state === 'loading' && <div className="skeleton" aria-label="Loading messages"><i /><i /><i /><i /></div>}
        {state === 'error' && (
          <div className="room-empty">
            <h2>This chat didn’t load</h2>
            <p>Check your connection and try again.</p>
            <button type="button" className="btn" onClick={onReload}>Try again</button>
          </div>
        )}
        {state === 'ready' && msgs.length === 0 && (
          <div className="room-empty">
            <h2>Say hi to {partner}</h2>
            <p>Only the two of you can read what’s sent here.</p>
          </div>
        )}
        {state === 'ready' && msgs.length > 0 && (
          <ol className="thread">
            {msgs.map((m, i) => {
              const prev = msgs[i - 1]
              const next = msgs[i + 1]
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
              const joins = (a?: ChatMsg, b?: ChatMsg) => !!a && !!b && a.mine === b.mine &&
                new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString() &&
                new Date(b.created_at).getTime() - new Date(a.created_at).getTime() < GROUP_MS
              const first = !joins(prev, m)
              const end = !joins(m, next)
              const big = m.ok && isBigEmoji(m.text)
              return (
                <li key={m.id} className={`msg ${m.mine ? 'mine' : 'theirs'}${first ? ' first' : ''}${end ? ' end' : ''}${m.status ? ` ${m.status}` : ''}`}>
                  {newDay && <p className="day">{dayLabel(m.created_at)}</p>}
                  <p className={big ? 'emoji' : m.ok ? 'bubble' : 'bubble unreadable'}>
                    <span className="visually-hidden">{m.mine ? 'You' : partner}: </span>{m.text}
                  </p>
                  {m.status === 'failed'
                    ? <button type="button" className="retry" onClick={() => onRetry(m)}><RotateCcw aria-hidden="true" />Not sent. Try again</button>
                    : (end || m.expires_at || m.odd) && (
                      <p className="meta">
                        {m.status === 'sending' ? 'Sending' : <time dateTime={m.created_at}>{clock(m.created_at)}</time>}
                        {m.odd && <span title="Sent with an older key this device hasn’t seen before">Older key</span>}
                        {m.expires_at && <span><Timer aria-hidden="true" />{timeLeft(m.expires_at, now)}</span>}
                      </p>
                    )}
                </li>
              )
            })}
          </ol>
        )}
        {typing && <p className="typing" role="status"><span className="visually-hidden">{partner} is typing</span><i /><i /><i /></p>}
      </div>

      <form className="composer" onSubmit={submit}>
        {away && (
          <button type="button" className="icon-btn to-end" aria-label="Jump to newest message"
            onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}><ArrowDown aria-hidden="true" /></button>
        )}
        <textarea ref={composer} rows={1} value={text} name="message" aria-label={`Message @${partner}`} placeholder="Message"
          maxLength={2000} enterKeyHint="send" autoComplete="off" disabled={state !== 'ready' || !hasKey}
          onChange={(e) => change(e.target.value)} onKeyDown={onKey} />
        <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || state !== 'ready' || !hasKey}><ArrowUp aria-hidden="true" /></button>
      </form>
    </section>
  )
}
