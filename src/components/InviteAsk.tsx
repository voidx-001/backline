import { useCallback, useEffect, useRef, useState } from 'react'
import { contactError } from '../lib/contacts'
import { defaultRoom } from '../lib/rooms'
import Block from './Block'
import Modal from './Modal'

/** Opened from an invite link. Asks first, unless they already agreed by signing in from the invite. */
export default function InviteAsk({ name, code, agreed, own, onConnect, onDone }: {
  name: string
  /** the link's secret part: with it the chat opens straight away, without it they get a request */
  code?: string
  agreed: boolean
  own: boolean
  onConnect: (name: string, code?: string) => Promise<void>
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)

  const go = useCallback(async () => {
    setBusy(true)
    setError('')
    try { await onConnect(name, code); onDone() } catch (e) { setError(contactError(e)); setBusy(false) }
  }, [name, code, onConnect, onDone])

  useEffect(() => {
    if (!agreed || own || started.current) return
    started.current = true
    void Promise.resolve().then(go)
  }, [agreed, own, go])

  return (
    <Modal title={own ? 'That’s your own link' : `Chat with ${name}?`} onClose={onDone}>
      {own ? <p>Send it to a friend. When they open it, your chat starts.</p> : (
        <>
          <div className="person">
            <Block name={name} room={defaultRoom(name)} />
            <p className="person-name">{name}</p>
          </div>
          <p className="help">{code ? 'They’ll see your username, and you can both message straight away.' : 'They’ll get a request with your username. The chat opens when they accept.'}</p>
          {error && <p className="help help-error" role="alert">{error}</p>}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={go}>{busy ? (code ? 'Opening your chat' : 'Sending') : error ? 'Try again' : code ? 'Start chatting' : 'Send a request'}</button>
        </>
      )}
    </Modal>
  )
}
