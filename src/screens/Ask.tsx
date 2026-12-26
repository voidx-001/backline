import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import AnswerBox from '../components/AnswerBox'
import { clearAsk, handIn, peekAsk, writeAnswer, type Ask as AskLink, type Peek, type Reveal } from '../lib/ask'
import { contactError } from '../lib/contacts'
import { markQuestionSeen } from '../lib/questions'
import { defaultRoom, paintStatusBar } from '../lib/rooms'

/** Opened from a friend's link. They answer first, sign up second, and then both answers open together. */
export default function Ask({ ask, uid, onDone }: { ask: AskLink; /** missing until they're logged in */ uid?: string; onDone: (openChatWith?: string) => void }) {
  const [peek, setPeek] = useState<Peek | null>()
  const [failed, setFailed] = useState(false)
  const [text, setText] = useState(ask.answer ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reveal, setReveal] = useState<Reveal | null>(null)
  const started = useRef(false)
  const page = useRef<HTMLElement>(null)
  const from = reveal?.username ?? peek?.from ?? ask.from

  const look = useCallback(() => {
    setFailed(false)
    peekAsk(ask.id).then(setPeek).catch(() => setFailed(true))
  }, [ask.id])
  useEffect(() => { void Promise.resolve().then(look) }, [look])
  useEffect(() => { if (page.current) paintStatusBar(page.current) }, [from])

  const submit = useCallback(async (answer: string) => {
    if (!uid) return
    setBusy(true)
    setError('')
    try {
      const r = await handIn(uid, ask, answer)
      markQuestionSeen(uid, r.conversation_id, ask.id)
      setReveal(r)
    } catch (e) {
      if (/ask_taken|ask_gone/.test((e as { message?: string })?.message ?? '')) look()
      setError(contactError(e))
    } finally { setBusy(false) }
  }, [uid, ask, look])

  // Back from signing up with an answer already written: hand it in.
  const ready = !!uid && !!ask.answer && (peek?.state === 'open' || peek?.state === 'done')
  useEffect(() => {
    if (!ready || started.current) return
    started.current = true
    void Promise.resolve().then(() => submit(ask.answer!))
  }, [ready, submit, ask.answer])

  function lockIn(e: FormEvent) {
    e.preventDefault()
    const answer = text.trim()
    if (!answer || busy || !peek) return
    if (uid) { started.current = true; void submit(answer) }
    writeAnswer(answer, peek.from) // without an account yet, this moves on to signing up
  }
  const leave = (name?: string) => { clearAsk(); onDone(name) }

  let body: ReactNode
  if (reveal) body = (
    <>
      <h1>{reveal.question}</h1>
      <div className="answers">
        <p className="who">{reveal.username}</p><p className="bubble">{reveal.theirs}</p>
        <p className="who mine">You</p><p className="bubble mine">{reveal.mine}</p>
      </div>
      <p className="lede">There’s a new question for the two of you tomorrow.</p>
      <button type="button" className="btn btn-primary" onClick={() => leave(reveal.username)}>Say something to {reveal.username}</button>
    </>
  )
  else if (failed) body = (
    <><h1>This question didn’t load</h1><p className="lede">Check your connection and try again.</p><button type="button" className="btn btn-primary" onClick={look}>Try again</button></>
  )
  else if (peek === undefined || (ready && busy)) body = <p className="lede" role="status">{busy ? 'Opening both answers' : 'Getting your question'}</p>
  else if (!peek) body = (
    <><h1>This question is gone</h1><p className="lede">Links work for a week. Ask your friend for a new one.</p><button type="button" className="btn btn-primary" onClick={() => leave()}>Go to Backline</button></>
  )
  else if (peek.state === 'mine') body = (
    <><h1>This is your own question</h1><p className="lede">Send the link to a friend. You’ll see their answer here once they’ve written it.</p><button type="button" className="btn btn-primary" onClick={() => leave()}>Go to my chats</button></>
  )
  else if (peek.state === 'taken') body = (
    <><h1>Someone already answered this one</h1><p className="lede">Each link works for one person. Ask {peek.from} for your own.</p><button type="button" className="btn btn-primary" onClick={() => leave()}>Go to Backline</button></>
  )
  else if (peek.state === 'done' && !error) body = (
    <><h1>You’ve answered this one</h1><p className="lede">Both answers are in your chat with {peek.from}.</p><button type="button" className="btn btn-primary" onClick={() => leave(peek.from)}>Open the chat</button></>
  )
  else body = (
    <form className="stack" onSubmit={lockIn}>
      <p className="lede">{peek.from} answered this. Answer it too, and you’ll see what they said.</p>
      <h1>{peek.question}</h1>
      <AnswerBox value={text} onChange={setText} />
      <p className="help">Only {peek.from} will see it. You can’t change it afterwards.</p>
      {error && <p className="help help-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={!text.trim() || busy}>{busy ? 'One sec' : error ? 'Try again' : 'Lock in my answer'}</button>
      <button type="button" className="btn btn-quiet" onClick={() => leave()}>Not now</button>
    </form>
  )

  return (
    <main ref={page} className="unlock ask room" data-room={from ? defaultRoom(from) : 'brick'}>
      <p className="wordmark">Backline</p>
      <div className="stack">{body}</div>
    </main>
  )
}
