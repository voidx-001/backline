// End-to-end encryption: ECDH (P-256) shared secret -> AES-GCM 256.
// The private key is generated on this device, stored non-extractable in
// IndexedDB, and never sent anywhere. Only the public key is uploaded.

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export async function generateIdentity() {
  const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveKey'])
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { privateKey: pair.privateKey, publicKey: JSON.stringify(publicJwk) }
}

const aesCache = new WeakMap<CryptoKey, Map<string, CryptoKey>>()

/** Shared AES key between my private key and a partner's public key (JSON JWK string). */
export async function sharedKey(privateKey: CryptoKey, partnerPublic: string): Promise<CryptoKey> {
  let cache = aesCache.get(privateKey)
  if (!cache) aesCache.set(privateKey, (cache = new Map()))
  const hit = cache.get(partnerPublic)
  if (hit) return hit
  const pub = await crypto.subtle.importKey('jwk', JSON.parse(partnerPublic), ECDH, false, [])
  const key = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: pub }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
  cache.set(partnerPublic, key)
  return key
}

export async function encryptText(key: CryptoKey, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text))
  return { ciphertext: b64(ct), iv: b64(iv) }
}

export async function decryptText(key: CryptoKey, ciphertext: string, iv: string) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ciphertext))
  return new TextDecoder().decode(pt)
}

// ---- device key storage (IndexedDB, one entry per user) ----

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('backline', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('keys')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((resolve, reject) => {
    const r = fn(d.transaction('keys', mode).objectStore('keys'))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export type Identity = { privateKey: CryptoKey; publicKey: string }

export const loadIdentity = (uid: string) => idb<Identity | undefined>('readonly', (s) => s.get(uid))
export const saveIdentity = (uid: string, id: Identity) => idb('readwrite', (s) => s.put(id, uid))

// ---- safety numbers ----

/** x.y of a public JWK string: same on every device, whatever the JSON key order. */
export const canonicalKey = (jwk: string) => {
  const j = JSON.parse(jwk) as { x: string; y: string }
  return `${j.x}.${j.y}`
}

/** 60 digits (12 groups of 5), identical for both people. Compare them out loud. */
export async function safetyNumber(mine: string, theirs: string): Promise<string> {
  const [a, b] = [canonicalKey(mine), canonicalKey(theirs)].sort()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(`backline:${a}|${b}`)))
  const groups: string[] = []
  for (let i = 0; i < 12; i++) {
    const n = ((hash[i * 4] << 24) | (hash[i * 4 + 1] << 16) | (hash[i * 4 + 2] << 8) | hash[i * 4 + 3]) >>> 0
    groups.push(String(n % 100000).padStart(5, '0'))
  }
  return groups.join(' ')
}
