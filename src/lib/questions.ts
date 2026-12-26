import { supabase } from './supabase'
import { openWithLinkKey, savedLinkKey } from './ask'
import { decryptText, encryptText } from './crypto'
import { chatRing, type Ring } from './identity'

// One question a day in every chat (supabase/016_questions.sql). Answers are locked with the chat's
// key, and the server holds each one back until both are in.

type Box = { ct: string; iv: string }
type Row = { id: string; question: string; at: string; link_key: string | null; link_iv: string | null; mine: Box | null; answered: boolean; theirs: (Box & { user: string }) | null }
export type Round = {
  id: string
  question: string
  at: string
  mine: string | null
  /** they have answered, whether or not I may see it yet */
  answered: boolean
  theirs: string | null
}
export type Questions = { now: Round | null; past: Round[] }

const CANT_OPEN = 'Can’t open this answer on this device.'
const context = (id: string, who: string) => `round:${id}:${who}`

async function open(row: Row, me: string, ring: Ring): Promise<Round> {
  const link = row.link_key && row.link_iv ? await savedLinkKey(ring, row.id, row.link_key, row.link_iv) : null
  const read = async (box: Box | null, who: string) => {
    if (!box) return null
    if (link) try { return await openWithLinkKey(link, row.id, who, box) } catch { return CANT_OPEN }
    for (const { key } of ring.all) try { return (await decryptText(key, box.ct, box.iv, context(row.id, who))).text } catch { /* try the next key */ }
    return CANT_OPEN
  }
  const [mine, theirs] = await Promise.all([read(row.mine, me), read(row.theirs, row.theirs?.user ?? '')])
  return { id: row.id, question: row.question, at: row.at, answered: row.answered, mine, theirs }
}

export async function chatQuestions(conv: string, me: string, partner: string): Promise<Questions> {
  const [ring, { data, error }] = await Promise.all([chatRing(me, partner), supabase.rpc('chat_questions', { conv })])
  if (error) throw error
  const { now, past } = data as { now: Row | null; past: Row[] }
  return { now: now && await open(now, me, ring), past: await Promise.all(past.map((r) => open(r, me, ring))) }
}

export async function answerQuestion(id: string, me: string, partner: string, text: string) {
  const { current } = await chatRing(me, partner)
  if (!current) throw new Error('Their key isn’t ready yet.')
  const { ciphertext, iv } = await encryptText(current, text, context(id, me))
  const { error } = await supabase.rpc('answer_question', { round: id, ct: ciphertext, iv_b64: iv })
  if (error) throw error
}

export async function clearQuestions(conv: string) {
  const { error } = await supabase.rpc('clear_questions', { conv })
  if (error) throw error
}

// ---- the chat list ----

/** turn: they answered and I haven't. ready: both have, and this device hasn't shown it yet. */
export type Turn = { id: string; state: 'turn' | 'waiting' | 'ready' | 'seen' }
const seenKey = (me: string, conv: string) => `backline:question:${me}:${conv}`
export const markQuestionSeen = (me: string, conv: string, id: string) => localStorage.setItem(seenKey(me, conv), id)

/** By chat. Null when 016_questions.sql hasn't been run. */
export async function loadTurns(me: string): Promise<Record<string, Turn> | null> {
  const { data, error } = await supabase.rpc('my_questions')
  if (error) { if (error.code === 'PGRST202') return null; throw error }
  return Object.fromEntries((data as { conversation_id: string; round_id: string; mine: boolean; theirs: boolean }[]).map((r) => [r.conversation_id, {
    id: r.round_id,
    state: !r.mine ? 'turn' : !r.theirs ? 'waiting' : localStorage.getItem(seenKey(me, r.conversation_id)) === r.round_id ? 'seen' : 'ready',
  } satisfies Turn]))
}
