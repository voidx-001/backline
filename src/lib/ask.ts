import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { b64, decryptText, encryptText, unb64 } from './crypto'
import { chatRing, type Ring } from './identity'

// "I answered. Now you." links look like https://backline.example/#q/<id>.<key>
// The answer is locked with the key in the link. Browsers never send the part after #, so the server
// holds a locked answer it can't open, and hands it over only once the other person has answered.
// An opened link is remembered on this device, answer included, so it survives signing up.

const KEY = 'backline:ask'
const WEEK = 7 * 86_400_000
const LINK = /^#q\/([0-9a-f-]{36})\.([\w-]{22})$/

export type Ask = { id: string; key: string; at: number; /** written, but not handed in yet */ answer?: string; /** who asked */ from?: string }
export type Peek = { from: string; question: string; state: 'open' | 'mine' | 'done' | 'taken' }

function load(): Ask | null {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Ask | null
    return a && LINK.test(`#q/${a.id}.${a.key}`) && Date.now() - a.at < WEEK ? a : null
  } catch { return null }
}
let current = load()
const listeners = new Set<() => void>()
function save(next: Ask | null) {
  current = next
  if (next) localStorage.setItem(KEY, JSON.stringify(next))
  else localStorage.removeItem(KEY)
  listeners.forEach((f) => f())
}
function capture() {
  if (!location.hash.startsWith('#q/')) return
  const [, id, key] = LINK.exec(location.hash) ?? []
  history.replaceState(history.state, '', location.pathname)
  if (id && current?.id !== id) save({ id, key, at: Date.now() })
}
capture()
window.addEventListener('hashchange', capture)

export const clearAsk = () => save(null)
export const writeAnswer = (answer: string | undefined, from: string) => { if (current) save({ ...current, answer, from }) }
export function useAsk() {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => current)
}

// ---- locking ----

const linkKey = (key: string) => crypto.subtle.importKey('raw', unb64(key.replace(/-/g, '+').replace(/_/g, '/') + '=='), 'AES-GCM', false, ['encrypt', 'decrypt'])
/** Used for both answers to a link: who wrote it is sealed in. */
export const askContext = (id: string, who: string) => `ask:${id}:${who}`
const keyContext = (id: string) => `askkey:${id}`

export async function openWithLinkKey(key: string, id: string, who: string, box: { ct: string; iv: string }) {
  return (await decryptText(await linkKey(key), box.ct, box.iv, askContext(id, who))).text
}
/** The link's key, from the copy locked for this chat. */
export async function savedLinkKey(ring: Ring, id: string, ct: string, iv: string) {
  for (const { key } of ring.all) try { return (await decryptText(key, ct, iv, keyContext(id))).text } catch { /* try the next key */ }
  return null
}

// ---- server ----

async function rpc<T>(fn: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export const friendQuestions = () => rpc<string[]>('friend_questions')
export const peekAsk = (id: string) => rpc<Peek | null>('peek_ask', { ask: id })

export type Waiting = { id: string; question: string; link: string }
const mineKey = (me: string) => `backline:asks:${me}`
const myKeys = (me: string) => { try { return JSON.parse(localStorage.getItem(mineKey(me)) ?? '{}') as Record<string, string> } catch { return {} } }
const askLink = (id: string, key: string) => `${location.origin}/#q/${id}.${key}`

/** Lock my answer and get a link to send. */
export async function makeAsk(me: string, question: string, answer: string) {
  const id = crypto.randomUUID()
  const key = b64(crypto.getRandomValues(new Uint8Array(16))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const { ciphertext, iv } = await encryptText(await linkKey(key), answer, askContext(id, me))
  await rpc<void>('make_ask', { ask: id, q: question, ct: ciphertext, iv_b64: iv })
  localStorage.setItem(mineKey(me), JSON.stringify({ ...myKeys(me), [id]: key }))
  return { id, question, link: askLink(id, key) } satisfies Waiting
}
/** Links still waiting for an answer. Only the device that made one can show it again. */
export async function waitingAsks(me: string): Promise<Waiting[]> {
  const rows = await rpc<{ id: string; question: string }[]>('my_asks')
  const keys = myKeys(me)
  const open = rows.filter((r) => keys[r.id])
  localStorage.setItem(mineKey(me), JSON.stringify(Object.fromEntries(open.map((r) => [r.id, keys[r.id]]))))
  return open.map((r) => ({ id: r.id, question: r.question, link: askLink(r.id, keys[r.id]) }))
}
export const dropAsk = (id: string) => rpc<void>('drop_ask', { ask: id })

export type Reveal = { conversation_id: string; username: string; question: string; mine: string; theirs: string }

/** Hand in my answer, open the chat, and see theirs. Safe to repeat. */
export async function handIn(me: string, ask: Ask, answer: string): Promise<Reveal> {
  const { ciphertext, iv } = await encryptText(await linkKey(ask.key), answer, askContext(ask.id, me))
  const r = await rpc<{ conversation_id: string; username: string; question: string; mine: Box; theirs: Box & { user: string } }>(
    'answer_ask', { ask: ask.id, ct: ciphertext, iv_b64: iv })
  const [mine, theirs] = await Promise.all([openWithLinkKey(ask.key, ask.id, me, r.mine), openWithLinkKey(ask.key, ask.id, r.theirs.user, r.theirs)])
  // From here on both people open it with their chat's own key, on any device.
  const { current: key } = await chatRing(me, r.username)
  if (!key) throw new Error('Their key isn’t ready yet.')
  const box = await encryptText(key, ask.key, keyContext(ask.id))
  await rpc<void>('keep_link_key', { round: ask.id, ct: box.ciphertext, iv_b64: box.iv })
  return { conversation_id: r.conversation_id, username: r.username, question: r.question, mine, theirs }
}
type Box = { ct: string; iv: string }
