import { useEffect, useState } from 'react'
import { getDeliverability } from '@/api'
import { PanelSkeleton } from '@/components/ui/PanelSkeleton'

/**
 * What the reporting world says about this domain.
 *
 * DMARC and TLS-RPT reports were already being received and parsed — and the owner was only ever
 * told about failures, by email. That is the right default for alerting, but it meant the positive
 * evidence (Google reporting 85 messages, zero failures) was invisible to the person who owns the
 * domain. This is that evidence, 30 days at a time.
 */
const fmt = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : 'never')

function Stat({ label, value, tone }) {
  return (
    <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
      <div className="text-2xl font-bold" style={tone ? { color: tone } : undefined}>{value}</div>
      <div className="text-xs uppercase tracking-wide opacity-70">{label}</div>
    </div>
  )
}

export function DeliverabilitySection() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getDeliverability()
      .then((data) => setData(data))
      .catch((err) => setError(err.response?.data?.error ?? 'Could not read the deliverability reports'))
  }, [])

  if (error) return <p className="text-sm opacity-80">{error}</p>
  if (!data) return <PanelSkeleton />

  const dmarc = data.dmarc ?? {}
  const tls = data.tls ?? {}
  const clean = (dmarc.failures ?? 0) === 0 && (tls.failures ?? 0) === 0

  return (
    <div className="space-y-5">
      <p className="text-sm opacity-80">
        Reports receivers sent about <strong>slothlee.xyz</strong> in the last {data.window_days ?? 30} days.
        {clean
          ? ' No failures reported.'
          : (dmarc.failures ?? 0) > 0
            ? ' DMARC failures are listed below: a message claiming to be from this domain failed authentication at its receiver.'
            : ' TLS failures are listed below: a receiver could not build a verified TLS session to the MX. DMARC authentication itself reported no failures.'}
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="DMARC reports" value={dmarc.reports ?? 0} />
        <Stat label="Messages covered" value={dmarc.messages ?? 0} />
        <Stat label="DMARC failures" value={dmarc.failures ?? 0} tone={dmarc.failures ? 'var(--danger, #ffb4a8)' : undefined} />
        <Stat label="TLS failures" value={tls.failures ?? 0} tone={tls.failures ? 'var(--danger, #ffb4a8)' : undefined} />
      </div>

      <div className="text-sm">
        <div><span className="opacity-70">TLS-RPT sessions:</span> {tls.sessions ?? 0} across {tls.reports ?? 0} report(s)</div>
        <div><span className="opacity-70">Latest report:</span> {fmt(data.latest_at)}</div>
        <div><span className="opacity-70">Reporters:</span> {(data.reporters ?? []).length ? data.reporters.join(', ') : 'none yet'}</div>
      </div>

      {(data.recent_failures ?? []).length ? (
        <div>
          <h3 className="font-semibold">Recent failures</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {data.recent_failures.map((row, index) => (
              <li key={`${row.reporter}-${index}`} className="rounded-lg border p-3" style={{ borderColor: 'var(--line, #2a352a)' }}>
                <div><strong>{row.reporter}</strong> · {row.kind} · {row.failures} of {row.total} failed</div>
                <div className="opacity-70">{row.start} → {row.end}</div>
                {Array.isArray(row.notes) && row.notes.length ? (
                  <div className="mt-1 text-xs opacity-80">{row.notes.join('; ')}</div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="text-xs opacity-60">
        Reports arrive because the domain publishes DMARC (p=reject) and TLS-RPT records. They are parsed on
        arrival; a report containing a failure is also emailed to you, so this screen is history rather than an alert.
      </p>
    </div>
  )
}

export default DeliverabilitySection
