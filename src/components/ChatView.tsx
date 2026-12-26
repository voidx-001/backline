import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, BadgeCheck, Info, Timer, X } from 'lucide-react'
import type { PeerState } from '../lib/local'
import type { Room } from '../lib/rooms'
import Composer from './Composer'
import Thread, { type ChatMsg } from './Thread'

export type LoadState = 'loading' | 'ready' | 'error'

export default function ChatView({
  partner, room, msgs, state, typing, peer, hasKey, timer, now, getDraft, onDraft, onSend, onRetry, onReload, onBack, onInfo, onAcceptKey,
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
  /** they've read the key warning and want to carry on */
  onAcceptKey: () => void
}) {
  const [away, setAway] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const last = msgs.at(-1)

  // Stay at the newest message unless the reader has scrolled up. Your own message always scrolls.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && (atEnd.current || last?.status === 'sending')) el.scrollTop = el.scrollHeight
  }, [last?.id, last?.status, typing, state])

  function onScroll() {
    const el = scroller.current!
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    atEnd.current = gap < 80
    setAway(gap > 300)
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
          <button type="button" className="icon-btn" aria-label="Dismiss this warning" onClick={onAcceptKey}><X aria-hidden="true" /></button>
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
          <Thread msgs={msgs} partner={partner} now={now} onRetry={onRetry} />
        )}
        {typing && <p className="typing" role="status"><span className="visually-hidden">{partner} is typing</span><i /><i /><i /></p>}
      </div>

      <Composer label={`Message @${partner}`} disabled={state !== 'ready' || !hasKey} initial={getDraft()} onText={onDraft} onSend={onSend}>
        {away && (
          <button type="button" className="icon-btn to-end" aria-label="Jump to newest message"
            onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}><ArrowDown aria-hidden="true" /></button>
        )}
      </Composer>
    </section>
  )
}
