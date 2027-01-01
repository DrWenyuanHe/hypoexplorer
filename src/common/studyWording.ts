// Words a study is described in, shared by the app and the public study pages
// (scripts/lib/seo*.mts) so the two cannot say different things about it. Plain
// strings, no JSX: a build script imports this file.

import type { Dataset, Group } from '../types';

/** Default-track labels that name a part of the hypothalamus. A label that names the
 *  animals instead ("Male offspring hypothalamus") says nothing about the cut, so an
 *  unlisted wording keeps the bucket. */
const PART_OF_HYPOTHALAMUS = /\b(?:mediobasal|posterior|third-ventricle)\b/i;

/** Places that no registry field gives in words a page can print, from each study's own record. */
const REVIEWED_PLACE: Readonly<Record<string, string>> = {
  // Its track, "Remaining hypothalamus", reads only beside its sister study of the arcuate region (PMID 34234169).
  cattle_hypo_nutrition_gse153495: 'Hypothalamus without the arcuate region',
  // Purified cells: the track names the cells, and the GEO record the part they were taken from.
  mouse_tanycyte_insulin_gse185074: 'Mediobasal hypothalamus',
  mouse_sst_neuron_sex_gse224254: 'Tuberal hypothalamus',
  // Tissue punches (PMID 30353127, 37591239, 32895383). The tracks have the same words (reviewedTrackLabels.ts).
  mouse_hypo_hfd_emtab6929: 'Hypothalamus (tissue punch)',
  mouse_hypo_aging_gse212336: 'Hypothalamus (tissue punch)',
  mouse_hypo_dr_gse227689: 'Hypothalamus (tissue punch)',
  mouse_hypo_obob_fgf1_gse153551: 'Hypothalamus (tissue punch)',
};

export interface SampleOrigin {
  /** Grown in culture: no part of an animal was sampled, so there is no region to name. */
  cultured: boolean;
  /** What a page prints where it names the region. */
  place: string;
  /** The default track, when it says more than `place` does. */
  detail: string | null;
}

/**
 * Where a study's measured material comes from, as a page may state it.
 *
 * `dataset.region` is a browse bucket, deliberately coarse (data/datasetFacets.ts):
 * a cell line and a mediobasal dissection are both filed under "Whole hypothalamus"
 * so the filter finds them. Printed as a fact it is false for both. A culture is
 * named as one, and tissue filed under the whole hypothalamus takes the name of its
 * default track when that names a part of it, or the reviewed place above. The filter
 * and the CSV keep the bucket.
 *
 * `trackLabel` is the default track's label, unknown until the counts have loaded.
 */
export function sampleOrigin(
  dataset: Pick<Dataset, 'id' | 'region' | 'preparation'>,
  trackLabel?: string | null,
): SampleOrigin {
  const label = trackLabel?.trim() || null;
  if (dataset.preparation === 'Cell culture') return { cultured: true, place: 'Cell culture', detail: label };
  const part = label && dataset.region === 'Whole hypothalamus' && dataset.preparation === 'Bulk tissue' && PART_OF_HYPOTHALAMUS.test(label);
  const place = REVIEWED_PLACE[dataset.id] ?? (part ? label : dataset.region);
  return { cultured: false, place, detail: label !== place ? label : null };
}

/**
 * How the groups shown together print their size: "4 HFD".
 *
 * A name that opens with a digit ran into the count ("4 125 days old"), so a set
 * holding one marks the count as a count in every member: "n=4 · 125 days old".
 * An unknown count is an en dash.
 */
export function groupSizeText(groups: readonly Pick<Group, 'label'>[]): (n: number | null, group: Pick<Group, 'label'>) => string {
  const marked = groups.some((group) => /^\d/.test(group.label));
  return (n, group) => (marked ? `n=${n ?? '–'} · ${group.label}` : `${n ?? '–'} ${group.label}`);
}

/** "6 Sham-HFD vs 7 Sham-Chow": both arms in one string, case first as every comparison is titled. */
export function armSizesText(
  caseGroup: Pick<Group, 'label'>, nCase: number | null, baseline: Pick<Group, 'label'>, nBaseline: number | null,
): string {
  const sizeText = groupSizeText([caseGroup, baseline]);
  return `${sizeText(nCase, caseGroup)} vs ${sizeText(nBaseline, baseline)}`;
}
