// Build the cross-dataset QUERY INDEX: an inverted index that answers "where is
// this gene / pathway differentially expressed across every dataset?" from two
// small static files instead of the whole corpus.
//
// THE PROBLEM
// -----------
// queryGeneAcrossDatasets() used to download EVERY track bundle of EVERY dataset
// — 100 files, 284.5 MB — to extract one row per track (logFC, PValue, FDR, se)
// for a single gene. queryPathwayAcrossDatasets() did the same over the pathway
// siblings: 93.2 MB, of which 41.6 MB is `leadingEdge` gene lists the query
// never even reads. That is a full database download to serve a point lookup,
// and it is also what drives the tab's memory to ~1 GB of JS heap.
//
// DOCUMENTED RESIDUAL: legacy `de` blocks carry no contrast id. For a
// multi-contrast dataset the builder can verify that the registered default's
// arm keys exist in groupSamples, but it cannot prove by content that `de` was
// computed for those arms. Those datasets are retained and warned loudly below.
// Closing the gap requires a future corpus rebuild that stamps contrast
// provenance into every bundle.
//
// The cross-dataset Compare view had the same shape of problem and none of the
// same cure: it needs a gene's PER-SAMPLE values, which no gene row carries, so
// it went on downloading all 43 default-track bundles (148.4 MB, 43 requests)
// to read one gene out of each. That is what the expression family below is.
//
// THE SHAPE
// ---------
// Pivot the corpus once, offline, from (track -> all genes) to (gene -> all
// tracks), then shard so a lookup fetches only the slice it needs:
//
//   public/query/tracks.js                    manifest / POINTER: every (dataset,
//                                             track) + label, type, lowPower, and
//                                             the build id. Also replaces 41
//                                             separate meta.js fetches.
//   public/query/<buildId>/genes/g<NNN>.js    gene    -> [[trackIdx, logFC, pval, fdr, se], …]
//   public/query/<buildId>/contrast-genes/c<NNN>.js
//                                             gene    -> [[trackIdx, contrastIdx, logFC, pval, fdr, se], …]
//                                             under each study's OTHER contrasts;
//                                             only when some study declares one
//   public/query/<buildId>/pathways/p<NNN>.js pathway -> [[trackIdx, NES, padj, pval, size, dbIdx], …]
//   public/query/<buildId>/pathway_names.js   autocomplete union
//   public/query/<buildId>/expr/e<NNN>.js     gene    -> [[trackIdx, [perSample], sym?], ...]
//                                             DEFAULT TRACKS ONLY (see pass 1.5)
//   public/query/<buildId>/gene_names.js      autocomplete union (uppercased)
//   public/query/<buildId>/trackpaths/t<NNN>.js  track -> its SIGNIFICANT pathways,
//                                             [[PATHWAY, NES, padj, size, dbIdx,
//                                               sigTracks, testedTracks], …]
//                                             (see pass 1.6)
//
// A query costs 2 requests (manifest + one shard) instead of 100, and the
// cross-dataset Compare view costs 3 (it wants a gene's stats AND its values)
// instead of one full default-track bundle per dataset.
//
// WHY SHARDS LIVE UNDER A BUILD-ID PREFIX
// ---------------------------------------
// Shard contents are only meaningful against the manifest they were built with:
// a row's first field is an INDEX into the manifest's track array, so pairing a
// shard with a different build's manifest maps every row to the wrong track.
// Stable shard paths made that a live hazard in two ways:
//
//   1. Publishing is not atomic. Uploading ~770 objects overwrites shards in
//      place over several minutes, so any client querying mid-upload could pick
//      up a new shard with the old manifest.
//   2. The service worker caches these CacheFirst for a year. With a stable path
//      whose query string only changes on an APP version bump, a data-only
//      redeploy would be invisible to any client that had already cached a
//      shard — it would keep serving last year's numbers.
//
// Scoping shards by build id fixes both by construction: a new build writes to a
// new prefix and never touches the old one, so every shard URL is genuinely
// immutable and safely cacheable forever, and publishing becomes atomic — the
// switchover is the single write of tracks.js, which must therefore be uploaded
// LAST and must NOT be cached long (see the runtimeCaching rules in
// vite.config.ts, where it is StaleWhileRevalidate and the shards are CacheFirst).
// Old prefixes are simply left behind; prune them once no client can still hold
// a stale pointer.
//
// WHY HASH SHARDING, NOT SYMBOL PREFIX
// ------------------------------------
// The client must know which shard holds a key WITHOUT first downloading a
// directory, so the shard has to be a pure function of the key. Prefix sharding
// satisfies that but is badly skewed by real gene nomenclature — the 2-char
// prefix buckets measured 57 KB on average but 2.5 MB at the worst bucket (LOC…,
// Gm…), so the unlucky query pays 40x the typical one. FNV-1a mod N is uniform:
// every bucket lands near the mean, which is what bounds worst-case latency.
// GENE_SHARDS/PATHWAY_SHARDS are part of the wire format — changing either
// invalidates every URL. They live in src/data/queryWire.ts, which the client
// imports too, so both sides move together by construction.
//
// STATISTICAL CONTRACT — DO NOT "OPTIMISE" THIS AWAY
// --------------------------------------------------
// One row PER TRACK, never pre-pooled per dataset. The explorer shows each
// track's OWN effect, p, FDR and 95% CI — the macaque atlas's 60 cell
// populations are 60 rows — and nothing anywhere averages them into one, because
// 60 populations drawn from the same 6 animals are not 60 independent studies
// and pooling them as if they were would shrink the SE by ~sqrt(k) and
// manufacture significance. Emitting one pre-pooled row per dataset here would
// do exactly that, upstream and invisibly.
//
// `se` must therefore survive per row: it is what each row's 95% CI whisker is
// drawn from, and a row without one plots a bare dot rather than a wrong
// interval.
//
// OUTPUT FORMAT
// -------------
// Same JSONP convention as every other bundle (`var HX_… = {…};` in a classic
// script, read back off the window global). Deliberately NOT fetch()+JSON: the
// bundles are served cross-origin from R2 with no CORS policy, and a classic
// <script> is a no-cors request that needs none. It also keeps the new loader
// testable by the existing script-injection stubs in the vitest suite.
//
// Run:  npx tsx scripts/build_query_index.mts [--out public/query] [--check]
//       --check rebuilds the index in memory and compares it with the emitted
//       one byte for byte (scripts/lib/indexProducts.mts): every product, the
//       manifest, and no other file under the build prefix. It exits non-zero
//       on any difference and writes nothing.
//
// The pivot is buildQueryIndex(corpus): corpus in, every product's bytes out,
// so writing and checking cannot list different files, and a test can build
// a synthetic corpus (src/__tests__/queryIndexBuild.test.ts).

import { createHash } from 'node:crypto';
import path from 'node:path';
import { isEntryPoint } from './lib/entryPoint.mjs';
// The registry is the authority on which track is a dataset's default and which
// groups its default contrast compares. The bundles cannot say: meta.js keys its
// replicate counts as `nNormal`/`nObese` on EVERY dataset, which on a mouse study
// really mean baseline and case (Chow and HFD). Joining here is what lets the
// emitted summary speak in each dataset's own arm names instead of macaque's.
// The corpus carries each dataset's registry entry (src/data/datasets.ts by
// default), so a test corpus brings its own.
import { deTableFor, groupSamplesOf, isPathwayBlock, strictSiblingBlockFor } from '../src/data/rawTrack';
import { defaultArmCounts, getActiveContrast } from '../src/data/contrasts';
import type { DatasetMeta } from '../src/types';
import {
  type BuiltDatasetSummary, type BuiltQueryManifest, type CardDetail, type ContrastGeneIndexRow, type DiscoverySummary,
  type ExprIndexRow, type GeneIndexRow, type PathwayDbCount, type PathwayIndexRow, type QueryTrackEntry,
  type TrackPathwayRow, type TrackPathwaysPayload,
  CONTRAST_GENE_SHARDS, EXPR_SHARDS, GENE_NAMES_FILE, GENE_NAMES_GLOBAL, GENE_SHARDS, MANIFEST_FILE, MANIFEST_GLOBAL,
  PATHWAY_NAMES_FILE, PATHWAY_NAMES_GLOBAL, PATHWAY_SHARDS,
  cardFile, cardGlobalName, contrastGeneShard, contrastGeneShardFile, contrastGeneShardGlobal, decodePathwayRow, decodeTrackPathwayRow, encodeContrastGeneRow, encodeExprRow, encodeGeneRow,
  encodePathwayRow, encodeTrackPathwayRow, exprShard, exprShardFile, exprShardGlobal, geneShard, geneShardFile,
  geneShardGlobal, indexKey, pathwayShard, pathwayShardFile, pathwayShardGlobal, queryProductText, shardEnvelope,
  trackEntry, trackPathwaysFile, trackPathwaysGlobal,
} from '../src/data/queryWire';
import { isLowPower } from '../src/utils/qcFlags';
import { DEFAULT_FDR_CUTOFF } from '../src/statistics/policy';
import {
  type IndexGeneration, type IndexProblem, checkIndexGeneration, describeIndexProblem, writeIndexGeneration,
} from './lib/indexProducts.mjs';
import { type QueryCorpus, openQueryCorpus } from './lib/queryIndexCorpus.mjs';

// This script is the WRITE adapter of src/data/queryWire.ts, which owns the
// whole wire format: shard counts and the key hash, every file path and JSONP
// global, the manifest/summary shapes and the row layouts. The client
// (src/data/queryIndex.ts) is the read adapter of the same module, so the two
// sides cannot drift apart by editing one copy. What stays here is the build
// POLICY: what is indexed, how values are rounded, and the --check closure.

// Significant digits kept for EFFECT SIZES ONLY (logFC, NES, se). Full float64
// tails are high-entropy noise well below the precision of the underlying
// estimates: they inflate the payload and, being effectively random, are the
// part gzip/brotli compresses least. 4 sig figs is far finer than anything the
// UI renders and far below these statistics' own noise floor.
const SIG_EFFECT = 4;

// P-VALUES, FDR AND padj GET THRESHOLD-CHECKED ROUNDING — see prob() below.
// They are NOT rounded the way effect sizes are, because the app decides
// significance with `fdr < 0.05` and rounding can move a value ACROSS that
// cliff. Rounding FDR to 3 significant digits silently flipped 19 real rows in
// this corpus from significant to not — e.g. macaque track i40
// ARRB1/ADAM10/APOD at FDR 0.0499876945504852, which rounds to exactly 0.05 and
// then fails `< 0.05`. That is a wrong scientific claim, not a display artefact.
//
// prob() rounds generously (6 significant digits) but verifies each value
// against the exact one on the threshold and keeps full precision for any row
// that would flip. So the size stays close to plain rounding while significance
// is byte-identical to the source bundles by construction rather than by luck.
//
// If you change SIG_FDR here, change it in src/data/crossDataset.ts too — or
// better, do not round probabilities at all (costs ~29 MB on this corpus).

// The significance threshold the app applies to FDR/padj. Imported from
// src/statistics/policy, the same module the app itself reads, because rounding
// here must never move a value across the line the UI will draw.
const SIG_FDR = DEFAULT_FDR_CUTOFF;
// Digits tried for probabilities. 6 is far more than the UI shows; the guard
// below is what makes it SAFE rather than merely generous.
const SIG_PROB = 6;

/**
 * Round a probability, but only when doing so provably cannot change the
 * significance call — otherwise keep it exactly.
 *
 * Rounding a value that is compared against a threshold can flip the comparison:
 * 3-significant-digit rounding turned 19 real FDRs of 0.0499876945504852 into
 * exactly 0.05, which then failed `< 0.05` and rendered as "not significant".
 * That is a wrong scientific claim, not a rounding artefact.
 *
 * Rather than pick a precision and hope, compare the rounded value against the
 * exact one on the ONE threshold that matters and fall back to full precision
 * for the handful of rows that sit on the cliff. The result is byte-identical
 * significance to the source bundles, at roughly the size of plain rounding.
 * Each value kept exactly is counted in `rounding`, for the build report.
 */
function prob(x: unknown, rounding: { exactKept: number }): number | null {
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  const rounded = Number(x.toPrecision(SIG_PROB));
  if ((x < SIG_FDR) !== (rounded < SIG_FDR)) { rounding.exactKept++; return x; }
  return rounded;
}

/** Round to `d` significant digits; non-finite / missing -> null. */
function sig(x: unknown, d: number): number | null {
  return typeof x === 'number' && Number.isFinite(x) ? Number(x.toPrecision(d)) : null;
}

// The wire shapes — manifest entry, browse summary, discoveries, card detail and
// every row layout — are declared once in src/data/queryWire.ts. The only
// source shapes kept here are what this script READS from the bundles.
interface PathRec { pathway: string; pval: number; padj: number; NES: number; size: number }
/** meta.js as parsed off disk: every field may be missing on a malformed bundle. */
type BundleMeta = Partial<DatasetMeta>;

// Every emitted file carries the same build id, and the client refuses a shard
// whose id does not match the manifest's.
//
// Without it, the manifest and the shards are independent files that a browser
// (or a CDN, or a half-finished upload) can mix across builds — and a mixed pair
// is not a visible error, it is WRONG DATA: trackIdx values are positions in the
// manifest's track array, so a shard from a build with a different track order
// maps every row to the wrong track. Silently. The id turns that into a
// detectable mismatch that falls back to reading the bundles.
//
// Derived from the corpus itself (track identities + row counts + a digest of
// every emitted VALUE), so an unchanged corpus rebuilds to the same id and does
// not needlessly bust caches — while a data-only reprocess (same tracks, new
// logFC/p) produces a NEW id and therefore new immutable shard URLs. Without
// the value digest, such a reprocess reproduced the old id, and the year-long
// CacheFirst shard cache kept serving the old numbers to every returning client.
function buildIdFrom(parts: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      h1 ^= p.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ p.charCodeAt(i), 0x85ebca6b) >>> 0;
    }
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

// ── Discoveries: what each track FOUND, counted while pass 1 is already
// walking every DE row and every pathway record. No extra I/O, no second pass.
interface TrackDiscovery {
  genes: number; genesUp: number; genesDown: number; genesTested: number;
  paths: number; pathsUp: number; pathsDown: number; pathsTested: number;
  pathsByDb: Record<string, PathwayDbCount>;
  sawPathways: boolean;
}

const Y_CUT = -Math.log10(SIG_FDR);

/** Keep every discovery (to a cap) and thin the null cloud around it. */
function thinCloud(pts: Array<[number, number]>): Array<[number, number]> {
  const sig: Array<[number, number]> = [];
  const nul: Array<[number, number]> = [];
  for (const p of pts) (p[1] > Y_CUT ? sig : nul).push(p);
  const take = (a: Array<[number, number]>, n: number) => {
    if (a.length <= n) return a;
    const step = a.length / n;
    const o: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) o.push(a[Math.floor(i * step)]);
    return o;
  };
  return [...take(sig, 520), ...take(nul, 420)];
}

function bucketize<V>(index: Map<string, V>, shardOf: (k: string) => number, n: number): Array<Record<string, V>> {
  const shards: Array<Record<string, V>> = Array.from({ length: n }, () => ({}));
  for (const [k, v] of index) shards[shardOf(k)][k] = v;
  return shards;
}

// ── The build ─────────────────────────────────────────────────────────────────

/** What one build produced from a corpus: its products, its manifest, and what it could not index. */
export interface QueryIndexBuild {
  /** Content-derived, so an unchanged corpus rebuilds to the same id and the same bytes. */
  buildId: string;
  /**
   * Every file under the build prefix, keyed `<buildId>/<wire file>` from the
   * query root, in write order. Each value produces the file's text when called.
   */
  products: ReadonlyMap<string, () => string>;
  /** The manifest (MANIFEST_FILE at the query root). Written last, it is what publishes the build. */
  pointer: string;
  /** Declared tracks that could not be indexed. Any one makes the index partial. */
  skippedTracks: readonly string[];
  /** Datasets whose default track declares no samples, so no expression row can be placed. */
  emptyScaffolds: readonly string[];
  /** Bytes read, for the build report. */
  stats: { sourceBytes: number; expressionSourceBytes: number; defaultTracks: number };
}

/** Where a build reports progress and corpus warnings. */
export interface QueryIndexLog {
  log(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

/**
 * Pivot the corpus into the query index, in memory. Writes nothing: the
 * caller writes the products with writeIndexGeneration, or compares them with
 * the disk with checkQueryIndex.
 */
export function buildQueryIndex(corpus: QueryCorpus, out: QueryIndexLog = console): QueryIndexBuild {
  // How many probabilities prob() had to keep at full precision.
  const rounding = { exactKept: 0 };
  // The registry entries of the datasets with bundles, by id.
  const registry = new Map(corpus.datasets.map(({ dataset }) => [dataset.id, dataset]));

  // ── Pass 1: walk public/datasets and pivot ──────────────────────────────────

  const tracks: QueryTrackEntry[] = [];
  // gene -> rows, pathway -> rows. Row 0 is the track index into `tracks`.
  const geneIndex = new Map<string, GeneIndexRow[]>();
  // The contrast-genes family: GENE -> rows under each study's OTHER contrasts,
  // and the (dataset, contrast) pairs a row's contrastIdx points into, in the
  // order they were first met (corpus order, then the registry's contrast order).
  const contrastGeneIndex = new Map<string, ContrastGeneIndexRow[]>();
  const extraContrasts: Array<{ ds: string; id: string }> = [];
  const extraContrastIdx = new Map<string, number>();
  const pathIndex = new Map<string, PathwayIndexRow[]>();
  // Pathway DB names are interned: 'GO_BP' etc. repeat on every one of ~500k rows,
  // so storing an index into this array instead of the string is most of the
  // difference between a 20 MB and a 13 MB pathway index.
  const dbNames: string[] = [];
  // Tracks whose default contrast resolved to a pathway result, significant or
  // not. Each gets a track-pathways file (pass 1.6), so a missing file can only
  // mean "this track has no pathway analysis", never "found nothing".
  const pathwayTracks = new Set<number>();

  const discoveryByTrack = new Map<string, TrackDiscovery>();
  const discoveryKey = (ds: string, trackId: string) => `${ds}/${trackId}`;
  function discoveryFor(ds: string, trackId: string): TrackDiscovery {
    const k = discoveryKey(ds, trackId);
    let d = discoveryByTrack.get(k);
    if (!d) {
      d = {
        genes: 0, genesUp: 0, genesDown: 0, genesTested: 0,
        paths: 0, pathsUp: 0, pathsDown: 0, pathsTested: 0,
        pathsByDb: {}, sawPathways: false,
      };
      discoveryByTrack.set(k, d);
    }
    return d;
  }

  // The hover popover's volcano cloud, one per dataset, for the DEFAULT track
  // only. It is NOT in the manifest and must never be: a track bundle is 2.6 MB
  // at the median and the manifest is fetched on every visit, so the cloud ships
  // as its own ~10 KB file, loaded when a reader actually opens a popover.
  const cloudByDs = new Map<string, CardDetail>();

  // gene -> the per-sample expression rows of the DATASETS' DEFAULT TRACKS only.
  // Filled by pass 1.5, once the summaries have resolved which track that is.
  const exprIndex = new Map<string, ExprIndexRow[]>();
  const dbIndex = (name: string): number => {
    const i = dbNames.indexOf(name);
    if (i >= 0) return i;
    dbNames.push(name);
    return dbNames.length - 1;
  };

  // Running FNV-1a digest over every emitted row (key + the values as written),
  // folded into the build id. Accumulated during pass 1 in emit order, which is
  // deterministic (dataset dirs sorted, then each meta's own population order),
  // so identical data digests identically across rebuilds.
  let contentHash = 0x811c9dc5;
  // FNV-1a folded over 32 bits carries only 32 bits of value identity, which is
  // thin for a digest whose whole job is to make two different corpora produce
  // two different immutable URLs. Every string that feeds the counter also feeds
  // a SHA-256 stream, and BOTH land in the build id — the counter so an unchanged
  // corpus keeps reproducing its historical id contribution, the stream so
  // distinguishing two corpora does not rest on 32 bits.
  const contentSha = createHash('sha256');
  // Length-delimiting separator: without it, two different splits of the same
  // characters would digest identically.
  const SEP = '\u0000';
  function digestText(s: string): void {
    contentSha.update(s);
    contentSha.update(SEP);
    let h = contentHash;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    contentHash = h >>> 0;
  }
  function digestRow(key: string, row: ReadonlyArray<number | null>): void {
    digestText(`${key}|${row.join(',')}`);
  }

  let srcBytes = 0;
  let skippedNoSe = 0;
  // Declared tracks that could NOT be indexed. Fatal unless --allow-partial —
  // see the guard just before the write step, and why a partial index is worse
  // than no index at all.
  const skippedTracks: string[] = [];
  const legacyDefaultAudits = new Map<string, { tracks: number; missingArmKeys: string[] }>();
  const legacyPathwayDefaults = new Set<string>();
  const legacyPlainPathways = new Set<string>();
  const refusedPathwayDefaults = new Set<string>();
  const malformedPathwayBlocks: string[] = [];
  const refusedPathwayPositions: number[] = [];

  // The corpus is the registry's datasets that have a bundle directory, in
  // directory-name order (scripts/lib/queryIndexCorpus.mts). A directory the
  // registry does not name is not indexed: no locator names its bundles, and the
  // library and reports render from the registry. A missing or malformed bundle
  // is a skipped track; a bundle assigning another study's global throws.
  for (const dir of corpus.unregistered) {
    out.warn(`  ! datasets/${dir}: not in src/data/datasets.ts — not indexed`);
  }

  // Each dataset's meta, kept so the browse summaries can be built after pass 1 —
  // they must count INDEXED tracks, which is only known once every bundle has been
  // read and the unparseable ones dropped.
  const metas = new Map<string, BundleMeta>();

  for (const { dataset: registered0, meta, tracks: datasetTracks } of corpus.read(({ entry, warning }) => {
    out.warn(`  ! ${warning}`);
    skippedTracks.push(entry);
  })) {
    const ds = registered0.id;
    metas.set(ds, meta);

    for (const { trackId, raw, bytes, pathways: pathSibling, pathwaysPresent } of datasetTracks()) {
      srcBytes += bytes;

      const ti = tracks.length;
      tracks.push(trackEntry(ds, trackId, meta));

      const activeContrast0 = getActiveContrast(registered0);
      const contrastId = activeContrast0?.id;
      const de = deTableFor(raw, contrastId);
      const explicitDefaultDe = contrastId ? raw.deByContrast?.[contrastId] : undefined;
      if (registered0.contrasts.length > 1 && explicitDefaultDe === undefined && raw.de) {
        const audit = legacyDefaultAudits.get(ds) ?? { tracks: 0, missingArmKeys: [] };
        audit.tracks++;
        const groupKeys = new Set(Object.keys(groupSamplesOf(raw) ?? {}));
        for (const armKey of [activeContrast0?.baseline.key, activeContrast0?.caseGroup.key]) {
          if (armKey && !groupKeys.has(armKey)) audit.missingArmKeys.push(`${trackId}:${armKey}`);
        }
        legacyDefaultAudits.set(ds, audit);
      }
      if (!de.length && !raw.de) {
        out.warn(`  ! ${ds}/${trackId}: no DE table for the default contrast`);
        skippedTracks.push(`${ds}/${trackId} (no DE table for the default contrast)`);
        // The manifest entry was pushed before the DE table was resolved, so drop
        // it again: a track with no indexed rows must not appear in the manifest,
        // or the client would render it as "gene not detected" for every gene.
        tracks.pop();
        continue;
      }

      const disc = discoveryFor(ds, trackId);
      const isDefaultTrack = registered0.defaultTrack === trackId;
      const cloud: Array<[number, number]> = [];
      for (const r of de) {
        if (!r.gene) continue;
        // Counted from the raw FDR, before prob() rounds it for the wire.
        if (r.FDR != null && Number.isFinite(r.FDR)) {
          disc.genesTested++;
          if (r.FDR < SIG_FDR) {
            disc.genes++;
            if ((r.logFC ?? 0) > 0) disc.genesUp++; else if ((r.logFC ?? 0) < 0) disc.genesDown++;
          }
          if (isDefaultTrack && r.logFC != null && Number.isFinite(r.logFC)) {
            cloud.push([r.logFC, r.FDR <= 0 ? 16 : -Math.log10(r.FDR)]);
          }
        }
        const key = indexKey(r.gene);
        const se = sig(r.se, SIG_EFFECT);
        if (se === null) skippedNoSe++;
        let arr = geneIndex.get(key);
        if (!arr) { arr = []; geneIndex.set(key, arr); }
        const row = encodeGeneRow({
          trackIdx: ti, logFC: sig(r.logFC, SIG_EFFECT), pval: prob(r.PValue, rounding), fdr: prob(r.FDR, rounding), se,
        });
        arr.push(row);
        digestRow(key, row);
      }

      // The study's other contrasts, each from its own explicit table. A table
      // the bundle lacks is not indexed and not guessed: the gene page then
      // reads that study's comparisons from its bundles, which say the same.
      for (const contrast of registered0.contrasts) {
        if (contrast.id === contrastId) continue;
        const table = raw.deByContrast?.[contrast.id];
        if (!Array.isArray(table) || table.length === 0) continue;
        const pairKey = `${ds}/${contrast.id}`;
        let ci = extraContrastIdx.get(pairKey);
        if (ci === undefined) {
          ci = extraContrasts.length;
          extraContrasts.push({ ds, id: contrast.id });
          extraContrastIdx.set(pairKey, ci);
        }
        for (const r of table) {
          if (!r.gene) continue;
          const key = indexKey(r.gene);
          let arr = contrastGeneIndex.get(key);
          if (!arr) { arr = []; contrastGeneIndex.set(key, arr); }
          const row = encodeContrastGeneRow({
            trackIdx: ti, contrastIdx: ci, logFC: sig(r.logFC, SIG_EFFECT), pval: prob(r.PValue, rounding),
            fdr: prob(r.FDR, rounding), se: sig(r.se, SIG_EFFECT),
          });
          arr.push(row);
          digestRow(`c:${key}`, row);
        }
      }

      if (isDefaultTrack && cloud.length) {
        const xs = cloud.map((p) => p[0]).sort((a, b) => a - b);
        const lo = xs[Math.floor(xs.length * 0.002)];
        const hi = xs[Math.floor(xs.length * 0.998)];
        const pts = thinCloud(cloud);
        cloudByDs.set(ds, {
          pts: pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
          xlim: Math.round(Math.max(Math.abs(lo), Math.abs(hi), 0.01) * 100) / 100,
          ymax: Math.round(Math.max(...pts.map((p) => p[1]), Y_CUT * 1.6) * 10) / 10,
          ycut: Math.round(Y_CUT * 1000) / 1000,
          track: trackId,
        });
      }

      // Pathways live in the sibling bundle; absent is legitimate (a dataset with
      // supportsPathways:false), so it is not a warning. Contrast resolution is
      // rawTrack.strictSiblingPathwaysFor — the same strict default-witness rule
      // the slow path (crossDataset.findPathway) applies, so the two can never
      // disagree about which block serves the default. Its 'legacy-default'
      // source is the contract shape (the registered default lives in `default`,
      // deliberately NOT repeated inside `byContrast`, and carries no contrast
      // id) — attribution is unverifiable-by-content: index it, loudly. The
      // sibling was read with the track (pathSibling); a broken one skipped the
      // whole track there rather than reading as "no pathways".
      // Both arguments are the registered default's id on purpose: the index
      // only ever speaks for the registered default. Passing the ACTIVE id via
      // activeContrast0 keeps the provenance honest — if the index ever indexes
      // a non-default contrast, the two arguments diverge and the strict rule
      // refuses the wrapper's default block instead of misattributing it.
      //
      // A pathway file that is present but holds no sibling (a global set to
      // null, a string, a wrapper whose byContrast is not an object) is refused
      // like a malformed block, so the indexed query reads the study as
      // unreadable, as the full-download path does with the same bytes. A track
      // with no pathway file at all has no pathway analysis.
      const selected = strictSiblingBlockFor(pathSibling, activeContrast0?.id, contrastId);
      if (selected === 'malformed' || (pathwaysPresent && pathSibling === null)) {
        malformedPathwayBlocks.push(`${ds}/${trackId}`);
        refusedPathwayPositions.push(ti);
        continue;
      }
      const resolvedSibling = selected;
      if (pathSibling && resolvedSibling.source === 'legacy-default') legacyPathwayDefaults.add(ds);
      if (pathSibling && resolvedSibling.source === 'refused') refusedPathwayDefaults.add(ds);
      // A plain (pre-wrapper) sibling names no contrast at all, so on a
      // MULTI-contrast dataset its attribution is as unverifiable as the legacy
      // `de` table the gene side already audits above. Single-contrast datasets
      // are the normal case for this shape and say nothing.
      if (pathSibling && resolvedSibling.source === 'legacy-plain'
        && registered0.contrasts.length > 1) {
        legacyPlainPathways.add(ds);
      }
      const pathDb = resolvedSibling.db as Record<string, PathRec[]> | null;
      if (!pathDb) continue;
      // The app's own check (rawTrack.isPathwayBlock): a block the app would
      // refuse to show is not indexed either, so the indexed and full-download
      // pathway reports agree about it. Published siblings all pass.
      if (!isPathwayBlock(pathDb)) {
        malformedPathwayBlocks.push(`${ds}/${trackId}`);
        refusedPathwayPositions.push(ti);
        continue;
      }
      pathwayTracks.add(ti);
      for (const [dbName, recs] of Object.entries(pathDb)) {
        if (!Array.isArray(recs)) continue;
        const di = dbIndex(dbName);
        disc.sawPathways = true;
        let byDb = disc.pathsByDb[dbName];
        if (!byDb) {
          byDb = { up: 0, down: 0, tested: 0 };
          disc.pathsByDb[dbName] = byDb;
        }
        for (const rec of recs) {
          if (!rec?.pathway) continue;
          if (rec.padj != null && Number.isFinite(rec.padj)) {
            disc.pathsTested++;
            byDb.tested++;
            if (rec.padj < SIG_FDR) {
              disc.paths++;
              if (rec.NES > 0) { disc.pathsUp++; byDb.up++; } else if (rec.NES < 0) { disc.pathsDown++; byDb.down++; }
            }
          }
          const key = indexKey(rec.pathway);
          let arr = pathIndex.get(key);
          if (!arr) { arr = []; pathIndex.set(key, arr); }
          // leadingEdge is deliberately NOT carried: it is 45% of the pathway
          // payload and is only ever read by the single-track drilldown views,
          // which load the full sibling bundle anyway.
          const row = encodePathwayRow({
            trackIdx: ti, NES: sig(rec.NES, SIG_EFFECT), padj: prob(rec.padj, rounding), pval: prob(rec.pval, rounding),
            size: rec.size ?? 0, dbIdx: di,
          });
          arr.push(row);
          digestRow(key, row);
        }
      }
    }
  }

  for (const [ds, audit] of legacyDefaultAudits) {
    const armCheck = audit.missingArmKeys.length
      ? `arm-key cross-check FAILED (${audit.missingArmKeys.join(', ')})`
      : 'arm-key cross-check passed';
    out.warn(
      `  !!! ${ds}: ${audit.tracks} track(s) source the registered multi-contrast default from legacy de; `
      + `${armCheck}; CONTRAST ATTRIBUTION IS UNVERIFIABLE-BY-CONTENT because legacy de carries no contrast id. `
      + 'Dataset remains indexed.',
    );
  }
  for (const ds of legacyPathwayDefaults) {
    out.warn(
      `  !!! ${ds}: pathway rows for the registered default contrast come from the wrapper's `
      + 'unstamped default block; CONTRAST ATTRIBUTION IS UNVERIFIABLE-BY-CONTENT because that block '
      + 'carries no contrast id. Dataset remains indexed.',
    );
  }
  for (const ds of legacyPlainPathways) {
    out.warn(
      `  !!! ${ds}: pathway rows for the registered default contrast come from a PLAIN pre-wrapper `
      + 'sibling on a multi-contrast dataset; CONTRAST ATTRIBUTION IS UNVERIFIABLE-BY-CONTENT because '
      + 'that sibling names no contrast at all. Dataset remains indexed.',
    );
  }
  for (const track of malformedPathwayBlocks) {
    out.warn(
      `  ! ${track}: the pathway block does not match the dataset contract (whole PathwayRecord rows, `
      + 'every present database a list); no pathway rows were indexed for it.',
    );
  }
  for (const ds of refusedPathwayDefaults) {
    out.warn(
      `  ! ${ds}: pathway wrapper has neither a block for the registered default contrast nor a `
      + 'default block; no pathway rows were indexed for it.',
    );
  }

  out.log(`indexed ${tracks.length} tracks from ${corpus.datasets.length} datasets (${(srcBytes / 1048576).toFixed(1)} MB of source bundles)`);
  out.log(`  ${geneIndex.size} distinct genes, ${pathIndex.size} distinct pathways, ${dbNames.length} pathway DBs`);
  if (skippedNoSe) out.log(`  note: ${skippedNoSe} DE rows carry no 'se' (those tracks plot without a 95% CI)`);
  if (rounding.exactKept) out.log(`  note: ${rounding.exactKept} probabilities kept at full precision (rounding them would have crossed the ${SIG_FDR} significance threshold)`);

  // Per-dataset track counts, recorded in the manifest so a client that already
  // holds a dataset's meta.js can spot a manifest built against a DIFFERENT track
  // list (bundles redeployed without an index rebuild) and fall back to the slow
  // path instead of claiming absence for tracks the index never read.
  const trackCounts: Record<string, number> = {};
  for (const t of tracks) trackCounts[t.ds] = (trackCounts[t.ds] ?? 0) + 1;

  // ── Browse catalog: one summary per indexed dataset ────────────────────────
  // Emitted into the SAME manifest as the tracks rather than a sibling
  // query/datasets.js. A second pointer file would need its own
  // stale-while-revalidate rule (the generic /query/ rule in vite.config.ts is
  // CacheFirst for a year, which would pin it), its own slot in the upload
  // ordering, and could be published out of step with tracks.js — at which point
  // the library and the reports would be describing different corpora.
  const indexedTracksByDs = new Map<string, string[]>();
  for (const t of tracks) {
    const arr = indexedTracksByDs.get(t.ds);
    if (arr) arr.push(t.trackId); else indexedTracksByDs.set(t.ds, [t.trackId]);
  }

  const datasetSummaries: BuiltDatasetSummary[] = [];
  for (const [ds, trackIds] of [...indexedTracksByDs].sort((a, b) => a[0].localeCompare(b[0]))) {
    const meta = metas.get(ds);
    const registered = registry.get(ds);
    // The corpus holds registered datasets only (a directory the registry does
    // not name is reported above and never read), so this cannot fail.
    if (!registered) throw new Error(`${ds}: indexed without a registry entry`);
    // Fall back to the first INDEXED track when the declared default did not
    // survive pass 1, so a card never headlines counts for a track the library
    // would refuse to open.
    const defaultTrack = trackIds.includes(registered.defaultTrack) ? registered.defaultTrack : trackIds[0];
    const qcOf = (t: string) => meta?.qcFlags?.[t] ?? {};
    const def = qcOf(defaultTrack);
    // The DEFAULT CONTRAST's arms, not the pooled pair — the card prints these
    // beside that contrast's labels. See defaultArmCounts for what goes wrong
    // when a factorial dataset's default sits on design cells.
    const { nBaseline, nCase } = defaultArmCounts(registered, meta, def);
    const activeContrast = getActiveContrast(registered);
    // nVaries answers a different question — "do the TRACKS differ in size?" — so
    // it stays on the pooled pair, which is the only per-track measurement
    // `qcFlags` carries. Comparing each track's pooled pair against the default
    // contrast's ARM counts would report every factorial single-track dataset as
    // varying, which is a claim a one-track study cannot support.
    const pooledBaseline = def.nNormal ?? null;
    const pooledCase = def.nObese ?? null;
    // A track whose QC carries no counts is UNKNOWN, not different. Comparing the
    // nulls directly (`null !== 3`) turned every missing measurement into an
    // asserted "replicate counts differ across this dataset" — a claim about the
    // data made out of the absence of data.
    const nVaries = trackIds.some((t) => {
      const q = qcOf(t);
      if (q.nNormal == null || q.nObese == null) return false;
      return q.nNormal !== pooledBaseline || q.nObese !== pooledCase;
    });
    // The default track's own counts, plus how many of this dataset's tracks
    // found anything - the macaque atlas needs the second number to be honest.
    const defDisc = discoveryByTrack.get(discoveryKey(ds, defaultTrack));
    const tracksWithGenes = trackIds
      .filter((t) => (discoveryByTrack.get(discoveryKey(ds, t))?.genes ?? 0) > 0).length;
    const hasPaths = defDisc?.sawPathways ?? false;
    const discoveries: DiscoverySummary = {
      genes: defDisc?.genes ?? 0,
      genesUp: defDisc?.genesUp ?? 0,
      genesDown: defDisc?.genesDown ?? 0,
      genesTested: defDisc?.genesTested ?? 0,
      paths: hasPaths ? (defDisc as TrackDiscovery).paths : null,
      pathsUp: hasPaths ? (defDisc as TrackDiscovery).pathsUp : null,
      pathsDown: hasPaths ? (defDisc as TrackDiscovery).pathsDown : null,
      pathsTested: hasPaths ? (defDisc as TrackDiscovery).pathsTested : null,
      pathsByDb: hasPaths ? (defDisc as TrackDiscovery).pathsByDb : null,
      tracksWithGenes,
    };

    datasetSummaries.push({
      ds,
      trackCount: trackIds.length,
      defaultTrack,
      trackLabel: meta?.labels?.[defaultTrack] || defaultTrack,
      nGenes: meta?.nGenes?.[defaultTrack] ?? null,
      nBaseline,
      nCase,
      nVaries,
      lowPowerTracks: trackIds.filter((t) => isLowPower(meta?.qcFlags?.[t])).length,
      discoveries,
      // Filled by pass 1.5, which has to re-open the default track's bundle.
      sampleOrder: [],
      groupSamples: {},
      // The registry decides which contrast is default; the bundle format puts
      // that contrast's table in `de`, which is what pass 1 indexed.
      contrastId: activeContrast?.id ?? null,
      armKeys: activeContrast ? [activeContrast.baseline.key, activeContrast.caseGroup.key] : [],
    });
  }

  // The reverse mismatch: a registered dataset with no indexed tracks would be a
  // card the user can click that opens an explorer with nothing in it. Name them
  // loudly — this is how a bundle that failed to deploy surfaces at build time
  // rather than as an empty volcano plot in production.
  const unindexed = [...registry.values(), ...corpus.absent].filter((d) => !indexedTracksByDs.has(d.id)).map((d) => d.id);
  if (unindexed.length) {
    out.warn(`  ! ${unindexed.length} registered dataset(s) have no indexed tracks: ${unindexed.join(', ')}`);
  }
  out.log(`browse catalog: ${datasetSummaries.length} dataset summaries`
    + ` (${datasetSummaries.filter((s) => s.nVaries).length} with replicate counts that vary across tracks)`);

  // ── Pass 1.5: the EXPRESSION index ──────────────────────────────────────────
  //
  // WHY THIS FAMILY EXISTS
  // It was built for the cross-dataset Compare view (#/compare/<gene>), which
  // plotted ONE gene's baseline-vs-case bars for every dataset. That view has been
  // retired and nothing in the app reads this family now; dropping the pass and
  // its published shards is a separate data-pipeline change. The gene index
  // cannot serve it: a bar needs the per-sample values behind the mean and the
  // SEM, and a gene row carries only [logFC, pval, fdr, se]. So that view still
  // downloaded every dataset's default track in full — 43 requests, 148.4 MB —
  // to read one gene out of each. This family is those values, pivoted the same
  // way and sharded on the same hash.
  //
  // WHY ONLY DEFAULT TRACKS
  // That view is one-track-per-dataset by construction. Indexing every non-default
  // track as well would expand this family to serve nothing that exists today.
  // The row schema names tracks by manifest
  // index, so widening it later needs no wire change.
  //
  // WHY A SEPARATE PASS
  // Which track is a dataset's default is only settled once pass 1 has run (a
  // declared default whose bundle failed to parse falls back to the first indexed
  // track), and holding every track's cpm through pass 1 would mean carrying the
  // the whole corpus in memory. Re-opening one default bundle per dataset is the cheaper half.
  let exprValues = 0;
  let exprNullCells = 0;
  let exprSrcBytes = 0;
  // The picker's vocabulary, collected from the DEFAULT TRACKS' DE TABLES rather
  // than their cpm keys.
  //
  // It has to be the DE table because that is what "detected" means in this view:
  // a chart is rendered for a dataset only when the gene resolves in
  // popData.deByGene, which buildPopData derives from `de`. Offering a picker
  // built from cpm would let the user select a gene with values but no
  // statistics, which every dataset would then report as "not detected" - a
  // contradiction the corpus does not currently contain (measured: cpm and de
  // cover identical gene sets on all default tracks) and which this keeps
  // impossible by construction rather than by luck.
  const pickerGeneNames = new Set<string>();
  for (const summary of datasetSummaries) {
    const reopened = corpus.track(summary.ds, summary.defaultTrack);
    // Pass 1 already indexed this exact file, so an unreadable one here is not a
    // corpus fault but a race (a rebuild mid-run). Fatal either way: a summary
    // with empty scaffolding would be a dataset the client silently drops.
    if ('skip' in reopened) {
      out.error(`  ! ${summary.ds}/${summary.defaultTrack}: default track unreadable on the expression pass (${reopened.skip})`);
      skippedTracks.push(`${summary.ds}/${summary.defaultTrack} (unreadable on the expression pass)`);
      continue;
    }
    const { raw } = reopened;
    exprSrcBytes += reopened.bytes;
    // sampleOrder and groupSamples resolve through the app's own back-compat
    // readers, NOT a second hand-spelled copy of the legacy shapes: the macaque
    // bundles state their arms as normalSamples/obeseSamples, and rawTrack.ts is
    // where that rule lives (it names this builder as one of its consumers).
    const sampleOrder = raw.meta?.sampleOrder ?? raw.meta?.sampleNames ?? [];
    const groupSamples = groupSamplesOf(raw) ?? {};
    summary.sampleOrder = sampleOrder;
    summary.groupSamples = groupSamples;

    const ti = tracks.findIndex((t) => t.ds === summary.ds && t.trackId === summary.defaultTrack);
    if (ti < 0) {
      // Unreachable while summaries are built from `tracks`, but the row's whole
      // meaning is this index — a -1 would map every value to the last track.
      out.error(`  ! ${summary.ds}/${summary.defaultTrack}: default track absent from the manifest`);
      skippedTracks.push(`${summary.ds}/${summary.defaultTrack} (absent from the manifest on the expression pass)`);
      continue;
    }

    // The scaffolding is part of what a row MEANS, so it is digested too: a
    // rebuild that re-assigns arms without touching a single value must still
    // produce a new build id, or the year-long immutable shard cache would keep
    // serving the old numbers against the new arms.
    digestText(`scaffold|${summary.ds}|${summary.defaultTrack}|${summary.contrastId ?? ''}|${summary.armKeys.join(',')}|${sampleOrder.join(',')}|`
      + Object.entries(groupSamples).map(([k, v]) => `${k}=${v.join(',')}`).sort().join(';'));

    for (const r of deTableFor(raw, summary.contrastId ?? undefined)) {
      if (r.gene) pickerGeneNames.add(indexKey(r.gene));
    }

    for (const [sym, values] of Object.entries(raw.cpm ?? {})) {
      if (!Array.isArray(values)) continue;
      const key = indexKey(sym);
      // Values are ROUNDED but never threshold-checked the way probabilities are
      // (see prob()): they are only ever plotted — bar height, SEM whisker, dot
      // overlay — and never compared against a significance cliff. 4 significant
      // digits is far finer than a 200-pixel bar can render.
      const rounded = values.map((v) => {
        const r = sig(v, SIG_EFFECT);
        if (r === null) exprNullCells++;
        return r;
      });
      exprValues += rounded.length;
      const row = encodeExprRow({ trackIdx: ti, values: rounded, sym });
      let arr = exprIndex.get(key);
      if (!arr) { arr = []; exprIndex.set(key, arr); }
      arr.push(row);
      digestText(`expr|${key}|${JSON.stringify(row)}`);
    }
  }
  const geneNames = [...pickerGeneNames].sort();
  out.log(`expression index: ${exprIndex.size} genes across ${datasetSummaries.length} default tracks`
    + ` (${exprValues} values, ${exprNullCells} null cells)`);

  // ── Pass 1.6: the TRACK-PATHWAYS family ─────────────────────────────────────
  //
  // WHY THIS FAMILY EXISTS
  // The search page's gene portal follows a gene to the conditions where it
  // changes and then asks what ELSE changes there: which pathways are enriched in
  // those same tracks. The pathway shards are keyed by pathway, so answering
  // "the significant pathways of track X" from them would mean reading every
  // pathway shard; the per-track sibling bundles hold the answer but cost 93 MB
  // across the corpus. This is that answer, pivoted back to the track and cut
  // down to the rows that pass the app's own cutoff.
  //
  // DERIVED FROM THE PATHWAY SHARDS, NOT FROM THE BUNDLES
  // Every row is copied from the pathway index's own row for that (pathway,
  // track) pair — same rounded NES, same threshold-checked padj, same dbIdx — so
  // a pathway counted here is exactly one the pathway portal and report call
  // significant, and --check holds the two families to each other. The drop
  // rules mirror queryPathwayViaIndex: a row missing NES, padj or p is not a
  // result. Every pathway-capable track gets a file even when it found nothing,
  // so an empty list is a measured "none" and a missing file means "no analysis".
  //
  // ALL significant rows, not a top-N: the portal ranks pathways by how many of
  // the gene's conditions share them, and a per-track cap would undercount a
  // pathway that is significant everywhere but never in anyone's top N. The
  // largest track carries ~1,800 rows (~120 KB before compression).
  //
  // THE BASE RATE RIDES ON EACH ROW. The portal ranks a pathway by how much more
  // often it recurs among the gene's conditions than across the corpus (KEGG
  // ribosome is significant in about half of all tracks, so raw recurrence ranks
  // it first for nearly every gene). That needs, per pathway, the tracks where it
  // is significant and the tracks where it was tested at all, counted here with
  // the same drop rules as the rows. They go on the rows rather than in the
  // manifest: ~5,000 significant pathway names would add ~250 KB to tracks.js,
  // which every page loads, while the rows add two small integers to files the
  // card already fetches. A pathway's counts are identical in every file.
  const corpusRate = new Map<string, [number, number]>();
  for (const [key, rows] of pathIndex) {
    let sig = 0;
    let tested = 0;
    for (const row of rows) {
      const { NES, padj, pval } = decodePathwayRow(row);
      if (NES === null || padj === null || pval === null) continue;
      tested++;
      if (padj < SIG_FDR) sig++;
    }
    corpusRate.set(key, [sig, tested]);
  }
  const trackPathRows = new Map<number, TrackPathwayRow[]>();
  for (const ti of [...pathwayTracks].sort((a, b) => a - b)) trackPathRows.set(ti, []);
  for (const [key, rows] of pathIndex) {
    const [sigTracks, testedTracks] = corpusRate.get(key)!;
    for (const row of rows) {
      const { trackIdx, NES, padj, pval, size, dbIdx } = decodePathwayRow(row);
      if (NES === null || padj === null || pval === null || !(padj < SIG_FDR)) continue;
      trackPathRows.get(trackIdx)?.push(encodeTrackPathwayRow({ pathway: key, NES, padj, size, dbIdx, sigTracks, testedTracks }));
    }
  }
  // Most significant first, then the larger effect, then the name — a total
  // order, so the file bytes are stable across rebuilds.
  for (const rows of trackPathRows.values()) {
    rows.sort((ra, rb) => {
      const a = decodeTrackPathwayRow(ra);
      const b = decodeTrackPathwayRow(rb);
      return a.padj - b.padj || Math.abs(b.NES) - Math.abs(a.NES)
        || (a.pathway < b.pathway ? -1 : a.pathway > b.pathway ? 1 : 0);
    });
  }
  const trackPathwaysPayload = (ti: number): TrackPathwaysPayload => ({
    ds: tracks[ti].ds, trackId: tracks[ti].trackId, rows: trackPathRows.get(ti) ?? [],
  });
  const trackPathTotal = [...trackPathRows.values()].reduce((n, rows) => n + rows.length, 0);
  out.log(`track-pathways: ${trackPathRows.size} pathway-capable tracks, ${trackPathTotal} significant rows`);

  // ── Pass 2: shard into products ───────────────────────────────────────────

  // Derive the build id from the exact corpus this run indexed — structure AND
  // values (see buildIdFrom).
  // Which tracks get a track-pathways file is part of the product set, so it
  // must be part of the build id, or two corpora with the same rows but a
  // different file set share one immutable prefix (the second build would
  // leave a stray file under the first). A track that contributed pathway
  // rows is already in the row digest (rows carry their track position); only
  // a file-bearing track with no rows (an empty block) and a refused block are
  // not. They are named only when there are any, so a corpus without them
  // keeps the build id it always had.
  const tracksWithRows = new Set<number>();
  for (const rows of pathIndex.values()) for (const row of rows) tracksWithRows.add(decodePathwayRow(row).trackIdx);
  const emptyPathwayTracks = [...pathwayTracks].filter((ti) => !tracksWithRows.has(ti)).sort((a, b) => a - b);
  const pathwayFileSet = emptyPathwayTracks.length > 0 || malformedPathwayBlocks.length > 0
    ? [`pathway-files:empty=${emptyPathwayTracks.join(',')};refused=${[...malformedPathwayBlocks].sort().join(',')}`]
    : [];
  const buildId = buildIdFrom([
    String(tracks.length), String(geneIndex.size), String(pathIndex.size), String(exprIndex.size),
    ...tracks.map((t) => `${t.ds}/${t.trackId}`),
    ...dbNames,
    `content:${(contentHash >>> 0).toString(36)}`,
    // The wide digest. Every string the 32-bit counter saw also went in here, so
    // this covers the gene and pathway rows as well as the expression rows and
    // the sample scaffolding.
    `sha:${contentSha.digest('hex').slice(0, 16)}`,
    ...pathwayFileSet,
    // Named only when the family exists, so a corpus without other contrasts
    // keeps the build id it always had.
    ...(extraContrasts.length > 0 ? [`contrast-genes:${extraContrasts.map((c) => `${c.ds}/${c.id}`).join(',')}`] : []),
  ]);

  // Every file under the build prefix, in write order. Each carries the build
  // id in its envelope, so the client can refuse one paired with another
  // build's manifest. A file's text is produced when it is written or
  // compared, never all ~450 MB at once.
  const products = new Map<string, () => string>();
  const product = (file: string, global: string, what: string, payload: unknown) => {
    products.set(`${buildId}/${file}`, () => queryProductText(what, global, shardEnvelope(buildId, payload)));
  };

  // The gene-name union over the indexed default tracks' DE tables, for the
  // cross-dataset Compare view's gene picker (see pickerGeneNames for why the DE
  // table and not cpm). UPPERCASE, so a gene appears once rather than once per
  // species spelling (49,145 names instead of 60,776) -- the charts recover each
  // dataset's own casing from its expression row's `sym`.
  product(
    GENE_NAMES_FILE,
    GENE_NAMES_GLOBAL,
    'sorted union of every DE-table gene symbol (uppercased) across the indexed default tracks (autocomplete)',
    geneNames,
  );

  // The pathway-name union, for the pathway search autocomplete. Replaces
  // loadPathwayIndex()'s fan-out over all 41 per-dataset pathways_index.js files
  // (5.52 MB, 41 requests) — which between them contain only these 5,122 distinct
  // gs_names, because MSigDB names are species-stable and repeat across datasets.
  product(
    PATHWAY_NAMES_FILE,
    PATHWAY_NAMES_GLOBAL,
    'sorted union of every gs_name across all pathway-capable datasets (autocomplete)',
    [...pathIndex.keys()].sort(),
  );

  // Per-dataset card detail: the volcano cloud behind the library card's hover
  // popover. One small file per dataset, fetched only when a reader opens a
  // popover, because the alternative sources are both wrong - the manifest is
  // fetched on every visit and this would add ~1.5 MB to it, and the track bundle
  // that holds the real DE table is 2.6 MB at the median.
  for (const [ds, cloud] of [...cloudByDs].sort((a, b) => a[0].localeCompare(b[0]))) {
    product(
      cardFile(ds),
      cardGlobalName(ds),
      `card detail for ${ds} - downsampled volcano cloud for track ${cloud.track}`,
      cloud,
    );
  }

  const geneShardsData = bucketize(geneIndex, geneShard, GENE_SHARDS);
  for (let i = 0; i < GENE_SHARDS; i++) {
    product(
      geneShardFile(i),
      geneShardGlobal(i),
      `gene index shard ${i}/${GENE_SHARDS} — GENE -> [[trackIdx, logFC, pval, fdr, se], …]`,
      geneShardsData[i],
    );
  }

  // Written only when some study has another contrast, like the manifest field.
  if (extraContrasts.length > 0) {
    const contrastShardsData = bucketize(contrastGeneIndex, contrastGeneShard, CONTRAST_GENE_SHARDS);
    for (let i = 0; i < CONTRAST_GENE_SHARDS; i++) {
      product(
        contrastGeneShardFile(i),
        contrastGeneShardGlobal(i),
        `contrast-gene index shard ${i}/${CONTRAST_GENE_SHARDS} — GENE -> [[trackIdx, contrastIdx, logFC, pval, fdr, se], …]`,
        contrastShardsData[i],
      );
    }
  }

  const pathShardsData = bucketize(pathIndex, pathwayShard, PATHWAY_SHARDS);
  for (let i = 0; i < PATHWAY_SHARDS; i++) {
    product(
      pathwayShardFile(i),
      pathwayShardGlobal(i),
      `pathway index shard ${i}/${PATHWAY_SHARDS} — PATHWAY -> [[trackIdx, NES, padj, pval, size, dbIdx], …]`,
      pathShardsData[i],
    );
  }

  const exprShardsData = bucketize(exprIndex, exprShard, EXPR_SHARDS);
  for (let i = 0; i < EXPR_SHARDS; i++) {
    product(
      exprShardFile(i),
      exprShardGlobal(i),
      `expression index shard ${i}/${EXPR_SHARDS} — GENE -> [[trackIdx, [perSampleValues], sym?], …]`,
      exprShardsData[i],
    );
  }

  for (const ti of trackPathRows.keys()) {
    product(
      trackPathwaysFile(ti),
      trackPathwaysGlobal(ti),
      `significant pathways (padj < ${SIG_FDR}) of track ${tracks[ti].ds}/${tracks[ti].trackId} — [[PATHWAY, NES, padj, size, dbIdx, sigTracks, testedTracks], …]`,
      trackPathwaysPayload(ti),
    );
  }

  const manifestPayload: BuiltQueryManifest =
    // `datasets` is additive: a client built against v1 ignores it, and
    // datasetCatalog.ts treats its absence as "fall back to registry-only cards"
    // rather than an error — so this manifest is safe to ship before the
    // regenerated index reaches R2.
    // `v` stays 2: the version is not what any client branches on. Readers test
    // for the FIELD they need (datasetCatalog for `datasets`, the Compare view
    // for `exprShards` plus the per-summary scaffolding) and degrade to their old
    // path when it is absent, so an added field is additive by construction and a
    // bumped number would only invite a version check nothing needs.
    {
      v: 2, buildId,
      geneShards: GENE_SHARDS, pathwayShards: PATHWAY_SHARDS, exprShards: EXPR_SHARDS,
      dbNames, trackCounts, tracks, datasets: datasetSummaries,
      // Additive like `datasets`: which tracks have a track-pathways file, and
      // the cutoff that selected their rows. The search portal reads the family
      // only when both are present and the cutoff is its own.
      trackPathways: { fdr: SIG_FDR, tracks: [...trackPathRows.keys()] },
      // Additive and conditional: only an index with a refused pathway block
      // names it, so a valid corpus's manifest bytes do not change.
      ...(refusedPathwayPositions.length > 0 ? { refusedPathwayTracks: [...refusedPathwayPositions].sort((a, b) => a - b) } : {}),
      // Additive and conditional, as above: the studies' other contrasts.
      ...(extraContrasts.length > 0 ? { contrastGenes: { shards: CONTRAST_GENE_SHARDS, contrasts: extraContrasts } } : {}),
    };

  return {
    buildId,
    products,
    // The manifest carries the build id as an ordinary field, not an envelope.
    pointer: queryProductText('cross-dataset query manifest: one entry per (dataset, track)', MANIFEST_GLOBAL, manifestPayload),
    skippedTracks,
    // A summary whose scaffolding is empty cannot serve an expression row at
    // all; the client would drop the dataset with no way to say why.
    emptyScaffolds: datasetSummaries.filter((s) => !s.sampleOrder.length).map((s) => s.ds),
    stats: { sourceBytes: srcBytes, expressionSourceBytes: exprSrcBytes, defaultTracks: datasetSummaries.length },
  };
}

/** The build as an index generation under `outDir`: every product, then the manifest. */
export function queryIndexGeneration(outDir: string, build: QueryIndexBuild): IndexGeneration {
  return {
    dir: path.join(outDir, build.buildId),
    products: new Map([...build.products].map(([file, body]) => [path.join(outDir, file), body])),
    pointers: [[path.join(outDir, MANIFEST_FILE), build.pointer]],
  };
}

/**
 * Why the index under `outDir` must not be published with this corpus, or an
 * empty list when it may. A rebuild from the corpus is compared with the disk
 * byte for byte: every product and the manifest, and nothing else under the
 * build's prefix. On top of that, two things the bytes cannot show: a corpus
 * that could not be indexed whole, and a dataset whose default track declares
 * no samples.
 *
 * The comparison runs against a tree that was NOT just rebuilt — that is the
 * whole reason for --check. A shard that kept a gene the corpus no longer
 * has, a card file someone altered, a stray file under the prefix: each one
 * is a different byte or an extra file, and each one fails here.
 */
export async function checkQueryIndex(outDir: string, build: QueryIndexBuild,
  options: { allowPartial?: boolean } = {}): Promise<string[]> {
  const failures: string[] = [];
  // The no-partial-index policy applies here too. Check mode used to exit before
  // that refusal, so a previously-emitted partial index PASSED --check as long as
  // the corpus was still partial in the same way — turning the one guard that
  // catches "a dataset stopped indexing" into a check that agreed with the damage.
  if (build.skippedTracks.length > 0 && !options.allowPartial) {
    failures.push(
      `${build.skippedTracks.length} declared track(s) could not be indexed from the current source bundles:\n`
      + build.skippedTracks.map((t) => `  - ${t}`).join('\n')
      + '\n(pass --allow-partial if an index that omits them is genuinely intended)',
    );
  }
  for (const ds of build.emptyScaffolds) {
    failures.push(`summary ${ds} has an empty sampleOrder - its default track declares no samples`);
  }
  const generation = queryIndexGeneration(outDir, build);
  const problems = await checkIndexGeneration(generation);
  const isProduct = (p: IndexProblem) => generation.products.has(p.file);
  const missing = problems.filter((p) => p.kind === 'missing' && isProduct(p)).length;
  if (missing === build.products.size) {
    // Not one file of this build exists: the index there was built from other
    // bundles, or never built. One line says so; a line per file would not.
    failures.push(`none of build ${build.buildId}'s ${missing} files exist under ${outDir}: `
      + 'the index there was built from a different corpus, or not at all');
    for (const p of problems) if (!isProduct(p)) failures.push(describeIndexProblem(p, outDir));
  } else {
    for (const p of problems) failures.push(describeIndexProblem(p, outDir));
  }
  return failures;
}

// ── Command line ─────────────────────────────────────────────────────────────

// Keep generated writes inside an explicitly named repository index directory.
// Existing immutable builds and sibling index families are retained.
function assertSafeOutDir(dir: string): void {
  const rel = path.relative(path.resolve('.'), dir);
  const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  const named = path.basename(dir).toLowerCase().includes('query');
  if (!inside || !named) {
    console.error(
      `refusing to use --out ${dir}\n` +
      '  It must be INSIDE the repo and its final path segment must contain "query"\n' +
      '  (existing immutable generations remain untouched).',
    );
    process.exit(2);
  }
}

async function main(argv: string[]): Promise<number> {
  const checkOnly = argv.includes('--check');
  // Emit an index even when some declared tracks could not be read. Off by
  // default: a partial index is WORSE than none, because the client cannot tell
  // the difference and will report the missing tracks as "gene not detected".
  const allowPartial = argv.includes('--allow-partial');
  const outIdx = argv.indexOf('--out');
  const outDir = path.resolve(outIdx >= 0 && argv[outIdx + 1] ? argv[outIdx + 1] : 'public/query');

  // The corpus is public/ under the working directory, read through the bundle
  // reader (scripts/lib/queryIndexCorpus.mts owns the read and its skip policy).
  const build = buildQueryIndex(openQueryCorpus({ publicRoot: path.resolve('public') }));

  if (checkOnly) {
    const failures = await checkQueryIndex(outDir, build, { allowPartial });
    if (failures.length) {
      for (const failure of failures.slice(0, 20)) console.error(`FAIL: ${failure}`);
      if (failures.length > 20) console.error(`  … and ${failures.length - 20} more`);
      console.error(`\n${failures.length} check failure(s).`);
      return 1;
    }
    console.log(`OK: build ${build.buildId}: ${build.products.size} products and ${MANIFEST_FILE} are byte-identical `
      + `to a rebuild from the source bundles, and nothing else lies under ${build.buildId}/.`);
    return 0;
  }

  // A partial index is worse than no index. The client's manifestCovers() guard
  // only checks that each queried DATASET appears — it cannot know that a dataset
  // is missing 3 of its 60 tracks, so those tracks would silently render as
  // "gene not detected", a claim of absence for data that was never read.
  // Fail the build instead, unless explicitly overridden.
  if (build.skippedTracks.length > 0 && !allowPartial) {
    console.error(
      `\nREFUSING to write a partial index: ${build.skippedTracks.length} declared track(s) could not be indexed:\n` +
      build.skippedTracks.map((t) => `  - ${t}`).join('\n') +
      '\n\nFix the source bundles, or pass --allow-partial if you genuinely want an index\n' +
      'that omits them (the app will report those tracks as having no data).',
    );
    return 1;
  }
  console.log(`build id: ${build.buildId}`);
  assertSafeOutDir(outDir);
  // Every generation has its own content-derived prefix. Retain old generations
  // and other query families so already-open clients can still fetch their data.
  // The manifest is published only after every immutable object succeeds: a
  // failed or conflicting write leaves the previously usable pointer intact.
  const written = await writeIndexGeneration(queryIndexGeneration(outDir, build));

  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  const family = (dir: string) => {
    const prefix = path.join(outDir, build.buildId, dir) + path.sep;
    const sizes = written.filter(([file]) => file.startsWith(prefix)).map(([, bytes]) => bytes);
    const total = sizes.reduce((a, b) => a + b, 0);
    return `${(total / 1048576).toFixed(1)} MB over ${sizes.length} files — avg ${kb(total / Math.max(sizes.length, 1))}, worst ${kb(Math.max(0, ...sizes))}`;
  };
  const outBytes = written.reduce((n, [, bytes]) => n + bytes, 0);
  const { sourceBytes, expressionSourceBytes, defaultTracks } = build.stats;
  console.log(`\nwrote ${outDir}`);
  console.log(`  total ${(outBytes / 1048576).toFixed(1)} MB across ${written.length} files`);
  console.log(`  gene shards:    ${family('genes')}`);
  console.log(`  pathway shards: ${family('pathways')}`);
  console.log(`  expr shards:    ${family('expr')}`);
  console.log(`  track-pathways: ${family('trackpaths')}`);
  console.log(`  cards:          ${family('cards')}`);
  console.log(`\n  a cross-dataset query now costs tracks.js + ONE shard, replacing ${(sourceBytes / 1048576).toFixed(0)} MB of track bundles.`);
  console.log('  the cross-dataset Compare view costs tracks.js + one gene shard + one expr shard,');
  console.log(`  replacing ${(expressionSourceBytes / 1048576).toFixed(0)} MB of default-track bundles over ${defaultTracks} requests.`);
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
