// Throwaway screenshot harness (never merged): the real CSS and components with sample data, in a 390 x 844 frame.
import { MessageCircleQuestionMark, Plus } from 'lucide-react'
import Block from './components/Block'
import ChatView from './components/ChatView'
import type { ChatMsg } from './components/Thread'
import { defaultRoom, type Room } from './lib/rooms'

const NIGHT = false
const noop = () => {}
const today = new Date()
const at = (h: number, m: number) => { const d = new Date(today); d.setHours(h, m, 0, 0); return d.toISOString() }
const rows: { name: string; room: Room; time: string; text: string; n: number }[] = [
  { name: 'ignite', room: 'pine', time: '10:44 PM', text: 'kal milein? 5 baje', n: 2 },
  { name: 'moonlit_', room: 'cobalt', time: '9:12 PM', text: 'Answered your question', n: 1 },
  { name: 'raza_07', room: 'lagoon', time: 'Sat', text: 'You: theek hai bhai', n: 0 },
  { name: 'hira', room: 'brick', time: 'Fri', text: 'kal class hai?', n: 0 },
  { name: 'sami_k', room: 'butter', time: 'Thu', text: 'You: done, sent', n: 0 },
  { name: 'zoya', room: 'berry', time: 'Wed', text: 'haha okay', n: 0 },
]
const msgs: ChatMsg[] = [
  { id: '1', mine: false, ok: true, text: 'kahan ho?', created_at: at(22, 42), expires_at: null },
  { id: '2', mine: false, ok: true, text: 'kya kar rahe ho?', created_at: at(22, 43), expires_at: null },
  { id: '3', mine: true, ok: true, text: 'kaam khatam kar raha hun', created_at: at(22, 44), expires_at: null },
  { id: '4', mine: true, ok: true, text: 'bas ghar pohncha, 10 min', created_at: at(22, 44), expires_at: null },
  { id: '5', mine: false, ok: true, text: 'kal milein? 5 baje, same place', created_at: at(22, 46), expires_at: null },
]

function Home() {
  return (
    <div className="app">
      <aside className="sidebar">
        <header className="side-head">
          {NIGHT ? <div className="side-title"><h1>Chats</h1><span className="handle">@vexa</span></div> : <h1 className="wordmark">Backline</h1>}
          <div className="side-tools">
            <button type="button" className="icon-btn" aria-label="Add a friend"><Plus aria-hidden="true" /></button>
            <button type="button" className="me" aria-label="Your account and settings"><Block name="vexa" room={defaultRoom('vexa')} className="block-sm" /></button>
          </div>
        </header>
        <nav className="chat-list" aria-label="Chats">
          <div className="notice">
            <p>Save your recovery code. It opens your chats on a new phone.</p>
            <button type="button" className="btn btn-small">Save it</button>
          </div>
          <button type="button" className="row ask-row" data-room="pine">
            <span className="ask-mark" aria-hidden="true"><MessageCircleQuestionMark /></span>
            <span className="row-name">Ask a friend</span>
            <span className="row-text">You answer, they answer, then you both see</span>
          </button>
          <ul>
            {rows.map((c) => (
              <li key={c.name}>
                <button type="button" className={`row${c.n ? ' row-unread room' : ''}`} data-room={c.n ? c.room : undefined}>
                  <Block name={c.name} room={c.room} />
                  <span className="row-name">{c.name}</span>
                  <time className="row-time">{c.time}</time>
                  <span className="row-text">{c.text}</span>
                  {c.n > 0 && <span className="count">{c.n}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
    </div>
  )
}

function Chat() {
  return (
    <div className="app" data-chat="open">
      <main className="main">
        <ChatView partner="ignite" room="pine" msgs={msgs} newFrom={null} reactions={{ '5': { mine: 0 } }} state="ready" typing peer={null} hasKey
          timer={null} now={Date.now()} getDraft={() => ''} onDraft={noop} onSend={noop} onReact={noop} onRetry={noop} onReload={noop} onBack={noop} onInfo={noop} onAcceptKey={noop} />
      </main>
    </div>
  )
}

export default function Preview() {
  const [, screen, theme] = location.hash.split('-') // #preview-home-dark
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark'
  document.getElementById('splash')?.remove()
  return <div className="frame">{screen === 'chat' ? <Chat /> : <Home />}</div>
}
