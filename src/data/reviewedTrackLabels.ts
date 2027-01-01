import type { Dataset, DatasetMeta, Group } from '../types';

/** Display corrections from primary-source review; bundle files stay intact. */
const REVIEWED: Record<string, { trackId: string; from: string; to: string }> = {
  // GSE174085 Supplementary Table S1.
  mouse_pvn_crh_ela_gse174085: { trackId: 'crh_pvn', from: 'PVN CRH neurons (animal pseudobulk)', to: 'PVN CRH neurons (litter pseudobulk)' },
  // All six GEO samples and the paper (PMID 39436109, section 2.4.1) describe hypothalami.
  mouse_arc_kcnb1_gse246918: { trackId: 'arcuate', from: 'Arcuate nucleus (ARC)', to: 'Whole hypothalamus' },
  // GEO 'rna fraction: GnRH Depleted Supernatant' for all 11 libraries (PMID 33095238).
  mouse_gnrh_androgen_gse162563: { trackId: 'poa', from: 'GnRH / preoptic area (TRAP)', to: 'Preoptic area (GnRH-depleted TRAP supernatant)' },
  // PMID 30353127: a 3 mm punch of the hypothalamus from a coronal slice.
  mouse_hypo_hfd_emtab6929: { trackId: 'hypothalamus', from: 'Whole hypothalamus', to: 'Hypothalamus (tissue punch)' },
  // PMID 37591239: regions were punched out of 1 mm coronal slices.
  mouse_hypo_aging_gse212336: { trackId: 'hypothalamus', from: 'Whole hypothalamus', to: 'Hypothalamus (tissue punch)' },
  // PMID 37591239, STAR Methods: atlas-guided punches from coronal slices.
  mouse_hypo_dr_gse227689: { trackId: 'hypothalamus', from: 'Whole hypothalamus', to: 'Hypothalamus (tissue punch)' },
  // PMC7477234 (PMID 32895383): 2 mm punches of the hypothalamus.
  mouse_hypo_obob_fgf1_gse153551: { trackId: 'hypothalamus', from: 'Whole hypothalamus (ob/ob)', to: 'Hypothalamus (tissue punch)' },
};

/**
 * Tracks whose stored color repeats another track's in the same study. The
 * September 5 builder dealt four colors out in turn, so a fifth track was drawn
 * as the first one again. Only the repeats change; the first four keep theirs.
 */
const REVIEWED_COLORS: Record<string, Record<string, { from: string; to: string }>> = {
  gse262407: {
    oligodendrocytes: { from: '#3775BA', to: '#B8860B' },
    tanycytes: { from: '#B64342', to: '#DB6FA5' },
    ghrh: { from: '#44996B', to: '#0F4C5C' },
  },
};

/**
 * Groups whose registry color repeats another group's in the same study, for the
 * same reason. Corrected where groups are drawn: the registry and its reviewed
 * metadata are fingerprinted by the quality ledger, colors included.
 */
const REVIEWED_GROUP_COLORS: Record<string, Record<string, { from: string; to: string }>> = {
  gse314184: { dam: { from: '#3775BA', to: '#B8860B' } },
};

const displayedGroups = new WeakMap<Group[], Group[]>();
/** A study's groups as they are drawn: no two in one color. */
export function reviewedGroups(dataset: Pick<Dataset, 'id' | 'groups'>): Group[] {
  const fixes = REVIEWED_GROUP_COLORS[dataset.id];
  if (!fixes) return dataset.groups;
  let result = displayedGroups.get(dataset.groups);
  if (!result) {
    result = dataset.groups.map((group) => (fixes[group.key]?.from === group.color ? { ...group, color: fixes[group.key].to } : group));
    displayedGroups.set(dataset.groups, result);
  }
  return result;
}

/** Whether a dataset has a reviewed track label or color, so its metadata needs the display transform. */
export const hasReviewedTrackLabel = (datasetId: string): boolean => datasetId in REVIEWED || datasetId in REVIEWED_COLORS;

export function reviewedTrackLabel(datasetId: string, trackId: string, label: string): string {
  const reviewed = REVIEWED[datasetId];
  return reviewed?.trackId === trackId && reviewed.from === label ? reviewed.to : label;
}

/** A track bundle's own meta with its reviewed label; the same object when nothing changes. */
export function reviewedTrackMeta<T extends { code?: string; label?: string }>(datasetId: string, meta: T): T {
  if (!meta.code || !meta.label) return meta;
  const label = reviewedTrackLabel(datasetId, meta.code, meta.label);
  return label === meta.label ? meta : { ...meta, label };
}

/** The reviewed values that replace `current`'s, or undefined when none does. */
function corrected(current: Record<string, string> | undefined, fixes: Array<[string, { from: string; to: string }]>) {
  const applied = fixes.filter(([trackId, { from }]) => current?.[trackId] === from);
  return applied.length ? { ...current, ...Object.fromEntries(applied.map(([trackId, { to }]) => [trackId, to])) } : undefined;
}

const displayed = new WeakMap<DatasetMeta, DatasetMeta>();
export function reviewedMetadata(datasetId: string, meta: DatasetMeta): DatasetMeta {
  const known = displayed.get(meta);
  if (known) return known;
  const label = REVIEWED[datasetId];
  const labels = corrected(meta.labels, label ? [[label.trackId, label]] : []);
  const colors = corrected(meta.colors, Object.entries(REVIEWED_COLORS[datasetId] ?? {}));
  if (!labels && !colors) return meta;
  const result = { ...meta, ...(labels && { labels }), ...(colors && { colors }) };
  displayed.set(meta, result);
  return result;
}
