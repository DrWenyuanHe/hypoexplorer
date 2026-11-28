// The Circadian tab's analysis settings, remembered per dataset.
//
// The test, the period family, the arm, the correction and the threshold are
// how the reader has set up the instrument, like the volcano's cutoffs. The
// tab unmounts on every track or tab switch, so settings it held itself snapped
// back to JTK / 24 h / first arm / BH / 0.05 each time; held here, a trip to
// another track or the Gene Explorer and back finds them as they were left.
//
// Per DATASET, not global: arm keys and the sampling design belong to one
// dataset, and a period family or arm chosen for one time course says nothing
// about another's. The store is the page's (it outlives the explorer's own
// mounts, as the explorer session does) and is free of React and the DOM, so
// the test setup can reset it between tests.

import type { PeriodMode } from './CircadianControls';
import type { AdjustMethod } from './multipleTesting';
import type { RhythmMethod } from './rhythmicity';

export interface CircadianSettings {
  method: RhythmMethod;
  periodMode: PeriodMode;
  /** The arm last selected; '' until a bundle has chosen one. */
  arm: string;
  adjust: AdjustMethod;
  threshold: number;
}

/** Where a dataset's tab opens the first time. */
export const CIRCADIAN_DEFAULTS: CircadianSettings = {
  method: 'jtk', periodMode: 'fixed24', arm: '', adjust: 'bh', threshold: 0.05,
};

const store = new Map<string, CircadianSettings>();

export function circadianSettingsFor(datasetId: string): CircadianSettings {
  return store.get(datasetId) ?? CIRCADIAN_DEFAULTS;
}

export function rememberCircadianSettings(datasetId: string, settings: CircadianSettings): void {
  store.set(datasetId, settings);
}

/** Forget every dataset's settings (tests). */
export function _resetCircadianSettings(): void { store.clear(); }
