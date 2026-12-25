import { supabase } from './supabase'

// Every chat is a room with its own colour. Until someone picks one, the colour comes
// from the chat's id, so both people see the same thing without storing anything.

export const ROOMS = ['brick', 'cobalt', 'pine', 'butter', 'berry', 'lagoon', 'moss', 'toffee'] as const
export type Room = (typeof ROOMS)[number]

export const isRoom = (r: unknown): r is Room => ROOMS.includes(r as Room)

export function defaultRoom(seed: string): Room {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  h ^= h >>> 15
  return ROOMS[(Math.imul(h, 2246822519) >>> 8) % ROOMS.length]
}

let missing = false // 007_rooms.sql hasn't been run, so stop asking

/** Colours people have picked. Null when they can't be read. */
export async function pickedRooms(): Promise<Record<string, Room> | null> {
  if (missing) return null
  const { data, error } = await supabase.from('conversations').select('id, room')
  if (error) { missing = error.code === '42703'; return null }
  return Object.fromEntries((data as { id: string; room: unknown }[]).filter((c) => isRoom(c.room)).map((c) => [c.id, c.room as Room]))
}

export async function setRoom(conv: string, room: Room) {
  const { error } = await supabase.rpc('set_room', { conv, new_room: room })
  if (!error) return
  if (error.code === 'PGRST202') throw new Error('Changing colours isn’t switched on yet. Run supabase/007_rooms.sql first.')
  throw error
}

/** Paint the phone's status bar to match what's under it. */
export function paintStatusBar(el: Element) {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')
  if (!ctx) return
  ctx.fillStyle = getComputedStyle(el).backgroundColor
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', `rgb(${r}, ${g}, ${b})`))
}
