import { useEffect, useState } from 'react'
import { contactError, myBlocks, setAccepting, unblockUser, type Conversation } from '../lib/contacts'
import { chatRing, keyState, type RecoveryState } from '../lib/identity'
import { disablePush, enablePush, pushState, type PushState } from '../lib/push'
import { defaultRoom, paintStatusBar } from '../lib/rooms'
import { logOut } from '../lib/logout'
import { applyTheme, getTheme, type Theme } from '../lib/theme'
import CopyName from './CopyName'
import Modal from './Modal'
import Block from './Block'

const PUSH_HELP: Record<PushState, string> = {
  on: 'Alerts only say “New message”. No names, no text.',
  off: 'Alerts only say “New message”. No names, no text.',
  blocked: 'Blocked in your browser settings. Allow notifications there first.',
  unsupported: 'Not available in this browser. On iPhone, add Backline to your Home Screen and open it from there.',
  unconfigured: 'Notifications aren’t set up on this version of Backline.',
}
const RECOVERY_HELP: Record<RecoveryState, string> = {
  saved: 'Your code opens your chats on a new device. Lost it? Make a new one.',
  unsaved: 'Your code is ready, but you haven’t saved it yet.',
  none: 'Without a code, losing this device means losing your chats.',
  off: 'Recovery codes aren’t switched on yet. Run supabase/008_keys.sql first.',
}
const THEMES: [Theme, string][] = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]

type KeyLine = { text: string; bad?: boolean }

export default function Settings({ me, username, accepting, convs, recovery, onRecovery, onAccepting, onClose }: {
  me: string
  username: string
  accepting: boolean
  convs: Conversation[]
  recovery: RecoveryState | null
  onRecovery: () => void
  onAccepting: (on: boolean) => void
  onClose: () => void
}) {
  const [push, setPush] = useState<PushState | null>(null)
  const [theme, setTheme] = useState(getTheme)
  const [blocks, setBlocks] = useState<string[] | null>(null)
  const [keys, setKeys] = useState<KeyLine[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    pushState().then(setPush).catch(() => setPush('unsupported'))
    myBlocks().then(setBlocks).catch((e) => setError(contactError(e)))
  }, [])

  async function act(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError(contactError(e)) } finally { setBusy(false) }
  }

  async function checkKeys() {
    const out: KeyLine[] = []
    const mine = await keyState(me, true)
    out.push(mine.kind === 'ready'
      ? { text: 'Your key is working.' }
      : { text: 'Your account moved to a key on another device. Close and reopen Backline to fix it.', bad: true })
    if (mine.kind !== 'ready') return setKeys(out)
    for (const c of convs) {
      const theirs = (await chatRing(me, c.partner_username).catch(() => null))?.theirs
      out.push(theirs
        ? { text: `@${c.partner_username} has a key.` }
        : { text: `@${c.partner_username} has no key. They need to log in again.`, bad: true })
    }
    setKeys(out)
  }

  // Not saved yet: that comes before anything else here.
  const urgent = recovery === 'unsaved' || recovery === 'none'
  const recoverySection = recovery && (
    <section className="group">
      <h3>Recovery code</h3>
      <p className="help">{RECOVERY_HELP[recovery]}</p>
      {recovery !== 'off' && (
        <button type="button" className="btn" onClick={onRecovery}>{recovery === 'unsaved' ? 'Show my code' : recovery === 'saved' ? 'Make a new code' : 'Make a recovery code'}</button>
      )}
    </section>
  )

  return (
    <Modal title="You" onClose={onClose}>
      <div className="person">
        <Block name={username} room={defaultRoom(username)} />
        <p className="person-name">{username}</p>
        <CopyName username={username} />
      </div>

      {urgent && recoverySection}

      <fieldset className="group">
        <legend>Look</legend>
        <div className="segments">
          {THEMES.map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="theme" checked={theme === value} onChange={() => { applyTheme(value); setTheme(value); paintStatusBar(document.body) }} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section className="group">
        <label className="switch-row">
          <span><strong>Let new people add you</strong><span className="help">Friends you already have can always message you.</span></span>
          <input type="checkbox" role="switch" className="switch" checked={accepting} disabled={busy}
            onChange={(e) => { const on = e.target.checked; act(async () => { await setAccepting(on); onAccepting(on) }) }} />
        </label>
        <label className="switch-row">
          <span><strong>Notifications</strong><span className="help">{push ? PUSH_HELP[push] : 'Checking'}</span></span>
          <input type="checkbox" role="switch" className="switch" checked={push === 'on'} disabled={busy || (push !== 'on' && push !== 'off')}
            onChange={(e) => {
              const on = e.target.checked
              act(async () => { try { await (on ? enablePush() : disablePush()) } finally { setPush(await pushState()) } })
            }} />
        </label>
      </section>

      <section className="group">
        <h3>Blocked people</h3>
        {!blocks || !blocks.length ? <p className="help">{blocks ? 'You haven’t blocked anyone.' : 'Loading'}</p> : (
          <ul className="plain-list">
            {blocks.map((b) => (
              <li key={b}>
                <span>{b}</span>
                <button type="button" className="btn btn-small" disabled={busy}
                  onClick={() => act(async () => { await unblockUser(b); setBlocks((l) => (l ?? []).filter((x) => x !== b)) })}>Unblock</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {recovery && !urgent && recoverySection}

      <section className="group">
        <h3>Encryption</h3>
        <p className="help">Messages not opening? Check the keys on this device.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => act(checkKeys)}>Check keys</button>
        <div role="status">{keys.map((k) => <p key={k.text} className={k.bad ? 'help help-error' : 'help'}>{k.text}</p>)}</div>
      </section>

      {error && <p className="help help-error" role="alert">{error}</p>}
      <button type="button" className="btn" disabled={busy} onClick={() => act(logOut)}>Log out</button>
    </Modal>
  )
}
