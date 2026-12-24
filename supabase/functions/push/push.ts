// Pure push logic, kept apart from the HTTP handler so it can be tested.
import webpush from 'npm:web-push@3.6.7'

export type Subscription = { endpoint: string; p256dh: string; auth: string }
export type Vapid = { subject: string; publicKey: string; privateKey: string }
export type Result = 'sent' | 'gone' | 'failed'

// Only the browser push services. Stops a saved "endpoint" being used to make
// the server call any other address.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge, Android
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/, // Safari, iPhone Home Screen apps
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Windows
]

export function isPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname))
  } catch {
    return false
  }
}

// What the phone receives. Never the message text, never a username: the
// server can't read messages, and a lock screen shouldn't say who's writing.
export function payloadFor(conversationId: string) {
  return JSON.stringify({ title: 'New message', tag: conversationId })
}

// A new message request. Same rule: no username, nothing about who asked.
export function requestPayload() {
  return JSON.stringify({ title: 'New request', body: 'open BACKLINE to accept or decline', tag: 'request' })
}

export async function sendPush(sub: Subscription, payload: string, vapid: Vapid): Promise<Result> {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      {
        vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
        TTL: 60 * 60 * 24, // keep trying for a day if the phone is off
        urgency: 'high',
      },
    )
    return 'sent'
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode
    return code === 404 || code === 410 ? 'gone' : 'failed' // gone = device unsubscribed
  }
}
