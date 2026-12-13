import pin from '../../../macaque-atlas-release.json';
import { getDataset } from '../../data/datasets';
import { loadSymbolRenames, readStored, renameAuthorityOf, renamePartners } from '../../data/symbolRenames';
import type { AtlasSource } from '../../utils/exportProvenance';
import { type CellWireGene, type CellWireMetadata, cellWireLoader, wireGroups } from '../singlecell/cellWire';
import type { CellAtlasMiss, CellAtlasReady, CellAtlasResult, CellWords } from '../singlecell/model';
import { createReleaseReader } from '../singlecell/releaseReader';

/**
 * The macaque single-nucleus atlas client: per-nucleus detection in the 60 populations
 * registered for macaque_snrna (Lei et al. 2024), per animal, read from the schema-3
 * release macaque-atlas-release.json pins (scripts/macaque-atlas/, runbook
 * data/macaque-atlas/README.md).
 *
 * The six animals are the units, grouped Normal and Obese with the registry's colours;
 * the shared model pools them, and the panel adds per-group % detected with no test.
 * The explorer's pseudobulk CPM (TMM) is a different measure and is never mixed in.
 */

/** The registered dataset whose populations and animals the atlas holds. */
export const MACAQUE_DATASET_ID = 'macaque_snrna';
/** The comparison the "Open in the explorer" links select. */
export const MACAQUE_CONTRAST_ID = 'obese_vs_normal';
/**
 * What every release must hold; a release that differs is refused, never shown. Of the
 * nuclei, `registeredNuclei` fall in the registered populations (Σ metadata.eligible) and
 * the rest in the three labels the registry leaves out (metadata.extra.unregistered).
 */
export const MACAQUE_COHORT = {
  animals: 6, populations: 60, nuclei: 346_100, registeredNuclei: 343_111, unregistered: ['e27', 'e47', 'h46'],
} as const;
/** An animal with fewer nuclei of a population than this is left out of that population's DE (MIN_CELLS). */
export const MACAQUE_MIN_CELLS = 15;

const WORDS: CellWords = { group: 'population', parent: 'class', unit: 'animal', unitId: 'Animal ID', cells: 'nuclei' };

export const MACAQUE_SOURCE: AtlasSource = {
  name: 'Macaque atlas',
  dataset: "Not applicable: per-nucleus detection from the six per-animal objects the registered macaque_snrna analysis (Lei et al. 2024, CNP0003785) reads; not the explorer's pseudobulk CPM (TMM). Each row names an animal.",
  evidence: 'Not recorded: HypoExplorer retains no QC or replication evidence for these per-nucleus aggregates. The release tag and manifest SHA-256 identify the export.',
  citation: 'Lei et al. Cell Metab. 2024 (PMID 38325338)',
  doi: '10.1016/j.cmet.2024.01.003',
  license: 'Not recorded: CNGB CNP0003785 terms',
  licenseUrl: null,
};

const reader = createReleaseReader({ tree: 'macaque-atlas', pin });
const loadWire = cellWireLoader(reader, 'macaque-atlas');

const isMiss = (value: CellWireGene | CellAtlasMiss): value is CellAtlasMiss => 'state' in value;

/** The registry's colour for each animal group ('Normal', 'Obese'), so the dots match the explorer's. */
function groupColors(): Map<string, string> {
  return new Map((getDataset(MACAQUE_DATASET_ID)?.groups ?? []).map(group => [group.label, group.color]));
}

const total = (counts: readonly number[]) => counts.reduce((sum, n) => sum + n, 0);

/** The nuclei of each unregistered label, summed over the animals, or null when the metadata does not list them. */
function unregisteredNuclei(metadata: CellWireMetadata): Map<string, number> | null {
  const listed = metadata.extra.unregistered;
  if (typeof listed !== 'object' || listed === null) return null;
  const entries = Object.entries(listed);
  if (!entries.every(([, counts]) => Array.isArray(counts) && counts.length === MACAQUE_COHORT.animals
    && counts.every(n => Number.isInteger(n) && n >= 0))) return null;
  return new Map(entries.map(([label, counts]) => [label, total(counts as number[])]));
}

function checkCohort(metadata: CellWireMetadata, colors: Map<string, string>): void {
  const registered = total(metadata.eligible.map(total));
  const unregistered = unregisteredNuclei(metadata);
  if (metadata.units.length !== MACAQUE_COHORT.animals || metadata.groups.length !== MACAQUE_COHORT.populations
    || metadata.atlas_cells !== MACAQUE_COHORT.nuclei || metadata.cell_noun !== 'nuclei'
    || !metadata.units.every(unit => unit.group !== null && colors.has(unit.group))
    || registered !== MACAQUE_COHORT.registeredNuclei || unregistered === null
    || [...unregistered.keys()].join() !== MACAQUE_COHORT.unregistered.join()
    || registered + total([...unregistered.values()]) !== MACAQUE_COHORT.nuclei) {
    throw new Error('Expected the macaque atlas cohort: 6 Normal or Obese animals, 60 populations holding 343,111 of 346,100 nuclei');
  }
}

/** One loaded gene as the shared cell-atlas shape: the registered populations, each pooled over the animals. */
export function macaqueCells(wire: CellWireGene): CellAtlasReady {
  const { metadata } = wire;
  const colors = groupColors();
  checkCohort(metadata, colors);
  return {
    state: 'ready',
    atlas: 'macaque-atlas',
    gene: { id: wire.gene.id, symbol: wire.gene.symbol },
    level: metadata.level,
    words: WORDS,
    units: metadata.units.map(unit => ({ id: unit.id, label: unit.label, group: unit.group, color: colors.get(unit.group ?? '') ?? '' })),
    groups: wireGroups(wire),
    release: { tag: pin.tag, manifestSha256: pin.manifestSha256 },
    cohort: metadata.cohort,
    source: MACAQUE_SOURCE,
    exportKind: 'macaque_atlas_cell_types',
  };
}

/**
 * The gene as the atlas stores it. Symbols match case-insensitively (Pomc finds POMC, AR the
 * stored 'ar'); a symbol the atlas lacks is tried once more under its HGNC rename partners,
 * the authority the registry gives macaque symbols, and answers through the one rule the
 * cross-study reports use (src/data/symbolRenames.ts readStored). The stored symbol is the
 * gene's symbol from then on, so the tile and the panel name it.
 */
async function loadStored(symbol: string): Promise<CellWireGene | CellAtlasMiss> {
  const direct = await loadWire(symbol);
  if (!isMiss(direct) || direct.state !== 'missing') return direct;
  const renames = await loadSymbolRenames();
  const authority = renameAuthorityOf(getDataset(MACAQUE_DATASET_ID));
  const partners = renamePartners(renames, symbol, authority);
  if (!partners.length) return direct;
  const found = new Map<string, CellWireGene>();
  for (const partner of partners) {
    const hit = await loadWire(partner);
    if (!isMiss(hit)) found.set(partner.toUpperCase(), hit);
  }
  return readStored(renames, authority, symbol, upper => found.get(upper))?.value ?? direct;
}

/** The gene's populations in the macaque atlas, or the miss (missing, ambiguous) it reports. */
export async function loadMacaqueCells(symbol: string): Promise<CellAtlasResult> {
  const result = await loadStored(symbol);
  return isMiss(result) ? result : macaqueCells(result);
}

/** Test-only: serve the release from memory (null restores fetch). */
export function _setMacaqueTransport(...args: Parameters<typeof reader.setTransport>): void {
  reader.setTransport(...args);
}

/** Test-only: forget every file and gene read so far. */
export function _resetMacaqueAtlas(): void {
  reader.reset();
}
