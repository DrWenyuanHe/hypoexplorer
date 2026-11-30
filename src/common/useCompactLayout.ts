import { useEffect, useState } from 'react';

/**
 * Whether the primary pointer is a finger (a phone, a tablet without a mouse).
 * Read at the moment it matters, e.g. before focusing a text field, which
 * would raise the on-screen keyboard there. False where it cannot be read.
 */
export function prefersCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

/** Shared with the 900px responsive layout breakpoint. */
export function useCompactLayout(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia?.('(max-width: 900px)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 900px)');
    if (!query) return;
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return compact;
}
