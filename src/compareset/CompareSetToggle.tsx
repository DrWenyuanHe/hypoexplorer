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

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { COLOR_WARNING_TEXT, FONT_SANS } from '../styles/constants';
import { usePresence } from '../common/motion';
import { COMPARE_SET_MAX, type CompareSetAddResult } from './compareSetStore';
import '../common/headerControl.css';

interface CompareSetToggleProps {
  inSet: boolean;
  /** The study (and, off its default track, the track) the name refers to. */
  name: string;
  onToggle: () => CompareSetAddResult | undefined;
  /** sm: a card corner or table cell; md: a record's header actions; header:
   *  a site header, matching the other header utilities (headerControl.css). */
  size?: 'sm' | 'md' | 'header';
}

const NOTICE_MS = 3000;

export function CompareSetToggle({ inSet, name, onToggle, size = 'sm' }: CompareSetToggleProps) {
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The refusal arrives and leaves as a notice (motion.css .motion-notice);
  // its last words stay on screen through the exit.
  const { mounted: noticeMounted, closing: noticeClosing } = usePresence(notice !== null);
  const lastNotice = useRef<string | null>(null);
  if (notice) lastNotice.current = notice;
  const shownNotice = notice ?? (noticeMounted ? lastNotice.current : null);

  const label = inSet ? `Remove ${name} from compare set` : `Add ${name} to compare set`;

  const onClick = (e: MouseEvent) => {
    // The library's table row opens the record on click; this control sits in
    // that row and must not.
    e.stopPropagation();
    const result = onToggle();
    if (result && !result.ok) {
      setNotice(result.reason === 'full'
        ? `Compare set is full (${COMPARE_SET_MAX})`
        : 'This study cannot be added');
    } else {
      setNotice(null);
    }
  };

  // Look, hover and press live in responsive.css (.compare-toggle); the header
  // size wears the header utilities' own treatment.
  const className = size === 'header'
    ? (inSet ? 'header-control header-control--on header-control--strong' : 'header-control')
    : `compare-toggle compare-toggle--${size}`;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button type="button" aria-pressed={inSet} aria-label={label} title={label} onClick={onClick} className={className}>
        {/* Both labels share one cell, so the toggle keeps its width when it
            flips and the words cross-fade (motion.css .motion-swap). */}
        <span className="motion-swap">
          <span data-on={inSet || undefined} aria-hidden={!inSet || undefined} style={{ fontWeight: 600 }}>✓ In set</span>
          <span data-on={!inSet || undefined} aria-hidden={inSet || undefined}>＋ Compare</span>
        </span>
      </button>
      {shownNotice && (
        <span role="status" aria-live="polite" className="motion-notice" data-closing={noticeClosing || undefined}
          style={{ fontSize: 10.5, color: COLOR_WARNING_TEXT, fontFamily: FONT_SANS }}>
          {shownNotice}
        </span>
      )}
    </span>
  );
}
