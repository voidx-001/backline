import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowUp } from 'lucide-react'

export default function Composer({ label, disabled, initial = '', onText, onSend, children }: {
  label: string
  disabled: boolean
  initial?: string
  onText?: (text: string) => void
  onSend: (text: string) => void
  children?: ReactNode
}) {
  const [text, setText] = useState(initial)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!disabled && window.matchMedia('(pointer: fine)').matches) box.current?.focus()
  }, [disabled])

  function change(v: string) { setText(v); onText?.(v) }

  function submit(e?: FormEvent) {
    e?.preventDefault()
    const t = text.trim()
    if (!t || disabled) return
    onSend(t)
    change('')
    box.current?.focus()
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
  }

  return (
    <form className="composer" onSubmit={submit}>
      {children}
      <textarea ref={box} rows={1} value={text} name="message" aria-label={label} placeholder="Message"
        maxLength={2000} enterKeyHint="send" autoComplete="off" disabled={disabled}
        onChange={(e) => change(e.target.value)} onKeyDown={onKey} />
      <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || disabled}><ArrowUp aria-hidden="true" /></button>
    </form>
  )
}
