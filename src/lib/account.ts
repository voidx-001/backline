import { supabase } from './supabase'

// People have a username and a password, nothing else. Supabase's login insists on a second name shaped
// like an email address, so each username gets an internal ID ending in ".invalid". That ending is
// reserved for good: nobody can ever own it, so nothing can be delivered there. Nobody is shown it.
const loginId = (name: string) => `${name.toLowerCase()}@backline.invalid`
// Accounts made before supabase/014_usernames.sql was run. Remove once everyone has the new version.
const oldLoginId = (name: string) => `${name.toLowerCase()}@users.backline.app`

export async function logIn(name: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email: loginId(name), password })
  if (error?.code !== 'invalid_credentials') return error
  return (await supabase.auth.signInWithPassword({ email: oldLoginId(name), password })).error
}

/** Makes the account and logs in. */
export async function signUp(name: string, password: string) {
  const { data, error } = await supabase.auth.signUp({
    email: loginId(name), password, options: { data: { username: name, is_adult: true } },
  })
  return error ?? (data.session ? null : new Error('not_logged_in'))
}

/** What went wrong, in Backline's words: the login server talks about things people here don't have. */
export function accountError(err: { code?: string; message: string }): string {
  switch (err.code) {
    case 'invalid_credentials': return 'Wrong password. Try again.'
    case 'user_already_exists': case 'email_exists': return 'Someone just took that username. Try another.'
    case 'weak_password': return 'That password is too easy to guess. Try a longer one.'
    case 'over_request_rate_limit': case 'over_email_send_rate_limit': return 'Too many tries. Wait a few minutes, then try again.'
    case 'signup_disabled': case 'email_provider_disabled': return 'Backline isn’t taking logins right now. Try again later.'
  }
  if (err.message === 'not_logged_in') return 'Your account is made, but you’re not logged in yet. Try logging in.'
  if (/saving new user|duplicate/i.test(err.message)) return 'That username couldn’t be saved. Try another.'
  return /e-?mail/i.test(err.message) ? 'Something went wrong. Try again.' : err.message
}
