import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing')

// Supabase Auth needs an email, so each username maps to a hidden internal one.
// Users never see or receive this address.
export const usernameToEmail = (u: string) => `${u.toLowerCase()}@users.backline.app`

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/
