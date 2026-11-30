// One way to bring a section of the current page into view: a jump from a
// contents list, a section rail, a card that opens further down. The page
// glides there, so the reader sees which way the content went; under
// prefers-reduced-motion it jumps, because travel is exactly what that setting
// turns off.

/** Whether the reader asked for reduced motion (false where it cannot be read). */
function reducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Scroll `el` into view. Safe to call with nothing, and where the engine has
 * no `scrollIntoView` (jsdom), in which case it does nothing.
 */
export function scrollToSection(el: Element | null, opts?: { block?: ScrollLogicalPosition }): void {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: opts?.block ?? 'start' });
}
