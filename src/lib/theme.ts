export type Theme = 'auto' | 'light' | 'dark'

const KEY = 'backline:theme'

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'dark' ? t : 'auto'
}

/** The browser bar and iPhone status bar colour: the paper colour of the scheme in use (src/tokens.css). */
const BAR = { light: '#fcfcfd', dark: '#0b0b0d' }

function syncBar(t: Theme) {
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const own = m.media.includes('dark') ? 'dark' : 'light'
    m.content = BAR[t === 'auto' ? own : t]
  })
}

export function applyTheme(t: Theme) {
  syncBar(t)
  if (t === 'auto') {
    delete document.documentElement.dataset.theme
    localStorage.removeItem(KEY)
  } else {
    document.documentElement.dataset.theme = t
    localStorage.setItem(KEY, t)
  }
}
