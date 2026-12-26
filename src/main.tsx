import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque/wght.css'
import './index.css'
import App from './App'
import Preview from './preview'
import './preview.css'
import { applyTheme, getTheme } from './lib/theme'
import { watchViewport } from './lib/viewport'

applyTheme(getTheme())
watchViewport()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.hash.startsWith('#preview') ? <Preview /> : <App />}
  </StrictMode>,
)

// Installable app: only in the production build, so dev hot-reload isn't cached.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}
