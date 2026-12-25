import { useState, type FormEvent } from 'react'
import { contactError } from '../lib/contacts'
import { REASONS, type Evidence, type Reason } from '../lib/report'
import Modal from './Modal'

/** Shows exactly what will be sent. Nothing leaves the device until the button is pressed. */
export default function ReportForm({ name, items, onSend, onClose }: {
  name: string
  items: Evidence
  onSend: (why: Reason, words: string, items: Evidence) => Promise<void>
  onClose: () => void
}) {
  const [why, setWhy] = useState<Reason | null>(null)
  const [words, setWords] = useState('')
  const [include, setInclude] = useState(items.length > 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const n = items.length

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!why) return setError('Pick what happened first.')
    setBusy(true)
    setError('')
    try { await onSend(why, words, include ? items : []) } catch (e) { setError(contactError(e)); setBusy(false) }
  }

  return (
    <Modal title={`Report ${name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p>This blocks {name} and deletes the chat for both of you. They aren’t told who reported them.</p>
        <fieldset className="group">
          <legend>What happened?</legend>
          <div className="reasons">
            {REASONS.map(([id, label]) => (
              <label key={id} className="check"><input type="radio" name="why" value={id} checked={why === id} onChange={() => { setWhy(id); setError('') }} />{label}</label>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor="words">Anything to add? Optional</label>
          <input id="words" name="words" value={words} maxLength={500} autoComplete="off" onChange={(e) => setWords(e.target.value)} />
        </div>
        {n > 0 && (
          <section className="group">
            <label className="switch-row">
              <span><strong>Include the chat</strong><span className="help">Messages are private, so we only see them if you send them.</span></span>
              <input type="checkbox" role="switch" className="switch" checked={include} onChange={(e) => setInclude(e.target.checked)} />
            </label>
            {include && (
              <ol className="evidence" tabIndex={0} aria-label="Messages that will be sent">
                {items.map((m, i) => <li key={i}><strong>{m.mine ? 'You' : name}</strong> {m.text}</li>)}
              </ol>
            )}
          </section>
        )}
        {error && <p className="help help-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Sending' : include ? `Report and send ${n === 1 ? '1 message' : `${n} messages`}` : 'Report without messages'}
        </button>
      </form>
    </Modal>
  )
}
