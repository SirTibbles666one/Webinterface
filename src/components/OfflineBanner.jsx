import { useEffect, useState } from 'react'

/**
 * The one thing the app never said: whether the mail you are looking at is live.
 *
 * Every read is a network call, so offline the list shows what was already fetched and every open
 * fails. Saying so — and saying what still works — is the difference between "the app is broken" and
 * "I am on a train". It also names the reason when a send fails.
 */
export function OfflineBanner() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const [justBack, setJustBack] = useState(false)

  useEffect(() => {
    const up = () => {
      setOnline(true)
      setJustBack(true)
      // The confirmation is a receipt, not a status: it leaves on its own.
      setTimeout(() => setJustBack(false), 4000)
    }
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  if (online && !justBack) return null

  if (online) {
    return (
      <div role="status" className="border-b border-line bg-primary/[0.08] px-4 py-1.5 text-center text-[12px] text-ink-1">
        Back online — mail is up to date.
      </div>
    )
  }

  return (
    <div role="status" className="border-b border-warn/40 bg-warn/[0.10] px-4 py-1.5 text-center text-[12px] text-ink-1">
      You are offline. Mail already opened stays readable; sending and opening new messages need a connection.
    </div>
  )
}

export default OfflineBanner
