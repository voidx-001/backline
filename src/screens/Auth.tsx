import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase, usernameToEmail, USERNAME_RE } from '../lib/supabase'
import { useScramble } from '../lib/useScramble'

type Step = 'user' | 'pass' | 'confirm' | 'adult'
type Line = { id: number; kind: 'out' | 'dim' | 'ok' | 'err' | 'cmd' | 'warn'; text: string }

const LABEL: Record<Step, string> = { user: 'username:', pass: 'password:', confirm: 'confirm password:', adult: 'are you 18+ (y/n):' }

// One prompt, no signup/login switch: unknown name = create account, known name = log in.
export default function Auth() {
  const title = useScramble('BACKLINE', 700)
  const [lines, setLines] = useState<Line[]>([])
  const [step, setStep] = useState<Step>('user')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [known, setKnown] = useState(false)
  const name = useRef('')
  const exists = useRef(false)
  const pw = useRef('')
  const seq = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const inputEl = useRef<HTMLInputElement>(null)

  const push = (kind: Line['kind'], text: string) => {
    const id = ++seq.current
    setLines((l) => [...l, { id, kind, text }])
  }

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }) }, [lines.length, step])
  useEffect(() => { inputEl.current?.focus() }, [step, busy])

  function restart(msg?: string) {
    if (msg) push('err', msg)
    name.current = ''; pw.current = ''
    setStep('user')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const v = input
    setInput('')
    const secret = step === 'pass' || step === 'confirm'
    push('cmd', `${LABEL[step]} ${secret ? '*'.repeat(v.length) : v}`)

    if (v.trim() === '/back' && step !== 'user') return restart()
    setBusy(true)
    try {
      if (step === 'user') {
        const u = v.trim().toLowerCase().replace(/^@/, '')
        if (!USERNAME_RE.test(u)) return push('err', 'username: 3-20 chars, a-z 0-9 _ only')
        const { data: taken, error } = await supabase.rpc('username_taken', { u })
        if (error) throw error
        name.current = u
        exists.current = Boolean(taken)
        setKnown(Boolean(taken))
        push('out', taken ? `welcome back @${u}` : `@${u} is free. creating a new identity`)
        setStep('pass')
      } else if (step === 'pass') {
        if (v.length < 8) return push('err', 'password: min 8 characters')
        if (exists.current) {
          const { error } = await supabase.auth.signInWithPassword({ email: usernameToEmail(name.current), password: v })
          if (error) return push('err', 'access denied. try again, or /back to change username')
          push('ok', '[ OK ] access granted')
        } else {
          pw.current = v
          push('warn', 'no email = no recovery. lose this password and the account is gone for good.')
          setStep('confirm')
        }
      } else if (step === 'confirm') {
        if (v !== pw.current) { push('err', 'passwords do not match'); pw.current = ''; return setStep('pass') }
        setStep('adult')
      } else {
        const a = v.trim().toLowerCase()
        if (a === 'n' || a === 'no') return restart('18+ only')
        if (a !== 'y' && a !== 'yes') return push('err', 'type y or n')
        const { data, error } = await supabase.auth.signUp({
          email: usernameToEmail(name.current),
          password: pw.current,
          options: { data: { username: name.current, is_adult: true } },
        })
        pw.current = ''
        if (error) {
          const m = error.message.toLowerCase()
          return restart(m.includes('duplicate') || m.includes('already') ? 'username just got taken. try another' : m)
        }
        if (!data.session) return push('err', 'account created but not signed in. turn off email confirmation in Supabase')
        push('ok', '[ OK ] identity created')
      }
    } catch (err) {
      push('err', (err instanceof Error ? err.message : String(err)).toLowerCase())
    } finally {
      setBusy(false)
    }
  }

  const chips = step === 'adult' ? ['y', 'n'] : step === 'user' ? [] : ['/back']

  return (
    <div className="h-[100dvh] flex flex-col text-[13px] leading-relaxed" onClick={() => inputEl.current?.focus()}>
      <div ref={scroller} className="flex-1 overflow-y-auto px-3 pt-4 pb-2 space-y-0.5 break-words">
        <p className="text-2xl font-bold tracking-[0.25em] glow">{title}</p>
        <p className="text-term-dim">end-to-end encrypted · no phone · no email</p>
        <p className="text-term-dim pb-2">enter a username. new name = new account. existing name = log in.</p>
        {lines.map((l) => (
          <p key={l.id} className={
            l.kind === 'err' ? 'text-danger' : l.kind === 'ok' ? 'glow' : l.kind === 'warn' ? 'text-warn' : l.kind === 'dim' ? 'text-term-dim' : ''
          }>
            {l.kind === 'err' && '[ ERR ] '}{l.kind === 'cmd' ? <><span className="text-term-dim">&gt; </span>{l.text}</> : l.text}
          </p>
        ))}
        <form onSubmit={submit} className="flex items-center gap-2 pt-1">
          <span className="text-term-dim shrink-0">{LABEL[step]}</span>
          <input ref={inputEl} value={input} onChange={(e) => setInput(e.target.value)}
            type={step === 'pass' || step === 'confirm' ? 'password' : 'text'}
            autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            autoComplete={step === 'user' ? 'username' : step === 'pass' && known ? 'current-password' : 'new-password'}
            maxLength={72} aria-label={LABEL[step]}
            className="flex-1 min-w-0 bg-transparent text-base text-term caret-term" />
        </form>
      </div>

      {chips.length > 0 && (
        <div className="flex gap-2 px-3 py-2 border-t border-term-faint">
          {chips.map((c) => (
            <button key={c} type="button"
              onClick={(e) => { e.stopPropagation(); setInput(c); setTimeout(() => inputEl.current?.form?.requestSubmit(), 0) }}
              className="border border-term-faint text-term-dim hover:text-term hover:border-term-dim px-2.5 py-1 text-xs transition">
              {c}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
