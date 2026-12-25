import { useMemo, useState } from 'react'
import { encode } from 'uqr'
import { contactError, setAccepting } from '../lib/contacts'
import { inviteLink } from '../lib/invite'
import ShareLink from './ShareLink'

/** Your link and its code. Whoever opens it lands in a chat with you. */
export default function InviteCard({ username, accepting, onAccepting }: { username: string; accepting: boolean; onAccepting: (on: boolean) => void }) {
  const [error, setError] = useState('')
  const link = inviteLink(username)

  const { size, path } = useMemo(() => {
    const { data, size } = encode(link, { ecc: 'M', border: 4 })
    return { size, path: data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('') }
  }, [link])

  if (!accepting) {
    return (
      <div className="invite">
        <p>Your link is off because new people can’t add you.</p>
        <button type="button" className="btn" onClick={() => setAccepting(true).then(() => onAccepting(true)).catch((e) => setError(contactError(e)))}>Let new people add me</button>
        {error && <p className="help help-error" role="alert">{error}</p>}
      </div>
    )
  }
  return (
    <div className="invite">
      <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Code for your invite link" shapeRendering="crispEdges"><path d={path} /></svg>
      <ShareLink link={link} text={`Chat with me on Backline. I’m ${username}.`} label="Share my link" />
    </div>
  )
}
