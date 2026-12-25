import { supabase } from './supabase'

const KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export type PushState = 'unsupported' | 'unconfigured' | 'blocked' | 'on' | 'off'

function b64ToBytes(s: string) {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}
const bytesToB64 = (b: ArrayBuffer | null) =>
  b ? btoa(String.fromCharCode(...new Uint8Array(b))) : ''

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function pushState(): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if (!KEY) return 'unconfigured'
  if (Notification.permission === 'denied') return 'blocked'
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON()
  const p256 = j.keys?.p256dh ?? bytesToB64(sub.getKey('p256dh'))
  const auth = j.keys?.auth ?? bytesToB64(sub.getKey('auth'))
  const { error } = await supabase.rpc('save_push_subscription', { ep: sub.endpoint, p256dh: p256, auth_secret: auth })
  if (error) throw error
}

export async function enablePush() {
  if (!supported()) throw new Error('This browser can’t do notifications. On iPhone, add Backline to your Home Screen first.')
  if (!KEY) throw new Error('Notifications aren’t set up on this version of Backline.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications are blocked in your browser settings.')
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(KEY) }))
  await save(sub)
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await supabase.rpc('delete_push_subscription', { ep: sub.endpoint })
  await sub.unsubscribe()
}

/** Keep the server copy fresh if the browser rotated the subscription. */
export async function refreshPush() {
  if ((await pushState()) !== 'on') return
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) await save(sub).catch(() => {})
}
