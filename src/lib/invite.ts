import { useSyncExternalStore } from 'react'
import { USERNAME_RE } from './supabase'

// Invite links look like https://backline.example/#add/maya/<code>
// The code proves Maya shared the link, so it opens a chat straight away. Without it, or with an old
// code, opening the link sends Maya a request instead.
// Browsers never send the part after # to a server, so hosting logs can't show who invited whom.
// An invite is remembered on this device until it's used, so it survives signing up.

const KEY = 'backline:invite'
const WEEK = 7 * 86_400_000

type Invite = { name: string; /** the link's secret part, if it had one */ code?: string; /** they signed in from the invite, so there's nothing left to ask */ agreed: boolean; at: number }

const clean = (s: string) => {
  const n = s.trim().replace(/^@/, '').toLowerCase()
  return USERNAME_RE.test(n) ? n : null
}

export const inviteLink = (username: string, code?: string | null) => `${location.origin}/#add/${username}${code ? `/${code}` : ''}`

/** The code part of an invite link, if the text holds one. */
export const readCode = (typed: string) => typed.match(/#add\/@?\w+\/([a-z0-9]{16})\b/i)?.[1]?.toLowerCase()

/** Takes a username, or an invite link pasted in its place. */
export const readName = (typed: string) => clean(typed.match(/#add\/@?(\w+)/)?.[1] ?? typed)

function load(): Invite | null {
  try {
    const i = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Invite | null
    return i && clean(i.name) && Date.now() - i.at < WEEK ? i : null
  } catch { return null }
}

let current = load()
const listeners = new Set<() => void>()

function save(next: Invite | null) {
  current = next
  if (next) localStorage.setItem(KEY, JSON.stringify(next))
  else localStorage.removeItem(KEY)
  listeners.forEach((f) => f())
}

function capture() {
  if (!location.hash.startsWith('#add/')) return
  const name = readName(location.hash)
  history.replaceState(history.state, '', location.pathname)
  if (name) save({ name, code: readCode(location.hash), agreed: false, at: Date.now() })
}
capture()
window.addEventListener('hashchange', capture)

export const clearInvite = () => save(null)
export const agreeToInvite = () => { if (current) save({ ...current, agreed: true }) }

export function useInvite() {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => current)
}
