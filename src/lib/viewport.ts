/** Keeps the app the height of the screen on iPhone.
 *
 * As a home-screen app, iOS shrinks the page to the keyboard-open height the first time the keyboard opens,
 * and often leaves it that way after it closes: the app sits in the top part of the screen with a blank band
 * under it, and the page can stay scrolled up so the chat header is hidden. 100dvh and innerHeight shrink with it.
 * So when nobody is typing we pin --app-h to the tallest height we've seen, put the page back at the top,
 * and make WebKit measure the viewport again (hiding and showing a full-height element does that). */

const root = document.documentElement
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const homeScreen = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const tallest = { portrait: 0, landscape: 0 }
let timers: number[] = []
let triedRoot = false
const probe = Object.assign(document.createElement('div'), { ariaHidden: 'true' })
probe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:100vh;visibility:hidden;pointer-events:none'

function typing() {
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(el.type)
}

const side = () => (innerWidth > innerHeight ? 'landscape' : 'portrait')

/** Undo a stuck, keyboard-sized viewport. Does nothing while typing or when the height is right. */
function settle(late = false) {
  if (typing()) { root.style.removeProperty('--app-h'); return }
  if (scrollY || scrollX) scrollTo(0, 0)
  if (!homeScreen) return
  const key = side()
  tallest[key] = Math.max(tallest[key], innerHeight)
  const stuck = tallest[key] - innerHeight > 4
  root.style.setProperty('--app-h', `${tallest[key]}px`)
  if (!stuck) { triedRoot = false; return }
  // First a hidden full-height probe, so nothing on screen moves. If that wasn't enough once the keyboard
  // has finished closing, the whole app, once (that replays its open animation, so it's the last resort).
  probe.style.display = 'none'
  void probe.offsetHeight // forces the re-measure
  probe.style.display = ''
  void probe.offsetHeight
  if (!late || tallest[key] - innerHeight <= 4 || triedRoot) return
  triedRoot = true
  const app = document.getElementById('root')
  if (!app) return
  const keep = [...app.querySelectorAll<HTMLElement>('.messages, .chat-list')].map((el) => [el, el.scrollTop] as const)
  app.style.display = 'none'
  void app.offsetHeight
  app.style.display = ''
  for (const [el, top] of keep) el.scrollTop = top
}

/** iOS animates the keyboard away, so look again a few times while it settles. */
function soon() {
  timers.forEach(clearTimeout)
  timers = [60, 160, 400, 800].map((ms) => window.setTimeout(settle, ms, ms >= 400))
}

export function watchViewport() {
  if (!ios) return
  document.body.append(probe)
  settle()
  addEventListener('resize', soon)
  window.visualViewport?.addEventListener('resize', soon)
  addEventListener('focusout', soon)
  addEventListener('focusin', () => root.style.removeProperty('--app-h'))
  addEventListener('pageshow', soon)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon() })
}
