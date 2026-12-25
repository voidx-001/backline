import type { Room } from '../lib/rooms'

/** A person, as a square of their room's paint with their initial on it. */
export default function Block({ name, room, className = '' }: { name: string; room: Room; className?: string }) {
  return <span className={`block ${className}`} data-room={room} aria-hidden="true">{name.replace(/_/g, '')[0] ?? ''}</span>
}
