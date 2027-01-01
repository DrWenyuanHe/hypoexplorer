// The header indicator: how many columns are in the compare set, and the way
// into the drawer that edits it. Mounted in every header the app has — the
// hub's, the full-page shell's, the explorer topbar's — so the set is
// reachable from wherever a study was just added.
//
// Text carries the count (DESIGN.md: state in words, never colour alone), the
// count itself in mono. Shares the header-control treatment with the other
// header utilities (src/common/headerControl.css).

import { useEffect, useRef, useState } from 'react';
import '../common/headerControl.css';
import { CompareSetDrawer } from './CompareSetDrawer';
import { COMPARE_SET_REFUSED_EVENT } from './CompareSetToggle';
import { useCompareSet, type CompareSetItem } from './compareSetStore';
import { restartAnimation } from '../common/motion';

interface CompareSetButtonProps {
  /** The drawer's "Compare N →": open the compare-set view on these columns. */
  onCompare: (items: readonly CompareSetItem[]) => void;
  /** Where the empty drawer sends someone. Omit inside the library itself. */
  onOpenLibrary?: () => void;
}

export function CompareSetButton({ onCompare, onOpenLibrary }: CompareSetButtonProps) {
  // The one subscription per header; the drawer renders these as a prop.
  const items = useCompareSet();
  const [open, setOpen] = useState(false);
  const n = items.length;
  // A study added or removed anywhere (a card's ＋ Compare, the topbar toggle)
  // pulses this count once, so the reader sees where it went. Not on mount.
  // The button already rests on the "on" fill, so its pulse is a step darker
  // (.header-control--on.motion-bump in responsive.css) or it would be invisible.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const prevN = useRef(n);
  useEffect(() => {
    if (prevN.current !== n) restartAnimation(buttonRef.current, 'motion-bump');
    prevN.current = n;
  }, [n]);
  // An add refused because the set is full pulses it too: this is where the
  // reader goes to make room (the toggle that refused says the same in words).
  useEffect(() => {
    const onRefused = () => restartAnimation(buttonRef.current, 'motion-bump');
    document.addEventListener(COMPARE_SET_REFUSED_EVENT, onRefused);
    return () => document.removeEventListener(COMPARE_SET_REFUSED_EVENT, onRefused);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Compare set, ${n} ${n === 1 ? 'study' : 'studies'}`}
        title="Studies picked for side-by-side comparison"
        ref={buttonRef}
        className={n ? 'header-control header-control--on' : 'header-control'}
      >
        Compare set
        {/* An empty set has no count worth reading; the drawer explains it.
            The button keeps the width it has with a count (headerControl.css),
            so the first study added does not push the controls beside it. */}
        <span className="header-control-figure header-control-count" aria-hidden={n > 0 ? undefined : true}>
          {n > 0 ? `· ${n}` : null}
        </span>
      </button>
      {open && (
        <CompareSetDrawer
          items={items}
          onClose={() => setOpen(false)}
          onCompare={(its) => { setOpen(false); onCompare(its); }}
          onOpenLibrary={onOpenLibrary && (() => { setOpen(false); onOpenLibrary(); })}
        />
      )}
    </>
  );
}
