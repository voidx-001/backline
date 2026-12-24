import { canonicalKey } from './crypto'

// Small per-device notes (not secret): who you verified, and what you've read.
// Keyed by your user id so two accounts in one browser don't mix.

const get = <T,>(k: string): T | null => {
  try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null } catch { return null }
}
const set = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v))

// ---- trust: remember each friend's key so a change can't go unnoticed ----

type Trust = { key: string; verified: boolean }
export type PeerState = 'new' | 'unverified' | 'verified' | 'changed'

const trustKey = (me: string, peer: string) => `backline:trust:${me}:${peer}`

export function checkPeer(me: string, peer: string, theirPublic: string): PeerState {
  const cur = canonicalKey(theirPublic)
  const saved = get<Trust>(trustKey(me, peer))
  if (!saved) { set(trustKey(me, peer), { key: cur, verified: false }); return 'new' }
  if (saved.key !== cur) { set(trustKey(me, peer), { key: cur, verified: false }); return 'changed' }
  return saved.verified ? 'verified' : 'unverified'
}

export function setVerified(me: string, peer: string, theirPublic: string, verified: boolean) {
  set(trustKey(me, peer), { key: canonicalKey(theirPublic), verified })
}

// ---- read marks ----

const readKey = (me: string, conv: string) => `backline:read:${me}:${conv}`
export const lastRead = (me: string, conv: string) => get<string>(readKey(me, conv)) ?? '1970-01-01T00:00:00Z'
export const markReadNow = (me: string, conv: string) => set(readKey(me, conv), new Date().toISOString())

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
  set(sentKey(me), sentRequests(me).filter((s) => !names.includes(s.name)))
}
