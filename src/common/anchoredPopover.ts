import { useCallback, useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import './anchoredPopover.css';

/** The Popover API, Baseline since January 2025: shown popovers sit in the top layer. */
export const SUPPORTS_POPOVER = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;

/**
 * CSS anchor positioning with `position-area`. Not in Firefox yet, and jsdom
 * has no CSS engine, so callers keep their JavaScript placement for when this
 * is false.
 */
export const SUPPORTS_ANCHOR = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
  && CSS.supports('anchor-name: --a') && CSS.supports('position-area: block-end');

type Anchor = RefObject<HTMLElement | null> | HTMLElement | null;

/** The room a popup keeps to the window's edges, and to its trigger. */
export const POPOVER_MARGIN = 12;
const POPOVER_GAP = 6;
/** Under this height a popup is no longer worth reading above or below its trigger. */
const USEFUL_HEIGHT = 240;

export interface AnchoredPlacement { top: number; left: number; width: number; maxHeight: number }

/**
 * Where a popup goes when the browser has no CSS anchor positioning: right
 * edges aligned and pulled back into the window; below the trigger, else above
 * it; capped to the larger of the two when neither holds it all; beside the
 * trigger when both are too short to read in. These are anchoredPopover.css's
 * rules, except that the stylesheet stays below where the two sides are about
 * equal. `height` is the popup's full, uncapped height.
 */
export function placeAnchored(
  anchor: Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): AnchoredPlacement {
  const width = Math.min(size.width, viewport.width - 2 * POPOVER_MARGIN);
  const left = Math.max(POPOVER_MARGIN, Math.min(anchor.right - width, viewport.width - width - POPOVER_MARGIN));
  const below = viewport.height - POPOVER_MARGIN - (anchor.bottom + POPOVER_GAP);
  const above = anchor.top - POPOVER_GAP - POPOVER_MARGIN;
  const under = { top: anchor.bottom + POPOVER_GAP, left, width, maxHeight: Math.max(0, below) };
  const over = {
    top: Math.max(POPOVER_MARGIN, anchor.top - POPOVER_GAP - Math.min(size.height, above)), left, width, maxHeight: Math.max(0, above),
  };
  if (size.height <= below) return under;
  if (size.height <= above) return over;
  const roomier = above > below ? over : under;
  if (Math.max(above, below) >= USEFUL_HEIGHT) return roomier;
  const maxHeight = viewport.height - 2 * POPOVER_MARGIN;
  const height = Math.min(size.height, maxHeight);
  const top = Math.max(POPOVER_MARGIN, Math.min(
    (anchor.top + anchor.bottom - height) / 2, viewport.height - POPOVER_MARGIN - height,
  ));
  if (anchor.left - POPOVER_GAP - POPOVER_MARGIN >= width) return { top, left: anchor.left - POPOVER_GAP - width, width, maxHeight };
  if (viewport.width - POPOVER_MARGIN - POPOVER_GAP - anchor.right >= width) return { top, left: anchor.right + POPOVER_GAP, width, maxHeight };
  return roomier;
}

/** A popup's height with nothing scrolled away inside it, whatever cap it wears now. */
export function fullHeight(el: HTMLElement): number {
  return el.scrollHeight + el.offsetHeight - el.clientHeight;
}

/**
 * Closes a popup the reader has finished with: by a press outside it and its
 * trigger, or when the trigger leaves the screen, so a popup never points at
 * nothing. Scrolling the page is neither. A finger that lands outside to
 * scroll starts with the same pointerdown as a tap, so for touch the press
 * counts only when it ends as one: the browser cancels the pointer when it
 * turns into a scroll.
 */
export function useAnchoredDismiss(
  open: boolean, anchor: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>, onDismiss: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    let touch: number | null = null;
    const outside = (e: Event) => e.target instanceof Node && !anchor.current?.contains(e.target) && !panel.current?.contains(e.target);
    const onDown = (e: PointerEvent) => {
      if (!outside(e)) return;
      if (e.pointerType === 'touch') touch = e.pointerId;
      else onDismiss();
    };
    const onUp = (e: PointerEvent) => {
      if (touch !== e.pointerId) return;
      touch = null;
      onDismiss();
    };
    const onCancel = (e: PointerEvent) => { if (touch === e.pointerId) touch = null; };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
    // Seen first, then gone: a popup opened by focus can open while the
    // browser is still bringing its trigger into view.
    let seen = false;
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      const showing = entries[entries.length - 1].isIntersecting;
      if (seen && !showing) onDismiss();
      seen ||= showing;
    });
    if (anchor.current) observer?.observe(anchor.current);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      observer?.disconnect();
    };
  }, [open, anchor, panel, onDismiss]);
}

/**
 * Shows a popup in the top layer and tethers it to the element that opened it.
 *
 * `panel` carries `popover="manual"` and the `hx-anchored` class with a
 * placement modifier (see anchoredPopover.css). While `open`, this shows it as
 * a popover, so it paints above every page layer and above a modal dialog it
 * was portaled into, with no z-index and no clipping by a scrolling ancestor.
 * Opening and closing stay the caller's: hover intent, pinning, Escape and
 * outside presses differ per popup, and `manual` leaves them alone.
 *
 * Where CSS anchor positioning is supported, it links `anchor` and `panel`
 * through a per-instance `anchor-name`; the stylesheet then places the panel,
 * keeps it attached through scrolling and flips it at the viewport edges. The
 * caller skips its own top/left placement in that case (`SUPPORTS_ANCHOR`).
 *
 * `tabFromAnchor` names the anchor as the popover's source, which puts the
 * panel's links next in the tab order after it, although the panel is portaled
 * to the end of the page. The caller must then keep the panel open while focus
 * is in it.
 */
export function useAnchoredPopover(
  open: boolean, anchor: Anchor, panel: RefObject<HTMLElement | null>, { tabFromAnchor = false } = {},
): void {
  const name = `--hx-anchor-${useId().replace(/[^\w-]/g, '')}`;
  useLayoutEffect(() => {
    const target = anchor && 'current' in anchor ? anchor.current : anchor;
    const box = panel.current;
    if (!open || !box) return;
    if (SUPPORTS_ANCHOR && target) {
      target.style.setProperty('anchor-name', name);
      box.style.setProperty('position-anchor', name);
    }
    if (SUPPORTS_POPOVER && box.isConnected && !box.matches(':popover-open')) box.showPopover(tabFromAnchor && target ? { source: target } : undefined);
    return () => {
      if (target?.style.getPropertyValue('anchor-name') === name) target.style.removeProperty('anchor-name');
      if (SUPPORTS_POPOVER && box.isConnected && box.matches(':popover-open')) box.hidePopover();
    };
  }, [open, anchor, panel, name, tabFromAnchor]);
}

/**
 * Both together: a menu can leave its wrapper for the top layer and still be
 * placed under its trigger. Without either, it stays an absolutely positioned
 * child of the wrapper, as before.
 */
export const ANCHORED_MENUS = SUPPORTS_POPOVER && SUPPORTS_ANCHOR;

interface MenuPopoverRefs {
  /** Holds the trigger and the menu; a press outside it closes the menu in the fallback. */
  wrap: RefObject<HTMLElement | null>;
  trigger: RefObject<HTMLElement | null>;
  menu: RefObject<HTMLElement | null>;
}

interface MenuPopover {
  /** True when the menu is a top-layer popover: render it with `popover="auto"` and an `hx-anchored` class, without inline top/left. */
  anchored: boolean;
  /** For the trigger: toggles the menu, ignoring the press that already closed it by light dismiss. */
  onTriggerPointerDown: () => void;
  onTriggerClick: () => void;
  /** For the wrapper around trigger and menu: Escape closes the menu. */
  onWrapKeyDown: (e: ReactKeyboardEvent) => void;
}

/**
 * A transient menu under a toolbar button: closed by a press outside it or by
 * Escape, with focus back on the trigger when Escape closes it from inside.
 *
 * Where ANCHORED_MENUS holds, the menu is shown as `popover="auto"`: the
 * browser light-dismisses it and closes it when another menu opens, and the
 * stylesheet keeps it on screen. Elsewhere this listens for the outside press
 * itself. Escape is this hook's in both cases. `open` stays the caller's
 * state and the component's own close paths (choosing an item) are unchanged.
 *
 * `shown` is how long the menu element is rendered: `open`, or usePresence's
 * `mounted` for a menu that plays an exit (motion.css .motion-pop). The popover
 * stays in the top layer through that exit, so it fades out where it stood; a
 * light dismiss hides it at once, since the browser has already done so.
 */
export function useMenuPopover(
  open: boolean, setOpen: (open: boolean | ((was: boolean) => boolean)) => void,
  { wrap, trigger, menu }: MenuPopoverRefs, shown: boolean = open,
): MenuPopover {
  const name = `--hx-anchor-${useId().replace(/[^\w-]/g, '')}`;
  const openAtPress = useRef(false);

  // While the element is rendered: tether it to the trigger and follow the
  // browser closing it.
  useLayoutEffect(() => {
    const box = menu.current;
    const button = trigger.current;
    if (!ANCHORED_MENUS || !shown || !box) return;
    button?.style.setProperty('anchor-name', name);
    box.style.setProperty('position-anchor', name);
    // beforetoggle runs while focus is still where it was: only a close that
    // took focus out of the menu (Escape) hands it back to the trigger. A press
    // elsewhere has already moved focus to what was pressed.
    let refocus = false;
    const onBefore = (e: Event) => {
      if ((e as ToggleEvent).newState === 'closed') refocus = box.contains(document.activeElement);
    };
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'closed') return;
      if (refocus) button?.focus();
      setOpen(false);
    };
    box.addEventListener('beforetoggle', onBefore);
    box.addEventListener('toggle', onToggle);
    return () => {
      box.removeEventListener('beforetoggle', onBefore);
      box.removeEventListener('toggle', onToggle);
      if (button?.style.getPropertyValue('anchor-name') === name) button.style.removeProperty('anchor-name');
      if (box.isConnected && box.matches(':popover-open')) box.hidePopover();
    };
  }, [shown, setOpen, trigger, menu, name]);

  // Shown whenever it is open, including reopened during an exit that a light
  // dismiss had already hidden.
  useLayoutEffect(() => {
    const box = menu.current;
    if (ANCHORED_MENUS && open && shown && box && !box.matches(':popover-open')) box.showPopover();
  }, [open, shown, menu]);

  // Escape is the hook's in both cases, not the popover's own close request.
  // It is taken in React's bubbling on the wrapper, so a control inside the
  // menu that uses Escape itself (a cutoff field taking back an edit) claims it
  // first, and it is stopped there before an outer handler (the study record's
  // Escape, which leaves the record) sees it. Cancelling it keeps it from a
  // dialog the menu sits in; a cancelled keydown makes no close request.
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, [setOpen, trigger]);
  const onWrapKeyDown = useCallback((e: ReactKeyboardEvent) => {
    if (!open || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    close(!!menu.current?.contains(document.activeElement));
  }, [open, close, menu]);

  // In place, the hook also listens on the document: for a press outside, and
  // for an Escape with focus outside the menu (the top-layer popover gets that
  // one as a close request from the browser).
  useEffect(() => {
    if (ANCHORED_MENUS || !open) return;
    const outside = (t: EventTarget | null) => !!wrap.current && !wrap.current.contains(t as Node);
    const onDown = (e: MouseEvent) => { if (outside(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !outside(e.target)) return;
      e.preventDefault();
      close(!!menu.current?.contains(document.activeElement));
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen, wrap, menu, close]);

  // Light dismiss closes an open menu on the trigger's own press, before its
  // click; without this the click would open it again.
  const onTriggerPointerDown = useCallback(() => { openAtPress.current = open; }, [open]);
  const onTriggerClick = useCallback(() => {
    const wasOpen = openAtPress.current;
    openAtPress.current = false;
    setOpen(wasOpen ? false : (v) => !v);
  }, [setOpen]);

  return { anchored: ANCHORED_MENUS, onTriggerPointerDown, onTriggerClick, onWrapKeyDown };
}
