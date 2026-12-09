// Client for the precomputed cross-dataset QUERY INDEX (see
// scripts/build_query_index.mts, which emits public/query/**).
//
// The index inverts the corpus from (track -> all genes) to (gene -> all tracks),
// sharded so a lookup fetches only its slice. A cross-dataset query becomes two
// small requests — the manifest plus one shard — instead of downloading every
// track bundle of every dataset (100 files, 284.5 MB) to read one row from each.
//
// ONE HANDLE PER QUERY
// --------------------
// Callers open the index (`openQueryIndex`) and ask the handle; they never
// learn the origin the files live on, the build id every shard is stamped
// with, how a track's manifest position is found, or which freshness rule
// says the index can answer. Before, each caller loaded the manifest, checked
// freshness with its own spelling of the needs, built its own position map
// and threaded `manifest.buildId` into every loader, and the origin came from
// whichever dataset happened to be first in the list it was given (an empty
// list meant same-origin, which is wrong on an off-origin deploy).
//
// GRACEFUL DEGRADATION IS THE POINT
// ---------------------------------
// Every entry point resolves to `null` rather than rejecting when the index is
// absent, stale, or unparseable, and crossDataset.ts treats null as "fall back to
// the full-download path". That is what makes this safe to ship BEFORE the index
// files are uploaded alongside the bundles: a deployment whose /query/ tree is
// missing keeps working exactly as it did, just slowly. A failed manifest load
// is deliberately NOT cached: it costs one small request per query, and in
// exchange a transient network blip cannot pin the session to the slow path.
//
// Same JSONP convention as the data bundles: a classic script that assigns a
// window global, rather than JSON — bundles may be served cross-origin from R2
// with no CORS policy, and a classic script needs none. Everything about how
// those bytes are fetched lives behind loadOptionalBundle.

import { loadOptionalBundle } from './bundleSource';
import { BUNDLE_BASE } from './bundleBase';
import { manifestFreshness, REBUILD_HINT, type FreshnessReport } from './indexFreshness';
import { peekDatasetMeta } from './loadDatasetMeta';
import { reviewedTrackLabel } from './reviewedTrackLabels';
import { assertPlainCatalogValue } from './queryCatalogIdentity';
import type { Dataset } from '../types';
import { DEFAULT_FDR_CUTOFF } from '../statistics/policy';
import {
  type CardDetail, type ContrastGeneIndexRow, type ContrastGenesFamily, type ExprIndexRow, type GeneIndexRow, type PathwayIndexRow, type QueryManifest,
  type QueryTrackEntry, type ShardEnvelope, type TrackPathwayRow, type TrackPathwaysPayload,
  GENE_NAMES_FILE, GENE_NAMES_GLOBAL, GENE_SHARDS, MANIFEST_FILE, MANIFEST_GLOBAL,
  PATHWAY_NAMES_FILE, PATHWAY_NAMES_GLOBAL, PATHWAY_SHARDS,
  CONTRAST_GENE_SHARDS, cardFile, cardGlobalName, contrastGeneShard, contrastGeneShardFile, contrastGeneShardGlobal, exprShard, exprShardFile, exprShardGlobal, geneShard, geneShardFile, geneShardGlobal,
  indexKey, pathwayShard, pathwayShardFile, pathwayShardGlobal, trackPathwaysFile, trackPathwaysGlobal,
} from './queryWire';

// This module is the READ adapter of ./queryWire, which owns the whole wire
// format — shard counts and the key hash, every file path and JSONP global, the
// manifest and summary shapes, and the row layouts. The generator
// (scripts/build_query_index.mts) is the write adapter of the same module, so
// neither side carries a copy that could drift. The wire types are re-exported
// here because callers reach the index through this client.
export type {
  CardDetail, ContrastGeneIndexRow, ContrastGenesFamily, DatasetSummary, DiscoverySummary, ExprIndexRow, GeneIndexRow, PathwayIndexRow, QueryManifest,
  QueryTrackEntry, TrackPathwayRow,
} from './queryWire';

// Every index file is an OPTIONAL bundle: it may not have been uploaded yet, or
// the deploy may predate the index. Absent -> null, cached, so a whole session
// costs one failed request rather than one per query.
//
// The seam keys its cache by URL rather than by global key, which matters
// specifically here: the shard globals (HX_QUERY_GENES_042) are reused across
// build ids while the URL carries the build id, so a global-key cache could pin
// an old build's shard for the session.
const loadJsonp = loadOptionalBundle;

// The index lives beside the bundles, on the one configured data origin.
const queryUrl = (file: string): string => `${BUNDLE_BASE}/query/${file}`;

/**
 * Unwrap a shard, rejecting one that came from a different generator run.
 *
 * This check is what makes "key missing from the shard" safe to treat as real
 * absence. A shard's row positions are indices into the MANIFEST's track array,
 * so a shard and manifest from different builds do not merely disagree — they
 * silently map every row to the wrong track. Browser cache, CDN edge and a
 * half-finished upload can all produce that pairing, and none of them looks like
 * an error. Refusing the mismatch turns invisible corruption into a fallback.
 */
function unwrap<T>(shard: ShardEnvelope<T> | null, expectBuildId: string, what: string): T | null {
  if (!shard) return null;
  if (typeof shard.b !== 'string' || typeof shard.d === 'undefined') {
    console.warn(`[queryIndex] ${what} is not a build-stamped shard — ignoring the index.`);
    return null;
  }
  if (shard.b !== expectBuildId) {
    console.warn(
      `[queryIndex] ${what} is from build ${shard.b} but the manifest is build ${expectBuildId} — ` +
      'ignoring the index and using the full-download path. Redeploy public/query/ as one set.',
    );
    return null;
  }
  return shard.d;
}

/**
 * One key's rows from a keyed shard family (genes, pathways, expression): the
 * key's shard is a pure function of the key, so this is one request. null =
 * the shard could not be used; [] = it was read and the key is in no track.
 */
function loadKeyedRows<R>(
  name: string,
  buildId: string,
  family: { shardOf: (key: string) => number; file: (shard: number) => string; global: (shard: number) => string },
): Promise<R[] | null> {
  const KEY = indexKey(name);
  const i = family.shardOf(KEY);
  const file = `${buildId}/${family.file(i)}`;
  return loadJsonp<ShardEnvelope<Record<string, R[]>>>(queryUrl(file), family.global(i))
    .then((shard) => {
      const data = unwrap(shard, buildId, file);
      return data ? data[KEY] ?? [] : null;
    });
}

/** A names union (genes, pathways). Autocomplete only, so its build id is not verified. */
function loadNames(buildId: string, file: string, global: string): Promise<string[] | null> {
  return loadJsonp<ShardEnvelope<string[]>>(queryUrl(`${buildId}/${file}`), global).then((wrapped) => {
    const names = wrapped && typeof wrapped === 'object' && 'd' in wrapped ? wrapped.d : null;
    return Array.isArray(names) && names.length > 0 ? names : null;
  });
}

/** One track of the index: its manifest position and entry. */
export interface IndexTrack { idx: number; entry: QueryTrackEntry }

/** The track-pathways family, present only when built at this client's cutoff. */
export interface TrackPathwaysFamily {
  /** How many tracks carry a file: the corpus a pathway's base rate is counted over. */
  readonly size: number;
  /** Whether the track at a manifest position has a pathway analysis at all. */
  has(trackIdx: number): boolean;
  /**
   * The track's significant pathways, most significant first. `[]` is a
   * measured "none at this cutoff"; null means the file could not be read,
   * carries another build's stamp, or names a different track than the
   * manifest puts at that position. Ask `has` first: a track without a file
   * has no analysis, and this is not the way to find that out.
   */
  rows(trackIdx: number): Promise<TrackPathwayRow[] | null>;
}

/** An open query index: one manifest build and everything read against it. */
export interface QueryIndex {
  /** The manifest, with reviewed track labels applied. */
  readonly manifest: QueryManifest;
  /**
   * Whether this index can answer for these studies: it covers them, with the
   * track counts and the default contrast the registry declares (indexFreshness),
   * checked against any dataset meta already loaded. A stale index must
   * degrade to slow, never to wrong, so a caller that is told no falls back.
   */
  answers(datasets: readonly Dataset[]): FreshnessReport;
  /** A dataset's tracks in the index, in the dataset's own population order. */
  tracksOf(datasetId: string): readonly IndexTrack[];
  /** The manifest position of one track, or undefined when the index lacks it. */
  trackIndex(datasetId: string, trackId: string): number | undefined;
  /** Rows for one gene, keyed by manifest position. null = the shard is unusable; [] = read, and in no track. */
  geneRows(symbol: string): Promise<GeneIndexRow[] | null>;
  /** Rows for one pathway. Same null/empty distinction as geneRows. */
  pathwayRows(pathway: string): Promise<PathwayIndexRow[] | null>;
  /**
   * Per-sample expression rows for one gene. Same null/empty distinction. No
   * view reads this family since the side-by-side compare view was retired;
   * the wire tests keep it pinned while the build still publishes it. A future
   * reader must first check that `manifest.exprShards === EXPR_SHARDS`.
   */
  exprRows(symbol: string): Promise<ExprIndexRow[] | null>;
  /**
   * Every gene symbol (UPPERCASED) across the indexed default tracks, for the
   * gene autocomplete; null when unavailable. Not build-verified: a stale union
   * shows slightly stale suggestions, never wrong data.
   */
  geneNames(): Promise<string[] | null>;
  /** Every pathway gs_name, for the pathway autocomplete; null when unavailable. Not build-verified. */
  pathwayNames(): Promise<string[] | null>;
  /** The track-pathways family, or null when this index has none at this client's cutoff. */
  readonly trackPathways: TrackPathwaysFamily | null;
  /**
   * The contrast-genes family (each study's other contrasts), or null when this
   * index has none or was built with another shard count.
   */
  readonly contrastGenes: ContrastGenesFamily | null;
  /**
   * One gene's rows under the studies' other contrasts. Same null/empty
   * distinction as geneRows; null too when the index has no such family.
   */
  contrastGeneRows(symbol: string): Promise<ContrastGeneIndexRow[] | null>;
}

// The freshness every index answer needs: the index covers the studies, with
// the registry's track counts and default contrast.
const ANSWER_NEEDS = ['coverage', 'trackCounts', 'contrast'] as const;

/**
 * Whether an index carries the TRACK-PATHWAYS family, selected at the cutoff
 * this client calls significant. A family built at another cutoff would list
 * the wrong pathways under this client's "FDR < 0.05", so it counts as absent.
 */
function supportsTrackPathways(manifest: QueryManifest): boolean {
  const family = manifest.trackPathways;
  return !!family && family.fdr === DEFAULT_FDR_CUTOFF && Array.isArray(family.tracks);
}

function trackPathwaysFamily(manifest: QueryManifest): TrackPathwaysFamily | null {
  if (!supportsTrackPathways(manifest)) return null;
  const withFile = new Set(manifest.trackPathways!.tracks);
  return {
    size: manifest.trackPathways!.tracks.length,
    has: (trackIdx) => withFile.has(trackIdx),
    rows: (trackIdx) => {
      const entry = manifest.tracks[trackIdx];
      if (!entry) return Promise.resolve(null);
      const name = `${manifest.buildId}/${trackPathwaysFile(trackIdx)}`;
      return loadJsonp<ShardEnvelope<TrackPathwaysPayload>>(queryUrl(name), trackPathwaysGlobal(trackIdx)).then((shard) => {
        const data = unwrap(shard, manifest.buildId, name);
        if (!data || data.ds !== entry.ds || data.trackId !== entry.trackId || !Array.isArray(data.rows)) return null;
        return data.rows;
      });
    },
  };
}

function openManifest(manifest: QueryManifest): QueryIndex {
  const buildId = manifest.buildId;
  // Built on first use: a handle is opened per query, and a gene or pathway
  // query reads only the per-dataset lists, never the positions or the family.
  let byDataset: Map<string, IndexTrack[]> | undefined;
  let position: Map<string, number> | undefined;
  let family: TrackPathwaysFamily | null | undefined;
  // A family built with another shard count would send every lookup to the
  // wrong file, and a missing row reads as "not measured": refuse it whole.
  const declared = manifest.contrastGenes;
  const contrastGenes = declared && declared.shards === CONTRAST_GENE_SHARDS && Array.isArray(declared.contrasts)
    ? declared : null;
  const datasetTracks = (): Map<string, IndexTrack[]> => {
    if (!byDataset) {
      byDataset = new Map();
      manifest.tracks.forEach((entry, idx) => {
        const list = byDataset!.get(entry.ds);
        if (list) list.push({ idx, entry }); else byDataset!.set(entry.ds, [{ idx, entry }]);
      });
    }
    return byDataset;
  };
  const positions = (): Map<string, number> => {
    position ??= new Map(manifest.tracks.map((entry, idx) => [`${entry.ds}\u0000${entry.trackId}`, idx]));
    return position;
  };
  return {
    manifest,
    answers: (datasets) => manifestFreshness(manifest, datasets, ANSWER_NEEDS, { metaFor: peekDatasetMeta }),
    tracksOf: (datasetId) => datasetTracks().get(datasetId) ?? [],
    trackIndex: (datasetId, trackId) => positions().get(`${datasetId}\u0000${trackId}`),
    geneRows: (symbol) => loadKeyedRows(symbol, buildId, { shardOf: geneShard, file: geneShardFile, global: geneShardGlobal }),
    pathwayRows: (pathway) => loadKeyedRows(pathway, buildId, { shardOf: pathwayShard, file: pathwayShardFile, global: pathwayShardGlobal }),
    exprRows: (symbol) => loadKeyedRows(symbol, buildId, { shardOf: exprShard, file: exprShardFile, global: exprShardGlobal }),
    geneNames: () => loadNames(buildId, GENE_NAMES_FILE, GENE_NAMES_GLOBAL),
    pathwayNames: () => loadNames(buildId, PATHWAY_NAMES_FILE, PATHWAY_NAMES_GLOBAL),
    get trackPathways() {
      if (family === undefined) family = trackPathwaysFamily(manifest);
      return family;
    },
    contrastGenes,
    contrastGeneRows: (symbol) => contrastGenes
      ? loadKeyedRows(symbol, buildId, { shardOf: contrastGeneShard, file: contrastGeneShardFile, global: contrastGeneShardGlobal })
      : Promise.resolve(null),
  };
}

/**
 * The query index, or null when it is unavailable or unusable (the caller
 * falls back). Each call opens a fresh handle over the loaded manifest (the
 * bundle seam caches the file), with a shallow copy of its tracks and
 * summaries carrying the reviewed labels, as the manifest loader did before;
 * nested arrays such as a summary's sampleOrder stay shared, so callers treat
 * the manifest as read-only.
 */
export function openQueryIndex(): Promise<QueryIndex | null> {
  return loadJsonp<QueryManifest>(queryUrl(MANIFEST_FILE), MANIFEST_GLOBAL).then((m) => {
    if (!m) return null;
    try { assertPlainCatalogValue(m); } catch { return null; }
    if (!Array.isArray(m.tracks) || m.tracks.length === 0) return null;
    // A manifest built with different shard counts would send every lookup to
    // the wrong URL. Refuse it and fall back rather than serve silent misses —
    // a missing shard is indistinguishable from "gene not present in any track",
    // so this would otherwise surface as an empty report, not an error.
    if (m.geneShards !== GENE_SHARDS || m.pathwayShards !== PATHWAY_SHARDS) {
      console.warn(
        `[queryIndex] shard-count mismatch (manifest ${m.geneShards}/${m.pathwayShards}, ` +
        `client ${GENE_SHARDS}/${PATHWAY_SHARDS}) — ignoring the index and using the full-download path. ` +
        REBUILD_HINT,
      );
      return null;
    }
    return openManifest({
      ...m,
      tracks: m.tracks.map((track) => ({ ...track, label: reviewedTrackLabel(track.ds, track.trackId, track.label) })),
      datasets: m.datasets?.map((summary) => ({ ...summary, trackLabel: reviewedTrackLabel(summary.ds, summary.defaultTrack, summary.trackLabel) })),
    });
  });
}

/**
 * The volcano cloud behind a library card's hover popover, from the query
 * catalog this app build was made against (`__QUERY_CATALOG_BUILD_ID__`, the
 * build whose counts the cards show). Null when there is none: a build made
 * without a catalog, an index predating the feature, or a dataset whose
 * declared default track failed to index. The popover then shows its counts
 * without a plot, the honest degradation: the counts are still true.
 *
 * Its own file, on purpose. The manifest is fetched on every visit and 161
 * clouds would add ~1.5 MB to it, and the track bundle holding the real DE
 * table is 2.6 MB at the median, which is not a thing to download because a
 * pointer crossed a bar. This is ~10 KB, fetched when a popover actually
 * opens, and cached by the bundle seam for the session.
 */
export function loadCardDetail(dataset: Dataset): Promise<CardDetail | null> {
  const buildId = typeof __QUERY_CATALOG_BUILD_ID__ === 'string' ? __QUERY_CATALOG_BUILD_ID__ : '';
  if (!buildId) return Promise.resolve(null);
  const name = `${buildId}/${cardFile(dataset.id)}`;
  return loadJsonp<ShardEnvelope<CardDetail>>(queryUrl(name), cardGlobalName(dataset.id)).then((shard) => {
    const data = unwrap(shard, buildId, name);
    return data && Array.isArray(data.pts) ? data : null;
  });
}

// No reset hook of its own: the index files live in the one bundle cache, so
// _resetBundleCache clears them too.
