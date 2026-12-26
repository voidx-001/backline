// Runs before the first paint: a plain script in index.html's head, not part of the app bundle.
// Applies the saved light/dark choice and the matching status bar colour. It's a file because the
// site's security policy (vite.config.ts) blocks inline scripts.
try {
  var t = localStorage.getItem('backline:theme')
  if (t === 'light' || t === 'dark') {
    document.documentElement.dataset.theme = t
    var c = t === 'dark' ? '#100f0e' : '#fbf9f8'
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.content = c })
  }
} catch { /* no storage: the phone's own setting applies */ }
