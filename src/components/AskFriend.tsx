import { useEffect, useState, type FormEvent } from 'react'
import { Shuffle } from 'lucide-react'
import { dropAsk, friendQuestions, makeAsk, waitingAsks, type Waiting } from '../lib/ask'
import { contactError } from '../lib/contacts'
import AnswerBox from './AnswerBox'
import Modal from './Modal'
import ShareLink from './ShareLink'

/** Pick a question, answer it, and send the link. The answer stays locked until the friend writes theirs. */
export default function AskFriend({ me, username, onClose }: { me: string; username: string; onClose: () => void }) {
  const [questions, setQuestions] = useState<string[] | null>(null)
  const [at, setAt] = useState(0)
  const [text, setText] = useState('')
  const [made, setMade] = useState<Waiting | null>(null)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const question = questions?.[at]

  useEffect(() => {
    Promise.all([friendQuestions(), waitingAsks(me)])
      .then(([q, w]) => { setQuestions(q); setWaiting(w) }).catch((e) => setError(contactError(e)))
  }, [me])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !question || !text.trim()) return
    setBusy(true)
    setError('')
    try { setMade(await makeAsk(me, question, text.trim())) } catch (err) { setError(contactError(err)) } finally { setBusy(false) }
  }
  async function drop(id: string) {
    try { await dropAsk(id); setWaiting((l) => l.filter((w) => w.id !== id)) } catch (e) { setError(contactError(e)) }
  }
  const words = (q: string) => `${username} answered: “${q}” Answer it to see what they said.`

  return (
    <Modal title={made ? 'Now send it' : 'Ask a friend'} onClose={onClose}>
      {made ? (
        <>
          <p className="asked">{made.question}</p>
          <p>Your answer is locked in. When your friend answers, both answers open and your chat starts.</p>
          <ShareLink link={made.link} text={words(made.question)} label="Send to a friend" main />
          <p className="help">This link works for one person, for a week.</p>
        </>
      ) : (
        <form className="stack" onSubmit={submit}>
          <div className="asked-row">
            <p className="asked" aria-live="polite">{question ?? (error ? '' : 'Getting the questions')}</p>
            {!!questions && questions.length > 1 && (
              <button type="button" className="icon-btn" aria-label="Another question" title="Another question" onClick={() => setAt((i) => (i + 1) % questions.length)}><Shuffle aria-hidden="true" /></button>
            )}
          </div>
          <AnswerBox value={text} onChange={setText} />
          <p className="help">You answer about them, they answer about you. Nobody sees anything until you’ve both answered.</p>
          <button type="submit" className="btn btn-primary" disabled={busy || !question || !text.trim()}>{busy ? 'Locking it' : 'Lock it and get my link'}</button>
        </form>
      )}
      {error && <p className="help help-error" role="alert">{error}</p>}
      {!made && waiting.length > 0 && (
        <section className="group">
          <h3>Still waiting for an answer</h3>
          <ul className="waiting">
            {waiting.map((w) => (
              <li key={w.id}>
                <p>{w.question}</p>
                <ShareLink link={w.link} text={words(w.question)} label="Send again" />
                <button type="button" className="btn btn-danger" onClick={() => void drop(w.id)}>Take it back</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Modal>
  )
}
