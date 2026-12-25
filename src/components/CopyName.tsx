import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

export default function CopyName({ username }: { username: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  async function copy() {
    try { await navigator.clipboard.writeText(username); setState('done') } catch { setState('failed') }
    setTimeout(() => setState('idle'), 2000)
  }
  return (
    <button type="button" className="btn btn-small" onClick={copy}>
      {state === 'done' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy username'}</span>
    </button>
  )
}
