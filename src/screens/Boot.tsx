/** Shown while the saved login and this device's key are checked. The splash in index.html covers it;
 * App hides the splash as soon as a real screen is ready. */
export default function Boot() {
  return <div className="boot" aria-hidden="true" />
}
