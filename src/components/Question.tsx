import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { contactError } from '../lib/contacts'
import { answerQuestion, chatQuestions, clearQuestions, markQuestionSeen, type Questions, type Round } from '../lib/questions'
import AnswerBox from './AnswerBox'
import Modal from './Modal'

function Answers({ round, partner }: { round: Round; partner: string }) {
  return (
    <div className="answers">
      <p className="who">{partner}</p><p className="bubble">{round.theirs}</p>
      <p className="who mine">You</p><p className="bubble mine">{round.mine}</p>
    </div>
  )
}

/** Today's question, at the top of a chat. Tapping it opens the answers. */
export default function Question({ me, conv, partner, signal, canNudge, onNudge, onChange }: {
  me: string
  conv: string
  partner: string
  /** changes when someone has answered */
  signal: string
  canNudge: boolean
  onNudge: () => void
  /** I answered, or saw both answers */
  onChange: (answered: boolean) => void
}) {
  const [data, setData] = useState<Questions | null>(null)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [nudged, setNudged] = useState(false)
  const [clearing, setClearing] = useState(false)

  const load = useCallback(async () => setData(await chatQuestions(conv, me, partner)), [conv, me, partner])
  // Without it the chat still works, and the next change tries again.
  useEffect(() => { void Promise.resolve().then(load).catch(() => {}) }, [load, signal])

  const now = data?.now
  const both = !!now?.mine && !!now.theirs
  const seen = open && both ? now.id : null
  useEffect(() => { if (seen) { markQuestionSeen(me, conv, seen); onChange(false) } }, [seen]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!data || !now) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !text.trim()) return
    setBusy(true)
    setError('')
    try {
      await answerQuestion(now!.id, me, partner, text.trim())
      setText('')
      await load()
      onChange(true)
    } catch (err) { setError(contactError(err)) } finally { setBusy(false) }
  }
  async function clear() {
    setError('')
    try { await clearQuestions(conv); setClearing(false); setOpen(false); await load(); onChange(false) } catch (e) { setError(contactError(e)) }
  }

  const status = both ? 'You both answered' : now.mine ? `Waiting for ${partner}` : now.answered ? `${partner} answered. Your turn` : 'Today’s question'
  return (
    <>
      <button type="button" className={`today${!now.mine && now.answered ? ' today-turn' : ''}`} onClick={() => setOpen(true)}>
        <span className="today-status">{status}</span>
        <span className="today-question">{now.question}</span>
      </button>
      {/* Outside the chat, so the sheet doesn't take the room's colours. */}
      {open && createPortal(
        <Modal title={both || now.mine ? 'Your answers' : 'Today’s question'} onClose={() => { setOpen(false); setClearing(false); setError('') }}>
          <p className="asked">{now.question}</p>
          {both ? <Answers round={now} partner={partner} /> : now.mine ? (
            <>
              <div className="answers"><p className="who mine">You</p><p className="bubble mine">{now.mine}</p></div>
              <p className="help">You’ll both see both answers once {partner} has written theirs.</p>
              {canNudge && <button type="button" className="btn" disabled={nudged} onClick={() => { onNudge(); setNudged(true) }}>{nudged ? 'Told them' : `Tell ${partner} it’s their turn`}</button>}
            </>
          ) : (
            <form className="stack" onSubmit={submit}>
              <AnswerBox value={text} onChange={setText} />
              <p className="help">{now.answered ? `${partner} already answered. You’ll see it as soon as yours is in.` : `${partner} sees it only after answering too.`} You can’t change it afterwards.</p>
              <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>{busy ? 'One sec' : 'Lock in my answer'}</button>
            </form>
          )}
          {error && <p className="help help-error" role="alert">{error}</p>}
          {data.past.length > 0 && (
            <section className="group">
              <h3>Before</h3>
              <ul className="waiting">{data.past.map((r) => <li key={r.id}><p>{r.question}</p><Answers round={r} partner={partner} /></li>)}</ul>
            </section>
          )}
          {(both || data.past.length > 0) && (clearing ? (
            <div className="btn-row">
              <button type="button" className="btn btn-danger" onClick={() => void clear()}>Delete for both of us</button>
              <button type="button" className="btn" onClick={() => setClearing(false)}>Keep them</button>
            </div>
          ) : <button type="button" className="btn btn-quiet" onClick={() => setClearing(true)}>Clear our answers</button>)}
        </Modal>, document.body,
      )}
    </>
  )
}
