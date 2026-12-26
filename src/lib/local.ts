import { canonicalKey } from './crypto'

// Small per-device notes (not secret): who you verified, and what you've read.
// Keyed by your user id so two accounts in one browser don't mix.

const get = <T,>(k: string): T | null => {
  try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null } catch { return null }
}
const set = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v))

// ---- trust: remember each friend's key so a change can't go unnoticed ----

type Trust = { key: string; verified: boolean; /** keys they had before */ past?: string[]; /** the key changed and the person hasn't dealt with the warning */ changed?: boolean }
export type PeerState = 'new' | 'unverified' | 'verified' | 'changed'

const trustKey = (me: string, peer: string) => `backline:trust:${me}:${peer}`

/** Says 'changed' every time until the person compares numbers or dismisses the warning. */
export function checkPeer(me: string, peer: string, theirPublic: string): PeerState {
  const cur = canonicalKey(theirPublic)
  const saved = get<Trust>(trustKey(me, peer))
  if (!saved) { set(trustKey(me, peer), { key: cur, verified: false }); return 'new' }
  if (saved.key !== cur) { set(trustKey(me, peer), { key: cur, verified: false, past: [...(saved.past ?? []), saved.key], changed: true }); return 'changed' }
  if (saved.changed) return 'changed'
  return saved.verified ? 'verified' : 'unverified'
}

/** Also settles a key change: they compared numbers, or chose to carry on without. */
export function setVerified(me: string, peer: string, theirPublic: string, verified: boolean) {
  set(trustKey(me, peer), { ...get<Trust>(trustKey(me, peer)), key: canonicalKey(theirPublic), verified, changed: false })
}

/** Every key this device has seen a friend use. */
export function knownKeys(me: string, peer: string) {
  const t = get<Trust>(trustKey(me, peer))
  return t ? [t.key, ...(t.past ?? [])] : []
}

// ---- read marks ----

const readKey = (me: string, conv: string) => `backline:read:${me}:${conv}`
export const NOTHING_READ = '1970-01-01T00:00:00Z'
export const lastRead = (me: string, conv: string) => get<string>(readKey(me, conv)) ?? NOTHING_READ
/** Every read mark on this device, by chat. A chat with no mark has never been opened here. */
export function readMarks(me: string) {
  const start = readKey(me, '')
  return Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(start)).map((k) => [k.slice(start.length), get<string>(k)]))
}
/** Everything up to this message has been on screen. Uses the message's own server time, and never goes back. */
export function markRead(me: string, conv: string, createdAt: string) {
  if (new Date(createdAt) >= new Date(lastRead(me, conv))) set(readKey(me, conv), createdAt)
}

// ---- requests I sent: kept on this device only, so the server never lists them ----

type Sent = { name: string; at: string }
const sentKey = (me: string) => `backline:sent:${me}`
export const sentRequests = (me: string) => get<Sent[]>(sentKey(me)) ?? []
export function rememberSent(me: string, name: string) {
  const rest = sentRequests(me).filter((s) => s.name !== name)
  set(sentKey(me), [{ name, at: new Date().toISOString() }, ...rest].slice(0, 50))
}
export function forgetSent(me: string, names: string[]) {
  if (!names.length) return
  const left = sentRequests(me).filter((s) => !names.includes(s.name))
  set(sentKey(me), left)
}
