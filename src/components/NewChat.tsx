import { useState, type FormEvent } from 'react'
import { contactError } from '../lib/contacts'
import { USERNAME_RE } from '../lib/supabase'
import Modal from './Modal'

export default function NewChat({ onConnect, onClose }: { onConnect: (username: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const name = value.trim().replace(/^@/, '').toLowerCase()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!USERNAME_RE.test(name)) return setError('Usernames are 3 to 20 letters, numbers or underscores.')
    setBusy(true)
    setError('')
    try { await onConnect(name) } catch (err) { setError(contactError(err)); setBusy(false) }
  }

  return (
    <Modal title="Add a friend" onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="friend">Their exact username</label>
          <input id="friend" name="friend" value={value} autoFocus maxLength={21}
            onChange={(e) => { setValue(e.target.value); setError('') }}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            aria-invalid={!!error} aria-describedby="friend-help" />
          <p id="friend-help" className={error ? 'help help-error' : 'help'} role={error ? 'alert' : undefined}>
            {error || 'The chat opens straight away.'}
          </p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Finding them' : 'Start chatting'}</button>
      </form>
    </Modal>
  )
}
