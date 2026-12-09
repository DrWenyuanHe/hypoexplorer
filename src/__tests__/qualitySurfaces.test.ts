// The library and tracker show the same quality decisions as the badge assessment. The checks of
// those decisions against the evidence ledgers stay in qualityConsistency.test.ts.
import { describe, expect, it } from 'vitest';
import { registryCards } from '../data/datasetCatalog';
import { datasetQuality, qualitySearchText } from '../data/datasetQualityR460';
import { AUTHOR_VALIDATION_REPORT } from '../data/authorValidation';
import { EMPTY_FILTERS, filterCards, facetCounts } from '../library/libraryFilters';
import { filterAndSort, type TrackerFilterState } from '../dataset-tracker/trackerLogic';
import type { TrackerRow } from '../types';

describe('quality decisions remain consistent across surfaces', () => {
  it('filters library and tracker independently by each badge using the same measured decisions', () => {
    const cards = registryCards();
    const rows = cards.map(c => ({ acc: c.validation.accession, title: c.dataset.name, integrated: true,
      match: { id: c.dataset.id, tier: 'dataset', name: c.dataset.name } } as TrackerRow));
    const filters: TrackerFilterState = { status: 'all', feas: 'all', nok: 'all', mod: 'all', sp: 'all', tag: 'all', integ: 'all', validation: 'all' };
    for (const key of ['pipelineQc', 'experimentalDesign', 'authorConcordance'] as const) {
      const expected = cards.filter(c => datasetQuality(c.validation)[key].status === 'pass').map(c => c.dataset.id).sort();
      expect(filterCards(cards, { ...EMPTY_FILTERS, [key]: ['pass'] }).map(c => c.dataset.id).sort()).toEqual(expected);
      expect(filterAndSort(rows, {}, { ...filters, [key]: 'pass' }, { key: 'acc', dir: 1 }).map(r => r.match!.id).sort()).toEqual(expected);
      expect(facetCounts(cards, EMPTY_FILTERS, key).pass).toBe(expected.length);
    }
    for (const key of ['pipelineQc', 'experimentalDesign', 'authorConcordance'] as const) {
      expect(filterAndSort([{ acc: 'candidate', integrated: false } as TrackerRow], {}, { ...filters, [key]: 'pass' }, { key: 'acc', dir: 1 })).toEqual([]);
    }
  });
  it('makes badge labels searchable without removing detailed author evidence', () => {
    const pass = AUTHOR_VALIDATION_REPORT.records.find(r => datasetQuality(r).authorConcordance.status === 'pass')!;
    expect(qualitySearchText(pass)).toContain('Author concordance passed');
    expect(filterCards(registryCards(), { ...EMPTY_FILTERS, q: 'Author concordance passed' }).map(c => c.dataset.id)).toContain(pass.datasetId);
  });
});
