import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { crowdNight, type Crowd } from './night'

// Crowd links look like https://backline.example/#night/batch-26
// The crowd is remembered on this device, so the page survives signing up and the home screen
// can show when the next night is.

const KEY = 'backline:crowd'
type Saved = { slug: string; /** the night page is showing, not the home screen */ open: boolean }

const clean = (s: string) => /^#night\/([a-z0-9-]{3,40})$/i.exec(s)?.[1].toLowerCase() ?? null
export const crowdLink = (slug: string) => `${location.origin}/#night/${slug}`

function load(): Saved | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    return c && clean(`#night/${c.slug}`) ? c : null
  } catch { return null }
}

let current = load()
const listeners = new Set<() => void>()

function save(next: Saved | null) {
  current = next
  if (next) localStorage.setItem(KEY, JSON.stringify(next))
  else localStorage.removeItem(KEY)
  listeners.forEach((f) => f())
}

function capture() {
  if (!location.hash.startsWith('#night/')) return
  const slug = clean(location.hash)
  history.replaceState(history.state, '', location.pathname)
  if (slug) save({ slug, open: true })
}
capture()
window.addEventListener('hashchange', capture)

export const openCrowd = () => { if (current) save({ ...current, open: true }) }
export const closeCrowd = () => { if (current) save({ ...current, open: false }) }
export const forgetCrowd = () => save(null)

export function useCrowd() {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => current)
}

export type Loaded = { crowd: Crowd | null; /** add to Date.now() to get the server's clock */ offset: number }

/** The crowd's name, colour and next night. Data is undefined while loading. */
export function useCrowdNight(slug: string | undefined) {
  const [data, setData] = useState<Loaded>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    if (!slug) return
    try {
      const crowd = await crowdNight(slug)
      setData({ crowd, offset: crowd ? new Date(crowd.now).getTime() - Date.now() : 0 })
      setFailed(false)
    } catch { setFailed(true) }
  }, [slug])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  return { data, failed, reload: load }
}

/** Date.now(), again every second. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function startsWhen(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return `${d.getHours() >= 17 ? 'Tonight' : 'Today'} at ${time}`
  if (days === 1) return `Tomorrow at ${time}`
  return `${d.toLocaleDateString([], days < 7 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'long' })} at ${time}`
}

/** The same, for the middle of a sentence. Weekdays keep their capital. */
export const startsWhenInline = (iso: string) => startsWhen(iso).replace(/^(Tonight|Today|Tomorrow)/, (w) => w.toLowerCase())

/** 3 days, 1:04:09 or 4:09 */
export function countdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  if (s >= 172_800) return `${Math.floor(s / 86_400)} days`
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}
