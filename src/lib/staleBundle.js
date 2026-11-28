/**
 * Is this tab running an older build than the server is serving?
 *
 * Measured 2026-11-28: a fix was deployed for a stuck account and could not reach them, because the tab was
 * still running the previous bundle — and nothing in the product said so. The service worker caches nothing,
 * but a long-lived tab, a bfcache restore or an offline-detour can still hold an old document.
 *
 * The comparison needs no build-time wiring: the fetch is the same HTML everyone gets, so whatever asset it
 * names is current by definition.
 */
export async function staleBundle() {
  try {
    const response = await fetch('/', { cache: 'no-store', headers: { accept: 'text/html' } })
    if (!response.ok) return null
    const html = await response.text()
    const served = html.match(/assets\/index-[A-Za-z0-9_-]+\.js/)
    if (!served) return null
    const running = [...document.scripts]
      .map((script) => script.src)
      .find((src) => /assets\/index-[A-Za-z0-9_-]+\.js/.test(src))
    if (!running) return null
    return running.endsWith(served[0]) ? null : served[0]
  } catch {
    // Offline or a blocked fetch is not evidence of a stale build: say nothing rather than nag.
    return null
  }
}
