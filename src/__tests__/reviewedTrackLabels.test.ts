import { describe, expect, it } from 'vitest';
import { hasReviewedTrackLabel, reviewedGroups, reviewedMetadata, reviewedTrackLabel } from '../data/reviewedTrackLabels';
import { buildPopData } from '../data/buildPopData';
import { DATASETS, getDataset } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { trackSubject } from '../utils/exportProvenance';
import type { DatasetMeta, RawTrack } from '../types';

const id = 'mouse_pvn_crh_ela_gse174085';
const legacy = 'PVN CRH neurons (animal pseudobulk)';

describe('reviewed litter display label', () => {
  it('corrects the reviewed track without changing source metadata or sample counts', () => {
    const source = Object.freeze({ labels: Object.freeze({ crh_pvn: legacy }),
      qcFlags: Object.freeze({ crh_pvn: Object.freeze({ nNormal: 14, nObese: 10 }) }) }) as unknown as DatasetMeta;
    const result = reviewedMetadata(id, source);
    expect(result.labels.crh_pvn).toBe('PVN CRH neurons (litter pseudobulk)');
    expect(source.labels.crh_pvn).toBe(legacy);
    expect(result.qcFlags).toBe(source.qcFlags);
    expect(reviewedMetadata(id, source)).toBe(result);
  });

  it('does not relabel another dataset, track or a newer source description', () => {
    expect(reviewedTrackLabel('another-study', 'crh_pvn', legacy)).toBe(legacy);
    expect(reviewedTrackLabel(id, 'another-track', legacy)).toBe(legacy);
    expect(reviewedTrackLabel(id, 'crh_pvn', 'New source description')).toBe('New source description');
  });

  it.each([
    ['mouse_arc_kcnb1_gse246918', 'arcuate', 'Arcuate nucleus (ARC)', 'Whole hypothalamus'],
    ['mouse_gnrh_androgen_gse162563', 'poa', 'GnRH / preoptic area (TRAP)', 'Preoptic area (GnRH-depleted TRAP supernatant)'],
    ['mouse_hypo_hfd_emtab6929', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_aging_gse212336', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_dr_gse227689', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_obob_fgf1_gse153551', 'hypothalamus', 'Whole hypothalamus (ob/ob)', 'Hypothalamus (tissue punch)'],
  ])('corrects the sampled tissue or fraction of %s', (dataset, track, source, corrected) => {
    const meta = { labels: { [track]: source } } as unknown as DatasetMeta;
    expect(reviewedMetadata(dataset, meta).labels[track]).toBe(corrected);
    expect(reviewedMetadata(dataset, meta)).toBe(reviewedMetadata(dataset, meta));
    expect(meta.labels[track]).toBe(source);
    expect(reviewedTrackLabel('mouse_arc_pyy_glp1_gse160802', track, source)).toBe(source);
  });
});

describe('reviewed track colors', () => {
  const colors = {
    arcuate: '#3775BA', astrocytes: '#B64342', neuron: '#44996B', opc: '#9765AE',
    oligodendrocytes: '#3775BA', tanycytes: '#B64342', ghrh: '#44996B',
  };

  it('gives each of the seven GSE262407 tracks its own color, the first four unchanged', () => {
    // loadDatasetMeta transforms only the studies this names.
    expect(hasReviewedTrackLabel('gse262407')).toBe(true);
    const source = { labels: {}, colors: { ...colors } } as unknown as DatasetMeta;
    const result = reviewedMetadata('gse262407', source);
    expect(new Set(Object.values(result.colors)).size).toBe(7);
    expect(result.colors).toMatchObject({ arcuate: '#3775BA', astrocytes: '#B64342', neuron: '#44996B', opc: '#9765AE' });
    expect(source.colors).toEqual(colors);
    expect(reviewedMetadata('gse262407', source)).toBe(result);
  });

  it('leaves another study and a rebuilt bundle with its own colors alone', () => {
    const other = { labels: {}, colors } as unknown as DatasetMeta;
    expect(reviewedMetadata('gse241918', other)).toBe(other);
    const rebuilt = { labels: {}, colors: { ...colors, oligodendrocytes: '#111111', tanycytes: '#222222', ghrh: '#333333' } } as unknown as DatasetMeta;
    expect(reviewedMetadata('gse262407', rebuilt)).toBe(rebuilt);
  });
});

describe('reviewed labels beyond the dataset metadata', () => {
  it.each([
    ['mouse_arc_kcnb1_gse246918', 'arcuate', 'Arcuate nucleus (ARC)', 'Whole hypothalamus'],
    ['mouse_gnrh_androgen_gse162563', 'poa', 'GnRH / preoptic area (TRAP)', 'Preoptic area (GnRH-depleted TRAP supernatant)'],
    ['mouse_hypo_hfd_emtab6929', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_aging_gse212336', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_dr_gse227689', 'hypothalamus', 'Whole hypothalamus', 'Hypothalamus (tissue punch)'],
    ['mouse_hypo_obob_fgf1_gse153551', 'hypothalamus', 'Whole hypothalamus (ob/ob)', 'Hypothalamus (tissue punch)'],
    ['mouse_arc_pyy_glp1_gse160802', 'arcuate', 'Arcuate nucleus (ARC)', 'Arcuate nucleus (ARC)'],
  ])('gives the loaded track and export records of %s the reviewed label', (id, code, source, shown) => {
    const dataset = getDataset(id)!;
    const raw = { meta: { code, label: source }, de: [], cpm: {} } as unknown as RawTrack;
    const popData = buildPopData(raw, dataset, getActiveContrast(dataset))!;
    expect(popData.meta?.label).toBe(shown);
    expect(trackSubject(popData).trackLabel).toBe(shown);
    expect(raw.meta?.label).toBe(source);
  });
});

describe('group colors', () => {
  it('draws no two groups of a study in one color', () => {
    for (const dataset of DATASETS) {
      const groups = reviewedGroups(dataset);
      expect(new Set(groups.map(group => group.color.toLowerCase())).size, dataset.id).toBe(groups.length);
    }
  });

  it('gives only the repeated group its own color, in the comparison too, and leaves the registry as it is', () => {
    const study = getDataset('gse314184')!;
    const control = study.groups.find(group => group.key === 'control')!;
    expect(study.groups.find(group => group.key === 'dam')!.color).toBe(control.color);
    expect(reviewedGroups(study)).toEqual(study.groups.map(group => group.key === 'dam' ? { ...group, color: '#B8860B' } : group));
    expect(reviewedGroups(study)).toBe(reviewedGroups(study));
    const dams = study.contrasts.find(contrast => contrast.case === 'dam' || contrast.baseline === 'dam')!;
    const drawn = getActiveContrast(study, dams.id)!;
    expect([drawn.baseline, drawn.caseGroup].find(group => group.key === 'dam')!.color).toBe('#B8860B');
    const other = getDataset('macaque_snrna')!;
    expect(reviewedGroups(other)).toBe(other.groups);
  });
});
