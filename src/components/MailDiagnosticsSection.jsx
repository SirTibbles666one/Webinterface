import { useEffect, useState } from 'react'
import { getMailDiagnostics } from '@/api'
import { PanelSkeleton } from '@/components/ui/PanelSkeleton'

/**
 * What the server holds for this account.
 *
 * "Alias mail does not arrive" covers two different faults — never delivered, or delivered and listed
 * nowhere — and they look identical on a screen. This prints the facts so the next message can say
 * which one it is: message count, every alias with its received counter, and every mailbox with the
 * addresses it names.
 */
export function MailDiagnosticsSection() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getMailDiagnostics()
      .then((data) => setData(data))
      .catch((err) => setError(err.response?.data?.error ?? 'Could not read the diagnostics'))
  }, [])

  if (error) return <p className="text-sm opacity-80">{error}</p>
  if (!data) return <PanelSkeleton />

  const aliases = data.aliases ?? []
  const mailboxes = data.mailboxes ?? []
  const listed = new Set(mailboxes.flatMap((m) => m.addresses ?? []))
  const orphans = aliases.filter((a) => a.received > 0 && !a.disabled && !listed.has(a.address))

  return (
    <div className="space-y-5 text-sm">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{data.messages ?? 0}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Messages held</div>
        </div>
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{aliases.length}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Addresses (aliases)</div>
        </div>
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--line, #2a352a)' }}>
          <div className="text-2xl font-bold">{mailboxes.length}</div>
          <div className="text-xs uppercase tracking-wide opacity-70">Mailbox views</div>
        </div>
      </div>

      <p className="opacity-70">
        Account: <strong>{data.own_address}</strong>. The inbox opened on this address lists alias mail too — an
        alias with a received count above zero has delivered, and its mail is in the inbox unless a mailbox
        view filters it out.
      </p>

      {orphans.length ? (
        <p style={{ color: 'var(--danger, #ffb4a8)' }}>
          {orphans.length} address(es) have received mail but no mailbox view lists them: {orphans.map((a) => a.address).join(', ')}
        </p>
      ) : null}

      <div>
        <h3 className="font-semibold">Addresses</h3>
        {aliases.length ? (
          <table className="mt-2 w-full text-left">
            <thead className="text-xs uppercase opacity-60">
              <tr><th className="py-1">Address</th><th>Received</th><th>State</th><th>Delivers to</th></tr>
            </thead>
            <tbody>
              {aliases.map((a) => (
                <tr key={a.address} className="border-t" style={{ borderColor: 'var(--line, #2a352a)' }}>
                  <td className="py-1 break-all">{a.address}{a.label ? <span className="opacity-60"> · {a.label}</span> : null}</td>
                  <td>{a.received ?? 0}</td>
                  <td>{a.disabled ? 'disabled' : a.junk ? 'filed as junk' : 'on'}</td>
                  <td className="break-all">{a.delivers_to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-1 opacity-70">No aliases on this account.</p>}
      </div>

      <div>
        <h3 className="font-semibold">Mailbox views</h3>
        {mailboxes.length ? (
          <ul className="mt-1 space-y-1">
            {mailboxes.map((m) => (
              <li key={m.name}>
                <strong>{m.name}</strong> — {(m.addresses ?? []).length} address(es)
                {(m.addresses ?? []).length ? <span className="opacity-70">: {m.addresses.join(', ')}</span> : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 opacity-70">No mailbox views — the inbox uses the account address, which includes alias mail.</p>}
      </div>

      <p className="text-xs opacity-60">
        Nothing on this screen changes anything. If an address shows received but the inbox looks empty, send this
        screen — the numbers say which side of the delivery the problem is on.
      </p>
    </div>
  )
}

export default MailDiagnosticsSection
