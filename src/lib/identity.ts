import { supabase } from './supabase'
import {
  b64, canonicalKey, generateIdentity, importChatKey, importIdentity, loadIdentity, saveIdentity, sharedKey, wrapUpChatKey, type Identity,
} from './crypto'
import { lockBackup, newCode, openBackup } from './recovery'

// Which key this device uses, and what happens when the account's key lives somewhere else.
// A device never replaces the account's key without being asked to.

export type KeyState =
  | { kind: 'ready'; identity: Identity }
  | { kind: 'locked'; hasBackup: boolean } // the account's key is on another device
export type RecoveryState = 'unsaved' | 'none' | 'saved' | 'off' // off: 008_keys.sql hasn't been run

const NOT_SET_UP = new Set(['PGRST202', 'PGRST205', '42P01'])
const isMissing = (e: { code?: string } | null) => !!e?.code && NOT_SET_UP.has(e.code)

const live = new Map<string, Promise<KeyState>>()

export function keyState(uid: string, again = false): Promise<KeyState> {
  let p = again ? undefined : live.get(uid)
  if (!p) {
    // One tab at a time, so two tabs opened together can't each make a key.
    p = navigator.locks ? navigator.locks.request(`backline-key-${uid}`, () => resolve(uid)) : resolve(uid)
    live.set(uid, p)
    p.catch(() => { if (live.get(uid) === p) live.delete(uid) })
  }
  return p
}

export async function ensureIdentity(uid: string) {
  const s = await keyState(uid)
  if (s.kind !== 'ready') throw new Error('Your keys are on another device.')
  return { identity: s.identity }
}

async function serverKey(uid: string) {
  const { data, error } = await supabase.from('profiles').select('public_key').eq('id', uid).single()
  if (error) throw error
  return data.public_key as string | null
}

async function upload(publicKey: string) {
  const { error } = await supabase.rpc('set_public_key', { k: publicKey })
  if (error) throw error
}

async function fetchBackup() {
  const { data, error } = await supabase.rpc('get_key_backup')
  if (isMissing(error)) return undefined
  if (error) throw error
  return data as string | null
}

async function resolve(uid: string): Promise<KeyState> {
  let mine = await loadIdentity(uid)
  if (mine?.pending) mine = await publish(uid, mine)
  const server = await serverKey(uid)
  if (mine) {
    if (!server) await upload(mine.publicKey) // an earlier upload failed
    if (!server || canonicalKey(server) === canonicalKey(mine.publicKey)) return { kind: 'ready', identity: mine }
  }
  if (!server) return { kind: 'ready', identity: await create(uid) }
  return { kind: 'locked', hasBackup: !!(await fetchBackup()) }
}

/** Send a new key and its backup. Saved on the device first, so a dropped connection can be finished later. */
async function publish(uid: string, next: Identity): Promise<Identity> {
  const { pending, ...rest } = next
  const { error } = await supabase.rpc('set_identity', { k: next.publicKey, new_backup: pending })
  const done: Identity = rest
  if (isMissing(error)) { await upload(next.publicKey); delete done.code } else if (error) throw error
  await saveIdentity(uid, done)
  return done
}

/** Message keys that a new private key can't work out again, so they travel in the backup. */
async function leftoverKeys(uid: string, old: Identity): Promise<NonNullable<Identity['chatKeys']>> {
  const { data, error } = await supabase.from('key_history').select('public_key').neq('user_id', uid)
  if (isMissing(error)) return old.chatKeys ?? []
  if (error) throw error
  const out = [...(old.chatKeys ?? [])]
  for (const { public_key } of data as { public_key: string }[]) {
    for (const o of [old, ...(old.older ?? [])]) {
      out.push({ peer: canonicalKey(public_key), key: await wrapUpChatKey(o.privateKey, public_key) })
    }
  }
  return out
}

async function create(uid: string, old?: Identity): Promise<Identity> {
  const { privateKey, publicKey, jwk } = await generateIdentity()
  const chatKeys = old ? await leftoverKeys(uid, old) : []
  const code = newCode()
  const pending = await lockBackup(code, uid, {
    v: 1, jwk, publicKey,
    chatKeys: [...new Map((await Promise.all(chatKeys.map(async (c) => ({ peer: c.peer, key: b64(await crypto.subtle.exportKey('raw', c.key)) }))))
      .map((c) => [c.peer + c.key, c])).values()],
  })
  const next: Identity = {
    privateKey, publicKey, chatKeys: old?.chatKeys ?? [], code, pending,
    older: old ? [{ privateKey: old.privateKey, publicKey: old.publicKey }, ...(old.older ?? [])] : [],
  }
  await saveIdentity(uid, next)
  return publish(uid, next)
}

/** New key and new code. Used for a first recovery code, a lost one, or starting over on this device. */
export async function replaceKey(uid: string) {
  const identity = await create(uid, await loadIdentity(uid))
  live.set(uid, Promise.resolve({ kind: 'ready', identity }))
  return identity
}

/** Bring the account's key to this device. */
export async function restore(uid: string, code: string) {
  const box = await fetchBackup()
  if (!box) throw new Error('This account has no recovery code yet.')
  const b = await openBackup(code, uid, box)
  const old = await loadIdentity(uid)
  const keep = old && canonicalKey(old.publicKey) !== canonicalKey(b.publicKey)
  const identity: Identity = {
    privateKey: await importIdentity(b.jwk), publicKey: b.publicKey,
    chatKeys: [
      ...await Promise.all(b.chatKeys.map(async (c) => ({ peer: c.peer, key: await importChatKey(c.key) }))),
      ...(old?.chatKeys ?? []),
    ],
    older: [...(keep ? [{ privateKey: old.privateKey, publicKey: old.publicKey }] : []), ...(old?.older ?? [])],
  }
  await saveIdentity(uid, identity)
  const server = await serverKey(uid)
  if (!server || canonicalKey(server) !== canonicalKey(b.publicKey)) await upload(b.publicKey)
  live.set(uid, Promise.resolve({ kind: 'ready', identity }))
}

export async function recoveryState(uid: string): Promise<RecoveryState> {
  const { identity } = await ensureIdentity(uid)
  if (identity.code) return 'unsaved'
  const box = await fetchBackup()
  return box === undefined ? 'off' : box ? 'saved' : 'none'
}

/** Once it's written down, the code is wiped from this device. */
export async function codeSaved(uid: string) {
  const { identity } = await ensureIdentity(uid)
  delete identity.code
  await saveIdentity(uid, identity)
}

// ---- a chat's keys ----

export type Ring = {
  /** the friend's key right now, or null if they've never logged in */
  theirs: string | null
  /** locks new messages */
  current: CryptoKey | null
  /** opens messages, newest first */
  all: { peer: string; key: CryptoKey }[]
}

// The last ring fetched for each friend, so the chat list and reopening a chat don't ask the server again.
// Only for opening messages and a first look: anything that sends, or checks for a changed key, fetches fresh.
const rings = new Map<string, { at: number; ring: Ring }>()

/** A ring fetched in the last maxAge ms, or a fresh one. */
export async function recentRing(uid: string, partner: string, maxAge = 120_000): Promise<Ring> {
  const hit = rings.get(`${uid}:${partner}`)
  return hit && Date.now() - hit.at < maxAge ? hit.ring : chatRing(uid, partner)
}

export async function chatRing(uid: string, partner: string): Promise<Ring> {
  const [{ identity }, { data, error }] = await Promise.all([
    ensureIdentity(uid),
    supabase.from('profiles').select('id, public_key').eq('username', partner).single(),
  ])
  if (error) throw error
  const theirs = data.public_key as string | null
  const past = await supabase.from('key_history').select('public_key').eq('user_id', data.id).order('added_at', { ascending: false }).limit(20)
  if (past.error && !isMissing(past.error)) throw past.error
  const seen = new Set<string>()
  const keys = [theirs, ...((past.data ?? []) as { public_key: string }[]).map((k) => k.public_key)]
    .filter((k): k is string => !!k && !seen.has(canonicalKey(k)) && !!seen.add(canonicalKey(k)))
  const all: Ring['all'] = []
  for (const mine of [identity, ...(identity.older ?? [])]) {
    for (const k of keys) all.push({ peer: canonicalKey(k), key: await sharedKey(mine.privateKey, k) })
  }
  all.push(...(identity.chatKeys ?? []).filter((c) => seen.has(c.peer)))
  const ring = { theirs, current: theirs ? all[0].key : null, all }
  rings.set(`${uid}:${partner}`, { at: Date.now(), ring })
  return ring
}
