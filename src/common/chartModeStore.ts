// Which groups a chart of a multi-condition design draws: the two arms of the
// active comparison, or every condition of the design on one axis.
//
// The Gene Explorer's bar charts and the pathway detail panel both offer this
// choice ("Active comparison" / "All N conditions"). Each used to hold it in its
// own component state, so the choice was forgotten whenever a pop-up closed or
// a pathway was reselected, and the two surfaces could disagree. It is one pick
// now, held for the session beside the chart scale (./chartScaleStore).
//
// The pick starts EMPTY, and each surface names what it shows until the reader
// chooses: the bar charts open on the active comparison and the pathway panel
// on all conditions, as they always have. That matters because a download
// covers what its chart draws, so an untouched view must keep covering what it
// did. Kept in memory only (not in localStorage) for the same reason: a pick
// from another day would quietly change what a first download contains.

import { useCallback, useSyncExternalStore } from 'react';

export type ChartMode = 'contrast' | 'conditions';

type Listener = () => void;

let picked: ChartMode | null = null;
const listeners = new Set<Listener>();

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ChartMode | null {
  return picked;
}

function setChartMode(next: ChartMode): void {
  if (next === picked) return;
  picked = next;
  for (const listener of listeners) listener();
}

/**
 * The shared chart mode as React state. `fallback` is what this surface shows
 * until the reader has picked a mode anywhere.
 */
export function useChartMode(fallback: ChartMode): [ChartMode, (next: ChartMode) => void] {
  const stored = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const set = useCallback((next: ChartMode) => setChartMode(next), []);
  return [stored ?? fallback, set];
}

/** Test-only: forget the pick between tests. */
export function _resetChartModeStore(): void {
  picked = null;
  listeners.clear();
}
