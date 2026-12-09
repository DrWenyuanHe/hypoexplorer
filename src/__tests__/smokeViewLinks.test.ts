// The browser smoke (scripts/smoke) opens one link per view and clicks every
// explorer tab. These checks keep its list complete: a new view or tab fails
// here until the smoke opens it.
import { describe, expect, it } from 'vitest';
import {
  BULK_PATHWAYS,
  BULK_STUDY,
  COMPARE_POPULATIONS,
  COMPARE_STUDY,
  FOUR_TAB_STUDY,
  SECOND_BULK_STUDY,
  TAB_ORDER,
  VIEW_LINKS,
} from '../../scripts/smoke/viewLinks';
import { getDataset } from '../data/datasets';
import { EXPLORER_TABS, circadianTabEnabled, explorerTabAvailable } from '../explorer/explorerTabs';
import { type AppRoute, parseDatasetHash, parseRoute } from '../utils/appLinks';

// Missing a view, or naming one the app does not have, is a type error.
const links: Record<AppRoute['view'], string> = VIEW_LINKS satisfies Record<
  AppRoute['view'],
  string
>;

describe('browser smoke links', () => {
  it.each(Object.entries(links))('opens the %s view', (view, hash) => {
    expect(parseRoute(hash)?.view).toBe(view);
  });

  it('names only registered studies', () => {
    const route = parseRoute(VIEW_LINKS['compare-set']);
    const items = route?.view === 'compare-set' ? route.items : [];
    expect(items).toHaveLength(2);
    for (const { datasetId } of items) expect(getDataset(datasetId)).toBeTruthy();
  });

  it('clicks every explorer tab on a study that offers all of them', () => {
    // The smoke runs a hosted build, which leaves the Circadian tab out while it
    // is under development; the smoke checks that it stays out.
    expect(circadianTabEnabled()).toBe(false);
    const hosted = EXPLORER_TABS.map(([id]) => id).filter((id) => id !== 'circadian');
    expect([...TAB_ORDER].sort()).toEqual(hosted.sort());
    const position = parseDatasetHash(FOUR_TAB_STUDY);
    const dataset = getDataset(position?.datasetId ?? '');
    if (!dataset || !position?.trackId) throw new Error('The four-tab study is not registered');
    for (const tab of TAB_ORDER)
      expect(explorerTabAvailable(dataset, position.trackId, tab), tab).toBe(true);
  });

  // The feature specs (pathways, compare, exports, recovery, qc, reference) open these.
  it('opens the bulk study on its Pathway Explorer', () => {
    const dataset = getDataset(BULK_STUDY);
    if (!dataset) throw new Error('The bulk study is not registered');
    expect(parseDatasetHash(BULK_PATHWAYS)).toEqual({
      datasetId: BULK_STUDY,
      trackId: dataset.defaultTrack,
      tab: 'pathway',
    });
    expect(explorerTabAvailable(dataset, dataset.defaultTrack, 'pathway')).toBe(true);
  });

  it('compares populations and studies that have pathway results', () => {
    const compared = getDataset(COMPARE_STUDY);
    expect(compared?.supportsPathways).toBe(true);
    expect(compared?.defaultCompareTracks).toEqual(expect.arrayContaining([...COMPARE_POPULATIONS]));
    expect(getDataset(SECOND_BULK_STUDY)?.supportsPathways).toBe(true);
  });
});
