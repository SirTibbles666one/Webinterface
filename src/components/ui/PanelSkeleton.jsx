/**
 * The shape a panel is about to have, shown while it is being fetched.
 *
 * These panels said "Counting…" — one line of text where three stat cards were coming, so the page
 * jumped as soon as the numbers arrived. A skeleton that matches the finished layout removes the jump
 * and tells the reader how much is loading.
 */
export function PanelSkeleton({ cards = 3, rows = 0 }) {
  return (
    <div className="space-y-4" aria-hidden="true" data-testid="panel-skeleton">
      <div className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className="h-[86px] animate-pulse rounded-xl border border-line/60 bg-secondary/40" />
        ))}
      </div>
      {rows > 0 && (
        <div className="space-y-2">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded-lg bg-secondary/30" />
          ))}
        </div>
      )}
    </div>
  )
}

export default PanelSkeleton
