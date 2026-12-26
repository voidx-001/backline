import { supabase } from './supabase'
import { myConversations, type Conversation } from './contacts'
import { readMarks } from './local'
import { unreadCount } from './messages'
import { isRoom, pickedRooms, type Room } from './rooms'

export type InboxChat = Conversation & {
  unread: number
  /** its newest message, or undefined when the server can't say */
  last_id?: string | null
}
type Row = Conversation & { room: unknown; unread: number; last_id: string | null }

let missing = false // 013_inbox.sql hasn't been run, so ask chat by chat instead

/** Every chat with its unread count and colour, in one request. Rooms are null when they can't be read. */
export async function loadInbox(me: string): Promise<{ chats: InboxChat[]; rooms: Record<string, Room> | null }> {
  if (!missing) {
    const { data, error } = await supabase.rpc('my_inbox', { seen: readMarks(me) })
    if (!error) {
      const rows = (data ?? []) as Row[]
      return {
        chats: rows.map(({ conversation_id, partner_username, created_at, unread, last_id }) => ({ conversation_id, partner_username, created_at, unread, last_id })),
        rooms: Object.fromEntries(rows.filter((r) => isRoom(r.room)).map((r) => [r.conversation_id, r.room as Room])),
      }
    }
    if (error.code !== 'PGRST202') throw error
    missing = true
  }
  const [list, rooms] = await Promise.all([myConversations(), pickedRooms()])
  return { chats: await Promise.all(list.map(async (c) => ({ ...c, unread: await unreadCount(me, c.conversation_id) }))), rooms }
}
