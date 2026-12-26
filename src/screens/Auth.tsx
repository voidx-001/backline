import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { countdown, forgetCrowd, startsWhen, useCrowd, useCrowdNight, useNow } from '../lib/crowd'
import { useAsk, writeAnswer } from '../lib/ask'
import { agreeToInvite, clearInvite, useInvite } from '../lib/invite'
import { defaultRoom, paintStatusBar } from '../lib/rooms'
import { accountError, logIn, signUp } from '../lib/account'
import { supabase, USERNAME_RE } from '../lib/supabase'

type Step = 'user' | 'login' | 'signup'
type FieldName = 'username' | 'password' | 'confirm' | 'adult'
type Problem = { field: FieldName; text: string }

// iPhone opens links in Safari, never in the installed app.
const ON_IPHONE = /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches

const message = (err: unknown) => (err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err))

// One form, no signup/login switch: unknown name = create account, known name = log in.
export default function Auth() {
  const [step, setStep] = useState<Step>('user')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [adult, setAdult] = useState(false)
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const asked = useInvite()?.name
  const link = useCrowd()
  const question = useAsk() // they've answered a friend's question, and this is the last step
  const { data: found } = useCrowdNight(link?.open && !question ? link.slug : undefined)
  const crowd = found?.crowd
  const invite = crowd || question ? undefined : asked
  const now = useNow() + (found?.offset ?? 0)
  const wait = crowd?.night ? new Date(crowd.night.starts_at).getTime() - now : 0
  const minutes = crowd?.night ? Math.max(1, Math.round(crowd.night.chat_seconds / 60)) : 5
  const form = useRef<HTMLFormElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const name = username.trim().toLowerCase().replace(/^@/, '')

  useEffect(() => { if (page.current) paintStatusBar(page.current) }, [invite, crowd, question])
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>(step === 'user' ? '[name=username]' : '[name=password]')?.focus()
  }, [step])
  useEffect(() => {
    if (problem) form.current?.querySelector<HTMLInputElement>(`[name=${problem.field}]`)?.focus()
  }, [problem])

  function restart(p: Problem | null = null) {
    setPassword(''); setConfirm(''); setAdult(false); setShow(false)
    setProblem(p)
    setStep('user')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setProblem(null)
    const fail = (field: FieldName, text: string) => setProblem({ field, text })

    if (step === 'user' && !USERNAME_RE.test(name)) return fail('username', 'Use 3 to 20 letters, numbers or underscores.')
    if (step !== 'user' && password.length < 8) return fail('password', 'Use at least 8 characters.')
    if (step === 'signup' && confirm !== password) return fail('confirm', 'The passwords don’t match.')
    if (step === 'signup' && !adult) return fail('adult', 'Backline is for people 18 and over.')

    setBusy(true)
    if (step !== 'user') agreeToInvite()
    try {
      if (step === 'user') {
        const { data: taken, error } = await supabase.rpc('username_taken', { u: name })
        if (error) throw error
        setStep(taken ? 'login' : 'signup')
      } else if (step === 'login') {
        const error = await logIn(name, password)
        if (error) fail('password', accountError(error))
      } else {
        const error = await signUp(name, password)
        if (error) return restart({ field: 'username', text: accountError(error) })
      }
    } catch (err) {
      fail(step === 'user' ? 'username' : 'password', message(err))
    } finally {
      setBusy(false)
    }
  }

  const help = (field: FieldName, hint = '') => {
    const bad = problem?.field === field
    return <p id={`${field}-help`} className={bad ? 'help help-error' : 'help'} role={bad ? 'alert' : undefined}>{bad ? problem.text : hint}</p>
  }
  const bind = (field: FieldName) => ({ name: field, id: field, 'aria-invalid': problem?.field === field, 'aria-describedby': `${field}-help` })

  return (
    <div ref={page} className="auth room" data-room={question?.from ? defaultRoom(question.from) : crowd ? crowd.room : invite ? defaultRoom(invite) : 'brick'}>
      <p className="wordmark">Backline</p>
      {crowd ? (
        <div className="auth-art">{wait > 0 && <p className="big-time" role="timer">{countdown(wait)}</p>}</div>
      ) : (
      <div className="auth-art" aria-hidden="true">
        {question?.answer ? <p className="bubble mine">{question.answer}</p> : <>
        <p className="bubble theirs">are you still coming tonight</p>
        <p className="bubble mine">leaving in 10</p>
        <p className="bubble mine">save me a seat</p>
        <p className="bubble theirs">already did. window side</p>
        </>}
      </div>
      )}
      <main className="auth-main">
        <form ref={form} className="stack" onSubmit={submit} noValidate>
          <h1>{step === 'user' ? (question ? 'Your answer is locked in' : crowd ? crowd.name : invite ? `${invite} wants to chat` : 'A room for every friend') : step === 'login' ? `Hey again, ${name}` : `${name} is free`}</h1>
          {step === 'user' ? (
            <>
              <p className="lede">{question ? `Pick a username and a password to see what ${question.from} said.` : crowd
                ? `${crowd.night ? (wait > 0 ? `${startsWhen(crowd.night.starts_at)}.` : 'On now.') : 'No night is planned yet.'} Meet someone random from this crowd for ${minutes === 1 ? 'a minute' : `${minutes} minutes`}, under a nickname. Pick a username to join. Only people you keep will see it.`
                : invite ? 'Pick a username and a password, and your chat opens.' : 'Private chats, each in its own colour. All you need is a username and a password.'}</p>
              <div className="field">
                <label htmlFor="username">Username</label>
                <input {...bind('username')} value={username} maxLength={21} autoComplete="username" autoCapitalize="none" autoCorrect="off"
                  spellCheck={false} enterKeyHint="go" onChange={(e) => { setUsername(e.target.value); setProblem(null) }} />
                {help('username', 'New here? This makes your account. Been here? It logs you in.')}
              </div>
            </>
          ) : (
            <>
              {step === 'signup' && <p className="lede">Make a password and the name is yours.</p>}
              <input type="hidden" name="username" autoComplete="username" value={name} readOnly />
              <div className="field">
                <label htmlFor="password">Password</label>
                <div className="with-btn">
                  <input {...bind('password')} type={show ? 'text' : 'password'} value={password} maxLength={72} enterKeyHint="go"
                    autoComplete={step === 'login' ? 'current-password' : 'new-password'} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" className="icon-btn" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
                    {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </button>
                </div>
                {help('password', step === 'signup' ? 'At least 8 characters. We can’t reset it, so save it somewhere safe.' : '')}
              </div>
              {step === 'signup' && (
                <>
                  <div className="field">
                    <label htmlFor="confirm">Password again</label>
                    <input {...bind('confirm')} type={show ? 'text' : 'password'} value={confirm} maxLength={72} enterKeyHint="go"
                      autoComplete="new-password" onChange={(e) => setConfirm(e.target.value)} />
                    {help('confirm')}
                  </div>
                  <div className="field">
                    <label className="check"><input {...bind('adult')} type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />I’m 18 or older</label>
                    {help('adult')}
                  </div>
                </>
              )}
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'One sec' : step === 'user' ? 'Continue' : step === 'login' ? 'Log in' : 'Create account'}
          </button>
          {step === 'user' && question && <button type="button" className="btn btn-quiet" onClick={() => writeAnswer(undefined, question.from ?? '')}>Change my answer</button>}
          {step === 'user' && crowd && <button type="button" className="btn btn-quiet" onClick={forgetCrowd}>Just use Backline</button>}
          {step === 'user' && invite && <button type="button" className="btn btn-quiet" onClick={clearInvite}>Skip the invite</button>}
          {step === 'user' && invite && ON_IPHONE && <p className="help">Already have Backline on your Home Screen? Open it there and add {invite}.</p>}
          {step !== 'user' && <button type="button" className="btn btn-quiet" onClick={() => restart()}>Use a different username</button>}
        </form>
      </main>
    </div>
  )
}
