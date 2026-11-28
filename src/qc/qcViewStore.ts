// The QC tab's remembered view, per dataset (see QcViewState). Its own module,
// free of React and the DOM, so the test setup can reset it between tests.

/**
 * What the reader has set up on a dataset's QC tab: the searches, the column
 * toggles, the expanded sample lists and where they had scrolled to.
 *
 * Clicking a QC row is the way into that track's Gene Explorer, so the tab
 * unmounts on exactly the trip a reader most often makes back again. Kept per
 * dataset for the page's lifetime, so coming back finds the tab as it was left
 * instead of at the top with every search cleared.
 */
export interface QcViewState {
  deQuery: string;
  fgseaQuery: string;
  deShowAll: boolean;
  fgseaShowAll: boolean;
  compositionTab: 'counts' | 'props';
  expandedSamples: string[];
  scrollTop: number;
}
export const QC_VIEW_DEFAULT: QcViewState = {
  deQuery: '', fgseaQuery: '', deShowAll: false, fgseaShowAll: false,
  compositionTab: 'counts', expandedSamples: [], scrollTop: 0,
};
export const qcViewStore = new Map<string, QcViewState>();

/** Forget every remembered QC view (tests). */
export function _resetQcViewStore(): void { qcViewStore.clear(); }
