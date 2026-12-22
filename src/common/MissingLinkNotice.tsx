// What a followed link asked for and this release does not have, in one line.
//
// The home page draws it in the space over its hero (MissingLinkNotice): a link
// opened in a new tab lands there when it leads nowhere. A link followed into
// an open app leaves the page it was on alone, and a compare set opens without
// the studies it lost; both used to say nothing. There the same words come as
// a quiet notice at the foot of the window (MissingLinkFallback, mounted once
// in App, placed like a failed export's), so no page moves for them. The router
// drops the link at the next navigation, and the notice with it.

import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MissingLink } from '../routeLanding';
import { libraryHref } from '../utils/appLinks';
import { usePresence } from './motion';

/** An id from the address: untrusted text, clipped to a readable length, whole in its tooltip. */
function MissingId({ id }: { id: string }) {
  return <span className="hub-missing-id" title={id}>{id}</span>;
}

/** What was not found. */
function said(missing: MissingLink): ReactNode {
  if (missing.kind === 'page') return 'That link does not lead to a page here.';
  if (missing.kind === 'study') return <>Study <MissingId id={missing.id} /> was not found.</>;
  const one = missing.ids.length === 1;
  return (
    <>
      {one ? 'Study' : 'Studies'}{' '}
      {missing.ids.map((id, i) => <span key={id}>{i > 0 && ', '}<MissingId id={id} /></span>)}
      {one ? ' was not found, so this comparison leaves it out.' : ' were not found, so this comparison leaves them out.'}
    </>
  );
}

/** The home page's line, with its search box to point to. */
export function MissingLinkNotice({ missing, onOpenLibrary }: { missing: MissingLink; onOpenLibrary: () => void }) {
  return (
    <div className="hub-missing" role="status">
      <p className="missing-link">
        {said(missing)}
        {' '}Search below or browse the{' '}
        <button type="button" className="text-action" onClick={onOpenLibrary}>dataset library</button>.
      </p>
    </div>
  );
}

const EDGE = 8;
const WIDTH = 340;

/** Everywhere else: at the foot of the window until it is dismissed or the reader moves on. */
export function MissingLinkFallback({ missing }: { missing: MissingLink | null }) {
  // The link dismissed, not a flag: the same dead link followed again is a new one.
  const [dismissed, setDismissed] = useState<MissingLink | null>(null);
  const open = missing !== null && missing !== dismissed;
  const { mounted, closing } = usePresence(open);
  // The words stay while the notice leaves.
  const last = useRef(missing);
  if (missing) last.current = missing;
  if (!mounted || !last.current) return null;
  return createPortal(
    <div role="status" className="export-failed motion-notice" data-closing={closing || undefined} inert={closing || undefined}
      style={{ left: EDGE, right: EDGE, bottom: 16, marginInline: 'auto', maxWidth: `min(${WIDTH}px, calc(100vw - ${2 * EDGE}px))` }}>
      <p className="missing-link" style={{ margin: 0 }}>
        {said(last.current)}
        {last.current.kind !== 'columns' && <> Browse the <a className="text-action" href={libraryHref()}>dataset library</a>.</>}
      </p>
      <button type="button" className="icon-x" aria-label="Dismiss" onClick={() => setDismissed(missing)}
        style={{ fontSize: 16, padding: '0 4px' }}>×</button>
    </div>,
    document.body,
  );
}
