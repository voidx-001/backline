import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// What the page may load and talk to: its own files and your Supabase project, nothing else. Decrypted
// chats live in this page, so a script that sneaks in must not be able to run or send them anywhere.
// Built in here because it needs the project's address. Only in the build: dev hot-reload uses inline scripts.
function contentPolicy(supabaseUrl: string | undefined): Plugin {
  const api = supabaseUrl ? ` ${new URL(supabaseUrl).origin} ${new URL(supabaseUrl).origin.replace(/^http/, 'ws')}` : ''
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:",
    `connect-src 'self'${api}`, "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'",
  ].join('; ')
  return {
    name: 'content-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), contentPolicy(loadEnv(mode, process.cwd()).VITE_SUPABASE_URL)],
}))
