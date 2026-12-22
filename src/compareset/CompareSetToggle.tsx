// The one control that puts a study — or a population — into the compare
// set, wherever it appears: a library card's corner, a table cell, the record
// modal's footer, the explorer topbar.
//
// A toggle, not an "add" button: the same control shows the column is in the
// set and takes it out again. Its accessible name says both what it does and
// to which study, and never STARTS with the study's name — the cards, rows and
// records already carry buttons named exactly that, and a second control whose
// name begins the same way would make by-name queries ambiguous.
//
// Not Signal Orange when pressed. The card's selected border and the record's
// primary button already own the one accent a view gets (DESIGN.md); a
// pressed toggle reads as selected through the same fill the rail's ticked
// rows use, plus its text.
//
// A FULL SET SAYS SO, THREE WAYS. The set holds twelve columns. A toggle that
// would add a thirteenth says so in its tooltip before it is pressed; pressed
// anyway, it answers with a notice hung from the button itself (a popover in
// the top layer, so a table cell cannot clip it) and the header's compare-set
// pill pulses, which is where the reader goes to make room.
//
// The set holds a study's default comparison. A caller with another comparison
// on screen passes `comparison`: the toggle's name says which one it adds, and
// the same notice repeats it after the press.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { COLOR_WARNING_TEXT, FONT_SANS } from '../styles/constants';
import { SUPPORTS_ANCHOR, useAnchoredPopover } from '../common/anchoredPopover';
import { usePresence } from '../common/motion';
import { COMPARE_SET_MAX, type CompareSetAddResult } from './compareSetStore';
import '../common/headerControl.css';

interface CompareSetToggleProps {
  inSet: boolean;
  /** The study (and, off its default track, the track) the name refers to. */
  name: string;
  onToggle: () => CompareSetAddResult | undefined;
  /** The comparison the set will show, when it is not the one on screen. */
  comparison?: string;
  /** The set is at its limit: an "add" toggle says so in its tooltip. */
  full?: boolean;
  /** sm: a card corner or table cell; md: a record's header actions; header:
   *  a site header, matching the other header utilities (headerControl.css). */
  size?: 'sm' | 'md' | 'header';
}

const NOTICE_MS = 3000;

interface Notice { text: string; refused: boolean }

/** What a full set says, on the toggle's tooltip and in its refusal. */
export const COMPARE_SET_FULL = `Compare set is full (${COMPARE_SET_MAX}). Remove a study to add another.`;

/** Announced on the document when an add is refused, so the header's
 *  compare-set pill (CompareSetButton) can point at itself. */
export const COMPARE_SET_REFUSED_EVENT = 'hx-compare-set-refused';

export function CompareSetToggle({ inSet, name, onToggle, comparison, full = false, size = 'sm' }: CompareSetToggleProps) {
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The notice arrives and leaves as a popover out of the button
  // (motion.css .motion-pop); its last words stay on screen through the exit.
  const { mounted: noticeMounted, closing: noticeClosing } = usePresence(notice !== null);
  const lastNotice = useRef<Notice | null>(null);
  if (notice) lastNotice.current = notice;
  const shownNotice = notice ?? (noticeMounted ? lastNotice.current : null);

  const buttonRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLSpanElement>(null);
  useAnchoredPopover(shownNotice !== null, buttonRef, noticeRef);
  // Without CSS anchor positioning the notice is placed from the button's box:
  // under it, right edges aligned, kept on screen.
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  useLayoutEffect(() => {
    if (SUPPORTS_ANCHOR || shownNotice === null) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPlace({ top: rect.bottom + 6, right: Math.max(12, window.innerWidth - rect.right) });
  }, [shownNotice]);

  const what = comparison ? `${name} (${comparison})` : name;
  const label = inSet ? `Remove ${what} from compare set` : `Add ${what} to compare set`;

  const onClick = (e: MouseEvent) => {
    // The library's table row opens the record on click; this control sits in
    // that row and must not.
    e.stopPropagation();
    const result = onToggle();
    if (result && !result.ok) {
      setNotice({
        text: result.reason === 'full' ? COMPARE_SET_FULL : 'This study is not in this version of HypoExplorer.',
        refused: true,
      });
      if (result.reason === 'full' && typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent(COMPARE_SET_REFUSED_EVENT));
      }
    } else {
      setNotice(!inSet && comparison
        ? { text: `Added ${comparison}, the study's default comparison.`, refused: false }
        : null);
    }
  };

  // Look, hover and press live in responsive.css (.compare-toggle); the header
  // size wears the header utilities' own treatment.
  const className = size === 'header'
    ? (inSet ? 'header-control header-control--on header-control--strong' : 'header-control')
    : `compare-toggle compare-toggle--${size}`;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button ref={buttonRef} type="button" aria-pressed={inSet} aria-label={label}
        // The name says what a press does; the tooltip adds why one would be refused.
        title={!inSet && full ? COMPARE_SET_FULL : label}
        onClick={onClick} className={className}>
        {/* Both labels share one cell, so the toggle keeps its width when it
            flips and the words cross-fade (motion.css .motion-swap). */}
        <span className="motion-swap">
          <span data-on={inSet || undefined} aria-hidden={!inSet || undefined} style={{ fontWeight: 600 }}>✓ In set</span>
          <span data-on={!inSet || undefined} aria-hidden={inSet || undefined}>＋ Compare</span>
        </span>
      </button>
      {shownNotice && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: not a control; the click is only kept from opening the row behind it
        <span ref={noticeRef} role="status" aria-live="polite" popover="manual"
          className="compare-toggle-notice hx-anchored hx-anchored--below-end motion-pop motion-pop--right"
          data-closing={noticeClosing || undefined}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed', ...(SUPPORTS_ANCHOR || !place ? {} : { top: place.top, right: place.right }),
            color: shownNotice.refused ? COLOR_WARNING_TEXT : 'var(--text-primary)', fontFamily: FONT_SANS,
          }}>
          {shownNotice.text}
        </span>
      )}
    </span>
  );
}
