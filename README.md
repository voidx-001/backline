# Backline

End-to-end encrypted messenger where every chat is a room with its own colour. Just a username and a password.

- Add people by exact username: they get a request and the chat opens when they accept. Your invite link opens a chat straight away. Block from the chat details.
- Messages are encrypted on your device (ECDH P-256 + AES-GCM). The server stores ciphertext only, and can't pass a new message off as someone else's or move it to another chat (messages sent before 27 December 2026 may not be covered).
- Your private key leaves the device only inside a backup locked with your recovery code. The server never sees the code, and there is no other way back: lose the device and the code, and the old chats are gone.
- Safety numbers prove nobody is faking a key. Disappearing messages. Unread counts. Installable as a phone app.

## Setup

1. Create a Supabase project. Under Authentication > Providers, leave **Email** on and turn **off** Confirm email inside it. Backline doesn't use email, but that's what Supabase calls logging in with a password. Each username gets an internal ID ending in `.invalid`, which can't receive anything (`src/lib/account.ts`).
2. Run the files in `supabase/` in order in the SQL Editor: `001` to `005`, then `007` to `017`. After `014`, go to Authentication > Hooks, add a **Send Email** hook, choose Postgres, and pick the function `send_nothing`. Now no login message can ever be sent. (`006` is for notifications, below. If you use it, run it before `009`.) `009` and `010` add crowd nights: short random chats between people who open the same link. The top of `009` shows how to plan a night, and the top of `010` how to read reports and ban someone. If you ever run an older file again, run `011`, `012` and `017` again after it. `017` adds message requests and secret invite codes; put the matching app live straight after it.
3. Copy `.env.example` to `.env.local` and fill in your project URL and anon key.
4. `npm install` then `npm run dev`.

## Deploy (Vercel)

Import the repo on vercel.com. Add the two env vars `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then deploy.
The app only installs on a phone over HTTPS, so use the deployed address. Keys are tied to the address, so chats made on `localhost` stay on `localhost`.

## Notifications (server)

When someone messages you, your devices get a push alert that says only **New message**: no text, no username.
The server can't read messages, and a lock screen shouldn't say who is writing.

One-time setup (Ubuntu terminal, in this repo). `YOUR-REF` is the id in your Supabase URL (`https://YOUR-REF.supabase.co`).

1. Make the push keys and a webhook secret. Keep the output private.

   ```bash
   npx web-push generate-vapid-keys
   openssl rand -hex 32
   ```

2. Give the push function its secrets and deploy it:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR-REF
   npx supabase secrets set VAPID_PUBLIC_KEY=PUBLIC_KEY VAPID_PRIVATE_KEY=PRIVATE_KEY VAPID_SUBJECT=mailto:you@example.com PUSH_WEBHOOK_SECRET=WEBHOOK_SECRET
   npx supabase functions deploy push --no-verify-jwt
   ```

   `--no-verify-jwt` is right here: the function checks `PUSH_WEBHOOK_SECRET` itself and refuses everything else.

3. Run `supabase/006_push.sql` in the SQL Editor, then tell the database where the function is (same SQL Editor):

   ```sql
   select vault.create_secret('https://YOUR-REF.supabase.co/functions/v1/push', 'push_function_url');
   select vault.create_secret('WEBHOOK_SECRET', 'push_webhook_secret');
   ```

4. Check it answers (should print `{"sent":0,"note":"no such message"}`; a wrong secret gives `401`):

   ```bash
   curl -s -X POST https://YOUR-REF.supabase.co/functions/v1/push \
     -H 'Content-Type: application/json' -H 'x-webhook-secret: WEBHOOK_SECRET' \
     -d '{"message_id":"00000000-0000-4000-8000-000000000000"}'
   ```

5. Add `VITE_VAPID_PUBLIC_KEY=PUBLIC_KEY` to Vercel and `.env.local` (the app uses it to turn notifications on).

Function tests: `cd supabase/functions/push && deno test --allow-env --allow-read push_test.ts`

Cost: web push is free; the function runs once per message, and the Supabase Free plan includes 500,000 runs a month.

## Using it

- **Invite a friend** with your link or its code. The username sits after a `#`, so it never reaches the server's logs.
- **Ask a friend**: answer a question about them and send the link. They have to answer before either of you sees anything. The key to your answer is in the part of the link that never reaches the server.
- **Today's question** sits at the top of each chat. Both answers open once you've both written one.
- **Add a friend** with their exact username, or paste their link. The chat opens straight away.
- **React or reply**: tap a message, or point at it on a computer. Double-tap for ❤️. The server can't see which emoji you picked or which message you're answering.
- **Chat details** (tap the name at the top of a chat): room colour, disappearing messages, safety number, block.
- **New phone or browser**: log in, then type your recovery code to open your chats there.
- **You** (tap your initial): recovery code, light or dark, notifications, who can add you, blocked people, key check, log out.

A chat's colour comes from its id until someone picks one, so both people see the same colour (`src/lib/rooms.ts`). To let people change it, run `supabase/007_rooms.sql` in the SQL Editor. Colours, type and spacing live in `src/tokens.css`.
