// One indicator that slides between siblings when the selection moves: the
// underline of a tab bar, the thumb of a segmented control. The CSS half is
// `.motion-indicator` in src/styles/motion.css.
//
// Before this, each tab drew its own underline, so a new selection faded one
// out and another in somewhere else; the reader saw two things change. Now one
// mark travels from the old choice to the new one, which says where the
// selection went.
//
// How it stays cheap and steady:
// - It reads offsetLeft / offsetWidth, layout values that a pressed button's
//   scale does not disturb, and writes two custom properties the CSS turns into
//   `translate` and `scale` (compositor only; nothing relays out).
// - Only a change of selection animates. The first placement, a resize or a
//   font swap snaps, so the indicator follows the window during a drag instead
//   of trailing it.
// - A second change mid-slide is a plain transition retarget: the indicator
//   turns from wherever it is.

import { useCallback } from 'react';

const SELECTED = '[aria-selected="true"], [aria-pressed="true"], [aria-current="location"]';
const SELECTION_ATTRIBUTES = ['aria-selected', 'aria-pressed', 'aria-current'];

interface Placed { x: number; y: number; w: number; h: number }
const placed = new WeakMap<HTMLElement, Placed>();

/** Room kept beside a revealed option, so a fading edge does not cover it. */
const REVEAL_MARGIN = 24;

/**
 * A list that scrolls sideways (a phone's tab bar) brings its selected option
 * into view. Only the list's own scrollLeft is written, never
 * scrollIntoView, which could also move the page.
 */
function reveal(list: HTMLElement, at: Placed): void {
  if (list.scrollWidth <= list.clientWidth + 1) return;
  const start = list.scrollLeft;
  const end = start + list.clientWidth;
  if (at.x < start) list.scrollLeft = Math.max(0, at.x - REVEAL_MARGIN);
  else if (at.x + at.w > end) list.scrollLeft = at.x + at.w - list.clientWidth + REVEAL_MARGIN;
}

function place(list: HTMLElement, animate: boolean): void {
  const target = Array.from(list.children).find((c): c is HTMLElement => c instanceof HTMLElement && c.matches(SELECTED));
  if (!target || target.offsetWidth === 0) {
    placed.delete(list);
    delete list.dataset.ind;
    return;
  }
  // offsetLeft is measured from the list itself (CSS makes it the offset
  // parent); a scrolling list's indicator scrolls with its tabs.
  const next = { x: target.offsetLeft, y: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight };
  const last = placed.get(list);
  if (last && last.x === next.x && last.y === next.y && last.w === next.w && last.h === next.h) return;
  placed.set(list, next);
  // A list that wraps (the survey's two-row tabs on a phone) moves the mark
  // down a row as well as across.
  list.style.setProperty('--ind-x', `${next.x}px`);
  list.style.setProperty('--ind-y', `${next.y}px`);
  list.style.setProperty('--ind-w', String(next.w));
  list.style.setProperty('--ind-h', String(next.h));
  reveal(list, next);
  if (animate && last) {
    list.dataset.ind = 'on';
    return;
  }
  list.dataset.ind = 'snap';
  // Travel comes back only once the snapped position has been painted.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (list.dataset.ind === 'snap') list.dataset.ind = 'on';
  }));
}

/**
 * Ref callback for a tab list or segmented control that carries the
 * `motion-indicator` class. Its direct children are the options; the one with
 * aria-selected="true", aria-pressed="true" or aria-current="location" (a
 * section rail) is marked, and scrolled into view when the list itself
 * scrolls sideways.
 */
export function useSelectionIndicator<T extends HTMLElement>(): (el: T | null) => (() => void) | undefined {
  return useCallback((list: T | null) => {
    if (!list) return undefined;
    place(list, false);
    if (typeof MutationObserver === 'undefined') return undefined;
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place(list, false));
    const watchChildren = () => { for (const child of Array.from(list.children)) resize?.observe(child); };
    resize?.observe(list);
    watchChildren();
    const mutations = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList')) watchChildren();
      place(list, true);
    });
    mutations.observe(list, { childList: true, attributes: true, subtree: true, attributeFilter: SELECTION_ATTRIBUTES });
    return () => { mutations.disconnect(); resize?.disconnect(); placed.delete(list); };
  }, []);
}
