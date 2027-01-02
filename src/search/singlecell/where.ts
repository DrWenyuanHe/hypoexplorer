import { fmtCpm, plural } from '../../utils/format';
import { type CellAtlasReady, type CellGroup, type CellMetrics, type CellSource, formatDetection, measuredGroups, poolCells } from './model';
import { storedSymbol } from './releaseReader';

/** Rank within one source in its own units. Empty and all-zero results are distinct. */
export interface Place {
  key: string;
  value: number;
}

export interface Where<T extends Place = Place> {
  state: 'highest' | 'none' | 'unmeasured';
  /** Highest value first, with ties in the source's order. */
  ranked: readonly T[];
}

export function whereOf<T extends Place>(places: readonly T[]): Where<T> {
  const ranked = [...places].sort((a, b) => b.value - a.value);
  return { state: !ranked.length ? 'unmeasured' : ranked[0].value === 0 ? 'none' : 'highest', ranked };
}

export interface CellPlace extends Place { pooled: CellMetrics }

export function cellTypeWhere(ready: CellAtlasReady): Where<CellPlace & { group: CellGroup }> {
  return whereOf(measuredGroups(ready.groups).map(group => ({
    key: group.key, value: group.pooled.detection ?? 0, pooled: group.pooled, group,
  })));
}

/** Rank the regions the atlas records independently of its cell types. */
export function regionWhere(ready: CellAtlasReady): Where<CellPlace> | null {
  if (!ready.regions) return null;
  return whereOf(ready.regions.flatMap(({ name, pooled }) =>
    pooled.detection === null ? [] : [{ key: name, value: pooled.detection, pooled }]));
}

/** The atlases' class labels in words. A label not listed here is shown as the atlas writes it. */
const CLASS_WORDS = new Map([
  ['GLU', 'glutamatergic neurons'],
  ['Glutamatergic', 'glutamatergic neurons'],
  ['GABA', 'GABAergic neurons'],
  ['GABAergic', 'GABAergic neurons'],
  ['Histaminergic', 'histaminergic neurons'],
  ['Oxytocin', 'oxytocin neurons'],
  ['Neuron', 'neurons'],
  ['Non-neuronal', 'non-neuronal cells'],
  ['Astro-Ependymal', 'astrocytes and ependymal cells'],
  ['AstroEpendymal', 'astrocytes and ependymal cells'],
  ['Oligo+Precursor', 'oligodendrocytes and precursors'],
  ['Oligodendrocytes', 'oligodendrocytes'],
  ['Immune', 'immune cells'],
  ['Vascular', 'vascular cells'],
  ['Immune/Vascular', 'immune and vascular cells'],
  ['ParsTuber', 'pars tuberalis cells'],
]);

/** 'C7-1: GLU' → 'glutamatergic neurons'. */
export function classWords(parent: string | null): string | null {
  if (parent === null) return null;
  const label = parent.replace(/^C\d+-\d+:\s*/, '');
  return CLASS_WORDS.get(label) ?? label;
}

/** The class in words beside a type's name, or null where the name already says it ('Immune-Trbc1' of the immune cells). */
export function classLabel(group: CellGroup): string | null {
  const words = classWords(group.parent);
  const [first] = group.name.toLowerCase().split(/[\s-]/);
  return words === null || words.toLowerCase().split(/\s+/).includes(first) ? null : words;
}

/** The finer cluster inside a type that the atlas names after the gene ('Trh.GLU-2' in GLU-2 for TRH), or null. */
export function namedForGene(group: CellGroup, symbol: string): string | null {
  const gene = symbol.toUpperCase();
  return group.detail?.split(' · ').find(child => child.toUpperCase().split('.').includes(gene)) ?? null;
}

/** 'glutamatergic neurons' → 'Glutamatergic neurons'. */
export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ── Answers in words ───────────────────────────────────────────────────────

/** One answer to "where": the words that lead it, and what qualifies them. */
export interface Answer {
  lead: string;
  rest: string | null;
}

const count = new Intl.NumberFormat('en-US');

function detectionText({ positive, eligible, detection }: CellMetrics, cells: string): string {
  return `${count.format(positive ?? 0)}/${count.format(eligible)} ${cells} (${formatDetection(detection)})`;
}

/** With zero counts everywhere, show the measured total instead of naming an arbitrary leader. */
function zeroAnswer(ranked: readonly CellPlace[], noun: string, cells: string): Answer {
  return {
    lead: detectionText(poolCells(ranked.map(place => place.pooled)), cells),
    rest: `across ${plural(ranked.length, noun)}`,
  };
}

export function cellTypeAnswer(ready: CellAtlasReady, symbol: string): Answer {
  const { cells, group: noun } = ready.words;
  const { state, ranked } = cellTypeWhere(ready);
  if (state === 'unmeasured') return { lead: `No ${noun} has a value`, rest: null };
  if (state === 'none') return zeroAnswer(ranked, noun, cells);
  const { group } = ranked[0];
  const words = classWords(group.parent);
  const named = namedForGene(group, symbol) ?? namedForGene(group, ready.gene.symbol);
  const name = named ? `${group.name} (includes ${named})` : group.name;
  const value = detectionText(group.pooled, cells);
  return words ? { lead: sentenceCase(words), rest: `${name} · ${value}` } : { lead: name, rest: value };
}

export function regionAnswer(ready: CellAtlasReady): Answer | null {
  const where = regionWhere(ready);
  if (!where) return null;
  if (where.state === 'unmeasured') return { lead: 'No region has a value', rest: null };
  if (where.state === 'none') return zeroAnswer(where.ranked, 'region', ready.words.cells);
  const [top] = where.ranked;
  return { lead: top.key, rest: detectionText(top.pooled, ready.words.cells) };
}

// ── Human regions (HYPOMAP Visium) ─────────────────────────────────────────

/**
 * The Visium region clusters in words: the authors' own region names, with the standard
 * spelling of the dorsomedial hypothalamus. A key not listed is shown as it is.
 */
const HUMAN_REGIONS = new Map([
  ['ARC', 'arcuate nucleus'],
  ['DMH', 'dorsomedial hypothalamus'],
  ['Fx/OT/ac', 'fornix, optic tract and anterior commissure'],
  ['LH', 'lateral hypothalamus'],
  ['LPOA', 'lateral preoptic area'],
  ['LTN', 'lateral tuberal nucleus'],
  ['MAM', 'mammillary body'],
  ['ME', 'median eminence'],
  ['MPOA', 'medial preoptic area'],
  ['OT', 'optic tract'],
  ['POA', 'preoptic area'],
  ['PVN', 'paraventricular nucleus'],
  ['SCN', 'suprachiasmatic nucleus'],
  ['SON', 'supraoptic nucleus'],
  ['TMN', 'tuberomammillary nucleus'],
  ['VMH', 'ventromedial hypothalamus'],
]);

/** 'LH 2' → 'lateral hypothalamus (LH 2)'; a cluster without a plain name keeps its own ('Thalamus 1 cluster'). */
export function humanRegionWords(key: string): string {
  const words = HUMAN_REGIONS.get(key.replace(/ \d+$/, ''));
  return words ? `${words} (${key})` : `${key} cluster`;
}

/** The region with the highest pooled CPM of a regional source; unassigned spots are no region. */
export function humanRegionWhere(regions: readonly { key: string; value: number; unassigned: boolean }[]): Where {
  return whereOf(regions.filter(region => !region.unassigned));
}

export function humanRegionAnswer({ state, ranked }: Where): Answer {
  if (state === 'unmeasured') return { lead: 'No region has a value', rest: null };
  if (state === 'none') return { lead: '0 CPM', rest: `across ${plural(ranked.length, 'region')}` };
  const [top] = ranked;
  return { lead: sentenceCase(humanRegionWords(top.key)), rest: `${fmtCpm(top.value)}\u00a0CPM` };
}

/** Whose list an atlas's aliases come from. Macaque genes carry human symbols. */
const ALIAS_AUTHORITY: Record<CellSource['species'], string> = { Mouse: 'MGI', Human: 'HGNC', Macaque: 'HGNC' };

/**
 * Whose numbers these are, when another name led to the gene; null when the symbol is the gene's own. An
 * alias can belong to another gene too, so that sentence says only what the list says.
 */
export function storedNote(source: CellSource, symbol: string, gene: CellAtlasReady['gene']): string | null {
  const stored = storedSymbol(gene, symbol);
  if (!stored) return null;
  return gene.relation ? `These numbers are for ${stored}, ${gene.relation}.`
    : `These numbers are for ${stored}. ${ALIAS_AUTHORITY[source.species]} lists ${symbol} as another name of ${stored}.`;
}
