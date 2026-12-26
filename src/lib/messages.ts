import { supabase } from './supabase'
import { contactError } from './contacts'
import { chatRing, recentRing, type Ring } from './identity'
import { knownKeys, lastRead } from './local'
import { canonicalKey, decryptText, encryptText } from './crypto'

export { contactError as chatError }

export type Row = { id: string; sender: string; ciphertext: string; iv: string; created_at: string; expires_at: string | null }
export type Msg = { id: string; mine: boolean; text: string; ok: boolean; /** from a key this device has never seen */ odd?: boolean; /** when the sender's phone says it was written, if the server says something very different */ written?: string; /** never the same twice, so a repeat is a copy */ iv?: string; /** the message this one answers */ reply?: string; created_at: string; expires_at: string | null }

// ---- messages ----

const CLOCKS = 2 * 3_600_000 // phones can be a little wrong, not by hours
export const context = (conv: string, sender: string) => `chat:${conv}:${sender}`

export async function conversationTimer(conv: string) {
  const { data, error } = await supabase.from('conversations').select('disappear_seconds').eq('id', conv).single()
  if (error) throw error
  return (data?.disappear_seconds as number | null) ?? null
}

export async function setTimer(conv: string, secs: number | null) {
  const { error } = await supabase.rpc('set_disappear', { conv, secs })
  if (error) throw error
}

let purged = 0

export async function loadRows(conv: string) {
  // Housekeeping only: the read policy already hides expired messages, so don't wait for it, and once a minute is plenty.
  if (Date.now() - purged > 60_000) { purged = Date.now(); void supabase.rpc('purge_expired').then(() => {}, () => {}) }
  const { data, error } = await supabase.from('messages')
    .select('id, sender, ciphertext, iv, created_at, expires_at')
    .eq('conversation_id', conv).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  return ((data ?? []) as Row[]).reverse()
}

/** Newest message in a chat, decrypted on this device for the chat list. */
export async function latestMessage(conv: string, partner: string, me: string): Promise<Msg | null> {
  const { data, error } = await supabase.from('messages')
    .select('id, sender, ciphertext, iv, created_at, expires_at')
    .eq('conversation_id', conv).order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  const row = (data as Row[] | null)?.[0]
  if (!row) return null
  return openPreview(row, conv, me, partner)
}

/** The newest message of many chats in one request, by the ids the inbox gave. */
export async function latestMessages(chats: { conversation_id: string; partner_username: string; last_id: string }[], me: string) {
  const { data, error } = await supabase.from('messages')
    .select('id, sender, ciphertext, iv, created_at, expires_at').in('id', chats.map((c) => c.last_id))
  if (error) throw error
  const byId = new Map((data as Row[]).map((r) => [r.id, r]))
  return Promise.all(chats.map(async (c) => {
    const row = byId.get(c.last_id)
    return { conv: c.conversation_id, msg: row ? await openPreview(row, c.conversation_id, me, c.partner_username) : null }
  }))
}

/** Try the keys we fetched lately first; only ask the server again if they can't open it. */
async function openPreview(row: Row, conv: string, me: string, partner: string) {
  const m = await decryptRow(row, conv, me, partner, await recentRing(me, partner))
  return m.ok ? m : decryptRow(row, conv, me, partner, await chatRing(me, partner))
}

export async function decryptRow(row: Row, conv: string, me: string, partner: string, ring: Ring): Promise<Msg> {
  const base = { id: row.id, iv: row.iv, mine: row.sender === me, created_at: row.created_at, expires_at: row.expires_at }
  for (const { peer, key } of ring.all) {
    let text: string, at: number | null, reply: string | undefined
    try { ({ text, at, reply } = await decryptText(key, row.ciphertext, row.iv, context(conv, row.sender))) } catch { continue }
    const expected = base.mine || (ring.theirs && canonicalKey(ring.theirs) === peer) || knownKeys(me, partner).includes(peer)
    const written = at !== null && Math.abs(at - new Date(row.created_at).getTime()) > CLOCKS ? new Date(at).toISOString() : undefined
    return { ...base, text, ok: true, odd: !expected, written, reply }
  }
  return { ...base, text: 'Can’t open this message. It was locked with an older key, or changed on the way.', ok: false }
}

export const isCopy = (m: Msg, others: Msg[]) => !!m.iv && others.some((x) => x.iv === m.iv && x.id !== m.id)

/** A chat's history, oldest first, without copies of the same message. */
export async function decryptRows(rows: Row[], conv: string, me: string, partner: string, ring: Ring) {
  const all = await Promise.all(rows.map((r) => decryptRow(r, conv, me, partner, ring)))
  return all.filter((m, i) => !isCopy(m, all.slice(0, i)))
}

export async function sendEncrypted(conv: string, me: string, key: CryptoKey, text: string, reply?: string) {
  const { ciphertext, iv } = await encryptText(key, text, context(conv, me), undefined, reply)
  const { data, error } = await supabase.rpc('send_message', { conv, ct: ciphertext, iv_b64: iv })
  if (error) throw error
  return data as string
}

export async function unreadCount(me: string, conv: string) {
  const { count } = await supabase.from('messages').select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv).neq('sender', me).gt('created_at', lastRead(me, conv))
  return count ?? 0
}
