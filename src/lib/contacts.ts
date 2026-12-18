import { supabase } from './supabase'

const MESSAGES: Record<string, string> = {
  user_not_found: 'no such user',
  own_name: 'that is you',
  you_blocked: 'you blocked that user. type: unblock <name>',
  too_many_requests: 'too many new connections today. try tomorrow',
  not_authenticated: 'session expired. log in again',
}

export function contactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
  const key = Object.keys(MESSAGES).find((k) => msg.includes(k))
  return key ? MESSAGES[key] : msg.toLowerCase()
}

export type Conversation = { conversation_id: string; partner_username: string; created_at: string }
export type Connected = { conversation_id: string; partner_username: string; is_new: boolean }

async function rpc<T>(fn: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export async function connectUser(u: string) {
  const rows = await rpc<Connected[]>('connect_user', { u })
  return rows[0]
}
export const myConversations = async () => (await rpc<Conversation[]>('my_conversations')) ?? []
export const setAccepting = (on_off: boolean) => rpc<void>('set_accepting', { on_off })
export const blockUser = (u: string) => rpc<void>('block_user', { u })
export const unblockUser = (u: string) => rpc<void>('unblock_user', { u })
export const myBlocks = async () => ((await rpc<{ username: string }[]>('my_blocks')) ?? []).map((r) => r.username)
