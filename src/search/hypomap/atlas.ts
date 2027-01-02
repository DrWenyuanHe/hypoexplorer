import type { AtlasExportKind, AtlasSource, ExportSettings } from '../../utils/exportProvenance';
import release from '../../../hypomap-release.json';
import type { AtlasTable, Csv } from '../singlecell/atlasTable';
import { CELL_EXPRESSION_UNIT, type CellAtlasMiss, type CellMetrics, candidateList, cellMetrics, poolCells } from '../singlecell/model';
import {
  createReleaseReader, findGene, type ReleaseManifest, type ReleaseTransport, remember, type SearchIndex, storedSymbol, symbolKey,
} from '../singlecell/releaseReader';

/**
 * Client for the static HypoMap atlas export (installed by `scripts/lib/hypomapAtlas.mts`
 * under the tag `hypomap-release.json` pins).
 *
 * The single place the export becomes values: the cohort check, named gene records, the
 * contributing studies' card fields, the region vocabulary and expression unit, per-scope metrics, the C25 cell types,
 * the dataset mean and SEM, and the Spatial, By dataset and co-detection CSV tables (the By cell type
 * table is cellTypeTable in cellAtlas.ts, through singlecell/atlasTable). Views never read the wire.
 * Transport, SHA-256 verification against the pinned manifest, gzip and symbol resolution are the
 * shared single-cell release reader's (src/search/singlecell/releaseReader.ts); metrics follow the
 * shared contract (src/search/singlecell/model.ts), so a scope no dataset measured is null, never 0.
 *
 * `loadAtlasGene` keeps one load per symbol, so the gene report's two HypoMap cards resolve
 * a gene once; a failed load is forgotten so Retry fetches again. The transport is
 * swappable (`_setAtlasTransport`: fetch in the browser, an in-memory map in tests) and
 * `_resetAtlasCache` drops every cached file and gene.
 */

/** The scope covering every included cell, and the scope of cells HypoMap leaves unassigned. */
export const WHOLE = 'Whole hypothalamus';
export const NO_REGION = 'No HypoMap region';
/** The unit of the stored log-normalized expression the means are taken over. */
export const EXPRESSION_UNIT = CELL_EXPRESSION_UNIT;
/** The published cohort the client accepts (the dataset count is checked on every load). */
export const COHORT = { cells: 384_925, datasets: 18 } as const;

/** Who made the atlas and on what terms, recorded in every HypoMap download (its licence page is known, so the credit links it). */
export const HYPOMAP_SOURCE = {
  name: 'HypoMap',
  dataset: 'Not applicable: HypoMap is an external single-cell atlas, not a registered HypoExplorer dataset. Each row names its contributing study by HypoMap label and accession.',
  evidence: 'Not recorded: HypoExplorer retains no QC or replication evidence for the HypoMap atlas. The release tag and manifest SHA-256 identify the exact export that was read.',
  citation: 'Steuernagel L, Lam BYH, Klemm P, et al. HypoMap—a unified single-cell gene expression atlas of the murine hypothalamus. Nat Metab. 2022;4(10):1402–1419. Atlas from CELLxGENE Discover (dataset dbb4e1ed-d820-4e83-981f-88ef7eb55a35, version 2408fb24-d43f-42a2-8962-72ad13b899e8).',
  doi: '10.1038/s42255-022-00657-y',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
} satisfies AtlasSource;

/** Schema 2 adds detected cells and log sums per C25 cell type to every gene record. */
const SCHEMA_VERSION = 2;

type MetricPair = [positive: number[], logSum: number[]];
/**
 * [position, per-dataset annotations, per-dataset [positive cells, log sum] by context, the same by C25 cell type];
 * a dataset entry is null when the dataset lacks the feature.
 */
type GeneRecord = [number, (unknown[] | null)[], (MetricPair | null)[], (MetricPair | null)[]];
type WireGene = [id: string, symbol: string, name: string];
/** The study-card columns the client reads; the exporter writes every column of the curated CSV as text, blank as ''. */
type CardColumn = 'Publication' | 'Publication_link' | 'Technology' | 'Cells_or_nuclei' | 'Region' | 'Sex' | 'Age_stage'
  | 'Condition' | 'N_cells_in_HypoMap';
type StudyCard = { HypoMap_label: string } & Partial<Record<CardColumn, string>>;
type Metadata = {
  cohort: string;
  contexts: string[];
  datasets: string[];
  eligible_cells: Record<string, number[]>;
  /** HypoMap's C25 cell types in cluster order, the last one the unannotated bucket. */
  c25_labels: string[];
  /** Each C25 type's C7 class (null for the unannotated bucket). */
  c25_parents: (string | null)[];
  /** Cells per C25 type, per dataset. */
  c25_eligible_cells: Record<string, number[]>;
  study_cards: StudyCard[];
};

/**
 * One feature of the export. Views read the named fields. Positions 0–2 repeat them in
 * the export's wire order because the co-detection client (codetection.ts) still indexes
 * genes positionally; drop them once it reads the names.
 */
export type Gene = WireGene & { readonly id: string; readonly symbol: string; readonly name: string };

function named([id, symbol, name]: WireGene): Gene {
  return Object.assign([id, symbol, name] as WireGene, { id, symbol, name });
}

// ── Transport ──────────────────────────────────────────────────────────────

/** Fetches one file of the pinned release as the bytes served; rejects on a transport failure. */
export type AtlasTransport = ReleaseTransport;

const reader = createReleaseReader({ tree: 'hypomap', pin: release });
const genes = reader.cache<AtlasResult>();

/** Test-only: install a transport (e.g. one backed by an in-memory export), or restore fetch. */
export function _setAtlasTransport(next: AtlasTransport | null): void {
  reader.setTransport(next);
}

/** Test-only: forget every cached file and gene. */
export function _resetAtlasCache(): void {
  reader.reset();
}

async function atlasExport() {
  const [manifest, metadata, index] = await Promise.all([
    reader.read<ReleaseManifest>('manifest.json'),
    reader.read<Metadata>('metadata.json.gz'),
    reader.read('search-index.json.gz', (wire: SearchIndex<WireGene>): SearchIndex<Gene> => ({ ...wire, genes: wire.genes.map(named) })),
  ]);
  if (manifest.schema_version !== SCHEMA_VERSION || metadata.datasets.length !== COHORT.datasets) {
    throw new Error(`Expected the published ${COHORT.datasets}-dataset HypoMap export`);
  }
  return { metadata, index };
}

// ── Resolution ─────────────────────────────────────────────────────────────

/** A symbol the export cannot resolve to one feature. */
export type AtlasMiss = CellAtlasMiss;

/** The sentence both cards show for a symbol the export cannot resolve. */
export function missMessage(miss: AtlasMiss, symbol: string): string {
  return miss.state === 'ambiguous'
    ? `Multiple HypoMap features match ${symbol}. Search a canonical symbol: ${candidateList(miss.candidates)}.`
    : `${symbol} is not in the atlas export.`;
}

/** Resolves a symbol to its feature through the search index alone (no expression record). */
export async function findAtlasGene(symbol: string): Promise<{ state: 'ready'; gene: Gene } | AtlasMiss> {
  const { index } = await atlasExport();
  const found = await findGene(index, symbol, 'mouse');
  return found.state === 'found' ? { state: 'ready', gene: index.genes[found.position] } : found;
}

// ── Metrics ────────────────────────────────────────────────────────────────

/**
 * Cells in one scope: eligible, detected (null when the feature is absent), and the derived
 * % detected, mean when detected and mean over all cells (the shared CellMetrics).
 */
export type Metrics = CellMetrics;
export type DatasetMetrics = Metrics & { id: string; label: string };
export type MetricField = 'detection' | 'mean';
/**
 * One contributing study as its curated study card describes it. A blank card field is
 * null; values are the curators' wording (e.g. sex "M & F", age "adult (6+ wk)").
 */
export type AtlasDataset = {
  id: string;
  label: string;
  /** Citation, e.g. "Kim et al. 2019, Cell", and its link when that is an http(s) URL. */
  publication: string | null;
  publicationUrl: string | null;
  technology: string | null;
  cellsOrNuclei: string | null;
  /** The region the study dissected, not a HypoMap region scope. */
  sampledRegion: string | null;
  sex: string | null;
  ageStage: string | null;
  condition: string | null;
  /** Cells the study contributes to HypoMap. */
  cellsInHypoMap: number | null;
};

const cardText = (value: string | undefined) => value?.trim() || null;

function studyOf(id: string, card: StudyCard): AtlasDataset {
  const link = cardText(card.Publication_link);
  const cells = cardText(card.N_cells_in_HypoMap);
  return {
    id,
    label: card.HypoMap_label,
    publication: cardText(card.Publication),
    publicationUrl: link && /^https?:\/\//i.test(link) ? link : null,
    technology: cardText(card.Technology),
    cellsOrNuclei: cardText(card.Cells_or_nuclei),
    sampledRegion: cardText(card.Region),
    sex: cardText(card.Sex),
    ageStage: cardText(card.Age_stage),
    condition: cardText(card.Condition),
    cellsInHypoMap: cells && /^\d+$/.test(cells) ? Number(cells) : null,
  };
}

/** The unweighted mean of the datasets' values for one metric, with its standard error. */
export function datasetSummary(rows: readonly DatasetMetrics[], field: MetricField) {
  const values = rows.flatMap(row => row[field] === null ? [] : [row[field]]);
  // Repeated addition can move the mean of identical rates by one floating-point
  // step, making the reported SEM look nonzero even though there is no variation.
  if (values.length > 1 && values.every(value => value === values[0])) {
    return { values, mean: values[0], sem: 0 };
  }
  const mean = values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
  const sem = mean !== null && values.length > 1
    ? Math.sqrt(values.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (values.length * (values.length - 1))) : null;
  return { values, mean, sem };
}

/**
 * One of HypoMap's 25 integrated cell types (the C25 level of its cluster hierarchy).
 * HypoMap names it "C25-10: GABA-2"; `cluster` is the code before the colon and `name`
 * the rest. `cellClass` is the C7 class it sits in, named the same way ("GABA").
 */
export type CellType = {
  label: string;
  cluster: string;
  name: string;
  cellClass: string | null;
  /** Cells pooled over the datasets that measured the gene, as for a region. */
  pooled: Metrics;
  /** Each dataset's cells of this type, in export order; a dataset with none has 0 eligible cells. */
  byDataset: DatasetMetrics[];
};

/** "C25-10: GABA-2" → ["C25-10", "GABA-2"]; a label without a code is all name. */
function splitCluster(label: string): [cluster: string, name: string] {
  const match = /^(C\d+-\d+):\s*(.+)$/.exec(label);
  return match ? [match[1], match[2]] : ['', label];
}

// ── The loaded gene ────────────────────────────────────────────────────────

export interface ReadyAtlas {
  state: 'ready';
  gene: Gene;
  /** The symbol searched, when it reached the gene by another name, and how the gene relates to it. */
  searched?: string;
  relation?: string;
  /** Contributing datasets in export order. */
  datasets: readonly AtlasDataset[];
  /** Every scope the export reports, in export order (WHOLE and NO_REGION included). */
  regions: readonly string[];
  /** The anatomical regions: every scope except WHOLE and NO_REGION. */
  namedRegions: readonly string[];
  /** Pooled metrics per scope; null values when no dataset measured the gene there. */
  pooled: Readonly<Record<string, Metrics>>;
  /** Each dataset's metrics in one scope, in export order. */
  byDataset(region: string): DatasetMetrics[];
  /** The C25 cell types in cluster order across the whole hypothalamus; a type no dataset holds is left out. */
  cellTypes: readonly CellType[];
  /** The wire the co-detection client checks the service against; views do not read these. */
  metadata: Metadata;
  record: GeneRecord;
  /** Positions the co-detection service reports index this same export; `undefined` is a contract break. */
  geneAt(position: number): Gene | undefined;
}

export type AtlasResult = ReadyAtlas | AtlasMiss;

function readyAtlas(metadata: Metadata, index: SearchIndex<Gene>, record: GeneRecord, asked?: Pick<ReadyAtlas, 'searched' | 'relation'>): ReadyAtlas {
  const datasets = metadata.datasets.map((id, i) => studyOf(id, metadata.study_cards[i]));
  const byDataset = (region: string) => {
    const context = metadata.contexts.indexOf(region);
    return datasets.map(({ id, label }, i) => ({
      id, label,
      ...cellMetrics(metadata.eligible_cells[id][context], record[2][i]?.[0][context] ?? null, record[2][i]?.[1][context] ?? null),
    }));
  };
  const cellTypes = metadata.c25_labels.flatMap((label, t): CellType[] => {
    const rows = datasets.map(({ id, label: study }, i) => ({
      id, label: study,
      ...cellMetrics(metadata.c25_eligible_cells[id][t], record[3][i]?.[0][t] ?? null, record[3][i]?.[1][t] ?? null),
    }));
    if (!rows.some(row => row.eligible > 0)) return [];
    const [cluster, name] = splitCluster(label);
    const parent = metadata.c25_parents[t];
    return [{ label, cluster, name, cellClass: parent === null ? null : splitCluster(parent)[1], pooled: poolCells(rows), byDataset: rows }];
  });
  return {
    state: 'ready',
    gene: index.genes[record[0]],
    ...asked,
    datasets,
    regions: metadata.contexts,
    namedRegions: metadata.contexts.filter(context => context !== WHOLE && context !== NO_REGION),
    pooled: Object.fromEntries(metadata.contexts.map(context => [context, poolCells(byDataset(context))])),
    byDataset,
    cellTypes,
    metadata,
    record,
    geneAt: position => index.genes[position],
  };
}

async function loadGene(symbol: string): Promise<AtlasResult> {
  const { metadata, index } = await atlasExport();
  const found = await findGene(index, symbol, 'mouse');
  if (found.state !== 'found') return found;
  const [id, stored] = index.genes[found.position];
  return readyAtlas(metadata, index, await reader.record<GeneRecord>(found.position),
    storedSymbol({ id, symbol: stored }, symbol) ? { searched: symbol.trim(), relation: found.link?.relation } : undefined);
}

/** The gene's expression across the atlas, loaded once per symbol (case and surrounding space ignored). */
export function loadAtlasGene(symbol: string): Promise<AtlasResult> {
  return remember(genes, symbolKey(symbol), () => loadGene(symbol));
}

// ── Exported tables ────────────────────────────────────────────────────────

/** A dataset's `mean` is its mean when detected, the value the By dataset chart draws; the header says so. */
const metricHeader = (field: MetricField) => field === 'detection' ? '% detected' : `Mean when detected, ${EXPRESSION_UNIT}`;

/**
 * What a table's ExpressionUnit records when it carries no mean expression: the stored
 * expression unit describes only mean expression, never counts or percentages.
 */
const NO_EXPRESSION = {
  counts: 'Not applicable: cell counts and percentages of eligible cells.',
  detection: 'Not applicable: percentages of eligible cells.',
} as const;

/** The gene in a file's title; a symbol that reached it by another name comes first, as in cellGroupTable. */
const titled = ({ searched, gene }: ReadyAtlas) => (searched ? `${searched} (stored as ${gene.symbol})` : gene.symbol);

function table(atlas: ReadyAtlas, kind: AtlasExportKind, csv: Csv, expressionUnit: string, settings: ExportSettings = {}): AtlasTable {
  return {
    kind,
    csv,
    subject: {
      shape: 'atlas',
      source: HYPOMAP_SOURCE,
      release: { tag: release.tag, manifestSha256: release.manifestSha256 },
      cohort: atlas.metadata.cohort,
      gene: { id: atlas.gene.id, symbol: atlas.gene.symbol },
      expressionUnit,
    },
    settings: { ...settings, ...(atlas.searched && { searchedSymbol: atlas.searched }) },
  };
}

/** Wraps co-detection's comparison table (cell counts and percentages) with the atlas release, cohort and gene it was read from. */
export function atlasTable(atlas: ReadyAtlas, csv: Csv, settings: ExportSettings = {}): AtlasTable {
  return table(atlas, 'hypomap_comparison', csv, NO_EXPRESSION.counts, settings);
}

/**
 * Pooled metrics for every scope the export reports. A scope no dataset measured the gene in
 * has blank detected cells and values, never 0.
 */
export function spatialTable(atlas: ReadyAtlas): AtlasTable {
  return table(atlas, 'hypomap_spatial', {
    title: `${titled(atlas)} · Spatial expression`,
    headers: ['Region', 'Eligible cells', 'Detected cells', '% detected',
      `Mean when detected, ${EXPRESSION_UNIT}`, `Mean over all cells, ${EXPRESSION_UNIT}`],
    rows: atlas.regions.map(name => {
      const row = atlas.pooled[name];
      return [name, row.eligible, row.positive, row.detection, row.mean, row.meanAll];
    }),
  }, EXPRESSION_UNIT);
}

/** One metric for the chosen datasets (`ids`, kept in export order) in one scope. */
export function datasetTable(atlas: ReadyAtlas, region: string, field: MetricField, ids: readonly string[]): AtlasTable {
  return table(atlas, 'hypomap_datasets', {
    title: `${titled(atlas)} · ${region} · ${field === 'detection' ? 'Detection' : 'Mean when detected'} by dataset`,
    headers: ['Dataset', 'Accession', 'Region', metricHeader(field), 'Publication', 'Technology'],
    rows: atlas.byDataset(region).flatMap((row, i) => {
      if (!ids.includes(row.id)) return [];
      const study = atlas.datasets[i];
      return [[row.label, row.id, region, row[field], study.publication, study.technology]];
    }),
  }, field === 'detection' ? NO_EXPRESSION.detection : EXPRESSION_UNIT, { region, metric: field, datasets: [...ids] });
}
