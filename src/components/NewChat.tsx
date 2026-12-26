import { useState, type FormEvent } from 'react'
import { contactError } from '../lib/contacts'
import { readCode, readName } from '../lib/invite'
import InviteCard from './InviteCard'
import Modal from './Modal'

export default function NewChat({ username, accepting, onAccepting, onConnect, onClose }: {
  username: string
  accepting: boolean
  onAccepting: (on: boolean) => void
  onConnect: (username: string, code?: string) => Promise<void>
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const name = readName(value)
    if (!name) return setError('Usernames are 3 to 20 letters, numbers or underscores.')
    setBusy(true)
    setError('')
    try { await onConnect(name, readCode(value)) } catch (err) { setError(contactError(err)); setBusy(false) }
  }

  return (
    <Modal title="Add a friend" onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="friend">Their username or invite link</label>
          <input id="friend" name="friend" value={value} autoFocus maxLength={200}
            onChange={(e) => { setValue(e.target.value); setError('') }}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            aria-invalid={!!error} aria-describedby="friend-help" />
          <p id="friend-help" className={error ? 'help help-error' : 'help'} role={error ? 'alert' : undefined}>
            {error || 'They get a request, and the chat opens when they accept. With their invite link it opens straight away.'}
          </p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending' : 'Send a request'}</button>
      </form>
      <section className="group">
        <h3>Or invite them</h3>
        <p className="help">They open your link, or point their camera at the code, and your chat starts.</p>
        <InviteCard username={username} accepting={accepting} onAccepting={onAccepting} />
      </section>
    </Modal>
  )
}
