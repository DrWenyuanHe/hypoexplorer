// "Cleared 12 genes · Undo": the take-back for a one-click action that throws
// work away (clearing a gene selection, the compare set, the library filters).
//
// The app does not ask "Are you sure?" before such actions: a confirmation
// interrupts the common case to protect the rare one. It acts at once and
// offers the way back in place, where the reader's eyes already are, for long
// enough to notice and short enough not to linger. The next change to the
// same state withdraws the offer, because the snapshot is then stale.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { usePresence } from './motion';

/** How long the offer stays up. */
const UNDO_MS = 8000;

interface Offer { id: number; message: string; undo: () => void }

export interface UndoControls {
  /** Show the notice. Replaces any offer already up. */
  offer: (message: string, undo: () => void) => void;
  /** Withdraw the notice (the state changed again, so the snapshot is stale). */
  dismiss: () => void;
  /** Whether a notice is up. */
  active: boolean;
  /** Render where the cleared content was. Null when there is no offer. */
  notice: ReactNode;
}

export function useUndo(): UndoControls {
  const [current, setCurrent] = useState<Offer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(1);
  // The last offer stays on screen through its exit.
  const last = useRef<Offer | null>(null);
  if (current) last.current = current;
  const { mounted, closing } = usePresence(current !== null);

  const stopTimer = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);
  const startTimer = useCallback(() => {
    stopTimer();
    timer.current = setTimeout(() => { timer.current = null; setCurrent(null); }, UNDO_MS);
  }, [stopTimer]);
  const dismiss = useCallback(() => { stopTimer(); setCurrent(null); }, [stopTimer]);
  const offer = useCallback((message: string, undo: () => void) => {
    setCurrent({ id: nextId.current++, message, undo });
    startTimer();
  }, [startTimer]);
  useEffect(() => stopTimer, [stopTimer]);

  const shown = current ?? (mounted ? last.current : null);
  const notice = shown ? (
    <UndoNoticeView
      // A new offer replaces the old one visibly, rather than editing it in place.
      key={shown.id}
      message={shown.message}
      closing={closing}
      // The offer does not run out while the reader is reaching for it.
      onHold={stopTimer}
      onRelease={() => { if (current) startTimer(); }}
      onUndo={() => { const { undo } = shown; dismiss(); undo(); }}
    />
  ) : null;
  return { offer, dismiss, active: current !== null, notice };
}

function UndoNoticeView({ message, closing, onHold, onRelease, onUndo }: {
  message: string; closing: boolean; onHold: () => void; onRelease: () => void; onUndo: () => void;
}) {
  // The pointer and the focus each hold the offer; it runs on again only when
  // neither is left (the pointer leaving a focused Undo must not restart it).
  const holding = useRef({ hover: false, focus: false });
  const hold = (by: 'hover' | 'focus') => { holding.current[by] = true; onHold(); };
  const release = (by: 'hover' | 'focus') => {
    holding.current[by] = false;
    if (!holding.current.hover && !holding.current.focus) onRelease();
  };
  return (
    <span role="status" className="undo-notice motion-notice" data-closing={closing || undefined}
      // A withdrawn offer fades out; its Undo must not still answer a press.
      inert={closing || undefined}
      onMouseEnter={() => hold('hover')} onMouseLeave={() => release('hover')}
      onFocus={() => hold('focus')}
      // Focus moving between children of the notice is not focus leaving it.
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) release('focus'); }}>
      <span>{message}</span>
      <button type="button" className="undo-notice-action" onClick={onUndo}>Undo</button>
    </span>
  );
}
