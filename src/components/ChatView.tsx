import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, BadgeCheck, Info, Timer, X } from 'lucide-react'
import type { PeerState } from '../lib/local'
import type { Room } from '../lib/rooms'
import type { Reactions } from '../lib/reactions'
import Block from './Block'
import Composer from './Composer'
import Thread, { type ChatMsg } from './Thread'

export type LoadState = 'loading' | 'ready' | 'error'

const STANDALONE = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export default function ChatView({
  partner, room, question, msgs, newFrom, reactions, state, typing, peer, hasKey, timer, now, getDraft, onDraft, onSend, onReact, onRetry, onReload, onBack, onInfo, onAcceptKey,
}: {
  partner: string
  room: Room
  /** today's question */
  question?: ReactNode
  msgs: ChatMsg[]
  /** where the new messages start, if there are any */
  newFrom: string | null
  /** null when they aren't switched on */
  reactions: Reactions | null
  state: LoadState
  typing: boolean
  peer: PeerState | null
  hasKey: boolean
  timer: number | null
  now: number
  getDraft: () => string
  onDraft: (text: string) => void
  onSend: (text: string, reply?: string) => void
  onReact: (m: ChatMsg, pick: number | undefined) => void
  onRetry: (m: ChatMsg) => void
  onReload: () => void
  onBack: () => void
  onInfo: () => void
  /** they've read the key warning and want to carry on */
  onAcceptKey: () => void
}) {
  const [place, setPlace] = useState<'end' | 'near' | 'far'>('end')
  const [seen, setSeen] = useState<string>() // the newest message last time they were at the end
  const placed = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const last = msgs.at(-1)
  const [reply, setReply] = useState<string | null>(null)
  const answered = reply ? msgs.find((m) => m.id === reply) : undefined // gone if it disappeared meanwhile

  // Stay at the newest message unless the reader has scrolled up. Your own message always scrolls.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (state === 'ready' && !placed.current) {
      placed.current = true
      el.scrollTop = el.scrollHeight
      // More new messages than fit: start at the first one, not the last.
      const line = el.querySelector('.new-line')
      const above = line ? el.getBoundingClientRect().top + 24 - line.getBoundingClientRect().top : 0
      if (above > 0) el.scrollTop -= above
      atEnd.current = above < 80
      return
    }
    if ((atEnd.current || last?.status === 'sending')) el.scrollTop = el.scrollHeight
  }, [last?.id, last?.status, typing, state, reactions, reply])

  // Less room, like when the keyboard or today's question appears: stay at the newest message.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const watch = new ResizeObserver(() => { if (atEnd.current) el.scrollTop = el.scrollHeight })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  function onScroll() {
    const el = scroller.current!
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    atEnd.current = gap < 80
    setPlace(gap < 80 ? 'end' : gap > 300 ? 'far' : 'near')
    if (gap < 80) setSeen(last?.id)
  }

  const fresh = place !== 'end' && !!last && !last.mine && last.id !== seen

  // From the Home Screen there's no browser back gesture, so a swipe from the left edge goes back to the chats.
  // (In a browser tab the browser's own swipe already does it, through the back button handling.)
  const edge = useRef<{ x: number; y: number; on: boolean } | null>(null)
  const section = useRef<HTMLElement>(null)
  function edgeStart(e: ReactPointerEvent) {
    if (e.pointerType !== 'touch' || e.clientX > 28 || !STANDALONE() || window.matchMedia('(min-width: 60rem)').matches) return
    edge.current = { x: e.clientX, y: e.clientY, on: false }
  }
  function edgeMove(e: ReactPointerEvent) {
    const d = edge.current
    const el = section.current
    if (!d || !el) return
    const dx = e.clientX - d.x
    if (!d.on) {
      if (Math.abs(e.clientY - d.y) > 12 && Math.abs(e.clientY - d.y) > dx) { edge.current = null; return }
      if (dx < 8) return
      d.on = true
      el.setPointerCapture(e.pointerId)
      el.closest('.app')?.setAttribute('data-peek', '')
      el.classList.add('dragging')
    }
    el.style.transform = `translateX(${Math.max(0, dx)}px)`
  }
  function edgeEnd(e: ReactPointerEvent) {
    const d = edge.current
    const el = section.current
    edge.current = null
    if (!d?.on || !el) return
    el.classList.remove('dragging')
    const gone = e.clientX - d.x > el.clientWidth * 0.3
    el.style.transform = gone ? 'translateX(100%)' : ''
    let done = false
    const settle = () => { if (done) return; done = true; el.closest('.app')?.removeAttribute('data-peek'); if (gone) onBack() }
    el.addEventListener('transitionend', settle, { once: true })
    setTimeout(settle, 320) // no transition with Reduce Motion, or when it hardly moved
  }

  return (
    <section ref={section} className="chat room" data-room={room} aria-label={`Chat with @${partner}`}
      onPointerDown={edgeStart} onPointerMove={edgeMove} onPointerUp={edgeEnd} onPointerCancel={edgeEnd}>
      <header className="chat-head">
        <button type="button" className="icon-btn back" aria-label="Back to chats" onClick={onBack}><ArrowLeft aria-hidden="true" /></button>
        <button type="button" className="chat-who" onClick={onInfo} disabled={state !== 'ready'}>
          <Block name={partner} room={room} className="block-sm" />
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

      {state === 'ready' && hasKey && question}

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
          <Thread key={partner} msgs={msgs} partner={partner} now={now} newFrom={newFrom} onRetry={onRetry} actions={{ reactions, onReact, onReply: (m) => setReply(m.id) }} />
        )}
        {typing && <p className="typing" role="status"><span className="visually-hidden">{partner} is typing</span><i /><i /><i /></p>}
      </div>

      <Composer label={`Message @${partner}`} disabled={state !== 'ready' || !hasKey} initial={getDraft()} onText={onDraft}
        replying={answered && { id: answered.id, name: answered.mine ? 'yourself' : partner, text: answered.text, onCancel: () => setReply(null) }}
        onSend={(text) => { onSend(text, answered?.id); setReply(null) }}>
        {(fresh || place === 'far') && (
          <button type="button" className={fresh ? 'btn btn-small to-end to-new' : 'icon-btn to-end'} aria-label={fresh ? undefined : 'Jump to newest message'}
            onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}>{fresh && 'New messages'}<ArrowDown aria-hidden="true" /></button>
        )}
      </Composer>
    </section>
  )
}
