import { RotateCcw, Timer } from 'lucide-react'
import type { Msg } from '../lib/messages'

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

export default function Thread({ msgs, partner, now, newFrom, onRetry }: {
  msgs: ChatMsg[]
  partner: string
  now: number
  /** the first message they haven't seen: a line goes above it */
  newFrom?: string | null
  onRetry: (m: ChatMsg) => void
}) {
  return (
    <ol className="thread">
      {msgs.map((m, i) => {
        const prev = msgs[i - 1]
        const next = msgs[i + 1]
        const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
        const joins = (a?: ChatMsg, b?: ChatMsg) => !!a && !!b && a.mine === b.mine && b.id !== newFrom &&
          new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString() &&
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime() < GROUP_MS
        const first = !joins(prev, m)
        const end = !joins(m, next)
        const big = m.ok && isBigEmoji(m.text)
        return (
          <li key={m.id} className={`msg ${m.mine ? 'mine' : 'theirs'}${first ? ' first' : ''}${end ? ' end' : ''}${m.status ? ` ${m.status}` : ''}`}>
            {newDay && <p className="day">{dayLabel(m.created_at)}</p>}
            {m.id === newFrom && <p className="new-line">New messages</p>}
            <p className={big ? 'emoji' : m.ok ? 'bubble' : 'bubble unreadable'}>
              <span className="visually-hidden">{m.mine ? 'You' : partner}: </span>{m.text}
            </p>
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
