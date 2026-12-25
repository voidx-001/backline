import { b64, unb64 } from './crypto'

// The recovery code locks a copy of your private key. The code is made on this device and
// never sent anywhere: the server stores a locked box without the key to it.
// 24 characters from a 32-letter alphabet = 120 random bits, so it can't be guessed.

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // no I, L, O or U: easy to misread
const LENGTH = 24

export type Backup = {
  v: 1
  /** private key (JWK) and its public half, exactly as uploaded */
  jwk: JsonWebKey
  publicKey: string
  /** message keys left over from earlier private keys, by the friend's key they belong to */
  chatKeys: { peer: string; key: string }[]
}

export function newCode() {
  const raw = [...crypto.getRandomValues(new Uint8Array(LENGTH))].map((b) => LETTERS[b & 31]).join('')
  return raw.match(/.{4}/g)!.join('-')
}

/** Forgives spaces, dashes, lower case and the usual lookalikes. Null if it can't be a code. */
export function readCode(typed: string) {
  const s = typed.toUpperCase().replace(/[\s\-–—]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return s.length === LENGTH && [...s].every((c) => LETTERS.includes(c)) ? s : null
}

async function boxKey(code: string, salt: Uint8Array<ArrayBuffer>, uid: string) {
  const clean = readCode(code)
  if (!clean) throw new Error('bad_code')
  const text = new TextEncoder()
  const base = await crypto.subtle.importKey('raw', text.encode(clean), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(`backline:recovery:1:${uid}`) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function lockBackup(code: string, uid: string, backup: Backup) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await boxKey(code, salt, uid), new TextEncoder().encode(JSON.stringify(backup)))
  return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) })
}

export async function openBackup(code: string, uid: string, box: string): Promise<Backup> {
  const { salt, iv, ct } = JSON.parse(box) as Record<'salt' | 'iv' | 'ct', string>
  const key = await boxKey(code, unb64(salt), uid)
  let pt: ArrayBuffer
  try { pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct)) } catch { throw new Error('wrong_code') }
  return JSON.parse(new TextDecoder().decode(pt)) as Backup
}
