// End-to-end encryption: ECDH (P-256) shared secret -> AES-GCM 256.
// The private key is generated on this device, stored non-extractable in
// IndexedDB, and never sent anywhere. Only the public key is uploaded.

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

export const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** The private key is handed out once, for the recovery backup. The copy kept on the device can't be read out. */
export async function generateIdentity() {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveKey'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { privateKey: await importIdentity(jwk), publicKey: JSON.stringify(publicJwk), jwk }
}

/** A key for one night chat. It can't be read out, backed up, or linked to the person's real key. */
export async function throwawayKey(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveKey'])
  return { privateKey: pair.privateKey, publicKey: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.publicKey)) }
}

export const importIdentity = ({ kty, crv, x, y, d }: JsonWebKey) =>
  crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, ECDH, false, ['deriveKey'])

/** The message key for one old chat, in a form that can go into a backup. It only opens that chat. */
export async function wrapUpChatKey(privateKey: CryptoKey, partnerPublic: string) {
  const pub = await crypto.subtle.importKey('jwk', JSON.parse(partnerPublic), ECDH, false, [])
  return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, privateKey, { name: 'AES-GCM', length: 256 }, true, ['decrypt'])
}
export const importChatKey = (raw: string) => crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', true, ['decrypt'])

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

// Both people hold the same key, so the key alone can't show who wrote a message or in which chat.
// The context (chat and sender) is sealed in with it: if the server changes either, it won't open.
// The time it was locked, and the message it answers, travel inside, where the server can't touch them.
// Messages from before this have no "2." in front and carry none of that. They still open.
const V2 = '2.'
const sealed = (context: string) => new TextEncoder().encode(`backline:2:${context}`)

export async function encryptText(key: CryptoKey, text: string, context: string, at = Date.now(), reply?: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: sealed(context) }, key, new TextEncoder().encode(`${at}${reply ? `|${reply}` : ''}\n${text}`))
  return { ciphertext: V2 + b64(ct), iv: b64(iv) }
}

/** at: when the sender's device locked it, or null for a message from before that was included. reply: the message it answers. */
export async function decryptText(key: CryptoKey, ciphertext: string, iv: string, context: string): Promise<{ text: string; at: number | null; reply?: string }> {
  const now = ciphertext.startsWith(V2)
  const params = { name: 'AES-GCM', iv: unb64(iv), ...(now && { additionalData: sealed(context) }) }
  const text = new TextDecoder().decode(await crypto.subtle.decrypt(params, key, unb64(now ? ciphertext.slice(V2.length) : ciphertext)))
  if (!now) return { text, at: null }
  const cut = text.indexOf('\n')
  const [at, reply] = text.slice(0, cut).split('|')
  return { text: text.slice(cut + 1), at: Number(at), reply }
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

export type KeyPair = { privateKey: CryptoKey; publicKey: string }
export type Identity = KeyPair & {
  /** keys this device used before */
  older?: KeyPair[]
  /** message keys from private keys that are gone, by the friend's key */
  chatKeys?: { peer: string; key: CryptoKey }[]
  /** recovery code, only until the person has saved it */
  code?: string
  /** locked backup still waiting to be uploaded */
  pending?: string
}

export const loadIdentity = (uid: string) => idb<Identity | undefined>('readonly', (s) => s.get(uid))
export const saveIdentity = (uid: string, id: Identity) => idb('readwrite', (s) => s.put(id, uid))

// Night chat keys sit beside the identity so a reload mid-chat doesn't lose the conversation.
export const loadNightKeys = async (uid: string) => (await idb<KeyPair[] | undefined>('readonly', (s) => s.get(`night:${uid}`))) ?? []
export const saveNightKeys = (uid: string, keys: KeyPair[]) => idb('readwrite', (s) => s.put(keys, `night:${uid}`))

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
