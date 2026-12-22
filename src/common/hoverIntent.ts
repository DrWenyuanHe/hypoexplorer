// Hover intent for the small popups that open on hover (HelpTip, QualityBadge,
// ResultBars): one open delay and one close delay, so every hover popup in the
// app keeps the same rhythm.
//
// The open delay is for a MOUSE only. A pointer sweeping across a row of
// badges on its way somewhere else must not flash a popover at each one; it
// opens only where the pointer rests. Focus opens at once (a keyboard user has
// arrived on purpose), and a touch opens through the tap, which pins.
//
// The close delay lets the pointer cross the gap from the trigger to the panel
// without the panel vanishing under it.

import { useCallback, useEffect, useRef } from 'react';
import type { FocusEvent as ReactFocusEvent, PointerEvent as ReactPointerEvent } from 'react';

/** How long a mouse rests on a trigger before its popup opens. */
export const HOVER_OPEN_MS = 150;
/** How long a popup stays after the pointer leaves it or its trigger. */
export const HOVER_CLOSE_MS = 150;

/**
 * Whether focus has moved on to a control outside `parts` (a popup and its
 * trigger), which closes the popup. A blur with no new target is not that: the
 * reader pressed plain text, to select it say, or left the window, and Chromium
 * reports a press on the popup's own words this way. A press elsewhere on the
 * page closes the popup through its own listener.
 */
export function focusMovedOn(event: ReactFocusEvent, ...parts: Array<Element | null>): boolean {
  const next = event.relatedTarget;
  return next !== null && !parts.some((part) => part?.contains(next));
}

export interface HoverIntent {
  /** For the trigger: notes whether the pointer that arrived is a mouse. */
  onPointerEnter: (e: ReactPointerEvent) => void;
  /** Open after the mouse has rested (at once for any other input, or when `immediate`). */
  enter: (open: () => void, immediate?: boolean) => void;
  /** Close after the shared delay, unless the pointer comes back first. */
  leave: (close: () => void) => void;
  /** Drop whatever is pending (the pointer arrived on the panel, or a click decided). */
  cancel: () => void;
}

export function useHoverIntent(): HoverIntent {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mouse = useRef(false);
  const cancel = useCallback(() => { clearTimeout(timer.current); timer.current = undefined; }, []);
  useEffect(() => cancel, [cancel]);

  const onPointerEnter = useCallback((e: ReactPointerEvent) => { mouse.current = e.pointerType === 'mouse'; }, []);
  const enter = useCallback((open: () => void, immediate = false) => {
    cancel();
    if (!mouse.current || immediate) { open(); return; }
    timer.current = setTimeout(() => { timer.current = undefined; open(); }, HOVER_OPEN_MS);
  }, [cancel]);
  const leave = useCallback((close: () => void) => {
    cancel();
    timer.current = setTimeout(() => { timer.current = undefined; close(); }, HOVER_CLOSE_MS);
  }, [cancel]);

  return { onPointerEnter, enter, leave, cancel };
}
