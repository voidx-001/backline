import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Copy, Reply, RotateCcw, SmilePlus, Timer } from 'lucide-react'
import type { Msg } from '../lib/messages'
import { REACTIONS, type Reactions } from '../lib/reactions'

export type ChatMsg = Msg & { status?: 'sending' | 'failed' }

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

type Actions = {
  /** null when they aren't switched on */
  reactions: Reactions | null
  /** undefined takes your reaction away */
  onReact: (m: ChatMsg, pick: number | undefined) => void
  onReply: (m: ChatMsg) => void
}

const DOUBLE_TAP = 260

/** Go to the message a reply answers, and point it out. */
function showMessage(id: string) {
  const el = document.getElementById(`m-${id}`)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el?.querySelector('.bubble, .emoji')?.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], { duration: 700, delay: 250 })
}

/** What you can do with one message. Opens under it. */
function Menu({ m, mine, actions, onClose }: { m: ChatMsg; mine: number | undefined; actions: Actions; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    el.current?.scrollIntoView({ block: 'nearest' })
    el.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  return (
    <div ref={el} className="menu" role="group" aria-label="React or reply">
      {actions.reactions && (
        <div className="picks">
          {REACTIONS.map(([emoji, name], i) => (
            <button key={name} type="button" aria-label={name} aria-pressed={mine === i} onClick={() => { actions.onReact(m, mine === i ? undefined : i); onClose() }}>{emoji}</button>
          ))}
        </div>
      )}
      <div className="btn-row">
        <button type="button" className="btn btn-small" onClick={() => { onClose(); actions.onReply(m) }}><Reply aria-hidden="true" />Reply</button>
        <button type="button" className="btn btn-small" onClick={() => { void navigator.clipboard.writeText(m.text).catch(() => {}); onClose() }}><Copy aria-hidden="true" />Copy</button>
      </div>
    </div>
  )
}

export default function Thread({ msgs, partner, now, newFrom, actions, onRetry }: {
  msgs: ChatMsg[]
  partner: string
  now: number
  /** the first message they haven't seen: a line goes above it */
  newFrom?: string | null
  /** left out where messages can't be answered, like night chats */
  actions?: Actions
  onRetry: (m: ChatMsg) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const tap = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  // Messages already here when the chat opened; anything of theirs after that eases in.
  const [base] = useState(() => new Set(msgs.map((m) => m.id)))
  // Swipe a message to the right to reply to it (touch only; up and down still scrolls).
  const drag = useRef<{ id: string; x: number; y: number; el: HTMLElement; on: boolean } | null>(null)
  const swiped = useRef(0)

  // Tapping anywhere else, or Escape, closes the menu.
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.(`[id="m-${open}"]`)) setOpen(null) }
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(null)
      document.getElementById(`m-${open}`)?.querySelector<HTMLElement>('.act')?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  useEffect(() => () => clearTimeout(tap.current?.timer), [])

  function dragStart(e: ReactPointerEvent<HTMLDivElement>, m: ChatMsg) {
    if (e.pointerType !== 'touch' || !actions || !canAct(m)) return
    drag.current = { id: m.id, x: e.clientX, y: e.clientY, el: e.currentTarget, on: false }
  }
  function dragMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return } // scrolling
      if (dx < 10) return
      d.on = true
      d.el.setPointerCapture(e.pointerId)
      d.el.classList.add('dragging')
    }
    const x = Math.max(0, Math.min(dx, 84))
    d.el.style.transform = `translateX(${x}px)`
    d.el.classList.toggle('armed', x >= 60)
  }
  function dragEnd() {
    const d = drag.current
    drag.current = null
    if (!d?.on) return
    const armed = d.el.classList.contains('armed')
    d.el.classList.remove('dragging', 'armed')
    d.el.style.transform = ''
    swiped.current = Date.now()
    const m = armed && msgs.find((x) => x.id === d.id)
    if (m) actions!.onReply(m)
  }

  /** One tap opens the menu, two give a heart. */
  function onTap(m: ChatMsg) {
    if (!actions || Date.now() - swiped.current < 400) return
    const again = tap.current?.id === m.id
    clearTimeout(tap.current?.timer)
    tap.current = null
    if (again && actions.reactions) {
      window.getSelection()?.removeAllRanges() // a double click also selects the word
      setOpen(null)
      actions.onReact(m, actions.reactions[m.id]?.mine === 0 ? undefined : 0)
      return
    }
    if (!window.getSelection()?.isCollapsed) return // they're selecting text
    tap.current = { id: m.id, timer: setTimeout(() => { tap.current = null; setOpen((o) => (o === m.id ? null : m.id)) }, DOUBLE_TAP) }
  }

  // One stop for the Tab key; the arrows move between messages.
  function onKey(e: KeyboardEvent) {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!step || !(e.target as Element).matches('.act')) return
    const all = [...list.current!.querySelectorAll<HTMLElement>('.act')]
    e.preventDefault()
    all[all.indexOf(e.target as HTMLElement) + step]?.focus()
  }

  const canAct = (m: ChatMsg) => !!actions && m.ok && !m.status
  const lastAct = msgs.findLast(canAct)?.id

  return (
    <ol ref={list} className="thread" onKeyDown={onKey}>
      {msgs.map((m, i) => {
        const prev = msgs[i - 1]
        const next = msgs[i + 1]
        const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
        const joins = (a?: ChatMsg, b?: ChatMsg) => !!a && !!b && a.mine === b.mine && b.id !== newFrom &&
          new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString() &&
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime() < GROUP_MS
        const first = !joins(prev, m)
        const end = !joins(m, next)
        const big = m.ok && !m.reply && isBigEmoji(m.text)
        const acts = canAct(m)
        const r = actions?.reactions?.[m.id]
        const picked = [...new Set([r?.mine, r?.theirs])].filter((p) => p !== undefined)
        const answered = m.reply ? msgs.find((x) => x.id === m.reply) : undefined
        return (
          <li key={m.id} id={`m-${m.id}`} className={`msg ${m.mine ? 'mine' : 'theirs'}${first ? ' first' : ''}${end ? ' end' : ''}${m.status ? ` ${m.status}` : ''}${!m.mine && !base.has(m.id) ? ' arrived' : ''}`}>
            {newDay && <p className="day">{dayLabel(m.created_at)}</p>}
            {m.id === newFrom && <p className="new-line">New messages</p>}
            <div className="line" onPointerDown={(e) => dragStart(e, m)} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd}>
              <div className={big ? 'emoji' : m.ok ? 'bubble' : 'bubble unreadable'} onClick={acts ? () => onTap(m) : undefined}>
                <span className="visually-hidden">{m.mine ? 'You' : partner}: </span>
                {m.reply && (answered
                  ? (
                    <button type="button" className="quote" onClick={(e) => { e.stopPropagation(); showMessage(answered.id) }}>
                      <span className="visually-hidden">In reply to </span><strong>{answered.mine ? 'You' : partner}</strong><span>{answered.text}</span>
                    </button>
                  )
                  : <span className="quote quote-gone">Replied to a message that isn’t here any more</span>)}
                {m.text}
              </div>
              {acts && (
                <button type="button" className="act" aria-label="React or reply" aria-expanded={open === m.id} tabIndex={m.id === lastAct ? 0 : -1}
                  onClick={() => setOpen((o) => (o === m.id ? null : m.id))}>{actions!.reactions ? <SmilePlus aria-hidden="true" /> : <Reply aria-hidden="true" />}</button>
              )}
            </div>
            {picked.length > 0 && acts && (
              <button type="button" className="reacts" tabIndex={-1} onClick={() => setOpen((o) => (o === m.id ? null : m.id))}
                aria-label={[r?.mine !== undefined && `You: ${REACTIONS[r.mine][1]}`, r?.theirs !== undefined && `${partner}: ${REACTIONS[r.theirs][1]}`].filter(Boolean).join(', ')}>
                {picked.map((p) => <span key={p}>{REACTIONS[p][0]}</span>)}
                {r?.mine !== undefined && r.mine === r.theirs && <b>2</b>}
              </button>
            )}
            {open === m.id && acts && <Menu m={m} mine={r?.mine} actions={actions!} onClose={() => setOpen(null)} />}
            {m.status === 'failed'
              ? <button type="button" className="retry" onClick={() => onRetry(m)}><RotateCcw aria-hidden="true" />Not sent. Try again</button>
              : (end || m.expires_at || m.odd || m.written) && (
                <p className="meta">
                  {m.status === 'sending' ? 'Sending' : <time dateTime={m.created_at}>{clock(m.created_at)}</time>}
                  {m.odd && <span title="Sent with an older key this device hasn’t seen before">Older key</span>}
                  {m.written && <span title="The server gives a different time for this message">Written {new Date(m.written).toLocaleDateString([], { day: 'numeric', month: 'short' })}, {clock(m.written)}</span>}
                  {m.expires_at && <span><Timer aria-hidden="true" />{timeLeft(m.expires_at, now)}</span>}
                </p>
              )}
          </li>
        )
      })}
    </ol>
  )
}
