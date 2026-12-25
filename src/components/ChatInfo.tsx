import { useEffect, useState } from 'react'
import { BadgeCheck, Check } from 'lucide-react'
import { contactError } from '../lib/contacts'
import { safetyNumber } from '../lib/crypto'
import type { PeerState } from '../lib/local'
import { ensureIdentity } from '../lib/identity'
import { ROOMS, type Room } from '../lib/rooms'
import Block from './Block'
import Modal from './Modal'

const TIMERS: [number | null, string][] = [[null, 'Off'], [60, '1 minute'], [3600, '1 hour'], [86400, '1 day']]

export default function ChatInfo({ me, partner, room, theirKey, peer, timer, onRoom, onTimer, onVerified, onBlock, onReport, onClose }: {
  me: string
  partner: string
  room: Room
  theirKey: string | null
  peer: PeerState | null
  timer: number | null
  onRoom: (room: Room) => Promise<void>
  onTimer: (secs: number | null) => Promise<void>
  onVerified: (ok: boolean) => void
  onBlock: () => Promise<void>
  onReport: () => void
  onClose: () => void
}) {
  const [number, setNumber] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [roomError, setRoomError] = useState('')
  const verified = peer === 'verified'

  useEffect(() => {
    if (!theirKey) return
    let live = true
    ensureIdentity(me)
      .then(({ identity }) => safetyNumber(identity.publicKey, theirKey))
      .then((n) => { if (live) setNumber(n) })
      .catch((e) => { if (live) setError(contactError(e)) })
    return () => { live = false }
  }, [me, theirKey])

  async function act(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError(contactError(e)) } finally { setBusy(false) }
  }

  return (
    <Modal title="Chat details" onClose={onClose}>
      <div className="person">
        <Block name={partner} room={room} />
        <p className="person-name">{partner}</p>
      </div>

      <fieldset className="group">
        <legend>Room colour</legend>
        <div className="paints">
          {ROOMS.map((r) => (
            <label key={r} data-room={r}>
              <input type="radio" name="room" aria-label={r[0].toUpperCase() + r.slice(1)} checked={room === r}
                onChange={() => { setRoomError(''); onRoom(r).catch((e) => setRoomError(contactError(e))) }} />
              <Check aria-hidden="true" />
            </label>
          ))}
        </div>
        <p className={roomError ? 'help help-error' : 'help'} role={roomError ? 'alert' : undefined}>{roomError || 'Changes for both of you.'}</p>
      </fieldset>

      <fieldset className="group" disabled={busy}>
        <legend>Disappearing messages</legend>
        <div className="segments">
          {TIMERS.map(([secs, label]) => (
            <label key={label}>
              <input type="radio" name="vanish" checked={timer === secs} onChange={() => act(() => onTimer(secs))} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <p className="help">New messages delete themselves for both of you.</p>
      </fieldset>

      <section className="group">
        <h3>{verified ? <>Verified <BadgeCheck aria-hidden="true" /></> : 'Make sure it’s really them'}</h3>
        {theirKey ? (
          <>
            <p className="help">Call or meet up and compare this number. If theirs is different, don’t trust this chat.</p>
            <p className="safety" aria-label="Safety number">{number ? number.split(' ').map((g, i) => <span key={i}>{g}</span>) : 'Working it out'}</p>
            <button type="button" className="btn" disabled={!number} onClick={() => onVerified(!verified)}>
              {verified ? 'Remove verification' : 'Our numbers match'}
            </button>
          </>
        ) : <p className="help">@{partner} needs to log in once before you can compare numbers.</p>}
      </section>

      <section className="group">
        <h3>Block or report</h3>
        {confirming ? (
          <>
            <p className="help">This deletes the whole chat for both of you and stops @{partner} from adding you again. It can’t be undone.</p>
            <div className="btn-row">
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(onBlock)}>Block and delete chat</button>
              <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep chat</button>
            </div>
          </>
        ) : (
          <div className="btn-row">
            <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>Block @{partner}</button>
            <button type="button" className="btn btn-danger" onClick={onReport}>Report</button>
          </div>
        )}
      </section>
      {error && <p className="help help-error" role="alert">{error}</p>}
    </Modal>
  )
}
