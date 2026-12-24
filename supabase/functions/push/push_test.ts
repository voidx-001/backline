// Run: deno test --allow-env --allow-read supabase/functions/push/push_test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1'
import webpush from 'npm:web-push@3.6.7'
import ece from 'npm:http_ece@1.2.0'
import { createECDH, randomBytes } from 'node:crypto'
import { isPushEndpoint, payloadFor, requestPayload, sendPush } from './push.ts'

const vapid = { subject: 'mailto:test@example.invalid', ...webpush.generateVAPIDKeys() }

function device() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  return {
    ecdh, auth,
    sub: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-device',
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    },
  }
}

Deno.test('only real push services are allowed', () => {
  assert(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'))
  assert(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'))
  assert(isPushEndpoint('https://web.push.apple.com/abc'))
  assert(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc'))
  for (const bad of [
    'http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x',
    'https://169.254.169.254/latest', 'https://localhost/x', 'https://fcm.googleapis.com:8443/x', 'not a url',
  ]) assert(!isPushEndpoint(bad), bad)
})

Deno.test('payload says only "New message": no text, no username', () => {
  const p = JSON.parse(payloadFor('3f2a7c1e-0000-4000-8000-000000000001'))
  assertEquals(p, { title: 'New message', tag: '3f2a7c1e-0000-4000-8000-000000000001' })
})

Deno.test('request alert says only "New request": no username', () => {
  const p = JSON.parse(requestPayload())
  assertEquals(p, { title: 'New request', body: 'open BACKLINE to accept or decline', tag: 'request' })
})

Deno.test('the device can decrypt it, and it is exactly the payload', () => {
  const d = device()
  const payload = payloadFor('3f2a7c1e-0000-4000-8000-000000000001')
  const req = webpush.generateRequestDetails(
    { endpoint: d.sub.endpoint, keys: { p256dh: d.sub.p256dh, auth: d.sub.auth } }, payload,
    { vapidDetails: vapid, TTL: 86400 },
  )
  assertEquals(req.headers['Content-Encoding'], 'aes128gcm')
  assert(String(req.headers.Authorization).startsWith('vapid t='))
  const plain = ece.decrypt(req.body, { version: 'aes128gcm', privateKey: d.ecdh, authSecret: d.auth })
  assertEquals(new TextDecoder().decode(plain), payload)
})

Deno.test('a device that unsubscribed is reported as gone, other errors as failed', async () => {
  const real = webpush.sendNotification
  const d = device()
  try {
    for (const [code, want] of [[410, 'gone'], [404, 'gone'], [500, 'failed'], [429, 'failed']] as const) {
      webpush.sendNotification = () => Promise.reject(Object.assign(new Error('x'), { statusCode: code }))
      assertEquals(await sendPush(d.sub, '{}', vapid), want)
    }
    webpush.sendNotification = () => Promise.resolve({ statusCode: 201, body: '', headers: {} })
    assertEquals(await sendPush(d.sub, '{}', vapid), 'sent')
  } finally {
    webpush.sendNotification = real
  }
})
