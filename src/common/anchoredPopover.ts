import { useId, useLayoutEffect, type RefObject } from 'react';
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
 */
export function useAnchoredPopover(open: boolean, anchor: Anchor, panel: RefObject<HTMLElement | null>): void {
  const name = `--hx-anchor-${useId().replace(/[^\w-]/g, '')}`;
  useLayoutEffect(() => {
    const target = anchor && 'current' in anchor ? anchor.current : anchor;
    const box = panel.current;
    if (!open || !box) return;
    if (SUPPORTS_ANCHOR && target) {
      target.style.setProperty('anchor-name', name);
      box.style.setProperty('position-anchor', name);
    }
    if (SUPPORTS_POPOVER && box.isConnected && !box.matches(':popover-open')) box.showPopover();
    return () => {
      if (target?.style.getPropertyValue('anchor-name') === name) target.style.removeProperty('anchor-name');
      if (SUPPORTS_POPOVER && box.isConnected && box.matches(':popover-open')) box.hidePopover();
    };
  }, [open, anchor, panel, name]);
}
