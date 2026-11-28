import { useEffect, useState } from 'react';
import { staleBundle } from '@/lib/staleBundle';

/**
 * A visible, one-tap way out of a stale tab.
 *
 * The banner only appears when the server is genuinely serving a different bundle from the one this document
 * loaded, so it is not noise — it is the app admitting that the fix the owner deployed is not the code the
 * member is running.
 */
export function StaleBuildBanner() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const newer = await staleBundle();
      if (!cancelled) setStale(Boolean(newer));
    };
    check();
    const timer = setInterval(check, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!stale) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[60] flex items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 text-[12.5px] text-ink-1 shadow-lg"
    >
      <span>This page is running an older version of the app.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-11 rounded-md bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground"
      >
        Reload
      </button>
    </div>
  );
}
