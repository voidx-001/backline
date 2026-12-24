import { supabase } from './supabase'

const MESSAGES: Record<string, string> = {
  user_not_found: 'no such user',
  own_name: 'that is you',
  you_blocked: 'you blocked that user. type: unblock <name>',
  too_many_requests: 'too many requests today. try tomorrow',
  request_not_found: 'no request from that user. type: requests',
  bad_username: 'username: 3-20 chars, a-z 0-9 _',
  not_authenticated: 'session expired. log in again',
}

export function contactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
  const key = Object.keys(MESSAGES).find((k) => msg.includes(k))
  return key ? MESSAGES[key] : msg.toLowerCase()
}

export type Conversation = { conversation_id: string; partner_username: string; created_at: string }
/** 'connected' = a chat exists (or just opened). 'requested' = request sent (also shown for unknown names). */
export type Connected = { status: 'connected' | 'requested'; conversation_id: string | null; partner_username: string }
export type Request = { from_username: string; created_at: string }

async function rpc<T>(fn: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export async function connectUser(u: string) {
  const rows = await rpc<Connected[]>('connect_user', { u })
  return rows[0]
}
export const incomingRequests = async () => (await rpc<Request[]>('incoming_requests')) ?? []
export async function acceptRequest(u: string) {
  const rows = await rpc<{ conversation_id: string; partner_username: string }[]>('accept_request', { u })
  return rows[0]
}
export const declineRequest = (u: string) => rpc<void>('decline_request', { u })
export const myConversations = async () => (await rpc<Conversation[]>('my_conversations')) ?? []
export const setAccepting = (on_off: boolean) => rpc<void>('set_accepting', { on_off })
export const blockUser = (u: string) => rpc<void>('block_user', { u })
export const unblockUser = (u: string) => rpc<void>('unblock_user', { u })
export const myBlocks = async () => ((await rpc<{ username: string }[]>('my_blocks')) ?? []).map((r) => r.username)
