// The export-provenance module — what a downloaded file is EVIDENCE OF.
//
// Beside the workbook seam (utils/workbook.ts, what an export writes) and the
// export-action seam (utils/exportAction.ts, what an export click does), this
// module answers the question a reader asks of a file months after it left the
// screen: which dataset, track and contrast, in which unit, from which release,
// under which retained processing and replication evidence, and with which
// on-screen settings. It owns four things every export kind needs:
//
//  1. Filename identity (`exportName`): dataset, track, contrast and the kind,
//     so two contrasts of one track can never download identically named
//     files. Only the gene exports used to do this. The pathway table named
//     itself `${track}_pathways_export.xlsx`, so the four contrasts of
//     GSE135639's `pomc` track saved over one another with no record of which
//     was which.
//  2. The provenance snapshot (`exportProvenance`): one object per file, which
//     both formats serialize.
//  3. The Metadata sheet rows (`provenanceRows` / `metadataSheet`) for XLSX.
//  4. The provenance columns (`provenanceColumns`) that the CSV seam
//     (utils/csv.ts) appends to every provenance-carrying CSV.
//
// Items 3 and 4 only format a finished snapshot and live in
// exportProvenanceFormat.ts, which does not read the internal QC ledger.
//
// A view supplies only its own kind and settings (thresholds, filters, the
// selected pathway, the compared columns) plus the subject it already holds:
//
//   trackSubject           one loaded track of a registered dataset (popData)
//   timeSeriesSubject      one registered time course (no contrast exists)
//   columnsSubject         side-by-side columns, each its own track: the
//                          Compare tab's populations or the compare set's studies
//   AtlasSubject           one gene of a pinned single-cell atlas release, built by
//                          each atlas client (src/search/hypomap/atlas.ts for the
//                          mouse cards; src/search/singlecell/atlasTable.ts is the
//                          generic one) and recorded by atlasExportProvenance
//
// The snapshot never upgrades an absence into a claim: missing evidence is
// recorded as missing ("Unrecorded" in the sheet, null in the JSON).
import { storedUrl } from '../data/bundleRevisions';
import { RELEASE_IDENTITY } from '../data/releaseIdentity';
import { exportEvidence } from './lazyExport';
import { resolveTimeSeriesUrl, resolveTrackUrl } from '../data/bundleLocators';
import { DB_DEFAULT_FILTER } from '../data/constants';
import { sourceAccession } from '../data/upstreamProcessing';
import { METRIC_DEFAULT_SIG_THRESH, PATHWAY_FDR_DEFAULT, PATHWAY_SORT_DEFAULT } from '../explorer/explorerSession';
import { datasetExternalLinks } from './datasetLinks';
import { routeHref } from './appLinks';
import { unitProvenance } from './sampleValues';
import { exportFilename } from './exportAction';
import type { Dataset, Group, PopData, ResolvedContrast, TimeSeriesBundle } from '../types';
import type { ChartScale } from './chartScale';

/**
 * Every kind of file the app writes with provenance. The id is recorded in the
 * metadata as `exportKind`, so a renamed file still says what it is.
 */
export type ExportKind =
  // Gene Explorer
  | 'genes_summary' | 'genes_export' | 'contrast_matrix' | 'gene_pathway_detail' | 'gene_leading_pathways'
  | 'de_table' | 'volcano_figure'
  // Pathway Explorer
  | 'pathways_export' | 'pathway_detail' | 'leadingedge'
  // Compare tab and compare set
  | 'compare' | 'compare_set' | 'pathway_compare' | 'compare_leadingedge'
  // Circadian tab
  | 'rhythmicity' | 'timecourse_values' | 'circadian';

/**
 * The view state an export records. The named fields are the ones this module
 * also reads, to rebuild the source link; anything else a view records (a
 * selected pathway, row counts, rhythm-test settings) rides along as-is.
 */
export interface ExportSettings {
  volcano?: { metric: 'pval' | 'fdr'; logFCThresh: number; sigThresh: number };
  chartMode?: string;
  chartScale?: ChartScale;
  sort?: { key: string; direction: string };
  /** The Pathway Explorer's filter state, recorded and replayed by the link. */
  pathwayFilters?: { search: string; dbFilter: Record<string, boolean>; fdrThresh: number; sortKey: string };
  [setting: string]: unknown;
}

/** One track of one registered dataset, as an export sees it. */
export interface TrackSubject {
  shape: 'track';
  dataset: Dataset | undefined;
  trackId: string | null;
  trackLabel: string | null;
  /**
   * The contrasts the file's statistics come from. `null` means the kind has
   * no contrast at all (a time course), which is different from `[]`: a
   * contrast that should exist but did not resolve.
   */
  contrasts: readonly ResolvedContrast[] | null;
  /** The contrast the source link reopens: the active one, not every slice. */
  linkContrastId: string | null;
  expressionUnit: string;
  normalization: string;
  groups: Array<{ key: string; label: string; samples: string[] }>;
  bundleUrl: string | null;
}

/** Side-by-side columns; each is its own track with its own identity. */
export interface ColumnsSubject {
  shape: 'columns';
  columns: Array<{ key: string; label: string; track: TrackSubject }>;
}

export type ExportSubject = TrackSubject | ColumnsSubject;

/** Every kind of file the single-cell atlas cards write, recorded as `exportKind`. */
export type AtlasExportKind = 'hypomap_spatial' | 'hypomap_datasets' | 'hypomap_cell_types' | 'hypomap_comparison'
  | 'hypomap_human_cell_types' | 'macaque_atlas_cell_types';

/**
 * Who made the atlas a file was read from and on what terms. Each atlas client
 * defines one (HYPOMAP_SOURCE in src/search/hypomap/atlas.ts and its siblings).
 * `dataset` and `evidence` are the explicit absences a registered dataset would
 * fill, worded for that atlas.
 */
export interface AtlasSource {
  name: string;
  dataset: string;
  evidence: string;
  citation: string;
  doi: string;
  license: string;
  /** The licence's page, or null when the terms are not recorded (null in the JSON, 'Unrecorded' in the sheet). */
  licenseUrl: string | null;
}

/**
 * One gene read from a pinned release of a single-cell atlas export. The atlas
 * is an external reference, not a registered dataset: it has no track,
 * contrast, retained evidence or explorer link, and its snapshot says so rather
 * than leaving them out.
 */
export interface AtlasSubject {
  shape: 'atlas';
  /** The atlas, its citation and its licence. */
  source: AtlasSource;
  /** The tag and manifest SHA-256 pinned in the atlas's release pin (hypomap-release.json and its siblings). */
  release: { tag: string; manifestSha256: string };
  cohort: string;
  gene: { id: string; symbol: string };
  expressionUnit: string;
}

/**
 * A loaded track. Contrasts default to the active one and groups to its two
 * arms; a view that draws every design cell or every contrast slice passes
 * those instead, so the record covers exactly what the file covers.
 */
export function trackSubject(
  popData: PopData,
  options: { contrasts?: readonly ResolvedContrast[]; groups?: readonly Group[] } = {},
): TrackSubject {
  const dataset = popData.dataset;
  const trackId = popData.meta?.code ?? null;
  const groups = options.groups ?? popData.groups;
  return {
    shape: 'track',
    dataset,
    trackId,
    trackLabel: popData.meta?.label ?? null,
    contrasts: options.contrasts ?? (popData.contrast ? [popData.contrast] : []),
    linkContrastId: popData.contrast?.id ?? null,
    expressionUnit: popData.expressionUnit,
    normalization: unitProvenance(popData),
    groups: groups.map((group) => ({ key: group.key, label: group.label, samples: popData.groupSamples[group.key] ?? [] })),
    // The address the file was loaded from: a corrected study's plain address keeps its old results.
    bundleUrl: dataset && trackId ? storedUrl(resolveTrackUrl(dataset, trackId)) : null,
  };
}

/** A registered time course. Its bundle is the time-series sibling, not the DE track. */
export function timeSeriesSubject(dataset: Dataset, bundle: TimeSeriesBundle): TrackSubject {
  const { meta } = bundle;
  return {
    shape: 'track',
    dataset,
    trackId: meta.trackId,
    trackLabel: meta.label,
    contrasts: null,
    linkContrastId: null,
    expressionUnit: meta.expressionUnit,
    normalization: unitProvenance(meta),
    groups: meta.arms.map((arm) => ({
      key: arm.key, label: arm.label,
      samples: meta.samples.filter((sample) => sample.arm === arm.key).map((sample) => sample.id),
    })),
    bundleUrl: storedUrl(resolveTimeSeriesUrl(dataset, meta.trackId)),
  };
}

/**
 * Compare columns. A column without popData still appears, with every
 * identity field unrecorded, because silently dropping it would misstate which
 * columns the file was exported from.
 */
export function columnsSubject(
  columns: ReadonlyArray<{ key: string; label: string }>,
  popDataMap: Record<string, PopData | null | undefined>,
): ColumnsSubject {
  return {
    shape: 'columns',
    columns: columns.map((column) => {
      const popData = popDataMap[column.key];
      return {
        key: column.key,
        label: column.label,
        track: popData ? trackSubject(popData) : {
          shape: 'track', dataset: undefined, trackId: null, trackLabel: null, contrasts: [], linkContrastId: null,
          expressionUnit: 'Unrecorded', normalization: 'Unrecorded: no data was loaded for this column.',
          groups: [], bundleUrl: null,
        },
      };
    }),
  };
}

// A compare export can span many populations or studies. Up to this many
// distinct ids are spelled out in the filename; beyond it the name carries a
// count and the Metadata sheet carries the full list, so a 20-population
// selection cannot push the name past what a filesystem accepts.
const MAX_NAMED_IDS = 3;

function namedIds(ids: Array<string | null | undefined>, unknown: string, plural: string): string {
  const distinct = [...new Set(ids.map((id) => id ?? unknown))];
  if (!distinct.length) return unknown;
  return distinct.length <= MAX_NAMED_IDS ? distinct.join('+') : `${distinct.length}-${plural}`;
}

function contrastIds(track: TrackSubject): string[] {
  return track.contrasts?.length ? track.contrasts.map((contrast) => contrast.id) : ['unresolved-contrast'];
}

/**
 * What a filename says of one track: its dataset, its code and the contrasts.
 * For a file that is named elsewhere (a gene list, `saveGeneList`); every other
 * download takes its whole name from `exportName`.
 */
export function trackNameParts(track: TrackSubject): string[] {
  return [
    track.dataset?.id ?? 'unknown-dataset', track.trackId ?? 'unknown-track',
    ...(track.contrasts === null ? [] : [contrastIds(track).join('+')]),
  ];
}

/**
 * The filename for one export: the subject's identity (dataset, track,
 * contrast), then the view's own parts — its kind label, and qualifiers such
 * as a pathway name. Sanitized by the export-action seam's `exportFilename`.
 *
 * Every resolved contrast is named, even on a single-contrast dataset. One
 * rule for every kind is what keeps the gene filenames unchanged, and an
 * explicit contrast costs a few characters where a missing one costs a
 * misattributed file. A kind with no contrast (a time course) omits the part.
 */
export function exportName(subject: ExportSubject | AtlasSubject, parts: Array<string | undefined>, extension: string): string {
  // The atlas release tag is the identity a track's dataset, track and contrast give.
  if (subject.shape === 'atlas') return exportFilename([subject.release.tag, ...parts], extension);
  if (subject.shape === 'track') return exportFilename([...trackNameParts(subject), ...parts], extension);
  const tracks = subject.columns.map((column) => column.track);
  return exportFilename([
    namedIds(tracks.map((track) => track.dataset?.id), 'unknown-dataset', 'datasets'),
    namedIds(tracks.map((track) => track.trackId), 'unknown-track', 'tracks'),
    namedIds(tracks.flatMap(contrastIds), 'unresolved-contrast', 'contrasts'),
    ...parts,
  ], extension);
}

type LinkTab = 'gene' | 'pathway' | 'circadian';

// Which explorer tab a kind's source link opens.
const LINK_TAB: Record<ExportKind, LinkTab> = {
  genes_summary: 'gene', genes_export: 'gene', contrast_matrix: 'gene', gene_pathway_detail: 'gene', gene_leading_pathways: 'gene',
  de_table: 'gene', volcano_figure: 'gene',
  compare: 'gene', compare_set: 'gene',
  pathways_export: 'pathway', pathway_detail: 'pathway', leadingedge: 'pathway', pathway_compare: 'pathway', compare_leadingedge: 'pathway',
  rhythmicity: 'circadian', timecourse_values: 'circadian', circadian: 'circadian',
};

// What that link restores, and what it leaves to the file.
const LINK_SCOPE: Record<LinkTab | 'columns', string> = {
  gene: 'Opens this dataset, track and active contrast; selected genes are recorded in the export rows.',
  pathway: 'Opens this dataset, track and active contrast in the Pathway Explorer with the pathway filters recorded in settings; a selected pathway is recorded in settings, not in the link.',
  circadian: 'Opens this dataset and track in the Circadian tab where the build offers it; hypoexplorer.com leaves the tab out while it is under development, so there the link opens the Gene Explorer. The rhythm-test settings are recorded in settings, not in the link.',
  columns: "Each column's sourceUrl opens that column's dataset, track and contrast; the comparison itself is recorded in settings and the export rows.",
};

function sourceUrl(track: TrackSubject, tab: LinkTab, settings: ExportSettings): string | null {
  const dataset = track.dataset;
  if (!dataset || !track.trackId) return null;
  if (tab === 'circadian') return `https://hypoexplorer.com/${routeHref({ view: 'explorer', datasetId: dataset.id, trackId: track.trackId, tab })}`;
  return `https://hypoexplorer.com/${routeHref({
    view: 'explorer', datasetId: dataset.id, trackId: track.trackId, tab,
    analysis: {
      version: 1, contrastId: track.linkContrastId, genes: [],
      ...(settings.chartScale ? { chartScale: settings.chartScale } : {}),
      volcano: settings.volcano ?? { metric: 'pval', logFCThresh: 0, sigThresh: METRIC_DEFAULT_SIG_THRESH.pval },
      pathway: settings.pathwayFilters
        ?? { search: '', dbFilter: { ...DB_DEFAULT_FILTER }, fdrThresh: PATHWAY_FDR_DEFAULT, sortKey: PATHWAY_SORT_DEFAULT },
    },
  })}`;
}

// Retained replicate-unit statements, keyed by registry id. The macaque atlas
// is the one dataset whose library unit is a pseudobulk this project built:
// its tracks are animal-level pseudobulks of nuclei (the Lei et al. 2024
// re-analysis), so a reader counting nuclei or rows as animals would be wrong
// in a specific, recorded way. Every other dataset gets the generic statement,
// which defers to the replication evidence and citation instead of guessing
// from assay or species: several mouse single-cell studies are litter or pool
// pseudobulks, and a modality rule would mislabel them. This belongs on the
// registry `Dataset` as a `replicateUnit` field; it lives here, named once,
// until a registry change can regenerate the dataset maps alongside it.
const RECORDED_REPLICATE_UNITS: Readonly<Record<string, string>> = {
  macaque_snrna: 'One animal-level pseudobulk per cell population; individual nuclei are not biological replicates.',
};

const GENERIC_REPLICATE_UNIT = 'Exported sample identifiers are the measured library/profile units. Their biological independence and any pooling are recorded in the replication evidence and study citation; do not count pooled animals as separate replicates.';

const REPLICATION_CHECKS = new Set(['independent_replication', 'retained_sample_support']);

function datasetBlock(dataset: Dataset | undefined) {
  return {
    // The non-GEO accession (the macaque atlas's CNGB project) resolves through
    // the registry-side table in upstreamProcessing, not a literal here.
    id: dataset?.id ?? null, name: dataset?.name ?? null, accession: dataset ? sourceAccession(dataset) ?? null : null,
    organism: dataset?.organism ?? null, modality: dataset?.modality ?? null, citation: dataset?.citation ?? null,
    sources: dataset ? datasetExternalLinks(dataset).map(({ label, href }) => ({ label, url: href })) : [],
  };
}

/** The replication/model notes are retained evidence, not guesses from species or assay. */
function evidenceBlock(track: TrackSubject) {
  const dataset = track.dataset;
  return dataset && track.contrasts ? track.contrasts.map((contrast) => {
    // Loaded on the first export (utils/lazyExport.ts); throws if an export
    // skipped withExportEvidence, rather than recording no evidence.
    const assessment = exportEvidence(dataset.id, contrast.id);
    return {
      contrastId: contrast.id,
      policyVersion: assessment?.policyVersion ?? null,
      replication: assessment?.checks.filter((check) => REPLICATION_CHECKS.has(check.id))
        .map(({ id, status, note }) => ({ id, status, note })) ?? [],
      processing: assessment?.checks.filter((check) => !REPLICATION_CHECKS.has(check.id))
        .map(({ id, status, note }) => ({ id, status, note })) ?? [],
    };
  }) : [];
}

function contrastsBlock(track: TrackSubject) {
  if (track.contrasts === null) return 'Not applicable: this export has no baseline/case contrast.';
  return track.contrasts.map((contrast) => ({
    id: contrast.id, label: contrast.label,
    baseline: { key: contrast.baseline.key, label: contrast.baseline.label },
    case: { key: contrast.caseGroup.key, label: contrast.caseGroup.label },
    direction: `${contrast.caseGroup.label} minus ${contrast.baseline.label}; positive logFC means higher in ${contrast.caseGroup.label}`,
    description: contrast.description ?? null, exploratory: contrast.exploratory ?? false,
  }));
}

function expressionBlock(track: TrackSubject) {
  return { unit: track.expressionUnit, normalization: track.normalization,
    exportScale: 'Stored values; chart display transforms are not applied to exported values or means.' };
}

function replicateUnit(track: TrackSubject): string {
  return (track.dataset && RECORDED_REPLICATE_UNITS[track.dataset.id]) || GENERIC_REPLICATE_UNIT;
}

const EVIDENCE_NOTE = 'Missing evidence is unrecorded, not a passing assessment. Study-specific processing and replication notes retain their recorded status.';
const CSV_METADATA_PLACEMENT = 'ExportMetadataJSON is file-level provenance stored once in the first data row. Blank cells in later rows refer to that same metadata; identifiers and units remain on every row.';
const METHODS_URL = 'https://hypoexplorer.com/methods';
const REUSE = {
  applicationCodeLicense: 'MIT',
  originalDerivedContributionsLicense: 'CC BY 4.0',
  attribution: 'Wenyuan He / HypoExplorer; cite source publications and accessions separately.',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  termsUrl: 'https://hypoexplorer.com/REUSE.md',
  thirdPartyTerms: 'Source data, gene-set membership, annotations and other third-party content retain their original terms. This grant covers only rights held by the HypoExplorer author.',
};

/**
 * One snapshot for both formats. A track subject keeps the historical gene
 * layout (dataset, track, contrasts, … at the top level); a columns subject
 * carries the same per-track block once per column. Selected genes live in the
 * exported rows, avoiding quadratic metadata growth when a large selection is
 * exported to CSV.
 */
export function exportProvenance(kind: ExportKind, subject: ExportSubject, settings: ExportSettings = {}) {
  const head = {
    schemaVersion: 1 as const,
    exportKind: kind,
    exportedAt: new Date().toISOString(),
    release: RELEASE_IDENTITY,
  };
  const tab = LINK_TAB[kind];
  if (subject.shape === 'columns') {
    return {
      ...head,
      columns: subject.columns.map(({ key, label, track }) => ({
        key, label,
        dataset: datasetBlock(track.dataset),
        track: { id: track.trackId, label: track.trackLabel },
        contrasts: contrastsBlock(track),
        expression: expressionBlock(track),
        biologicalReplicateUnit: replicateUnit(track),
        evidence: evidenceBlock(track),
        groups: track.groups,
        sourceUrl: sourceUrl(track, tab, settings),
        trackBundleUrl: track.bundleUrl,
      })),
      evidenceNote: EVIDENCE_NOTE,
      settings,
      sourceUrlScope: LINK_SCOPE.columns,
      csvMetadataPlacement: CSV_METADATA_PLACEMENT,
      methodsUrl: METHODS_URL,
      reuse: REUSE,
    };
  }
  // Key order is the Metadata sheet's row order and the CSV JSON's byte order;
  // it is the gene snapshot's order, which this generalizes.
  return {
    ...head,
    dataset: datasetBlock(subject.dataset),
    track: { id: subject.trackId, label: subject.trackLabel },
    contrasts: contrastsBlock(subject),
    expression: expressionBlock(subject),
    biologicalReplicateUnit: replicateUnit(subject),
    evidence: evidenceBlock(subject),
    evidenceNote: EVIDENCE_NOTE,
    groups: subject.groups,
    settings,
    sourceUrl: sourceUrl(subject, tab, settings),
    sourceUrlScope: LINK_SCOPE[tab],
    csvMetadataPlacement: CSV_METADATA_PLACEMENT,
    trackBundleUrl: subject.bundleUrl,
    methodsUrl: METHODS_URL,
    reuse: REUSE,
  };
}

export type ExportProvenance = ReturnType<typeof exportProvenance>;

const ATLAS_CONTRASTS = 'Not applicable: atlas exports describe cells within each scope, not a baseline/case contrast.';

/**
 * The snapshot for one single-cell atlas file. It names the atlas (with its
 * citation and licence), the pinned release (tag and manifest SHA-256), the
 * cohort and the gene, and spells every field a registered dataset would fill
 * as an explicit absence.
 */
export function atlasExportProvenance(kind: AtlasExportKind, subject: AtlasSubject, settings: ExportSettings = {}) {
  const { source } = subject;
  return {
    schemaVersion: 1 as const,
    exportKind: kind,
    exportedAt: new Date().toISOString(),
    release: RELEASE_IDENTITY,
    atlas: {
      name: source.name, releaseTag: subject.release.tag, manifestSha256: subject.release.manifestSha256, cohort: subject.cohort,
      citation: source.citation, doi: source.doi, license: source.license, licenseUrl: source.licenseUrl,
    },
    gene: subject.gene,
    dataset: source.dataset,
    contrasts: ATLAS_CONTRASTS,
    expression: { unit: subject.expressionUnit, exportScale: 'Values as the card shows them, computed from the stored export counts.' },
    evidence: source.evidence,
    settings,
    sourceUrl: null,
    sourceUrlScope: `Not applicable: the ${source.name} cards have no link of their own; the gene and the settings are recorded here.`,
    csvMetadataPlacement: CSV_METADATA_PLACEMENT,
    methodsUrl: METHODS_URL,
    reuse: REUSE,
  };
}

export type AtlasProvenance = ReturnType<typeof atlasExportProvenance>;

export { metadataSheet, provenanceRows } from './exportProvenanceFormat';
