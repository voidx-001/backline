import { useState } from 'react'
import { acceptRequest, contactError, declineRequest, type Request } from '../lib/contacts'
import { defaultRoom } from '../lib/rooms'
import Block from './Block'
import Modal from './Modal'

/** People asking to chat with you, and the requests you sent that are still waiting. */
export default function Requests({ incoming, sent, onAccepted, onChanged, onClose }: {
  incoming: Request[]
  /** kept on this device only */
  sent: { name: string }[]
  onAccepted: (conversationId: string) => Promise<void>
  onChanged: () => Promise<unknown>
  onClose: () => void
}) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function answer(name: string, accept: boolean) {
    setBusy(name)
    setError('')
    try {
      if (accept) await onAccepted((await acceptRequest(name)).conversation_id)
      else { await declineRequest(name); await onChanged() }
    } catch (e) {
      setError(contactError(e))
      await onChanged()
    } finally { setBusy('') }
  }

  return (
    <Modal title="Requests" onClose={onClose}>
      <section className="group">
        <h3>Asking to chat with you</h3>
        {!incoming.length ? <p className="help">Nobody right now.</p> : (
          <>
            <p className="help">They only see that you accepted. Decline quietly and they’re not told.</p>
            <ul className="plain-list">
              {incoming.map((r) => (
                <li key={r.from_username}>
                  <span className="person">
                    <Block name={r.from_username} room={defaultRoom(r.from_username)} className="block-sm" />
                    <span>{r.from_username}</span>
                  </span>
                  <span className="request-actions">
                    <button type="button" className="btn btn-small" disabled={!!busy} onClick={() => void answer(r.from_username, false)}>Decline</button>
                    <button type="button" className="btn btn-small btn-primary" disabled={!!busy} onClick={() => void answer(r.from_username, true)}>
                      {busy === r.from_username ? 'Opening' : 'Accept'}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className="help help-error" role="alert">{error}</p>}
      </section>
      {!!sent.length && (
        <section className="group">
          <h3>You asked</h3>
          <p className="help">The chat opens when they accept. Only this device remembers this list.</p>
          <ul className="plain-list">
            {sent.map((s) => <li key={s.name}><span>{s.name}</span><span className="help">Waiting</span></li>)}
          </ul>
        </section>
      )}
    </Modal>
  )
}
