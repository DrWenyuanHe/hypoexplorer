// Where a view's scroll stands when the app moves to another view.
//
// The app writes its own history entries with pushState, so the browser never
// treats a move between views as a new page: the next view opened at the
// previous view's scroll offset, often half-way down a page the reader had
// never seen. A view the reader asked for now opens at its top. Back and
// Forward return to where that view was left, as a browser does for pages.
//
// What scrolls depends on the layout: the window on phones and on reference
// pages, the page's <main> pane on desktop reports (PageShell `fill`), or a
// pane of the view's own that it marks with `data-view-scroller` (a table
// that scrolls under fixed controls). All are tracked. Offsets are kept per
// history ENTRY, not per URL: the same page visited twice keeps two offsets,
// as the browser would.

import { useEffect, useLayoutEffect, useRef } from 'react';

/** Whether an element is a scroll container with somewhere to scroll to. */
function scrolls(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const overflow = getComputedStyle(el).overflowY;
  return overflow === 'auto' || overflow === 'scroll';
}

/**
 * A scroll container the current view declared as its own with
 * `data-view-scroller` (the library's table pane, the tracker's board), when
 * it is the thing that scrolls. Where the layout collapses and the page
 * scrolls instead (phones), the attribute is there but the element does not
 * scroll, and the view falls back to the shared scrollers below.
 */
function ownScroller(): Element | null {
  for (const el of Array.from(document.querySelectorAll('[data-view-scroller]'))) {
    if (scrolls(el)) return el;
  }
  return null;
}

/** What the window scrolls. */
function page(): Element {
  return document.scrollingElement ?? document.documentElement;
}

/** The scroller shared by views without one of their own: the <main> pane when it scrolls, else the window. */
function sharedScroller(): Element {
  const main = document.querySelector('.page-shell > main');
  return main && scrolls(main) ? main : page();
}

/** The scroller a view uses: its own, else the shared one. */
function viewScroller(): Element {
  return ownScroller() ?? sharedScroller();
}

/**
 * Whether the view's marked pane is on the page in a layout where the page
 * scrolls instead of it (its overflow is not a scrolling one). A window
 * narrowed between leaving a view and coming Back to it is in this state: the
 * saved offset was the pane's, but the pane no longer scrolls.
 */
function paneYieldsToPage(): boolean {
  const marked = document.querySelector('[data-view-scroller]');
  if (!marked) return false;
  // Under the shared 900px breakpoint every view scrolls as one document
  // (responsive.css, tracker.css). The media query is asked as well as the
  // pane's overflow, because a pane that still scrolls sideways there
  // (`overflow-x: auto`) computes `overflow-y: auto` however it is declared.
  if (window.matchMedia?.('(max-width: 900px)').matches) return true;
  const overflow = getComputedStyle(marked).overflowY;
  return overflow !== 'auto' && overflow !== 'scroll';
}

/**
 * Offsets by history entry id, for Back and Forward. `own` records that the
 * offset belongs to the view's own scroll container, so a restore waits for
 * that container instead of scrolling the page while the view is loading. A
 * narrow window scrolls the page around such a container too: `pageTop` is
 * where that stood.
 */
interface SavedOffset { top: number; own: boolean; pageTop: number }
const saved = new Map<string, SavedOffset>();

/** Where the view on screen stands. */
function offsetNow(): SavedOffset {
  const own = ownScroller();
  return { top: (own ?? sharedScroller()).scrollTop, own: own !== null, pageTop: page().scrollTop };
}

let nextId = 1;
/** The name of the entry's id in its history state. */
export const ENTRY = 'hxScrollEntry';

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
function restore(target: SavedOffset): void {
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
    const expired = performance.now() - started > RESTORE_WAIT_MS;
    // An offset of the view's own container waits for that container: until
    // the view has mounted it, the page is not the thing to scroll.
    // Where the layout has since handed scrolling to the page, the page it is.
    const scroller = target.own
      ? (ownScroller() ?? (paneYieldsToPage() ? sharedScroller() : null))
      : viewScroller();
    if (!scroller) {
      if (expired) stop();
      else frame = requestAnimationFrame(step);
      return;
    }
    let reached = scrollTo(scroller, target.top);
    if (target.own && scroller !== sharedScroller()) reached = scrollTo(page(), target.pageTop) && reached;
    if (reached || expired) { stop(); return; }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

/** Scrolls to `top`, or as near as the content allows yet. Whether it got there. */
function scrollTo(scroller: Element, top: number): boolean {
  const reachable = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  scroller.scrollTop = Math.min(top, reachable);
  return reachable >= top;
}

/** What stands for a view while it is covered. */
const COVERED = 'covered';

/**
 * The view on screen once it had settled, with its entry and address (the
 * router writes them in an effect after the render). A view change that finds
 * another entry already current came from Back, Forward or the address bar; one
 * that finds the same entry is a move inside the app, whose entry the router
 * has yet to push.
 */
let settled: { shown: string; entry: string; address: string } | null = null;

/** Whether an address is still being checked, so the current entry may not be the one on screen. */
let checking = false;

/** The entry of the view on screen, when an address being checked has already taken its place as the current one. */
export function entryBehind(): string | null {
  if (!checking || !settled) return null;
  const current = (window.history.state as Record<string, unknown> | null)?.[ENTRY];
  return settled.entry === current ? null : settled.entry;
}

/** The address of the view on screen, which the current one is not while it is being checked. */
export function addressOnScreen(): string | null {
  return settled?.address ?? null;
}

/**
 * `viewKey` names the view and the thing it shows (a report's gene, a
 * study record), not its settings: switching a tab or a filter inside a view
 * keeps its scroll.
 *
 * `covered`: a refused link's message stands in the view's place. It opens at
 * its top, and where the refused click made no entry of its own, stepping back
 * returns the view to where it was: the reader never left it.
 *
 * `pending`: an address is still being checked. Its entry is the current one
 * already, but the view on screen is still the one before it, so scrolling it
 * and leaving it count for that view's entry.
 */
export function useViewScroll(
  viewKey: string,
  { covered = false, pending = false }: { covered?: boolean; pending?: boolean } = {},
): void {
  const shown = covered ? COVERED : viewKey;
  const previous = useRef<string | null>(null);
  // The view under the message, and the entry they share.
  const under = useRef<{ view: string; entry: string } | null>(null);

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
        // A restore on its way scrolls as far as the page reaches yet, which is
        // not where the reader left it.
        if (stopRestore) return;
        const entry = checking ? settled?.entry : entryId();
        if (entry === undefined || entry === leaving) return;
        leaving = null;
        saved.set(entry, offsetNow());
      });
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      if (frame) cancelAnimationFrame(frame);
      stopRestore?.();
      settled = null;
      checking = false;
    };
  }, []);

  // After the router's URL write (its effect is declared before this one).
  useEffect(() => {
    if (pending) return;
    const entry = entryId();
    // Still the entry the last view was left on: the new one took it over (a
    // followed address), so what was saved there is not its place.
    if (entry === leaving && !under.current) { leaving = null; saved.delete(entry); }
    // An entry starts where it opens, which for the same page under another
    // scope is where the reader stands, Back to that scope included. They may
    // leave it without scrolling. A second Back before the first had returned to
    // its place finds them nowhere yet, so that entry's own place it is.
    const sameView = settled !== null && settled.entry !== entry && settled.shown === shown;
    const own = saved.get(entry);
    if (own && sameView && stopRestore) restore(own);
    else if (!own || sameView) saved.set(entry, offsetNow());
    settled = { shown, entry, address: window.location.href };
  });

  // Before the browser can draw a frame of the new view: Safari draws one ahead of
  // the effect above, and its scroll to the top is not the last view's place.
  useLayoutEffect(() => { checking = pending; });

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    const last = previous.current;
    previous.current = shown;
    if (last === null || last === shown) return;
    // A restore still waiting for the previous view must not scroll this one.
    stopRestore?.();
    const entry = entryId();
    const traversal = settled !== null && entry !== settled.entry;
    const uncovered = under.current?.view === shown && under.current.entry === entry;
    under.current = shown === COVERED && !traversal ? { view: last, entry } : null;
    const scroller = viewScroller();
    if (traversal || uncovered) {
      // Back (or Forward) onto the entry left last: it is the current one
      // again, so scrolling it counts from here on.
      leaving = null;
      const target = saved.get(entry);
      if (target && (target.top > 0 || (target.own && target.pageTop > 0))) restore(target);
      else if (scroller.scrollTop > 0) scroller.scrollTop = 0;
      return;
    }
    // A move inside the app: the entry is still the view being left. Its
    // offset is the one the scroll listener last recorded: by now the new
    // view's shorter first render may already have clamped the scroll.
    leaving = entry;
    if (!saved.has(entry)) saved.set(entry, { top: scroller.scrollTop, own: false, pageTop: 0 });
    if (scroller.scrollTop > 0) scroller.scrollTop = 0;
    // A window that scrolled too (phones) starts at the top as well.
    if (scroller !== document.scrollingElement && window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [shown]);
}
