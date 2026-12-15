const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// Free hosting puts the API to sleep after ~15 minutes idle.
const SLEEP_AFTER_MS = 10 * 60 * 1000

function ping() {
  // no-cors: we only want the server to wake, not to read the answer.
  fetch(`${API_URL}/health`, { mode: 'no-cors', cache: 'no-store' }).catch(() => {
    /* nothing to do — the real requests have their own retry */
  })
}

/**
 * Start waking the API as early as possible: when the app opens, and again when
 * an installed app comes back to the foreground after a break. By the time the
 * person taps something, the server is usually already up.
 */
export function wakeServer() {
  ping()
  let hiddenAt: number | null = null
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
    } else if (hiddenAt !== null && Date.now() - hiddenAt > SLEEP_AFTER_MS) {
      hiddenAt = null
      ping()
    }
  })
}
