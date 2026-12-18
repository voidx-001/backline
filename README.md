# Backline

Terminal-style end-to-end encrypted messenger. Username and password only: no phone, no email.

- Connect with anyone by exact username. Block with one command.
- Messages are encrypted on your device (ECDH P-256 + AES-GCM). The server stores ciphertext only.
- Private keys never leave the device. No email means no recovery: lose the keys and the old chats are gone.
- Safety numbers (`verify`) prove nobody is faking a key. Disappearing messages. Unread counts. Installable as a phone app.

## Setup

1. Create a Supabase project. Turn **off** Authentication > Providers > Email > Confirm email.
2. Run the files in `supabase/` in order in the SQL Editor: `001` to `005`.
3. Copy `.env.example` to `.env.local` and fill in your project URL and anon key.
4. `npm install` then `npm run dev`.

## Deploy (Vercel)

Import the repo on vercel.com. Add the two env vars `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then deploy.
The app only installs on a phone over HTTPS, so use the deployed address. Keys are tied to the address, so chats made on `localhost` stay on `localhost`.

## Commands

Type a username to connect. `help` lists everything: `ls`, `open`, `verify`, `block`, `keys`, `accepting on|off`. Inside a chat: `/vanish`, `/verify`, `/block`, `/exit`.
