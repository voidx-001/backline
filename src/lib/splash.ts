/** The splash lives in index.html so it paints before this code loads. The app only says when it's ready:
 * hiding fades it off the top of a screen that is already drawn and already takes taps, so it adds no wait. */
export function setSplash(show: boolean) {
  document.getElementById('splash')?.classList.toggle('splash-out', !show)
}
