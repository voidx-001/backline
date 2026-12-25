export type Theme = 'auto' | 'light' | 'dark'

const KEY = 'backline:theme'

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'dark' ? t : 'auto'
}

export function applyTheme(t: Theme) {
  if (t === 'auto') {
    delete document.documentElement.dataset.theme
    localStorage.removeItem(KEY)
  } else {
    document.documentElement.dataset.theme = t
    localStorage.setItem(KEY, t)
  }
}
