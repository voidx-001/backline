import { supabase } from './supabase'

// Reports (supabase/010_safety.sql). The server can't read chats, so the reporter chooses to send
// the latest messages. Always show them exactly what evidence() returns before they agree.

export const REASONS = [
  ['sexual', 'Sexual or creepy messages'],
  ['underage', 'Seems under 18'],
  ['threats', 'Threats or bullying'],
  ['hate', 'Hate'],
  ['spam', 'Spam or a scam'],
  ['other', 'Something else'],
] as const
export type Reason = (typeof REASONS)[number][0]
export type Evidence = { mine: boolean; text: string }[]

/** The last 30 messages that this device could open. This is exactly what gets sent. */
export const evidence = (msgs: { mine: boolean; text: string; ok: boolean }[]): Evidence =>
  msgs.filter((m) => m.ok).slice(-30).map(({ mine, text }) => ({ mine, text }))

async function rpc(fn: string, args?: Record<string, unknown>) {
  const { error } = await supabase.rpc(fn, args)
  if (error?.code === 'PGRST202') throw new Error('Reporting isn’t switched on yet. You can still block them.')
  if (error) throw error
}

/** Ends the chat, blocks them, and reports them. Pass no messages if the person chose not to share any. */
export const reportNight = (pair: string, why: Reason, words: string, items: Evidence) => rpc('report_night', { p: pair, why, words, items })
/** Same for a normal chat. The chat is deleted for both people. */
export const reportChat = (conv: string, why: Reason, words: string, items: Evidence) => rpc('report_chat', { conv, why, words, items })

export const confirmNightAge = () => rpc('confirm_night_age')
