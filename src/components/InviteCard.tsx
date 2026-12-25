import { useMemo, useState } from 'react'
import { Check, Copy, Share } from 'lucide-react'
import { encode } from 'uqr'
import { contactError, setAccepting } from '../lib/contacts'
import { inviteLink } from '../lib/invite'

/** Your link and its code. Whoever opens it lands in a chat with you. */
export default function InviteCard({ username, accepting, onAccepting }: { username: string; accepting: boolean; onAccepting: (on: boolean) => void }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const link = inviteLink(username)
  const canShare = typeof navigator.share === 'function'

  const { size, path } = useMemo(() => {
    const { data, size } = encode(link, { ecc: 'M', border: 4 })
    return { size, path: data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('') }
  }, [link])

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setError(`Couldn’t copy. Your link is ${link}`) }
  }
  async function share() {
    try { await navigator.share({ title: 'Backline', text: `Chat with me on Backline. I’m ${username}.`, url: link }) } catch (e) {
      if ((e as Error).name !== 'AbortError') void copy()
    }
  }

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
      <div className="btn-row">
        {canShare && <button type="button" className="btn" onClick={share}><Share aria-hidden="true" />Share my link</button>}
        <button type="button" className="btn" onClick={copy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
        </button>
      </div>
      {error && <p className="help help-error" role="alert">{error}</p>}
    </div>
  )
}
