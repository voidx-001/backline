import { supabase } from './supabase'

const MESSAGES: Record<string, string> = {
  user_not_found: 'No one has that username. Check the spelling.',
  own_name: 'That’s you. Try a friend.',
  you_blocked: 'You blocked them. Unblock them in your settings first.',
  too_many_requests: 'That’s a lot of new friends for one day. Try again tomorrow.',
  banned: 'This account can’t send messages or add people.',
  paused: 'Your account is paused from nights while reports are checked.',
  confirm_age: 'Nights are for people 18 and over. Confirm your age first.',
  daily_limit: 'You’ve met a lot of people today. Come back tomorrow.',
  nights_not_ready: 'Nights aren’t open yet.',
  night_closed: 'This night isn’t open right now.',
  chat_over: 'This chat has ended.',
  too_many_messages: 'That’s the most messages one chat can hold.',
  slow_down: 'You’re sending very fast. Wait a minute, then try again.',
  message_limit: 'You’ve reached today’s message limit. Try again tomorrow.',
  ask_gone: 'This question is gone. Ask your friend for a new link.',
  ask_taken: 'Someone else already answered this one.',
  too_many_asks: 'That’s a lot of questions for one day. Send more tomorrow.',
  already_answered: 'You’ve already answered this one.',
  question_gone: 'This question is gone. There’s a new one in the chat.',
  message_gone: 'That message is gone.',
  wrong_code: 'That code doesn’t open this account. Check each character.',
  request_not_found: 'That request isn’t waiting any more.',
  not_authenticated: 'You’ve been logged out. Log in again.',
}

export function contactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)
  const key = Object.keys(MESSAGES).find((k) => msg.includes(k))
  return key ? MESSAGES[key] : msg
}

/** Trying again straight away won't help, so say why. */
export const isLimit = (err: unknown) => /slow_down|message_limit/.test((err as { message?: string } | null)?.message ?? '')

export type Conversation = { conversation_id: string; partner_username: string; created_at: string }
/** 'connected': a chat exists or just opened. 'requested': a request went out (also the answer for names that don't exist). */
export type Connected = { status: 'connected' | 'requested'; conversation_id: string | null; partner_username: string }
export type Request = { from_username: string; created_at: string }

async function rpc<T>(fn: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

/** code: the secret part of their invite link, which opens the chat without a request. */
export async function connectUser(u: string, code?: string) {
  const rows = await rpc<Connected[]>('connect_user', code ? { u, link_code: code } : { u })
  return rows[0]
}
export const incomingRequests = async () => (await rpc<Request[]>('incoming_requests')) ?? []
export async function acceptRequest(u: string) {
  const rows = await rpc<{ conversation_id: string; partner_username: string }[]>('accept_request', { u })
  return rows[0]
}
export const declineRequest = (u: string) => rpc<void>('decline_request', { u })
export const myInviteCode = () => rpc<string>('my_invite_code')
export const resetInviteCode = () => rpc<string>('reset_invite_code')
export const myConversations = async () => (await rpc<Conversation[]>('my_conversations')) ?? []
export const setAccepting = (on_off: boolean) => rpc<void>('set_accepting', { on_off })
export const blockUser = (u: string) => rpc<void>('block_user', { u })
export const unblockUser = (u: string) => rpc<void>('unblock_user', { u })
export const myBlocks = async () => ((await rpc<{ username: string }[]>('my_blocks')) ?? []).map((r) => r.username)
