// What a failed export says, and where.
//
// The export wrappers (utils/lazyExport.ts) contain a failure and report it to
// utils/exportFailures.ts, with the export it happened in. The control that
// started that export shows the notice under itself (useExportFailureNotice);
// a failure with no such control on the page is shown at the foot of the
// window (ExportFailureFallback, mounted once in App).
// Either way it is a quiet notice the reader can leave alone: the button is
// already back at rest, ready for another try. It replaces a blocking
// window.alert, which stopped everything for a problem a second press fixes.

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { claimStartedExportRuns, setExportFailureFallback } from '../utils/exportFailures';
import { usePresence } from './motion';
import { portalHost } from './portalHost';

export const EXPORT_FAILED_MESSAGE = 'Could not load the export tools. Try again, or reload the page if the app was just updated.';

/** How long the notice stays up unless the reader is on it. */
const NOTICE_MS = 10_000;
const NOTICE_WIDTH = 300;
const EDGE = 8;
const GAP = 6;

/** Under the control, kept inside the window; above it when there is no room below. */
function placeBy(anchor: Element): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(EDGE, Math.min(rect.left, vw - NOTICE_WIDTH - EDGE));
  if (rect.bottom + GAP + 96 > vh && rect.top > vh - rect.bottom) return { left, bottom: vh - rect.top + GAP };
  return { left, top: rect.bottom + GAP };
}

const AT_FOOT: CSSProperties = { left: EDGE, right: EDGE, bottom: 16, marginInline: 'auto' };

function ExportFailedNotice({ anchor, host, closing, onDismiss }: {
  anchor: Element | null; host?: Element; closing: boolean; onDismiss: () => void;
}) {
  const [place, setPlace] = useState<CSSProperties>(() => (anchor ? placeBy(anchor) : AT_FOOT));
  // The notice follows its control while the page scrolls or the window resizes.
  useLayoutEffect(() => {
    if (!anchor) return undefined;
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; if (anchor.isConnected) setPlace(placeBy(anchor)); });
    };
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [anchor]);

  // The timer waits while the pointer or the focus is on the notice.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || closing) return undefined;
    const timer = setTimeout(onDismiss, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [held, closing, onDismiss]);

  return createPortal(
    <div role="alert" className="export-failed motion-notice" data-closing={closing || undefined} inert={closing || undefined}
      style={{ ...place, maxWidth: `min(${NOTICE_WIDTH}px, calc(100vw - ${2 * EDGE}px))` }}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false); }}>
      <span>{EXPORT_FAILED_MESSAGE}</span>
      <button type="button" className="icon-x" aria-label="Dismiss" onClick={onDismiss}
        style={{ fontSize: 16, padding: '0 4px' }}>×</button>
    </div>,
    // Inside the dialog the control sits in, else the page: a body-level node
    // would be inert, and unannounced, under an open modal.
    host ?? portalHost(anchor),
  );
}

/**
 * For a control that shows an export's busy state: as it turns `busy` it claims
 * the export that just started, and returns the notice to render if that one
 * fails (anywhere; it portals and positions itself under `anchor`). It hears
 * about no other export, so a control still showing "Downloaded" stays clear
 * of a failure elsewhere. Starting again withdraws the notice.
 */
export function useExportFailureNotice(busy: boolean, anchor: RefObject<Element | null>): ReactNode {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!busy) return undefined;
    setFailed(false);
    return claimStartedExportRuns(() => setFailed(true));
  }, [busy]);
  const dismiss = useCallback(() => setFailed(false), []);
  const { mounted, closing } = usePresence(failed);
  if (!mounted) return null;
  return <ExportFailedNotice anchor={anchor.current} closing={closing} onDismiss={dismiss} />;
}

/**
 * The page's own notice for an export failure no control claimed (an export
 * started from a menu item or a plain button). Mounted once, in App.
 */
export function ExportFailureFallback() {
  const [failure, setFailure] = useState(0);
  const [shown, setShown] = useState(false);
  useEffect(() => setExportFailureFallback(() => { setFailure((n) => n + 1); setShown(true); }), []);
  const dismiss = useCallback(() => setShown(false), []);
  const { mounted, closing } = usePresence(shown);
  if (!mounted) return null;
  // Keyed by the failure, so a second one is announced again; hosted in the
  // open dialog when there is one, for the reason given above.
  const dialogs = document.querySelectorAll('dialog[open]');
  return <ExportFailedNotice key={failure} anchor={null} host={dialogs[dialogs.length - 1] ?? document.body}
    closing={closing} onDismiss={dismiss} />;
}
