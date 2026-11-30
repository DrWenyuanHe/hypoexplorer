// Where the window's scroll stands when the app moves to another view.
//
// The app writes its own history entries with pushState, so the browser never
// treats a move between views as a new page: the next view opened at the
// previous view's scroll offset, often half-way down a page the reader had
// never seen. A view the reader asked for now opens at its top. Back and
// Forward return to where that view was left, as a browser does for pages.

import { useEffect, useLayoutEffect, useRef } from 'react';

/** Scroll offsets by history entry, for Back and Forward. */
const saved = new Map<string, number>();
/**
 * The entry just left by a move inside the app. The router writes the new URL
 * after the view has rendered, so the scroll to the top would otherwise be
 * recorded against the entry being left, erasing the offset Back returns to.
 */
let leaving: string | null = null;

function entryKey(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/** How long a restore waits for the view to grow tall enough. */
const RESTORE_WAIT_MS = 2000;
const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Back to `target`, once the view is tall enough to reach it: a view renders
 * its content asynchronously, so an early scroll would be clamped short. Any
 * scrolling of the reader's own (wheel, touch, keys) ends the wait.
 */
/** The restore in progress, if any: a later view change or unmount ends it. */
let stopRestore: (() => void) | null = null;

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
    const reachable = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: Math.min(target, reachable), behavior: 'instant' });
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
  // The URL once the current view had settled (the router writes it in an
  // effect after the render). A view change that finds the URL already moved
  // on came from Back, Forward or the address bar; one that finds it unchanged
  // is a move inside the app, whose URL the router has yet to write.
  const settledEntry = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    // This hook restores instead: views render asynchronously, so the
    // browser's own restore would land before the content exists.
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const entry = entryKey();
        if (entry === leaving) return;
        leaving = null;
        saved.set(entry, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
      stopRestore?.();
    };
  }, []);

  // After the router's URL write (its effect is declared before this one).
  useEffect(() => { settledEntry.current = entryKey(); });

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    const last = previous.current;
    previous.current = viewKey;
    if (last === null || last === viewKey) return;
    // A restore still waiting for the previous view must not scroll this one.
    stopRestore?.();
    const entry = entryKey();
    const traversal = settledEntry.current !== null && entry !== settledEntry.current;
    if (traversal) {
      const target = saved.get(entry) ?? 0;
      if (target > 0) restore(target);
      else window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    // A move inside the app: the URL still names the view being left. Its
    // offset is the one the scroll listener last recorded: by now the new
    // view's shorter first render may already have clamped scrollY.
    leaving = entry;
    if (!saved.has(entry)) saved.set(entry, window.scrollY);
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [viewKey]);
}
