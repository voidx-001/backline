// BACKLINE push function. Called by the database (006_push.sql) for each new
// message, with only the message id. Looks up who should be told and sends
// each of their devices a "New message" notification.
//
// Secrets (Supabase > Edge Functions > Secrets): VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY, VAPID_SUBJECT, PUSH_WEBHOOK_SECRET.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { isPushEndpoint, payloadFor, sendPush, type Subscription } from './push.ts'

const env = (k: string) => {
  const v = Deno.env.get(k)
  if (!v) throw new Error(`missing secret ${k}`)
  return v
}

// Same-time comparison so the secret can't be guessed byte by byte.
function sameSecret(a: string, b: string) {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'method' })
  if (!sameSecret(req.headers.get('x-webhook-secret') ?? '', env('PUSH_WEBHOOK_SECRET'))) {
    return reply(401, { error: 'unauthorized' })
  }

  const body = await req.json().catch(() => null) as { message_id?: unknown } | null
  const id = typeof body?.message_id === 'string' ? body.message_id : ''
  if (!UUID.test(id)) return reply(400, { error: 'message_id' })

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  })

  const { data: msg } = await db.from('messages')
    .select('conversation_id, sender, created_at').eq('id', id).maybeSingle()
  if (!msg) return reply(200, { sent: 0, note: 'no such message' })
  // Ignore old messages, so a replayed call can't spam anyone.
  if (Date.now() - new Date(msg.created_at).getTime() > 2 * 60 * 1000) return reply(200, { sent: 0, note: 'old' })

  const { data: members } = await db.from('conversation_members')
    .select('user_id').eq('conversation_id', msg.conversation_id).neq('user_id', msg.sender)
  const users = (members ?? []).map((m) => m.user_id as string)
  if (!users.length) return reply(200, { sent: 0 })

  const { data: subs } = await db.from('push_subscriptions')
    .select('endpoint, p256dh, auth').in('user_id', users)

  const vapid = { subject: env('VAPID_SUBJECT'), publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') }
  const payload = payloadFor(msg.conversation_id)
  const list = (subs ?? []) as Subscription[]
  const results = await Promise.all(list.map((s) => (isPushEndpoint(s.endpoint) ? sendPush(s, payload, vapid) : Promise.resolve('gone' as const))))

  // Devices that unsubscribed (or bad addresses) are removed.
  const gone = list.filter((_, i) => results[i] === 'gone').map((s) => s.endpoint)
  if (gone.length) await db.from('push_subscriptions').delete().in('endpoint', gone)

  return reply(200, {
    sent: results.filter((r) => r === 'sent').length,
    removed: gone.length,
    failed: results.filter((r) => r === 'failed').length,
  })
})
