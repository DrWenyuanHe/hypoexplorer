// "Cleared 12 genes · Undo": the take-back for a one-click action that throws
// work away (clearing a gene selection, the compare set, the library filters).
//
// The app does not ask "Are you sure?" before such actions: a confirmation
// interrupts the common case to protect the rare one. It acts at once and
// offers the way back in place, where the reader's eyes already are, for long
// enough to notice and short enough not to linger. The next change to the
// same state withdraws the offer, because the snapshot is then stale.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { focusRegion } from './focusHandoff';
import { usePresence } from './motion';

/** How long the offer stays up. */
const UNDO_MS = 8000;

interface Offer { id: number; message: string; undo: () => void; origin: FocusOrigin | null }

/**
 * Where keyboard focus was when the action ran: usually the Clear button,
 * which the action itself removes or disables. Kept so Undo can hand focus
 * back to the restored control instead of dropping it on the page. `around`
 * is what enclosed it, nearest first: a row or an empty state can go with it.
 */
interface FocusOrigin { el: HTMLElement; around: HTMLElement[]; label: string; keyboard: boolean }

function focusOrigin(): FocusOrigin | null {
  if (typeof document === 'undefined') return null;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return null;
  let keyboard = false;
  try { keyboard = el.matches(':focus-visible'); } catch { /* engine without :focus-visible */ }
  const around: HTMLElement[] = [];
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) around.push(p);
  return { el, around, label: el.getAttribute('aria-label') ?? el.textContent ?? '', keyboard };
}

/** Focus was lost: nothing focused, or a control that is gone or disabled. */
function focusLost(): boolean {
  const el = document.activeElement;
  return !el || el === document.body || !el.isConnected || (el as HTMLButtonElement).disabled === true;
}

function restoreFocus(origin: FocusOrigin): void {
  // The reader has moved on already: focus stays where they put it.
  if (!focusLost()) return;
  const usable = (el: HTMLElement) => el.isConnected && !(el as HTMLButtonElement).disabled;
  if (usable(origin.el)) { origin.el.focus(); return; }
  // The control was rendered again, perhaps with the row or panel round it:
  // find its twin by its name in what is left of the place it stood in.
  const place = origin.around.find((el) => el.isConnected);
  if (!place) return;
  const twin = Array.from(place.querySelectorAll<HTMLElement>('button, input, [tabindex]'))
    .find((el) => usable(el) && (el.getAttribute('aria-label') ?? el.textContent ?? '') === origin.label);
  if (twin) twin.focus();
  else focusRegion(place, { preventScroll: true });
}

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
  // Focus goes back once the notice has left: until then it can hold the very
  // slot the restored control returns to (the library's Clear filters).
  const restoring = useRef<FocusOrigin | null>(null);
  useEffect(() => {
    const origin = restoring.current;
    if (mounted || !origin) return;
    restoring.current = null;
    restoreFocus(origin);
  }, [mounted]);

  const stopTimer = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);
  const startTimer = useCallback(() => {
    stopTimer();
    timer.current = setTimeout(() => { timer.current = null; setCurrent(null); }, UNDO_MS);
  }, [stopTimer]);
  const dismiss = useCallback(() => { stopTimer(); setCurrent(null); }, [stopTimer]);
  const offer = useCallback((message: string, undo: () => void) => {
    restoring.current = null;
    setCurrent({ id: nextId.current++, message, undo, origin: focusOrigin() });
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
      // Only a keyboard user is moved to Undo: a pointer user's eyes are
      // already there, and focus would hold the offer open indefinitely.
      takeFocus={shown.origin?.keyboard ?? false}
      // The offer does not run out while the reader is reaching for it.
      onHold={stopTimer}
      onRelease={() => { if (current) startTimer(); }}
      onUndo={() => {
        restoring.current = shown.origin;
        dismiss();
        shown.undo();
      }}
    />
  ) : null;
  return { offer, dismiss, active: current !== null, notice };
}

function UndoNoticeView({ message, closing, takeFocus, onHold, onRelease, onUndo }: {
  message: string; closing: boolean; takeFocus: boolean; onHold: () => void; onRelease: () => void; onUndo: () => void;
}) {
  // The pointer and the focus each hold the offer; it runs on again only when
  // neither is left (the pointer leaving a focused Undo must not restart it).
  const holding = useRef({ hover: false, focus: false });
  const hold = (by: 'hover' | 'focus') => { holding.current[by] = true; onHold(); };
  // The action took away the control that had focus (Clear removes itself):
  // keyboard focus lands on Undo rather than on the page.
  const action = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: decided once, when the offer appears
  useLayoutEffect(() => { if (takeFocus && focusLost()) action.current?.focus({ preventScroll: true }); }, []);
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
      <button ref={action} type="button" className="undo-notice-action" onClick={onUndo}>Undo</button>
    </span>
  );
}
