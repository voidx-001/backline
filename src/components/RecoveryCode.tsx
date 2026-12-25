import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy } from 'lucide-react'
import { contactError } from '../lib/contacts'
import { codeSaved, ensureIdentity, replaceKey } from '../lib/identity'
import Modal from './Modal'

/** Shows the code once. Typing its last four characters proves it was saved, then this device forgets it. */
export default function RecoveryCode({ me, onChanged, onClose }: { me: string; onChanged: (rekeyed: boolean) => void; onClose: () => void }) {
  const [code, setCode] = useState<string | null>()
  const [typed, setTyped] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { ensureIdentity(me).then((r) => setCode(r.identity.code ?? null)).catch((e) => setError(contactError(e))) }, [me])

  async function make() {
    if (busy) return
    setBusy(true)
    setError('')
    try { setCode((await replaceKey(me)).code ?? null); onChanged(true) } catch (e) { setError(contactError(e)) } finally { setBusy(false) }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(code!); setCopied(true) } catch { setError('Couldn’t copy. Write it down instead.') }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (typed.trim().toUpperCase() !== code!.slice(-4)) return setError('That doesn’t match the last 4 characters.')
    try { await codeSaved(me); onChanged(false); onClose() } catch (err) { setError(contactError(err)) }
  }

  return (
    <Modal title="Recovery code" onClose={onClose}>
      {code === null && (
        <>
          <p>If you lose this phone, a recovery code is the only way to open your chats on a new one.</p>
          <p className="help">Making one gives you a new key. Your chats stay, any earlier code stops working, and friends will see that your key changed.</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={make}>{busy ? 'Making it' : 'Make a recovery code'}</button>
        </>
      )}
      {code && (
        <form className="stack" onSubmit={confirm} noValidate>
          <p>Save this somewhere safe, like your password manager. Anyone with it and your password can read your chats. We can’t recover it.</p>
          <p className="code" translate="no">{code.split('-').map((g, i) => <span key={i}>{g}</span>)}</p>
          <button type="button" className="btn" onClick={copy}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span aria-live="polite">{copied ? 'Copied' : 'Copy code'}</span></button>
          <div className="field">
            <label htmlFor="last4">Saved it? Type the last 4 characters</label>
            <input id="last4" value={typed} maxLength={4} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              aria-invalid={!!error} aria-describedby="last4-help" onChange={(e) => { setTyped(e.target.value); setError('') }} />
          </div>
          <button type="submit" className="btn btn-primary">Done</button>
        </form>
      )}
      {error && <p id="last4-help" className="help help-error" role="alert">{error}</p>}
    </Modal>
  )
}
