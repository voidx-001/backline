/** The splash lives in index.html so it paints before this code loads. The app only says when it's ready:
 * hiding fades it off the top of a screen that is already drawn and already takes taps, so it adds no wait.
 * After the fade it is also set hidden, so it goes away even if src/splash.css didn't load. */
let timer = 0

export function setSplash(show: boolean) {
  const el = document.getElementById('splash')
  if (!el) return
  clearTimeout(timer)
  if (show) {
    el.hidden = false
    el.classList.remove('splash-out')
  } else {
    el.classList.add('splash-out')
    timer = window.setTimeout(() => { el.hidden = true }, 260)
  }
}
