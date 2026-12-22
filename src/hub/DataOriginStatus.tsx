import { useCallback, useEffect, useRef, useState } from 'react';
import { BUNDLE_BASE } from '../data/bundleBase';
import {
  CLOUDFLARE_STATUS_URL,
  diagnoseDataOrigin,
  explainOrigin,
  shouldLinkStatusPage,
  type OriginDiagnosis,
} from '../data/originHealth';
import { HelpTip } from '../common/HelpTip';
import { restartAnimation } from '../common/motion';

/** --delay-wait in index.html: a re-check that answers sooner never says "Checking…". */
const CHECKING_DELAY_MS = 280;

// A standing light for the DATA origin, on the landing hub.
//
// The site is two hosts: this app shell, and the ~300 MB of bundles behind
// BUNDLE_BASE (the Cloudflare R2 custom domain). The split is invisible until it
// breaks, and then it breaks in the most confusing way available — the site
// renders perfectly and every dataset fails to load. originHealth.ts already
// diagnoses that, but only reactively, once a load has failed. This says it up
// front, before the visitor has picked a study and blamed the site for it.
//
// It reuses the same probe rather than inventing a second definition of
// "healthy": one no-cors request to the query manifest, memoized for 30 s in
// originHealth, so the light and any error banner always agree.
//
// What it is NOT allowed to claim: that Cloudflare is down. A failed probe from
// one browser proves the visitor cannot reach the data origin — which is just as
// often a corporate/school network eating an unfamiliar subdomain as it is an
// outage (see the long note in originHealth.ts). So the red state reports
// reachability, and offers the CDN status page as the next thing to check
// instead of asserting an answer.
//
// Renders NOTHING on a same-origin deploy (BUNDLE_BASE empty, which is also dev
// and test): the app shell just loaded from that host, so the light could only
// ever be green, and a light that cannot go red is decoration.

/** How often a healthy light re-probes in a tab left open (a bodiless HEAD).
 *  Waking the tab, or losing or regaining the network, re-probes immediately,
 *  which is when the answer actually changes. */
const RECHECK_MS = 5 * 60 * 1000;
/** How soon a light that is not green looks again: a network that has just come
 *  back often refuses the first request, and nothing announces an origin that
 *  recovers. */
const RECHECK_FAILING_MS = 15 * 1000;

interface Presentation {
  /** Modifier class carrying the hue. */
  tone: 'ok' | 'down' | 'warn' | 'idle';
  /** The state IN WORDS — never color alone (DESIGN.md). */
  label: string;
  title: string;
}

function present(diagnosis: OriginDiagnosis | null): Presentation | null {
  if (diagnosis === null) {
    return { tone: 'idle', label: 'Checking data', title: `Checking whether ${BUNDLE_BASE} is responding…` };
  }
  switch (diagnosis.status) {
    case 'origin-reachable':
      // Deliberately not explainOrigin(): that copy exists to explain a FAILED
      // file against a healthy origin, and reads as an apology here.
      return {
        tone: 'ok',
        label: 'Data online',
        title: `${diagnosis.origin} is responding. Dataset downloads should work normally.`,
      };
    case 'origin-unreachable':
      return {
        tone: 'down',
        label: 'Data unreachable',
        title: explainOrigin(diagnosis) ?? '',
      };
    case 'offline':
      return { tone: 'warn', label: 'You are offline', title: explainOrigin(diagnosis) ?? '' };
    default:
      // 'unknown' (no fetch, or a probe that raced a teardown) and 'same-origin'
      // have nothing to report. Better a missing light than a wrong one.
      return null;
  }
}

export function DataOriginStatus() {
  const [diagnosis, setDiagnosis] = useState<OriginDiagnosis | null>(null);
  // A re-check the visitor asked for, in flight.
  const [checking, setChecking] = useState(false);
  // "Checking…" only once the re-check has taken a beat; a fast answer just lands.
  const [showChecking, setShowChecking] = useState(false);
  const checkButton = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const next = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; clearTimeout(next.current); };
  }, []);

  /**
   * One probe, its verdict shown, and the next one set by that verdict. `fresh`
   * skips originHealth's 30 s memo, which exists to collapse a burst of failing
   * loads: a network that just changed, or a scheduled look, must not be answered
   * with the verdict from before. A hidden tab lets its turn pass and looks
   * again when it is shown. diagnoseDataOrigin never rejects.
   */
  const check = useCallback((fresh: boolean): Promise<void> => diagnoseDataOrigin({ fresh }).then((d) => {
    if (!live.current) return;
    setDiagnosis(d);
    clearTimeout(next.current);
    const failing = d.status === 'origin-unreachable' || d.status === 'offline';
    next.current = setTimeout(() => {
      if (document.visibilityState === 'visible') void check(true);
    }, failing ? RECHECK_FAILING_MS : RECHECK_MS);
  }), []);

  // Pressing the word re-probes now rather than in up to five minutes.
  const recheck = useCallback(() => {
    setChecking(true);
    const wait = setTimeout(() => { if (live.current) setShowChecking(true); }, CHECKING_DELAY_MS);
    void check(true).then(() => {
      clearTimeout(wait);
      if (!live.current) return;
      setChecking(false);
      setShowChecking(false);
      // The press is answered even when the verdict is unchanged: one soft pulse.
      restartAnimation(checkButton.current, 'motion-bump');
    });
  }, [check]);

  useEffect(() => {
    if (!BUNDLE_BASE) return;
    void check(false);
    const onWake = () => {
      if (document.visibilityState === 'visible') void check(false);
    };
    // The network just changed, so the last verdict is about the one before.
    const onNetwork = () => { void check(true); };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);

    return () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
    };
  }, [check]);

  if (!BUNDLE_BASE) return null;
  const view = present(diagnosis);
  if (view === null) return null;

  // A failing light explains itself on screen, not only in a hover title a
  // touch screen never shows: a (?) beside the word opens the explanation, and
  // the provider's status page when the origin did not answer.
  const explained = view.tone === 'down' || view.tone === 'warn';

  // role=status: a light that flips while the page is open should be announced,
  // politely, without stealing focus.
  return (
    // The first "Checking data" waits a beat, so a fast probe never flashes it.
    // One element throughout: a live region that is replaced is not announced.
    <span className={`hub-origin ${view.tone}${diagnosis === null ? ' motion-delayed' : ''}`} role="status" title={view.title}>
      <span className="sdot" />
      {diagnosis === null ? (
        view.label
      ) : (
        <button ref={checkButton} type="button" className="hub-origin-check" onClick={recheck} disabled={checking}
          aria-label={checking ? 'Checking the data server…' : `${view.label}. Check again`}>
          {/* Both words in one cell: the light keeps its width while it checks. */}
          <span className="motion-swap">
            <span data-on={!showChecking || undefined} aria-hidden={showChecking || undefined}>{view.label}</span>
            {checking && <span data-on={showChecking || undefined} aria-hidden={!showChecking || undefined}>Checking…</span>}
          </span>
        </button>
      )}
      {explained && (
        <span className="hub-origin-why motion-fade">
          <HelpTip label="Why the data may not load" width={300}>
            {view.title}
            {shouldLinkStatusPage(diagnosis) && (
              <>
                {' '}
                <a href={CLOUDFLARE_STATUS_URL} target="_blank" rel="noreferrer">Provider status page</a>
              </>
            )}
          </HelpTip>
        </span>
      )}
    </span>
  );
}
