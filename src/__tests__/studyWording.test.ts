import { describe, expect, it } from 'vitest';
import { armSizesText, groupSizeText, sampleOrigin } from '../common/studyWording';
import { DATASETS, getDataset } from '../data/datasets';
import type { Dataset } from '../types';

const study = (region: string, preparation: Dataset['preparation']) => ({ id: 'a_study', region, preparation }) as Pick<Dataset, 'id' | 'region' | 'preparation'>;

describe('sampleOrigin', () => {
  it('names a culture as one, never as a sampled region', () => {
    expect(sampleOrigin(study('Whole hypothalamus', 'Cell culture'), 'GT1-7 hypothalamic neurons'))
      .toEqual({ cultured: true, place: 'Cell culture', detail: 'GT1-7 hypothalamic neurons' });
    // Before the counts have loaded there is no track label to add.
    expect(sampleOrigin(study('Whole hypothalamus', 'Cell culture'))).toEqual({ cultured: true, place: 'Cell culture', detail: null });
  });

  it('gives a dissected part its own name instead of the bucket it is filed under', () => {
    expect(sampleOrigin(study('Whole hypothalamus', 'Bulk tissue'), 'Mediobasal hypothalamus (MBH)'))
      .toEqual({ cultured: false, place: 'Mediobasal hypothalamus (MBH)', detail: null });
    expect(sampleOrigin(study('Whole hypothalamus', 'Bulk tissue')).place).toBe('Whole hypothalamus');
  });

  it('keeps the region where the track names animals, cells or a finer cut of it', () => {
    expect(sampleOrigin(study('Whole hypothalamus', 'Bulk tissue'), 'Male offspring hypothalamus'))
      .toEqual({ cultured: false, place: 'Whole hypothalamus', detail: 'Male offspring hypothalamus' });
    expect(sampleOrigin(study('Arcuate nucleus', 'Translatome'), 'AgRP neurons'))
      .toEqual({ cultured: false, place: 'Arcuate nucleus', detail: 'AgRP neurons' });
    expect(sampleOrigin(study('Arcuate nucleus', 'Bulk tissue'), 'Arcuate nucleus').detail).toBeNull();
  });

  it('gives the studies whose registry fields name no place one a reader understands alone', () => {
    const place = (id: string, label?: string) => sampleOrigin(getDataset(id)!, label).place;
    expect(place('cattle_hypo_nutrition_gse153495', 'Remaining hypothalamus')).toBe('Hypothalamus without the arcuate region');
    expect(place('mouse_tanycyte_insulin_gse185074', 'Tanycytes (BAC-TRAP)')).toBe('Mediobasal hypothalamus');
    // The same before the counts have loaded.
    expect(place('mouse_sst_neuron_sex_gse224254')).toBe('Tuberal hypothalamus');
  });

  it.each(['mouse_hypo_hfd_emtab6929', 'mouse_hypo_aging_gse212336', 'mouse_hypo_dr_gse227689', 'mouse_hypo_obob_fgf1_gse153551'])('says %s sampled a punch, once, and keeps its filter bucket', (id) => {
    const dataset = getDataset(id)!;
    expect(dataset.region).toBe('Whole hypothalamus');
    expect(sampleOrigin(dataset, 'Hypothalamus (tissue punch)')).toEqual({ cultured: false, place: 'Hypothalamus (tissue punch)', detail: null });
    expect(sampleOrigin(dataset).place).toBe('Hypothalamus (tissue punch)');
  });

  it('never prints a region for a registered culture', () => {
    const cultures = DATASETS.filter((dataset) => dataset.preparation === 'Cell culture');
    expect(cultures.length).toBeGreaterThan(0);
    for (const dataset of cultures) expect(sampleOrigin(dataset).place, dataset.id).toBe('Cell culture');
  });
});

describe('groupSizeText', () => {
  it('puts the count straight before a name', () => {
    const text = groupSizeText([{ label: 'HFD' }, { label: 'Chow' }]);
    expect(text(4, { label: 'HFD' })).toBe('4 HFD');
    expect(text(null, { label: 'Chow' })).toBe('– Chow');
  });

  it('marks the count in the whole set when one name opens with a digit', () => {
    // GSE65663: only one arm opens with a digit, and both are read together.
    expect(armSizesText({ label: '7-day salt loading' }, 5, { label: 'Euhydrated' }, 5))
      .toBe('n=5 · 7-day salt loading vs n=5 · Euhydrated');
  });

  it('never runs a count into a number in a registered group name', () => {
    for (const { id, groups } of DATASETS) {
      const text = groupSizeText(groups);
      for (const group of groups) expect(text(4, group), `${id} ${group.key}`).not.toMatch(/^\d+ \d/);
    }
  });
});
