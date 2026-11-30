import { useEffect, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { useExitThen } from '../common/motion';
import { forceRefresh } from './forceRefresh';
import { RELEASE_IDENTITY } from '../data/releaseIdentity';
import '../common/headerControl.css';

// Build version, inlined by Vite's `define` (see vite.config.ts). Guarded so the
// component never throws in an environment where the define wasn't applied.
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

// Header affordance: shows the running build version (so the user can confirm an
// update actually landed) and offers a manual "refresh to latest" escape hatch.
//
// Complements <UpdateModal>, which only appears when the browser has already
// detected a freshly deployed service worker. This badge is ALWAYS available —
// it covers the case where a stale SW is wedged and the automatic prompt never
// fired (the scenario behind "Failed to load <track> data" + "version not
// updating"). Clicking it asks for confirmation, then clears the SW + caches and
// reloads (see forceRefresh.ts).
/** A reload still not here after this long was blocked (as in UpdateModal). */
const STUCK_AFTER_MS = 20_000;

export function VersionBadge() {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  // The reload never arrived: Cancel and Escape work again, and the dialog says
  // how to finish by hand, rather than leaving an unclosable spinner.
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => { setPending(false); setStuck(true); }, STUCK_AFTER_MS);
    return () => clearTimeout(id);
  }, [pending]);

  const refresh = () => {
    setStuck(false);
    setPending(true);
    // Unregisters SWs, clears caches, and reloads. The page navigates away, so
    // there's nothing to reset afterward.
    forceRefresh();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { setStuck(false); setConfirming(true); }}
        title={`Release ${RELEASE_IDENTITY.releaseId.slice(0, 12)}. Clear cached app files and data, then reload the latest version`}
        aria-label={`Version ${APP_VERSION}. Refresh to the latest version.`}
        className="header-control"
      >
        <span className="header-control-figure">v{APP_VERSION}</span>
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none"
          aria-hidden="true" focusable="false"
          stroke="currentColor" strokeWidth="2.2"
          strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a9 9 0 1 1-3-6.7" />
          <path d="M21 3v5h-5" />
        </svg>
      </button>

      {confirming && (
        <RefreshDialog pending={pending} stuck={stuck} onRefresh={refresh}
          // Escape and Cancel close it, but not once the refresh is in flight.
          onClose={() => { if (!pending) setConfirming(false); }} />
      )}
    </>
  );
}

/**
 * The confirmation, as its own component so its exit state lives and dies
 * with it: Cancel and Escape play the dialog's exit, then the badge unmounts it.
 */
function RefreshDialog({ pending, stuck, onRefresh, onClose }: {
  pending: boolean; stuck: boolean; onRefresh: () => void; onClose: () => void;
}) {
  const [close, closing] = useExitThen(onClose);
  return (
    <ConfirmDialog
      labelledBy="version-refresh-title"
      describedBy="version-refresh-desc"
      onEscape={() => { if (!pending) close(); }}
      closing={closing}
    >
      <div style={{
        padding: '16px 18px 12px', borderBottom: '1px solid var(--border)',
      }}>
        <h3 id="version-refresh-title" style={{
          fontSize: 15, fontWeight: 600, margin: 0, color: 'var(--text-primary)',
        }}>
          Refresh to the latest version?
        </h3>
      </div>

      <div style={{ padding: '14px 18px 6px' }}>
        <p id="version-refresh-desc" style={{
          fontSize: 13, lineHeight: 1.5, color: 'var(--text-mono)', margin: 0,
        }}>
          This clears HypoExplorer&apos;s cached app and data, then reloads from
          the server. Use it if data fails to load or the app looks out of date.
          You&apos;re currently on <strong>v{APP_VERSION}</strong>.
        </p>
        <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-mono)' }}>
          Release: <code>{RELEASE_IDENTITY.releaseId.slice(0, 12)}</code>
          {RELEASE_IDENTITY.sourceDirty ? ' (includes uncommitted source changes)' : ''}.
          {' '}<a href="/release.json" target="_blank" rel="noreferrer">Release metadata</a>
          {' · '}<a href="/how-to-cite/">Citation and reuse</a>
        </p>
        {stuck && (
          <p role="alert" className="motion-reveal" style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-primary)' }}>
            The reload did not finish. Reload the page from your browser to complete it.
          </p>
        )}
      </div>

      <div style={{
        padding: '12px 18px 16px',
        display: 'flex', justifyContent: 'flex-end', gap: 8,
      }}>
        {/* The shared buttons (index.html .btn): hover, press, focus and disabled looks. */}
        <button type="button" className="btn" onClick={close} disabled={pending}
          style={{ padding: '7px 14px', fontSize: 13, borderRadius: 7 }}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={onRefresh} disabled={pending}
          style={{ padding: '7px 16px', fontSize: 13, fontWeight: 600, borderRadius: 7 }}>
          {/* Both labels in one cell, so the button keeps its width (motion.css .motion-swap). */}
          <span className="motion-swap">
            <span data-on={!pending || undefined} aria-hidden={pending || undefined}>Refresh now</span>
            <span data-on={pending || undefined} aria-hidden={!pending || undefined}>
              <svg width={14} height={14} viewBox="0 0 24 24" fill="none"
                aria-hidden="true" focusable="false"
                stroke="#fff" strokeWidth="2.4" strokeLinecap="round"
                className="spin-glyph">
                <path d="M21 12a9 9 0 1 1-6.2-8.5" />
              </svg>
              Refreshing…
            </span>
          </span>
        </button>
      </div>
    </ConfirmDialog>
  );
}
