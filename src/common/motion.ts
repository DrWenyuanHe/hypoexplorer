// Presence for surfaces that leave with an exit transition (popovers, dialogs).
//
// The CSS half lives in src/styles/motion.css: a surface carries a primitive
// class (.motion-pop, .motion-dialog) whose entrance comes from
// @starting-style, and whose exit is the [data-closing] state. This hook keeps
// the surface mounted for the length of that exit, then unmounts it.
//
// Interruptible by construction: reopening while the exit runs clears
// data-closing, and the CSS transition turns round from wherever it is.
//
// Where nothing will animate (reduced motion leaves only a short fade, so it
// still runs; a test environment without matchMedia does not), the surface
// unmounts at once, so behaviour and tests stay synchronous.

import { useEffect, useRef, useState } from 'react';

/** The fallback for --dur-exit in index.html, when the token cannot be read. */
export const EXIT_MS = 140;
/** One frame of slack, so the last frame of the exit is painted before unmount. */
const FRAME_SLACK_MS = 24;

/** The fallback for --dur-slow in index.html: a dialog's entrance. */
export const ENTRANCE_MS = 260;

/**
 * How long a confirmation stays in place of the label it answers
 * ("✓ Downloaded", "Link copied", "✓ Added") before the control returns to
 * rest. One dwell everywhere: long enough to read two words, short enough
 * that the control is ready for the next press.
 */
export const CONFIRM_DWELL_MS = 1600;

/** A duration token from :root (e.g. --dur-exit), in ms. */
export function tokenMs(name: string, fallback: number): number {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const m = /^([\d.]+)(ms|s)$/.exec(raw);
    if (m) return Number(m[1]) * (m[2] === 's' ? 1000 : 1);
  } catch { /* no document */ }
  return fallback;
}

/**
 * How long to keep a leaving surface mounted. The default follows the
 * --dur-exit token itself, so the timer can never disagree with the CSS
 * (reduced motion shortens the token, and the timer with it).
 */
function exitDelay(exitMs: number): number {
  return (exitMs === EXIT_MS ? tokenMs('--dur-exit', EXIT_MS) : exitMs) + FRAME_SLACK_MS;
}

/** Whether this environment renders transitions at all. */
export function rendersMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  // jsdom has no layout or transitions; a test that stubs matchMedia must not
  // make every close asynchronous.
  return !/jsdom/i.test(window.navigator?.userAgent ?? '');
}

export interface Presence {
  /** Render the surface. */
  mounted: boolean;
  /** Spread on the surface: marks the exit state for CSS. */
  closing: boolean;
}

/**
 * `open` is the logical state; `mounted` lags it by the exit on close.
 * Spread `data-closing={closing || undefined}` on the animated element.
 */
export function usePresence(open: boolean, exitMs: number = EXIT_MS): Presence {
  const [mounted, setMounted] = useState(open);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (open) { setMounted(true); return; }
    if (!rendersMotion()) { setMounted(false); return; }
    timer.current = setTimeout(() => { timer.current = null; setMounted(false); }, exitDelay(exitMs));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [open, exitMs]);

  return { mounted: open || mounted, closing: !open && mounted };
}

/**
 * For a surface its PARENT unmounts (a Modal rendered as `{open && <Modal/>}`):
 * run the exit first, then call the parent's close. Returns the wrapped close
 * and whether the exit is running.
 */
export function useExitThen(onClose: () => void, exitMs: number = EXIT_MS): [() => void, boolean] {
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const exitMsRef = useRef(exitMs);
  exitMsRef.current = exitMs;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const close = useRef(() => {
    if (timer.current) return;
    if (!rendersMotion()) { onCloseRef.current(); return; }
    setClosing(true);
    timer.current = setTimeout(() => { timer.current = null; onCloseRef.current(); }, exitDelay(exitMsRef.current));
  }).current;

  return [close, closing];
}

/**
 * Play a one-shot CSS animation class again on an element that stays mounted
 * (a count that changed). Remounting would lose focus; this does not.
 */
const pendingRestart = new WeakMap<Element, () => void>();

export function restartAnimation(el: Element | null, className: string): void {
  if (!el || !rendersMotion()) return;
  pendingRestart.get(el)?.();
  el.classList.remove(className);
  // Re-add on the next frame: the removal has been styled by then, so the
  // animation starts over without forcing a synchronous layout.
  const frame = requestAnimationFrame(() => {
    el.classList.add(className);
    const done = (e: Event) => {
      if (e.target !== el) return; // a child's animation bubbling up
      el.classList.remove(className);
      cleanup();
    };
    const cleanup = () => {
      el.removeEventListener('animationend', done);
      el.removeEventListener('animationcancel', done);
      pendingRestart.delete(el);
    };
    el.addEventListener('animationend', done);
    el.addEventListener('animationcancel', done);
    pendingRestart.set(el, cleanup);
  });
  pendingRestart.set(el, () => { cancelAnimationFrame(frame); pendingRestart.delete(el); });
}
