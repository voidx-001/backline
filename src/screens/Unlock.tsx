import { useEffect, useRef, useState, type FormEvent } from 'react'
import { contactError } from '../lib/contacts'
import { replaceKey, restore } from '../lib/identity'
import { readCode } from '../lib/recovery'
import { paintStatusBar } from '../lib/rooms'
import { logOut } from '../lib/logout'

/** Logged in, but this account's key is on another device. Nothing is replaced until the person says so. */
export default function Unlock({ me, hasBackup, onDone }: { me: string; hasBackup: boolean; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const page = useRef<HTMLElement>(null)

  useEffect(() => { if (page.current) paintStatusBar(page.current) }, [])

  async function act(fn: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await fn(); onDone() } catch (e) { setError(contactError(e)) } finally { setBusy(false) }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!readCode(code)) return setError('A recovery code has 24 letters and numbers. Check for a missing one.')
    void act(() => restore(me, code))
  }

  const problem = error && <p id="code-help" className="help help-error" role="alert">{error}</p>

  return (
    <main ref={page} className="unlock room" data-room="brick">
      <p className="wordmark">Backline</p>
      {fresh ? (
        <div className="stack">
          <h1>Start over here?</h1>
          <p className="lede">Messages sent so far won’t open on this device. Your other device keeps them, but new messages will only arrive here. Friends will see that your key changed{hasBackup ? ', and your old recovery code stops working' : ''}.</p>
          {problem}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => replaceKey(me))}>{busy ? 'One sec' : 'Start over on this device'}</button>
          <button type="button" className="btn btn-quiet" onClick={() => { setFresh(false); setError('') }}>Go back</button>
        </div>
      ) : hasBackup ? (
        <form className="stack" onSubmit={submit} noValidate>
          <h1>Bring your chats here</h1>
          <p className="lede">Type the recovery code you saved. It unlocks your messages on this device.</p>
          <div className="field">
            <label htmlFor="code">Recovery code</label>
            <input id="code" name="code" value={code} onChange={(e) => { setCode(e.target.value); setError('') }} autoFocus maxLength={60}
              autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
              aria-invalid={!!error} aria-describedby="code-help" />
            {problem || <p id="code-help" className="help">Dashes and capitals don’t matter.</p>}
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Unlocking' : 'Unlock my chats'}</button>
          <button type="button" className="btn btn-quiet" onClick={() => { setFresh(true); setError('') }}>I don’t have my code</button>
        </form>
      ) : (
        <div className="stack">
          <h1>Your chats are on another device</h1>
          <p className="lede">Open Backline there, tap your initial, and make a recovery code. Then come back here and type it in.</p>
          {problem}
          <button type="button" className="btn btn-primary" onClick={onDone}>I’ve made a code</button>
          <button type="button" className="btn btn-quiet" onClick={() => setFresh(true)}>I don’t have that device any more</button>
        </div>
      )}
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => { setBusy(true); void logOut().finally(() => setBusy(false)) }}>Log out</button>
    </main>
  )
}
