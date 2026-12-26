import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import Block from '../components/Block'
import NightChat from '../components/NightChat'
import ReportForm from '../components/ReportForm'
import ShareLink from '../components/ShareLink'
import { contactError } from '../lib/contacts'
import { countdown, crowdLink, startsWhen, startsWhenInline, useCrowdNight, useNow } from '../lib/crowd'
import { carryOver, crowdNight, joinNight, keepChat, leaveNight, tickNight, type Night as NightInfo, type NightMsg, type NightView, type Paired } from '../lib/night'
import { confirmNightAge, evidence, reportNight, type Evidence } from '../lib/report'
import { defaultRoom, paintStatusBar, setRoom, type Room } from '../lib/rooms'

const TICK = 3000
const DOORS = 15 * 60_000 // the line opens this long before the start
const SLOW = 30_000

type Kept = { pair: string; conversation_id: string; username: string; room: Room; /** your messages are in the new chat */ moved: boolean }
type Last = { pair: string; nick: string; items: Evidence }
type Mode = 'loading' | 'door' | 'age' | 'in' | 'kept' | 'over' | 'done'

// Kept on this device only, so a reload in the middle of a night loses nothing.
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null } catch { return null } }
const write = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v))

export default function Night({ uid, slug, onLeave }: { uid: string; slug: string; onLeave: (openChatWith?: string) => void }) {
  const { data, failed, reload } = useCrowdNight(slug)
  const page = (children: ReactNode) => <Page slug={slug} onHome={() => onLeave()}>{children}</Page>

  if (failed && !data) return page(<><h1>This night didn’t load</h1><p className="lede">Check your connection and try again.</p><button type="button" className="btn btn-primary" onClick={reload}>Try again</button></>)
  if (!data) return page(<p className="lede" role="status">Finding this night</p>)
  if (!data.crowd) return page(<><h1>Nothing at this link</h1><p className="lede">Check it with whoever sent it to you.</p></>)
  const { crowd, offset } = data
  if (!crowd.night) return page(
    <><h1>{crowd.name}</h1><p className="lede">No night is planned yet. When there is one, it shows up at this link.</p>
      <ShareLink link={crowdLink(slug)} text={`${crowd.name} on Backline`} label="Share the link" /></>,
  )
  return <Tonight key={crowd.night.id} uid={uid} slug={slug} name={crowd.name} room={crowd.room} night={crowd.night} next={crowd.next} offset={offset} onReload={reload} onLeave={onLeave} />
}

function Page({ slug, room = 'cobalt', onHome, children }: { slug: string; room?: Room; onHome: () => void; children: ReactNode }) {
  const el = useRef<HTMLElement>(null)
  useEffect(() => { if (el.current) paintStatusBar(el.current) }, [room, slug])
  return (
    <main ref={el} className="unlock night room" data-room={room}>
      <header className="night-head">
        <p className="wordmark">Backline</p>
        <button type="button" className="btn btn-small btn-quiet" onClick={onHome}>My chats</button>
      </header>
      <div className="stack">{children}</div>
    </main>
  )
}

function Tonight({ uid, slug, name, room, night, next: firstNext, offset: firstOffset, onReload, onLeave }: {
  uid: string; slug: string; name: string; room: Room; night: NightInfo; next: string | null; offset: number
  onReload: () => Promise<void>; onLeave: (openChatWith?: string) => void
}) {
  const keptKey = `backline:kept:${uid}:${night.id}`
  const pairKey = `backline:pair:${uid}`
  const [mode, setMode] = useState<Mode>('loading')
  const [view, setView] = useState<NightView | null>(null)
  const [offset, setOffset] = useState(firstOffset)
  const [next, setNext] = useState(firstNext)
  const [kept, setKept] = useState<Kept[]>(() => read<Kept[]>(keptKey) ?? [])
  const [current, setCurrent] = useState<Kept | null>(null)
  const [why, setWhy] = useState('')
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<Last | null>(null)
  const [reporting, setReporting] = useState<Last | null>(null)
  const [waitingSince, setWaitingSince] = useState(0)
  const now = useNow() + offset

  const call = useRef(0) // only the newest request may change the screen
  const paired = useRef<Paired | null>(null)
  const keptRef = useRef(kept)
  const starts = new Date(night.starts_at).getTime()
  const ends = new Date(night.ends_at).getTime()

  const saveKept = useCallback((k: Kept) => {
    keptRef.current = [...keptRef.current.filter((x) => x.pair !== k.pair), k]
    write(keptKey, keptRef.current)
    setKept(keptRef.current)
    setCurrent((c) => (!c || c.pair === k.pair ? k : c))
  }, [keptKey])

  /** Bring your own messages into the new chat. */
  const move = useCallback(async (k: Kept) => {
    const chat = read<Paired>(pairKey)
    for (let i = 0; ; i++) {
      try {
        if (chat?.pair === k.pair) await carryOver(uid, chat, k.username, k.conversation_id)
        saveKept({ ...k, moved: true })
        return
      } catch (e) {
        if (i === 2) { setError(`Your messages didn’t move into the new chat. ${contactError(e)}`); return }
        await new Promise((r) => setTimeout(r, 1000 * (i + 1)))
      }
    }
  }, [uid, pairKey, saveKept])

  const show = useCallback((v: NightView) => {
    setOffset(new Date(v.now).getTime() - Date.now())
    setOffline(false)
    const before = paired.current
    if (v.state === 'kept') {
      paired.current = null
      const known = keptRef.current.find((k) => k.pair === v.pair)
      if (known?.moved) { setView(null); setMode('door'); return } // already seen, this is a reload
      const k = { ...(known ?? { pair: v.pair, username: v.username, room: defaultRoom(v.pair), moved: false }), conversation_id: v.conversation_id }
      setCurrent(k)
      saveKept(k)
      setView(v)
      setMode('kept')
      // The new chat keeps the colour it started in. Nice to have, so a failure is ignored.
      void setRoom(v.conversation_id, k.room).catch(() => {})
      void move(k)
      return
    }
    setView(v)
    if (v.state === 'paired') {
      if (before?.pair !== v.pair) { write(pairKey, v); setLast({ pair: v.pair, nick: v.nick, items: [] }) }
      paired.current = v
      setMode('in')
    } else if (v.state === 'waiting') {
      paired.current = null
      setMode('in')
      setWaitingSince((t) => t || Date.now())
    } else if (before) {
      paired.current = null
      setWhy(new Date(before.ends_at).getTime() <= new Date(v.now).getTime() ? 'Time ran out and it wasn’t kept by both of you.' : `${before.nick} left.`)
      setMode('over')
    } else {
      // Not in line: either just arrived, or the phone was asleep and lost its place.
      setMode((m) => (m === 'in' && new Date(v.now).getTime() >= ends ? 'done' : 'door'))
    }
  }, [ends, move, pairKey, saveKept])

  /** Anything the person does. Answers to older requests are thrown away. */
  const run = useCallback(async (fn: () => Promise<NightView | void>) => {
    const mine = ++call.current
    setBusy(true)
    setError('')
    try {
      const v = await fn()
      if (v && mine === call.current) show(v)
      return true
    } catch (e) {
      if (mine === call.current) {
        if (/confirm_age/.test(String((e as Error)?.message))) setMode('age')
        else setError(contactError(e))
      }
      return false
    } finally { if (mine === call.current) setBusy(false) }
  }, [show])

  const join = useCallback(() => { setWaitingSince(0); return run(() => joinNight(uid, night.id)) }, [run, uid, night.id])

  // Pick up where they left off after a reload, then say "still here" every few seconds.
  const active = mode === 'loading' || mode === 'in'
  useEffect(() => {
    if (!active) return
    let live = true
    let t: ReturnType<typeof setTimeout>
    let misses = 0
    const tick = async () => {
      clearTimeout(t)
      const asked = call.current
      try {
        const v = await tickNight(night.id)
        misses = 0
        if (live && asked === call.current) show(v)
      } catch (e) {
        if (live && /not_authenticated/.test(String((e as Error)?.message))) setError(contactError(e))
        else if (live && ++misses > 1) setOffline(true)
      }
      if (live) t = setTimeout(tick, TICK)
    }
    const wake = () => { if (document.visibilityState === 'visible') void tick() }
    void tick()
    document.addEventListener('visibilitychange', wake)
    return () => { live = false; clearTimeout(t); document.removeEventListener('visibilitychange', wake) }
  }, [active, night.id, show])

  const onMsgs = useCallback((msgs: NightMsg[]) => setLast((l) => l && { ...l, items: evidence(msgs) }), [])

  const skip = () => void run(async () => {
    await leaveNight(night.id)
    paired.current = null
    if (now >= ends) { setMode('done'); return }
    setWaitingSince(0)
    return joinNight(uid, night.id)
  })
  const stop = () => void run(async () => { await leaveNight(night.id); paired.current = null; setView(null); setMode(now >= starts ? 'done' : 'door') })
  function home() {
    if (mode === 'in') { call.current++; void leaveNight(night.id).catch(() => {}) }
    onLeave()
  }
  async function confirm(e: FormEvent) { e.preventDefault(); if (await run(async () => { await confirmNightAge() })) void join() }

  const report = reporting && (
    <ReportForm name={reporting.nick} items={reporting.items} onClose={() => setReporting(null)}
      onSend={async (reason, words, items) => {
        await reportNight(reporting.pair, reason, words, items)
        call.current++
        setReporting(null)
        setLast(null)
        if (paired.current?.pair === reporting.pair) {
          paired.current = null
          setView(null)
          setWhy(`${reporting.nick} is reported and blocked. You won’t meet them again.`)
          setMode('over')
        }
      }} />
  )

  const inChat = mode === 'in' && view?.state === 'paired'
  const chatPair = inChat ? view.pair : null
  useEffect(() => { const el = document.querySelector('.room'); if (el) paintStatusBar(el) }, [chatPair, mode])

  // The page may have been open since before tonight started, so ask again what comes next.
  const atEnd = mode === 'done' || (now >= ends && mode !== 'in')
  useEffect(() => {
    if (!atEnd) return
    crowdNight(slug).then((c) => { if (c) setNext(c.next) }).catch(() => {})
  }, [atEnd, slug])

  if (inChat) {
    return (
      <div className="night-frame">
        <NightChat key={view.pair} uid={uid} view={view} seconds={night.chat_seconds} now={now} offline={offline} busy={busy} onMsgs={onMsgs}
          onKeep={() => void run(() => keepChat(view.pair))} onSkip={skip} onReport={() => last && setReporting(last)} />
        {error && <div className="toasts" role="alert"><div className="toast toast-plain"><p>{error}</p></div></div>}
        {report}
      </div>
    )
  }

  const problem = error && <p className="help help-error" role="alert">{error}</p>
  const reportLast = last && <button type="button" className="btn btn-quiet" onClick={() => setReporting(last)}>Report {last.nick}</button>
  const started = now >= starts
  const ended = now >= ends
  const minutes = Math.max(1, Math.round(night.chat_seconds / 60))

  let body: ReactNode
  if (mode === 'loading') body = <p className="lede" role="status">{offline ? 'Can’t reach Backline. Still trying.' : 'Finding your place'}</p>
  else if (mode === 'age') body = (
    <form className="stack" onSubmit={confirm}>
      <h1>Before you go in</h1>
      <p className="lede">You’ll meet real people you don’t know. Don’t share your address, your school or work, or anything you’d regret. If someone’s out of line, tap the flag. It ends the chat and blocks them.</p>
      <label className="check"><input type="checkbox" name="adult" required />I’m 18 or older</label>
      {problem}
      <button type="submit" className="btn btn-primary" disabled={busy}>Go in</button>
    </form>
  )
  else if (mode === 'kept' && current) body = (
    <>
      <div className="person"><Block name={current.username} room={current.room} /></div>
      <h1>It’s {current.username}</h1>
      <p className="lede">You both kept it. The chat is now with your others, in its own colour.</p>
      {problem}
      {problem && <button type="button" className="btn" onClick={() => { setError(''); void move(current) }}>Try again</button>}
      <button type="button" className="btn btn-primary" disabled={!current.moved && !problem} onClick={() => onLeave(current.username)}>{current.moved || problem ? 'Open the chat' : 'Moving your chat'}</button>
      {!ended && <button type="button" className="btn" disabled={busy || (!current.moved && !problem)} onClick={join}>Meet someone else</button>}
      {ended && <button type="button" className="btn" onClick={() => setMode('done')}>See how the night went</button>}
    </>
  )
  else if (mode === 'over' && !ended) body = (
    <>
      <h1>That one’s over</h1>
      <p className="lede">{why} The chat is deleted.</p>
      {problem}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={join}>Meet someone else</button>
      <button type="button" className="btn" onClick={() => setMode('done')}>I’m done for tonight</button>
      {reportLast}
    </>
  )
  else if (mode === 'in' && !started) body = (
    <>
      <p className="big-time" role="timer">{countdown(starts - now)}</p>
      <h1>You’re in line</h1>
      <p className="lede">{view?.state === 'waiting' && view.waiting > 1 ? `${view.waiting} people are here, you included.` : 'You’re the first one here.'} Keep this page open so you don’t lose your place.</p>
      {offline && <p className="help help-error" role="alert">You’re offline. Trying again.</p>}
      <ShareLink link={crowdLink(slug)} text={`${name} starts ${startsWhenInline(night.starts_at)}`} label="Bring a friend" />
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={stop}>Leave the line</button>
    </>
  )
  else if (mode === 'in') {
    const slow = waitingSince > 0 && now - offset - Math.max(waitingSince, starts - offset) > SLOW
    const alone = view?.state === 'waiting' && view.waiting < 2
    body = (
      <>
        <h1 role="status">{slow ? (alone ? 'It’s just you right now' : 'No one new is free') : 'Finding you someone'}</h1>
        <p className="lede">{slow
          ? `Everyone else is ${alone ? 'in a chat or not here yet' : 'someone you’ve met or already know'}. A chat ends every few minutes, so stay if you can. We’ll never put you with a bot.`
          : 'You’ll both get the same question to start with.'}</p>
        {offline && <p className="help help-error" role="alert">You’re offline. Trying again.</p>}
        {problem}
        {slow && <ShareLink link={crowdLink(slug)} text={`Come to ${name} on Backline`} label="Bring a friend" />}
        <button type="button" className="btn" disabled={busy} onClick={stop}>I’m done for tonight</button>
        {reportLast}
      </>
    )
  }
  else if (mode === 'done' || ended) body = (
    <>
      <h1>{ended ? 'That’s the night' : 'Done for tonight'}</h1>
      {kept.length > 0 ? (
        <>
          <p className="lede">{kept.length === 1 ? 'You kept one chat.' : `You kept ${kept.length} chats.`}</p>
          <ul className="kept">
            {kept.map((k) => (
              <li key={k.pair}><button type="button" className="row" onClick={() => onLeave(k.username)}><Block name={k.username} room={k.room} /><span className="row-name">{k.username}</span><span className="row-text">Open your chat</span></button></li>
            ))}
          </ul>
        </>
      ) : <p className="lede">No chats kept this time.</p>}
      {problem}
      <p className="lede">{next ? `The next night is ${startsWhenInline(next)}.` : 'The next night isn’t planned yet. It’ll show up at the same link.'}</p>
      {!ended && <button type="button" className="btn btn-primary" disabled={busy} onClick={join}>Go back in</button>}
      <ShareLink link={crowdLink(slug)} text={`Come to ${name} on Backline`} label="Invite a friend" />
      {ended && next && <button type="button" className="btn btn-quiet" onClick={() => void onReload()}>See the next night</button>}
      {reportLast}
    </>
  )
  else {
    const doors = started || starts - now <= DOORS
    body = (
      <>
        {!started && <p className="big-time" role="timer">{countdown(starts - now)}</p>}
        <h1>{name}</h1>
        <p className="lede">{started ? `On now, until ${new Date(ends).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : `${startsWhen(night.starts_at)}.`} Meet someone random from this crowd for {minutes === 1 ? 'a minute' : `${minutes} minutes`}, under a nickname. If you both want to, you keep the chat.</p>
        {problem}
        {doors
          ? <button type="button" className="btn btn-primary" disabled={busy} onClick={join}>{started ? 'Meet someone' : 'Get in line'}</button>
          : <p className="lede">The line opens 15 minutes before. Come back to this link then.</p>}
        <ShareLink link={crowdLink(slug)} text={`${name} on Backline, ${startsWhenInline(night.starts_at)}`} label="Bring a friend" />
        {reportLast}
      </>
    )
  }

  return <><Page slug={slug} room={mode === 'kept' && current ? current.room : room} onHome={home}>{body}</Page>{report}</>
}
