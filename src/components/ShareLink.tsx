import { useState } from 'react'
import { Check, Copy, Share } from 'lucide-react'

export default function ShareLink({ link, text, label, main }: { link: string; text: string; label: string; /** sending it is the point of the screen */ main?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const canShare = typeof navigator.share === 'function'

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setError(`Couldn’t copy. The link is ${link}`) }
  }
  async function share() {
    try { await navigator.share({ title: 'Backline', text, url: link }) } catch (e) {
      if ((e as Error).name !== 'AbortError') void copy()
    }
  }

  return (
    <>
      <div className="btn-row">
        {canShare && <button type="button" className={main ? 'btn btn-primary' : 'btn'} onClick={share}><Share aria-hidden="true" />{label}</button>}
        <button type="button" className={main && !canShare ? 'btn btn-primary' : 'btn'} onClick={copy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
        </button>
      </div>
      {error && <p className="help help-error" role="alert">{error}</p>}
    </>
  )
}
