// Run the data-origin diagnosis while an error is on screen, and only then.
//
// Deliberately reactive to a failure rather than polling: a healthy session
// must never spend a request asking whether it is healthy, and a banner that
// is not showing has nothing to explain. The probe itself is memoized in
// originHealth, so several failures in a row still cost one request.
//
// While the error is up, losing or regaining the connection asks again: the
// reason on screen is about the connection as it was.

import { useEffect, useState } from 'react';
import { diagnoseDataOrigin, type OriginDiagnosis } from './originHealth';

/** A connection that has just come back often refuses the first request. */
const RECONNECT_RECHECK_MS = 3000;

/**
 * @param active whether an error is currently displayed. Going false clears the
 *   diagnosis, so a recovered session does not keep a stale explanation around.
 */
export function useOriginDiagnosis(active: boolean): OriginDiagnosis | null {
  const [diagnosis, setDiagnosis] = useState<OriginDiagnosis | null>(null);

  useEffect(() => {
    if (!active) {
      setDiagnosis(null);
      return;
    }
    let live = true;
    let recheck: ReturnType<typeof setTimeout> | undefined;
    // Guarded: the banner can clear while the probe is in flight, and a late
    // resolve must not re-explain an error the visitor no longer sees.
    const show = (d: OriginDiagnosis) => { if (live) setDiagnosis(d); };
    void diagnoseDataOrigin().then(show);
    const onNetwork = () => {
      clearTimeout(recheck);
      void diagnoseDataOrigin({ fresh: true }).then((d) => {
        show(d);
        if (live && d.status === 'origin-unreachable') {
          recheck = setTimeout(() => { void diagnoseDataOrigin({ fresh: true }).then(show); }, RECONNECT_RECHECK_MS);
        }
      });
    };
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    return () => {
      live = false;
      clearTimeout(recheck);
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
    };
  }, [active]);

  return diagnosis;
}
