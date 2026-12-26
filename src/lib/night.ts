import { supabase } from './supabase'
import { decryptText, encryptText, loadNightKeys, saveNightKeys, sharedKey, throwawayKey } from './crypto'
import { chatRing } from './identity'
import { context } from './messages'
import type { Room } from './rooms'

// Crowd nights: short chats with a random person from the same crowd (supabase/009_nights.sql).
// Until both people tap Keep, all this device ever learns about the other is a nickname and a
// throwaway key. Never put a username or user id in a night message or a live channel.

export type Night = { id: string; starts_at: string; ends_at: string; chat_seconds: number }
export type Crowd = { name: string; room: Room; now: string; /** on now, or the next one */ night: Night | null; /** the first one that hasn't started */ next: string | null }

export type NightView = { now: string } & (
  | { state: 'idle' }
  | { state: 'waiting'; waiting: number }
  | { state: 'paired'; pair: string; ends_at: string; question: string; my_nick: string; nick: string; my_key: string; key: string; i_kept: boolean }
  | { state: 'kept'; pair: string; conversation_id: string; username: string }
)
export type Paired = Extract<NightView, { state: 'paired' }>
export type NightMsg = { id: number; mine: boolean; text: string; ok: boolean; created_at: string }

type Row = { id: number; mine: boolean; ciphertext: string; iv: string; created_at: string }

async function rpc<T>(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export const crowdNight = (slug: string) => rpc<Crowd | null>('crowd_night', { s: slug })

/** Get in line with a brand new key, so one partner can't be linked to the next. */
export async function joinNight(uid: string, night: string) {
  const key = await throwawayKey()
  // The last few stay: joining while already in a chat keeps that chat's key in use.
  await saveNightKeys(uid, [key, ...(await loadNightKeys(uid))].slice(0, 4))
  return rpc<NightView>('night_join', { n: night, k: key.publicKey })
}

/** Call every 3 seconds or so. After 15 seconds of silence the server gives your partner to someone else. */
export const tickNight = (night: string) => rpc<NightView>('night_tick', { n: night })
export const leaveNight = (night: string) => rpc<void>('night_leave', { n: night })
/** Says nothing about the other person unless both have tapped it. */
export const keepChat = (pair: string) => rpc<NightView>('night_keep', { p: pair })

async function chatKey(uid: string, view: Paired) {
  const mine = (await loadNightKeys(uid)).find((k) => k.publicKey === view.my_key)
  if (!mine) throw new Error('This chat was opened on another device.')
  return sharedKey(mine.privateKey, view.key)
}

// Who wrote it is their throwaway key: nobody has a name yet.
const nightContext = (view: Paired, mine: boolean) => `night:${view.pair}:${mine ? view.my_key : view.key}`

export async function sendNight(uid: string, view: Paired, text: string) {
  const { ciphertext, iv } = await encryptText(await chatKey(uid, view), text, nightContext(view, true))
  return rpc<number>('night_send', { p: view.pair, ct: ciphertext, iv_b64: iv })
}

export async function readNight(uid: string, view: Paired, after = 0): Promise<NightMsg[]> {
  const [key, rows] = await Promise.all([chatKey(uid, view), rpc<Row[]>('night_read', { p: view.pair, after_id: after })])
  return Promise.all(rows.map(async ({ id, mine, created_at, ciphertext, iv }) => {
    try { return { id, mine, created_at, text: (await decryptText(key, ciphertext, iv, nightContext(view, mine))).text, ok: true } } catch {
      return { id, mine, created_at, text: 'Can’t open this message', ok: false }
    }
  }))
}

/** After Keep: lock your own messages again with your normal key and move them into the new chat. Safe to repeat. */
export async function carryOver(uid: string, view: Paired, username: string, conv: string) {
  const mine = (await readNight(uid, view)).filter((m) => m.mine && m.ok)
  if (!mine.length) return
  const { current } = await chatRing(uid, username)
  if (!current) throw new Error('Their key isn’t ready yet.')
  await rpc<void>('night_carry', {
    p: view.pair,
    items: await Promise.all(mine.map(async (m) => {
      const { ciphertext, iv } = await encryptText(current, m.text, context(conv, uid), new Date(m.created_at).getTime())
      return { id: m.id, ct: ciphertext, iv }
    })),
  })
}
