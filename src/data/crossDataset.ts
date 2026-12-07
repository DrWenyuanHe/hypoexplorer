// Cross-dataset gene query: one gene's differential-expression stats across
// EVERY track of EVERY registered dataset, so the gene report (#/gene/<symbol>)
// can compare a single-cell population against a bulk tissue on
// one axis.
//
// Each track bundle carries the full per-gene DE table, so the first query for
// any gene warms the track cache (loadTrack memoizes); subsequent genes resolve
// from cache instantly. A track that lacks the gene (filtered upstream) yields
// no row rather than a zero, so absence reads as absence.

import { listDatasets } from './datasets';
import { getActiveContrast } from './contrasts';
import { loadDatasetMeta } from './loadDatasetMeta';
import { loadTrack, loadPathways, loadPathwayIndexForDataset } from './loadTrack';
import {
  openQueryIndex,
  type GeneIndexRow, type PathwayIndexRow, type QueryIndex, type QueryManifest, type QueryTrackEntry,
} from './queryIndex';
import { decodeGeneRow, decodePathwayRow } from './queryWire';
import { geneRow, pathwayRow } from './crossDatasetRows';
import { REBUILD_HINT } from './indexFreshness';
import {
  loadSymbolRenames, readStored, renameAuthorityOf, storedPartnerKeys,
} from './symbolRenames';
import { isPathwayBlock, strictDeTableFor, strictSiblingBlockFor } from './rawTrack';
import { resolvePathwayUrl } from './bundleLocators';
import { optionalBundleSettled } from './bundleSource';
import { isLowPower } from '../utils/qcFlags';
import { mapLimit } from '../utils/mapLimit';
import type {
  CrossDatasetGeneReport,
  CrossDatasetPathwayReport,
  Dataset,
  DatasetMeta,
  DbName,
  GeneDERecord,
  PathwayRecord,
  PathwaySibling,
  PathwayTrackRow,
  ResolvedContrast,
  TrackRow,
} from '../types';

// Cap in-flight track/sibling <script> injections ACROSS the whole query. Each
// track is a separate network request + parse; ~8 keeps the pipe full without
// flooding the main thread when a dataset has many tracks (the 60-population
// macaque atlas).
//
// This budget is GLOBAL, not per-dataset. It used to be applied inside a
// `for (const {ds, m} of metas)` loop that awaited one dataset's entire fan-out
// before starting the next — so the 40 single-track mouse datasets ran strictly
// one after another, serialising ~40 round trips (several seconds of pure
// latency) that the concurrency budget was nowhere near saturated by. Flattening
// every (dataset, track) pair into one queue keeps 8 requests in flight from the
// first tick to the last regardless of how the tracks are distributed across
// datasets.
const FANOUT = 8;

// One unit of cross-dataset work: a track, plus the dataset/meta context needed
// to turn it into a row. Building this list up front is what lets a single
// mapLimit span every dataset.
interface TrackJob {
  ds: Dataset;
  meta: DatasetMeta;
  trackId: string;
  groupIndex: number;
}

// Resolve every dataset's meta, then flatten to a single job list.
// A meta that fails to load degrades to an empty, flagged group rather than
// aborting the whole query — and contributes no jobs.
async function planQuery(datasets: Dataset[]): Promise<{
  jobs: TrackJob[];
  groups: Array<{ dataset: Dataset; contrast: ResolvedContrast | null; error?: boolean; retryable?: boolean }>;
  total: number;
}> {
  const metas = await Promise.all(
    datasets.map((ds) =>
      loadDatasetMeta(ds)
        .then((m) => ({ ds, m }))
        .catch(() => ({ ds, m: null as DatasetMeta | null })),
    ),
  );

  const jobs: TrackJob[] = [];
  const groups: Array<{ dataset: Dataset; contrast: ResolvedContrast | null; error?: boolean; retryable?: boolean }> = [];
  for (const { ds, m } of metas) {
    const contrast = getActiveContrast(ds);
    const groupIndex = groups.length;
    if (!m) {
      groups.push({ dataset: ds, contrast, error: true, retryable: true });
      continue;
    }
    groups.push({ dataset: ds, contrast });
    for (const trackId of m.populations || []) {
      jobs.push({ ds, meta: m, trackId, groupIndex });
    }
  }
  return { jobs, groups, total: jobs.length };
}

/** What a query produces on EITHER path (runTrackQuery / runIndexQuery): the
 *  per-dataset groups, plus the counts the progress bar reports. Structurally a
 *  DatasetGroup[] / PathwayDatasetGroup[] once `Row` is bound. */
interface TrackQueryResult<Row> {
  total: number;
  loaded: number;
  groups: Array<{ dataset: Dataset; contrast: ResolvedContrast | null; error?: boolean; retryable?: boolean; tracks: Row[] }>;
  /**
   * Per group, the tracks whose step settled without failing, matched or not:
   * a study with one read and one failed is partial even when the read one
   * holds no match. `error` keeps its older sense (no rows, and a failure),
   * which both queries refine with this (a study with any track read is
   * partial, not unreadable).
   * Set by the full-download runner; the index path decides from its manifest.
   */
  readTracks?: number[];
}

/** What a step needs beyond its job: the dataset's active contrast, and the
 *  progress tick to call once the track's data is in hand. */
interface TrackQueryContext {
  contrast: ResolvedContrast | null;
  tick: () => void;
}

/**
 * The full-download path, shared by both statistics: plan every (dataset, track)
 * pair, fan out over ONE queue, and re-group the rows back into the caller's
 * dataset order.
 *
 * Generic over the row type, the way usePathwayTable is: all this owes a query
 * is the pipeline — what a row IS, and which tracks are dropped, belong to the
 * query's own `step`. `step` returns null to drop a track (the gene/pathway is
 * absent there), and calls `tick` itself as soon as the track's data has
 * arrived, so progress advances on the LOAD — the part the user waits on —
 * rather than on the shaping that follows it.
 */
/**
 * A track the query read but cannot use, or could not read. Thrown from a
 * track step; `retryable` says whether asking again could change it (a failed
 * request may; a value the session has cached, or one the app refuses, will
 * read the same). Any other thrown error is a failed load, retryable.
 */
class TrackUnreadable extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

async function runTrackQuery<Row>(
  datasets: Dataset[],
  onProgress: ((loaded: number, total: number) => void) | undefined,
  step: (job: TrackJob, ctx: TrackQueryContext) => Promise<Row | null>,
): Promise<TrackQueryResult<Row>> {
  const { jobs, groups: plan, total } = await planQuery(datasets);
  let loaded = 0;
  const tick = () => { loaded++; onProgress?.(loaded, total); };

  // ONE queue across every dataset (see the FANOUT comment). Per study with a
  // failed track: how many failed, and whether any could change on another try.
  const failed = new Map<number, { count: number; retryable: boolean }>();
  const readTracks = plan.map(() => 0);
  const rows = await mapLimit(jobs, FANOUT, async (job): Promise<{ groupIndex: number; row: Row } | null> => {
    // One tick per job however it settles: a step may tick once its bundle
    // lands and then throw on what it read (a refused pathway table), and the
    // failure must not count the same track twice.
    let ticked = false;
    const jobTick = () => { if (!ticked) { ticked = true; tick(); } };
    try {
      const row = await step(job, { contrast: plan[job.groupIndex].contrast, tick: jobTick });
      readTracks[job.groupIndex]++;
      return row === null ? null : { groupIndex: job.groupIndex, row };
    } catch (err) {
      const retryable = !(err instanceof TrackUnreadable) || err.retryable;
      const seen = failed.get(job.groupIndex);
      failed.set(job.groupIndex, { count: (seen?.count ?? 0) + 1, retryable: (seen?.retryable ?? false) || retryable });
      jobTick();
      return null;
    }
  });

  // Re-group. mapLimit is order-preserving and jobs were built in dataset order,
  // so each group's tracks come out in the same order the serial loop produced.
  const groups = plan.map((g) => ({ ...g, tracks: [] as Row[] }));
  for (const r of rows) if (r) groups[r.groupIndex].tracks.push(r.row);
  // A dataset left with no rows because its track loads failed is flagged like
  // one whose meta failed, so it never reads as "not measured".
  // A study with some rows and some failed tracks keeps its rows and says how
  // many tracks it could not read, so a partial answer never reads as whole.
  for (const [index, { count, retryable }] of failed) {
    Object.assign(groups[index], { failedTracks: count, retryable });
    if (groups[index].tracks.length === 0) groups[index].error = true;
  }

  return { total, loaded, groups, readTracks };
}

export interface QueryGeneOptions {
  datasets?: Dataset[];
  onProgress?: (loaded: number, total: number) => void;
}

// ── Index-backed fast path ──────────────────────────────────────────────────
// Both queries try the precomputed index first (2 small requests) and fall back
// to the full-download path when it is unavailable. The fallback is not a
// nicety: it is what lets this ship before public/query/** has been uploaded
// alongside the bundles, and what keeps an older deploy working.
//
// The index returns rows in MANIFEST order, which is (dataset dir name, then the
// dataset's own population order) — not the order of the DATASETS registry the
// report renders in. Rows are therefore bucketed back to the caller's dataset
// list by dataset id rather than by position.

/**
 * The index-backed path, shared by both statistics — the fast-path twin of
 * `runTrackQuery`: guard the manifest, fetch the key's shard rows, index them by
 * track position, and read each dataset's tracks off in its OWN order.
 *
 * Generic over the shard row and the report row. What stays with the caller is
 * exactly what genuinely differs per statistic: which shard to load, and how one
 * tuple becomes a row — including the drop-guard, since the guards ask different
 * questions (a gene needs an effect size and a p; a pathway needs NES, padj and
 * a p) and a shared one would have to be spelled as a list of field names.
 *
 * `toRow` returns null to drop a track. Resolves null (never a partial report)
 * whenever the index is unusable, so the caller falls back to the full download:
 * a stale index must degrade to SLOW, never to wrong.
 */
async function runIndexQuery<R extends [number, ...unknown[]], Row>(
  datasets: Dataset[],
  loadRows: (index: QueryIndex) => Promise<R[] | null>,
  toRow: (row: R, entry: QueryTrackEntry, manifest: QueryManifest) => Row | null,
): Promise<TrackQueryResult<Row> | null> {
  const index = await openQueryIndex();
  if (!index) return null;
  // See indexFreshness: a stale index must degrade to slow, never to wrong.
  const fresh = index.answers(datasets);
  if (!fresh.ok) {
    console.warn(
      `[queryIndex] the query index cannot answer for this registry — using per-track downloads of meta + bundles + pathway siblings:\n  `
      + `${fresh.problems.join('\n  ')}\n${REBUILD_HINT}`,
    );
    return null;
  }
  const rows = await loadRows(index);
  if (rows === null) return null;   // index absent — NOT the same as "in no track"

  // trackIdx -> row, so each dataset's tracks can be read off in its own order.
  // A track that lists a key twice (two casings, or a duplicated row) answers
  // with its first row, the one the full download and Compare read too.
  const byTrackIdx = new Map<number, R>();
  for (const r of rows) if (!byTrackIdx.has(r[0])) byTrackIdx.set(r[0], r);

  const { manifest } = index;
  let total = 0;
  const groups = datasets.map((ds) => {
    const entries = index.tracksOf(ds.id);
    total += entries.length;
    const tracks: Row[] = [];
    for (const { idx, entry } of entries) {
      const r = byTrackIdx.get(idx);
      if (!r) continue;             // not measured in this track — absence reads as absence
      const row = toRow(r, entry, manifest);
      if (row !== null) tracks.push(row);
    }
    return { dataset: ds, contrast: getActiveContrast(ds), tracks };
  });

  // loaded === total: the index answers in one request, so there is no partial
  // state for a progress bar to report.
  return { total, loaded: total, groups };
}

// ── Renamed symbols ─────────────────────────────────────────────────────────
// A study stores a gene under whatever symbol its annotation produced, so the
// same gene can sit under Fam237b in one study and its retired Gm8773 in
// another (see ./symbolRenames). Both query paths therefore read each study
// under every member of the queried symbol's rename group IN THAT STUDY'S
// AUTHORITY, and mark a row read under another member with `storedAs`.
//
// One row per track, decided by readStored on both paths (the queried symbol's
// own row first, else pickStoredMember among the partners), so the two paths
// cannot answer differently for the same track.

/**
 * One gene across every dataset, from the index.
 * Resolves null when the index is unavailable, so the caller can fall back.
 * Exported for the search portal (src/search/searchSummaries.ts), which wants
 * the index answer or nothing: it must never pay for the full download.
 */
export async function queryGeneViaIndex(
  gene: string,
  datasets: Dataset[],
): Promise<CrossDatasetGeneReport | null> {
  const GENE = gene.toUpperCase();
  // Requested beside the manifest rather than before it, so the rename table
  // (one same-origin file, cached for the session) adds no round trip.
  const renamesLoad = loadSymbolRenames().catch(() => null);
  const datasetsById = new Map(datasets.map((ds) => [ds.id, ds]));
  // trackIdx -> the member that track stores, for rows read under a partner.
  const storedAs = new Map<number, string>();

  const res = await runIndexQuery<GeneIndexRow, TrackRow>(
    datasets,
    async (index) => {
      const { manifest } = index;
      const [own, renames] = await Promise.all([index.geneRows(gene), renamesLoad]);
      // Every partner key any study could store, each shard read once.
      const partnerKeys = storedPartnerKeys(renames, GENE, datasets);
      if (own === null || partnerKeys.length === 0) return own;
      // A partner shard that cannot be read makes the index unable to answer,
      // exactly as the queried symbol's own shard would: reading on without it
      // would report the query as complete while studies are missing, and
      // could let pickStoredMember accept the one partner it saw where it
      // would have rejected two. A stale index degrades to slow, never wrong.
      const partnerRows = await Promise.all(partnerKeys.map((key) =>
        index.geneRows(key).catch(() => null).then((rows) => ({ key, rows }))));
      if (partnerRows.some((p) => p.rows === null)) return null;
      // A track with its own row keeps it (readStored would answer with it);
      // every other track's partner rows, keyed by stored symbol, go through
      // readStored in the track's study authority.
      const ownTracks = new Set(own.map((r) => r[0]));
      const byTrack = new Map<number, Map<string, GeneIndexRow>>();
      for (const { key, rows } of partnerRows) {
        for (const row of rows!) {
          if (ownTracks.has(row[0]) || !manifest.tracks[row[0]]) continue;
          let stored = byTrack.get(row[0]);
          if (!stored) {
            stored = new Map();
            byTrack.set(row[0], stored);
          }
          if (!stored.has(key)) stored.set(key, row);
        }
      }
      const merged = own.slice();
      for (const [idx, stored] of byTrack) {
        const ds = datasetsById.get(manifest.tracks[idx].ds);
        const hit = readStored(renames, renameAuthorityOf(ds), GENE, (KEY) => stored.get(KEY));
        if (!hit) continue;
        if (hit.storedAs) storedAs.set(idx, hit.storedAs);
        merged.push(hit.value);
      }
      return merged;
    },
    (row, entry) => {
      const { logFC, pval, fdr, se } = decodeGeneRow(row);
      // A row without an effect size or a p-value is not a usable result; drop
      // it rather than fabricate a value. (Measured: 0 of 1,319,978 index rows
      // are missing either, so this is a guard, not a filter. `se` is the one
      // field that IS legitimately absent on some tracks — 110 rows — and it
      // stays null so those tracks plot a dot with no interval.)
      if (logFC === null || pval === null) return null;
      return geneRow({
        trackId: entry.trackId,
        label: entry.label,
        type: entry.type,
        logFC,
        fdr,
        pval,
        // Kept PER TRACK: the forest draws each track's OWN 95% CI whisker
        // from it. Nothing combines SEs across tracks or across datasets — the
        // studies are not interchangeable, so the report never pools them.
        se,
        // Read off the manifest, not computed: the generator already resolved
        // the QC flag, so this path never loads the meta.js isLowPower needs.
        lowPower: entry.lowPower,
        ...(storedAs.has(row[0]) ? { storedAs: storedAs.get(row[0]) } : {}),
      });
    },
  );
  return res && { gene, ...res };
}

/** One pathway across every pathway-capable dataset, from the index. Index-only
 *  like queryGeneViaIndex; the caller passes the pathway-capable datasets. */
export async function queryPathwayViaIndex(
  pathway: string,
  datasets: Dataset[],
): Promise<CrossDatasetPathwayReport | null> {
  let opened: QueryIndex | null = null;
  const res = await runIndexQuery<PathwayIndexRow, PathwayTrackRow>(
    datasets,
    (index) => { opened = index; return index.pathwayRows(pathway); },
    (row, entry, manifest) => {
      const { NES, padj, pval, size, dbIdx } = decodePathwayRow(row);
      // pval is required too: `pval ?? 0` would render a missing p-value as
      // maximally significant. The full-download path never emits such a row,
      // so dropping it keeps the fast and slow paths answering alike.
      if (NES === null || padj === null || pval === null) return null;
      return pathwayRow({
        trackId: entry.trackId,
        label: entry.label,
        type: entry.type,
        NES,
        padj,
        pval: pval ?? 0,
        size,
        db: (manifest.dbNames[dbIdx] ?? '') as DbName,
      });
    },
  );
  if (!res) return null;
  // A study whose pathway blocks the builder refused has no pathway rows in the
  // index; left alone it would read as a pathway found in no track. As on the
  // full-download path, a study with no rows and a refused track is unreadable,
  // and for good: the index answers the same until it is rebuilt.
  const refused = new Set((opened as QueryIndex | null)?.manifest.refusedPathwayTracks ?? []);
  if (refused.size > 0 && opened) {
    const index: QueryIndex = opened;
    for (const group of res.groups) {
      const count = index.tracksOf(group.dataset.id).filter(({ idx }) => refused.has(idx)).length;
      if (count === 0) continue;
      // As on the full-download path: a refused track is counted whether or
      // not the study has rows.
      Object.assign(group, { failedTracks: count, retryable: false });
      // Unreadable only when every track was refused; otherwise partial, as on
      // the full-download path, whether or not the read tracks hold the pathway.
      if (count === index.tracksOf(group.dataset.id).length) group.error = true;
    }
  }
  return { pathway, ...res };
}

export async function queryGeneAcrossDatasets(
  gene: string,
  opts: QueryGeneOptions = {},
): Promise<CrossDatasetGeneReport> {
  const datasets = opts.datasets || listDatasets();
  // Match case-insensitively so a human/macaque symbol (POMC, LEPR) resolves
  // against mouse nomenclature (Pomc, Lepr) and vice versa. Casing is the
  // dominant cross-species mismatch; symbol-level ortholog mapping is a later
  // refinement, not needed for the common feeding/obesity genes.
  const GENE = String(gene).toUpperCase();

  // Fast path: 2 small requests instead of ~100 track bundles (284 MB). Falls
  // through to the full download when the index is not deployed.
  const fromIndex = await queryGeneViaIndex(GENE, datasets).catch(() => null);
  if (fromIndex) return { ...fromIndex, gene };

  const renames = await loadSymbolRenames().catch(() => null);

  // loadTrack resolves the SLIM track bundle — FGSEA pathways live in a sibling
  // — so the gene query never downloads the pathway tax.
  const { total, loaded, groups, readTracks } = await runTrackQuery<TrackRow>(
    datasets,
    opts.onProgress,
    async ({ ds, meta: m, trackId }, { contrast, tick }) => {
      const raw = await loadTrack(ds, trackId);
      tick();
      // The same one-row-per-track rule as the index path (Renamed symbols);
      // of two rows that differ only by case, the first answers. One pass
      // collects the first row for the queried symbol and every partner, so
      // a large rename group does not rescan the table once per member.
      const authority = renameAuthorityOf(ds);
      const wanted = new Set([GENE, ...storedPartnerKeys(renames, GENE, [ds])]);
      const first = new Map<string, GeneDERecord>();
      // The track is in hand and the session keeps it: the bundle is cached
      // once its global is set, before anything checks its shape, and never
      // replaced. The scan makes no request, so one that throws on the table
      // (not a list, a row that is not a record) throws the same on every
      // retry. Only a failed load above is worth another try.
      try {
        for (const x of strictDeTableFor(raw, contrast?.id, getActiveContrast(ds)?.id)) {
          if (!x.gene) continue;
          const KEY = x.gene.toUpperCase();
          if (wanted.has(KEY) && !first.has(KEY)) {
            first.set(KEY, x);
            // The queried symbol's own row answers whatever partners follow.
            if (KEY === GENE || first.size === wanted.size) break;
          }
        }
      } catch {
        throw new TrackUnreadable(`${ds.id}/${trackId}: the DE table could not be read`, false);
      }
      const hit = readStored(renames, authority, GENE, (KEY) => first.get(KEY));
      if (!hit) return null;
      const { value: d, storedAs } = hit;
      return geneRow({
        trackId,
        label: m.labels?.[trackId] || trackId,
        type: m.types?.[trackId] || '',
        logFC: d.logFC,
        fdr: typeof d.FDR === 'number' ? d.FDR : null,
        pval: d.PValue,
        se: typeof d.se === 'number' ? d.se : null,
        // Computed here, unlike the index path: this path has the dataset meta
        // in hand, so it reads the QC flags directly.
        lowPower: isLowPower(m.qcFlags?.[trackId]),
        ...(storedAs ? { storedAs } : {}),
      });
    },
  );

  // As in the pathway query: a study with a track read (even one without the
  // gene) and a track that failed is partial, not unreadable. failedTracks says
  // how many were not read, and the report names them.
  groups.forEach((group, i) => { if (group.error && (readTracks?.[i] ?? 0) > 0) delete group.error; });
  return { gene, total, loaded, groups };
}

// ── Cross-dataset PATHWAY query (the FGSEA analog of queryGeneAcrossDatasets) ──
// One pathway's enrichment (NES/padj) across every track of every PATHWAY-CAPABLE
// dataset. FGSEA is now computed for both macaque (per cell population) and the
// mouse datasets (scripts/run_mouse_fgsea.R), so this resolves across the whole
// resource; gs_names are MSigDB-standard so they join across species.

export interface QueryPathwayOptions {
  datasets?: Dataset[];
  onProgress?: (loaded: number, total: number) => void;
}

export async function queryPathwayAcrossDatasets(
  pathway: string,
  opts: QueryPathwayOptions = {},
): Promise<CrossDatasetPathwayReport> {
  const all = opts.datasets || listDatasets();
  const datasets = all.filter((d) => d.supportsPathways);
  // Pathway tokens are species-stable MSigDB gs_names (HALLMARK_…, GOBP_…), so a
  // case-insensitive exact match is enough; no ortholog mapping needed.
  const NAME = String(pathway).toUpperCase();

  // Fast path — as above. Replaces ~93 MB of pathway siblings, 45% of which is
  // the leadingEdge gene lists this query never reads.
  const fromIndex = await queryPathwayViaIndex(NAME, datasets).catch(() => null);
  if (fromIndex) return { ...fromIndex, pathway };

  // Loads ONLY the pathway sibling (track_<id>.pathways.js) — not the full
  // track — so the pathway query never pays the per-gene CPM/DE tax.
  const { total, loaded, groups, readTracks } = await runTrackQuery<PathwayTrackRow>(
    datasets,
    opts.onProgress,
    async ({ ds, meta: m, trackId }, { contrast, tick }) => {
      const db = await loadPathways(ds, trackId);
      tick();
      // No sibling read for a pathway-capable study is not "pathway absent":
      // the table was never read. A failed request may succeed next time; a
      // value the session has cached (a miss, or null) will not.
      if (db === null && ds.supportsPathways) {
        throw new TrackUnreadable(`${ds.id}/${trackId}: the pathway table could not be read`,
          !optionalBundleSettled(resolvePathwayUrl(ds, trackId)));
      }
      const rec = findPathway(db, ds, contrast?.id, NAME);
      if (!rec) return null;
      return pathwayRow({
        trackId,
        label: m.labels?.[trackId] || trackId,
        type: m.types?.[trackId] || '',
        NES: rec.NES,
        padj: rec.padj,
        pval: rec.pval,
        size: rec.size,
        db: rec.db,
      });
    },
  );

  // Unreadable means no track was read. A study with a track read (even one
  // without the pathway) and a track that failed is partial: absent from what
  // was read, unknown in the rest, which failedTracks says.
  groups.forEach((group, i) => { if (group.error && (readTracks?.[i] ?? 0) > 0) delete group.error; });
  return { pathway, total, loaded, groups };
}

// Find a gs_name across all DBs of a pathway sibling, tagging it with its DB.
// Equivalent to scanning the old getPopData(...).allPathways (which flattened the
// same per-DB record arrays), but without building the whole popData transform.
// Contrast resolution follows the strict default-witness rule, which lives in
// rawTrack.strictSiblingPathwaysFor next to its gene-side twin.
function findPathway(
  sibling: PathwaySibling | null,
  dataset: Dataset,
  contrastId: string | undefined,
  NAME: string,
): (PathwayRecord & { db: DbName }) | null {
  // Nullish, not falsy: a file holding false, 0 or "" is a malformed sibling
  // (strictSiblingBlockFor), not an absent one, as the index builder reads it.
  if (sibling == null || !contrastId) return null;
  // A cached value that is no sibling at all reads the same on every retry.
  const selected = strictSiblingBlockFor(sibling, contrastId, getActiveContrast(dataset)?.id);
  if (selected === 'malformed') throw new TrackUnreadable(`${dataset.id}: the pathway file is not a pathway sibling`, false);
  const { db } = selected;
  if (!db) return null;
  // The same block check as a track's own pathway table (rawTrack), so the
  // report never lists a row its track's preview refuses to show. A refused
  // block is a table that could not be read, not a search that found nothing:
  // thrown, runTrackQuery counts the track as failed, and a study left with no
  // rows is flagged as unreadable rather than as "not present".
  if (!isPathwayBlock(db)) throw new TrackUnreadable(`${dataset.id}: the pathway table does not match the dataset contract`, false);
  for (const [dbName, recs] of Object.entries(db) as Array<[DbName, PathwayRecord[] | undefined]>) {
    if (!recs) continue;
    const rec = recs.find((p) => p.pathway.toUpperCase() === NAME);
    if (rec) return { ...rec, db: dbName };
  }
  return null;
}

/**
 * Gene symbols across the corpus, for the Gene Explorer's search autocomplete.
 *
 * The gene-side sibling of `loadPathwayIndex`, and deliberately thinner: there
 * is no per-dataset fan-out to fall back on. The pathway version can rebuild its
 * union from each dataset's tiny gs_name manifest, but the gene equivalent would
 * mean downloading every track bundle in the corpus to list what is in them —
 * hundreds of megabytes to populate a suggestion list. So this returns [] when
 * the shared names file is unreachable, and the search box stays usable with no
 * suggestions rather than becoming expensive.
 *
 * SUGGESTIONS ARE NOT THE VOCABULARY. The names file is built from each
 * dataset's DEFAULT track, while the query index spans every track — so a
 * few hundred symbols detected only in a non-default cell population are
 * queryable but never suggested. Callers must let a typed symbol through
 * whether or not it appears here.
 */
export async function loadGeneIndex(): Promise<string[]> {
  const index = await openQueryIndex().catch(() => null);
  if (!index) return [];
  return (await index.geneNames().catch(() => null)) ?? [];
}

// Union of pathway gs_names across pathway-capable datasets, for the pathway
// search autocomplete. Reads each dataset's tiny gs_name manifest (pathways_index.js)
// — NOT a full track — so the autocomplete is cheap to warm.
export async function loadPathwayIndex(opts: { datasets?: Dataset[] } = {}): Promise<string[]> {
  const datasets = (opts.datasets || listDatasets()).filter((d) => d.supportsPathways);
  // One 222 KB file instead of 41 requests totalling 5.52 MB, whose union this
  // already is. Falls through to the per-dataset fan-out when absent.
  //
  // The manifest fetch is not extra work in practice: it is 11 KB, cached for the
  // session, and the pathway query that follows this autocomplete needs it
  // anyway. It is required here because the names file lives under the build-id
  // prefix, which only the manifest knows.
  const index = await openQueryIndex().catch(() => null);
  const shared = index ? await index.pathwayNames().catch(() => null) : null;
  if (shared) return shared;
  const set = new Set<string>();
  const lists = await Promise.all(
    datasets.map((ds) => loadPathwayIndexForDataset(ds).catch(() => [] as string[])),
  );
  for (const list of lists) for (const name of list) set.add(name);
  return [...set].sort();
}
