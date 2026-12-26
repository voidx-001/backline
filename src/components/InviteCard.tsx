import { useEffect, useMemo, useState } from 'react'
import { encode } from 'uqr'
import { contactError, myInviteCode, resetInviteCode, setAccepting } from '../lib/contacts'
import { inviteLink } from '../lib/invite'
import ShareLink from './ShareLink'

/** Your link and its code. Whoever opens it lands in a chat with you, because the link carries your secret invite code. */
export default function InviteCard({ username, accepting, onAccepting }: { username: string; accepting: boolean; onAccepting: (on: boolean) => void }) {
  const [error, setError] = useState('')
  // undefined: still loading. null: the server has no invite codes yet, so the link sends a request.
  const [code, setCode] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const link = inviteLink(username, code)

  useEffect(() => {
    if (!accepting) return
    let live = true
    myInviteCode().then((c) => { if (live) setCode(c) }).catch(() => { if (live) setCode(null) })
    return () => { live = false }
  }, [accepting])

  async function newLink() {
    setBusy(true)
    setError('')
    try { setCode(await resetInviteCode()) } catch (e) { setError(contactError(e)) } finally { setBusy(false) }
  }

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
  if (code === undefined) return <div className="invite"><p className="help">Making your link</p></div>
  return (
    <div className="invite">
      <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Code for your invite link" shapeRendering="crispEdges"><path d={path} /></svg>
      <ShareLink link={link} text={`Chat with me on Backline. I’m ${username}.`} label="Share my link" />
      {code && (
        <>
          <p className="help">Anyone with this link can start a chat with you without asking. Shared it with the wrong person? Make a new one, and the old link only sends you a request.</p>
          <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void newLink()}>{busy ? 'Making a new link' : 'Make a new link'}</button>
        </>
      )}
      {error && <p className="help help-error" role="alert">{error}</p>}
    </div>
  )
}
