import { supabase } from './supabase'
import { contactError } from './contacts'
import { lastRead } from './local'
import { decryptText, encryptText, generateIdentity, loadIdentity, saveIdentity, sharedKey, type Identity } from './crypto'

export { contactError as chatError }

export type Row = { id: string; sender: string; ciphertext: string; iv: string; created_at: string; expires_at: string | null }
export type Msg = { id: string; mine: boolean; text: string; ok: boolean; created_at: string; expires_at: string | null }

// ---- identity: make sure this device has a key and the server has its public half ----

const pending = new Map<string, Promise<{ identity: Identity; reset: boolean }>>()

export function ensureIdentity(uid: string) {
  let p = pending.get(uid)
  if (!p) {
    p = (async () => {
      const existing = await loadIdentity(uid)
      if (existing) {
        // Heal: an earlier upload may have failed, so make sure the server has this key.
        const { data: mine } = await supabase.from('profiles').select('public_key').eq('id', uid).single()
        if (mine?.public_key !== existing.publicKey) {
          const { error } = await supabase.rpc('set_public_key', { k: existing.publicKey })
          if (error) throw error
        }
        return { identity: existing, reset: false }
      }
      const { data } = await supabase.from('profiles').select('public_key').eq('id', uid).single()
      const identity = await generateIdentity()
      await saveIdentity(uid, identity)
      const { error } = await supabase.rpc('set_public_key', { k: identity.publicKey })
      if (error) throw error
      return { identity, reset: !!data?.public_key } // server had a key from another device
    })()
    p.catch(() => pending.delete(uid))
    pending.set(uid, p)
  }
  return p
}

export async function partnerKey(username: string) {
  const { data, error } = await supabase.from('profiles').select('public_key').eq('username', username).single()
  if (error) throw error
  return (data?.public_key as string | null) ?? null
}

// ---- messages ----

export async function conversationTimer(conv: string) {
  const { data, error } = await supabase.from('conversations').select('disappear_seconds').eq('id', conv).single()
  if (error) throw error
  return (data?.disappear_seconds as number | null) ?? null
}

export async function setTimer(conv: string, secs: number | null) {
  const { error } = await supabase.rpc('set_disappear', { conv, secs })
  if (error) throw error
}

export async function loadRows(conv: string) {
  await supabase.rpc('purge_expired')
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
  const [{ identity }, theirs] = await Promise.all([ensureIdentity(me), partnerKey(partner)])
  return decryptRow(row, me, theirs ? await sharedKey(identity.privateKey, theirs) : null)
}

export async function decryptRow(row: Row, me: string, key: CryptoKey | null): Promise<Msg> {
  const base = { id: row.id, mine: row.sender === me, created_at: row.created_at, expires_at: row.expires_at }
  if (!key) return { ...base, text: 'Can’t open this message', ok: false }
  try {
    return { ...base, text: await decryptText(key, row.ciphertext, row.iv), ok: true }
  } catch {
    return { ...base, text: 'Can’t open this message. It was locked with an older key.', ok: false }
  }
}

export async function sendEncrypted(conv: string, key: CryptoKey, text: string) {
  const { ciphertext, iv } = await encryptText(key, text)
  const { data, error } = await supabase.rpc('send_message', { conv, ct: ciphertext, iv_b64: iv })
  if (error) throw error
  return data as string
}

export { sharedKey }

export async function unreadCount(me: string, conv: string) {
  const { count } = await supabase.from('messages').select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv).neq('sender', me).gt('created_at', lastRead(me, conv))
  return count ?? 0
}
