import { supabase } from './supabase'
import { decryptText, encryptText } from './crypto'
import type { Ring } from './identity'

// One reaction per person per message, encrypted like a message. What gets locked is the emoji's
// place in this list, so every choice looks the same size to the server. Only ever add to the end.
export const REACTIONS = [
  ['❤️', 'Love'], ['👍', 'Yes'], ['😂', 'Funny'], ['😮', 'Wow'], ['😢', 'Sad'], ['🙏', 'Thanks'],
] as const

/** By message: the place in REACTIONS that each person picked. */
export type Reactions = Record<string, { mine?: number; theirs?: number }>

const context = (conv: string, who: string, msg: string) => `react:${conv}:${who}:${msg}`
const NOT_SET_UP = new Set(['PGRST202', 'PGRST205', '42P01'])

/** Null when supabase/015_reactions.sql hasn't been run. Ones this device can't open are left out. */
export async function loadReactions(conv: string, me: string, ring: Ring): Promise<Reactions | null> {
  const { data, error } = await supabase.from('reactions').select('message_id, user_id, ciphertext, iv')
    .eq('conversation_id', conv).order('at', { ascending: false }).limit(500)
  if (error) { if (NOT_SET_UP.has(error.code)) return null; throw error }
  const out: Reactions = {}
  await Promise.all((data as { message_id: string; user_id: string; ciphertext: string; iv: string }[]).map(async (r) => {
    for (const { key } of ring.all) {
      try {
        const pick = Number((await decryptText(key, r.ciphertext, r.iv, context(conv, r.user_id, r.message_id))).text)
        if (REACTIONS[pick]) (out[r.message_id] ??= {})[r.user_id === me ? 'mine' : 'theirs'] = pick
        return
      } catch { /* try the next key */ }
    }
  }))
  return out
}

/** Undefined takes the reaction away. */
export async function sendReaction(conv: string, me: string, msg: string, key: CryptoKey, pick: number | undefined) {
  const box = pick === undefined ? null : await encryptText(key, String(pick), context(conv, me, msg))
  const { error } = await supabase.rpc('react', { msg, ct: box?.ciphertext ?? null, iv_b64: box?.iv ?? null })
  if (error) throw error
}
