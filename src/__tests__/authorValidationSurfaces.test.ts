// The explorer's surfaces over the author-validation sidecar: registry cards and the dataset
// tracker. The sidecar's own evidence checks stay in authorValidation.test.ts.
import { describe, expect, it } from 'vitest';
import { getAuthorValidation, requireAuthorValidation } from '../data/authorValidation';
import { listDatasets } from '../data/datasets';
import { getVerificationClaim } from '../data/authorVerification';
import { registryCards } from '../data/datasetCatalog';
import { filterAndSort, trackerValidationKey, validationForTrackerRow } from '../dataset-tracker/trackerLogic';
import type { TrackerRow } from '../types';

describe('registry cards', () => {
  it('ships validation on first-frame registry cards', () => {
    const cards = registryCards();
    expect(cards).toHaveLength(listDatasets().length);
    expect(cards.every((card) => card.validation.datasetId === card.dataset.id)).toBe(true);
  });
});

describe('tracker validation join', () => {
  it('joins integrated candidates by registry id and buckets other candidates explicitly', () => {
    const integrated = {
      acc: 'GSE306829', integrated: true,
      match: { tier: 'dataset', id: 'mouse_mpoa_pnoc_bactrap_gse306829', name: 'PNOC', via: 'GEO' },
    } as TrackerRow;
    const directStatus = requireAuthorValidation('mouse_mpoa_pnoc_bactrap_gse306829').status;
    expect(validationForTrackerRow(integrated)?.status).toBe(directStatus);
    expect(trackerValidationKey(integrated)).toBe(getVerificationClaim(requireAuthorValidation('mouse_mpoa_pnoc_bactrap_gse306829').verification));

    const candidate = { acc: 'GSE999999', integrated: false } as TrackerRow;
    expect(validationForTrackerRow(candidate)).toBeUndefined();
    expect(trackerValidationKey(candidate)).toBe('not_in_explorer');
    expect(getAuthorValidation('not-a-dataset')).toBeUndefined();
  });

  it('filters candidate rows by their joined validation state or absence from the explorer', () => {
    const integrated = {
      acc: 'GSE306829', integrated: true,
      match: { tier: 'dataset', id: 'mouse_mpoa_pnoc_bactrap_gse306829', name: 'PNOC', via: 'GEO' },
    } as TrackerRow;
    const candidate = { acc: 'GSE999999', integrated: false } as TrackerRow;
    const filters = {
      q: '', status: 'all', feas: 'all', nok: 'all', mod: 'all', sp: 'all', model: 'all',
      tag: 'all', integ: 'all', validation: trackerValidationKey(integrated),
    };
    expect(filterAndSort([integrated, candidate], {}, filters, { key: 'acc', dir: 1 }))
      .toEqual([integrated]);
    expect(filterAndSort(
      [integrated, candidate], {}, { ...filters, validation: 'not_in_explorer' }, { key: 'acc', dir: 1 },
    )).toEqual([candidate]);
  });
});
