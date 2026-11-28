import { useEffect, useState } from 'react'
import { getUsage } from '@/api'
import { PanelSkeleton } from '@/components/ui/PanelSkeleton'

/**
 * What this mailbox is holding.
 *
 * The store is shared and grows quietly — this answers "how much of it is mine" from the account's own
 * index, and says plainly when an index entry has no file behind it (a message that will fail to open
 * is worth knowing about before someone clicks it).
 */
const fmtBytes = (bytes) => {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

const SOFT_CAP = 5 * 1024 ** 3 // a reference line, not a quota: nothing is refused at it

export function StorageSection() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getUsage()
      .then((data) => setData(data))
      .catch((err) => setError(err.response?.data?.error ?? 'Could not read the storage figures'))
  }, [])

  if (error) return <p className="text-sm opacity-80">{error}</p>
  if (!data) return <PanelSkeleton />

  const pct = Math.min(100, Math.round(((data.bytes ?? 0) / SOFT_CAP) * 100))

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{data.messages ?? 0}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Messages</div>
        </div>
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{fmtBytes(data.bytes)}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Stored</div>
        </div>
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{fmtBytes(data.largest_bytes)}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Largest message</div>
        </div>
      </div>

      <div>
        <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--line, #2a352a)' }}>
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--moss-strong, #8fce6b)' }} />
        </div>
        <p className="mt-1 text-xs opacity-70">
          {pct < 1 ? 'A fraction of' : `${pct}% of`} the 5 GB reference line. Nothing is refused at it — it exists so the
          number has meaning.
        </p>
      </div>

      {(data.missing_blobs ?? 0) > 0 ? (
        <p className="text-sm" style={{ color: 'var(--danger, #ffb4a8)' }}>
          {data.missing_blobs} message(s) are indexed but their stored file is gone — those will fail to open. Report
          this; it is not normal.
        </p>
      ) : null}

      <p className="text-xs opacity-60">
        Trash deletes after 30 days, Junk ages out on the same sweep, and disappearing mail is removed when its timer
        runs out — so this number reflects what you are keeping, not what you once received.
      </p>
    </div>
  )
}

export default StorageSection
