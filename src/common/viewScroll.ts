// Where a view's scroll stands when the app moves to another view.
//
// The app writes its own history entries with pushState, so the browser never
// treats a move between views as a new page: the next view opened at the
// previous view's scroll offset, often half-way down a page the reader had
// never seen. A view the reader asked for now opens at its top. Back and
// Forward return to where that view was left, as a browser does for pages.
//
// What scrolls depends on the layout: the window on phones and on reference
// pages, the page's <main> pane on desktop reports (PageShell `fill`). Both
// are tracked. Offsets are kept per history ENTRY, not per URL: the same page
// visited twice keeps two offsets, as the browser would.

import { useEffect, useLayoutEffect, useRef } from 'react';

/** The scroller a view uses: its <main> pane when that scrolls, else the window. */
function viewScroller(): Element {
  const main = document.querySelector('.page-shell > main');
  if (main && main.scrollHeight > main.clientHeight + 1) {
    const overflow = getComputedStyle(main).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return main;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Offsets by history entry id, for Back and Forward. */
const saved = new Map<string, number>();
let nextId = 1;
const ENTRY = 'hxScrollEntry';

/** This history entry's id, given to it the first time it is seen. */
function entryId(): string {
  const state = window.history.state as Record<string, unknown> | null;
  const existing = state?.[ENTRY];
  if (typeof existing === 'string') return existing;
  const id = `${Date.now().toString(36)}-${nextId++}`;
  // Same URL: this names the entry without making a new one. Other state the
  // entry already carries is kept.
  window.history.replaceState({ ...(state ?? {}), [ENTRY]: id }, '');
  return id;
}

/**
 * The entry just left by a move inside the app. The router writes the new URL
 * (and so the new entry) after the view has rendered, so the scroll to the top
 * would otherwise be recorded against the entry being left, erasing the offset
 * Back returns to.
 */
let leaving: string | null = null;

/** How long a restore waits for the view to grow tall enough. */
const RESTORE_WAIT_MS = 2000;
const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/** The restore in progress, if any: a later view change or unmount ends it. */
let stopRestore: (() => void) | null = null;

/**
 * Back to `target`, once the view is tall enough to reach it: a view renders
 * its content asynchronously, so an early scroll would be clamped short. Any
 * scrolling of the reader's own (wheel, touch, keys) ends the wait.
 */
function restore(target: number): void {
  stopRestore?.();
  const started = performance.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of READER_INPUT) window.removeEventListener(type, stop, true);
    if (stopRestore === stop) stopRestore = null;
  };
  stopRestore = stop;
  for (const type of READER_INPUT) window.addEventListener(type, stop, { capture: true, passive: true });
  const step = () => {
    const scroller = viewScroller();
    const reachable = scroller.scrollHeight - scroller.clientHeight;
    scroller.scrollTop = Math.min(target, Math.max(0, reachable));
    if (reachable >= target || performance.now() - started > RESTORE_WAIT_MS) { stop(); return; }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

/**
 * `viewKey` names the view and the thing it shows (a report's gene, a
 * study record), not its settings: switching a tab or a filter inside a view
 * keeps its scroll.
 */
export function useViewScroll(viewKey: string): void {
  const previous = useRef<string | null>(null);
  // The entry once the current view had settled (the router writes it in an
  // effect after the render). A view change that finds another entry already
  // current came from Back, Forward or the address bar; one that finds the
  // same entry is a move inside the app, whose entry the router has yet to push.
  const settledEntry = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    // This hook restores instead: views render asynchronously, so the
    // browser's own restore would land before the content exists.
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    let frame = 0;
    // Capture on the document: a pane's scroll does not bubble.
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const entry = entryId();
        if (entry === leaving) return;
        leaving = null;
        saved.set(entry, viewScroller().scrollTop);
      });
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      if (frame) cancelAnimationFrame(frame);
      stopRestore?.();
    };
  }, []);

  // After the router's URL write (its effect is declared before this one).
  useEffect(() => { settledEntry.current = entryId(); });

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    const last = previous.current;
    previous.current = viewKey;
    if (last === null || last === viewKey) return;
    // A restore still waiting for the previous view must not scroll this one.
    stopRestore?.();
    const entry = entryId();
    const traversal = settledEntry.current !== null && entry !== settledEntry.current;
    const scroller = viewScroller();
    if (traversal) {
      const target = saved.get(entry) ?? 0;
      if (target > 0) restore(target);
      else if (scroller.scrollTop > 0) scroller.scrollTop = 0;
      return;
    }
    // A move inside the app: the entry is still the view being left. Its
    // offset is the one the scroll listener last recorded: by now the new
    // view's shorter first render may already have clamped the scroll.
    leaving = entry;
    if (!saved.has(entry)) saved.set(entry, scroller.scrollTop);
    if (scroller.scrollTop > 0) scroller.scrollTop = 0;
    // A window that scrolled too (phones) starts at the top as well.
    if (scroller !== document.scrollingElement && window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [viewKey]);
}
