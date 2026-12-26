import { disablePush } from './push'
import { supabase } from './supabase'

/** Log out of this device only. Alerts stop first, while the server still knows who is asking. */
export async function logOut() {
  // A slow or missing connection must not keep someone logged in.
  await Promise.race([disablePush().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  await supabase.auth.signOut({ scope: 'local' })
}
