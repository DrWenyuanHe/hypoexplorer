// The track-data seam: the single place a (dataset, trackId) becomes a loaded
// track, and the single place a loaded track becomes popData.
//
// Before this module, getting one popData with pathways meant knowing FIVE
// modules and an ordering that existed nowhere as code:
//
//   loadTrack(ds, id) -> loadPathways(ds, id) -> raw.pathways = pw
//     -> invalidatePopData(raw) -> getPopData(raw, ds, contrast)
//
// It was implemented once (App.tsx) and skipped in part by both other callers:
// the former cross-dataset compare never ran the pathway hop, and CompareTab called
// getPopData with neither dataset nor contrast — so it silently rendered the
// DEFAULT contrast via buildPopData's old macaque fallback. Both are now
// unrepresentable: the pathway policy is a required argument, and popDataFor
// requires the dataset.
//
// Contract:
//   loadTrackData(dataset, trackId, { pathways }) -> Promise<LoadedTrack>
//   popDataFor(raw, dataset, contrast)            -> PopData | null
//
// Deliberately NO contrast in the load call. popData is a render-time read, not
// a load-time product: the pathway sibling can land after the user has switched
// contrast, so anything the load path pre-built would be stale on arrival. The
// hydration signal says "re-read", never "here is your popData".

import { loadTrack, loadPathways } from './loadTrack';
import { resolvePathwayUrl } from './bundleLocators';
import { optionalBundleSettled } from './bundleSource';
import { DB_NAMES } from './constants';
import { siblingDefaultPathways, siblingPathwaysByContrast } from './rawTrack';
import { getPopData, invalidatePopData } from './popCache';
import type { Dataset, PathwayDatabase, PopData, RawTrack, ResolvedContrast } from '../types';

/**
 * Whether the pathway sibling bundle (track_<id>.pathways.js) is wanted.
 *
 * REQUIRED, with no default, so "this view has no pathways" is a stated choice
 * rather than an omission. The cross-dataset GENE query must never download it
 * — keeping that payload off the gene path is the reason the sibling bundle
 * exists (see loadTrack.ts).
 */
export type PathwayPolicy = 'include' | 'omit';

export interface LoadedTrack {
  /**
   * The raw bundle object. Stable for the session — loadTrack's "raw track
   * never replaced" invariant is what popCache's WeakMap key depends on.
   *
   * Read-only by convention. The pathway hydration below is the ONLY sanctioned
   * mutation of it, and it lives inside this module.
   */
  raw: RawTrack;
  /**
   * Settles when the pathway sibling has been hydrated onto `raw`.
   *
   * Resolves the (same) raw when there is something new to see — re-read via
   * popDataFor at whatever contrast is CURRENT — and null when there is not:
   * pathways omitted, dataset has none, bundle already carried them, or the
   * sibling is absent. Never rejects, so a caller may ignore it entirely
   * without producing an unhandled rejection.
   */
  pathwaysReady: Promise<RawTrack | null>;
  /**
   * Settles with the pathway sibling: false when it was read or not wanted;
   * otherwise why none was read. 'retryable': the request failed or the file
   * is absent (a script tag cannot tell the two apart), and asking again may
   * read it. 'final': the file loaded without its global, a miss the bundle
   * seam caches, so asking again cannot. Either way a view must not report the
   * track as having no enrichment results: nobody read its table. Never rejects.
   */
  pathwaysUnreadable: Promise<PathwaysUnread>;
}

/** Why a wanted pathway sibling was not read, or false when nothing went unread. */
export type PathwaysUnread = false | 'retryable' | 'final';

interface Hydration { reread: RawTrack | null; unreadable: PathwaysUnread }

const NOTHING_TO_REREAD: Promise<Hydration> = Promise.resolve({ reread: null, unreadable: false });

/**
 * Load a track's bundle and, per policy, hydrate its pathway sibling.
 *
 * Resolves as soon as the DE/CPM bundle is ready — pathway hydration continues
 * in the background behind `pathwaysReady`, so first paint is never blocked on
 * the pathway payload.
 *
 * Rejects if the track bundle itself fails (same as loadTrack). Pathway
 * failures are graceful and surface as `pathwaysReady -> null`.
 */
export async function loadTrackData(
  dataset: Dataset,
  trackId: string,
  opts: { pathways: PathwayPolicy },
): Promise<LoadedTrack> {
  const raw = await loadTrack(dataset, trackId);
  const hydration = hydratePathways(dataset, trackId, raw, opts.pathways);
  return {
    raw,
    pathwaysReady: hydration.then((h) => h.reread),
    pathwaysUnreadable: hydration.then((h) => h.unreadable),
  };
}

function hydratePathways(
  dataset: Dataset,
  trackId: string,
  raw: RawTrack,
  policy: PathwayPolicy,
): Promise<Hydration> {
  if (policy === 'omit') return NOTHING_TO_REREAD;
  if (!dataset.supportsPathways) return NOTHING_TO_REREAD;
  // The bundle already carries pathways (eager default track; test fixtures) —
  // the first popData build already exposes allPathways, so there is nothing to
  // re-read.
  if (raw.pathways) return NOTHING_TO_REREAD;

  return loadPathways(dataset, trackId)
    .then((sibling): Hydration => {
      // A concurrent load may have hydrated it first. Either way the transform
      // cache has been dropped, so the caller still needs to re-read.
      if (raw.pathways) return { reread: raw, unreadable: false };
      // Nothing usable. A value the seam has cached (a miss, or a global set to
      // null) answers the same on every later read; only a failed fetch can
      // change on another request.
      if (!sibling) {
        return { reread: null, unreadable: optionalBundleSettled(resolvePathwayUrl(dataset, trackId)) ? 'final' : 'retryable' };
      }
      // The sibling is either a plain block (legacy) or the multi-contrast
      // wrapper; hydrate BOTH fields buildPopData reads. The default block
      // lands on raw.pathways (the fallback for the default contrast), the
      // per-contrast blocks on raw.pathwaysByContrast.
      //
      // The bundle seam has cached this value as a successful load, so a part
      // that is not a pathway block is the same on every later read. Each
      // block is checked on its own (the contract stores them separately): a
      // valid one is attached, a malformed one never is, so buildPopData and
      // the views never meet it and its contrast reads as having no table.
      // When nothing usable remains the sibling is unread for good, never
      // worth a retry. Only a fetch that failed (the catch below) is retryable.
      let rawDefault: unknown;
      let rawByContrast: unknown;
      try {
        rawDefault = siblingDefaultPathways(sibling);
        rawByContrast = siblingPathwaysByContrast(sibling);
      } catch {
        return { reread: null, unreadable: 'final' };
      }
      const defaultBlock = isPathwayBlock(rawDefault) ? rawDefault : null;
      const byContrast = isPlainObject(rawByContrast)
        ? Object.fromEntries(Object.entries(rawByContrast).filter(([, block]) => isPathwayBlock(block))) as Record<string, PathwayDatabase>
        : null;
      const usable = defaultBlock !== null || (byContrast !== null && Object.keys(byContrast).length > 0);
      const malformed = (rawDefault != null && defaultBlock === null)
        || (rawByContrast != null && (byContrast === null || Object.keys(byContrast).length < Object.keys(rawByContrast as object).length));
      if (!usable) {
        // A sibling read with no block at all holds no table; one whose blocks
        // were all malformed was not read in any useful sense.
        return { reread: null, unreadable: malformed ? 'final' : false };
      }
      if (defaultBlock) raw.pathways = defaultBlock;
      if (byContrast && Object.keys(byContrast).length > 0) raw.pathwaysByContrast = { ...raw.pathwaysByContrast, ...byContrast };
      // Drops EVERY cached contrast transform for this raw, not just the one
      // that happens to be on screen — the pathway table is per-contrast, so a
      // narrower invalidation would leave the others serving pathway-less
      // popData forever. Do not "optimize" this to a single contrast.
      invalidatePopData(raw);
      return { reread: raw, unreadable: false };
    })
    // The sibling's fetch itself failed: another request may succeed.
    .catch((): Hydration => ({ reread: null, unreadable: raw.pathways ? false : 'retryable' }));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Whether a value is a whole PathwayRecord: a named pathway with finite pval,
 * padj, NES and size, and a leading edge that is a list of symbols. Every
 * field is required because each has a reader that fails or lies without it:
 * the pathway export joins `leadingEdge`, and the Pathway Explorer's FDR
 * filter reads a null `padj` as 0, a significant row. Every published sibling
 * meets this (all 162 studies' default tracks, 855,129 rows, checked
 * 2026-12-01): the builder keeps only rows with finite pval, padj and NES.
 */
function isPathwayRow(v: unknown): boolean {
  if (!isPlainObject(v) || typeof v.pathway !== 'string') return false;
  if (!isFiniteNumber(v.pval) || !isFiniteNumber(v.padj) || !isFiniteNumber(v.NES) || !isFiniteNumber(v.size)) return false;
  return Array.isArray(v.leadingEdge) && v.leadingEdge.every((g) => typeof g === 'string');
}

/**
 * Whether a value has the shape buildPopData reads from a pathway block: an
 * object whose databases, where present, are lists of whole pathway rows. A
 * database may be absent, but one that is present must be a list: `[]` is a
 * database read with no rows, while `null` was never a list, and accepting it
 * would let the block pass as a read, empty table. An empty object is an
 * empty block; a nonempty one naming no database (a wrapper missing its
 * `byContrast`, say) is not a block at all.
 */
function isPathwayBlock(v: unknown): v is PathwayDatabase {
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v);
  if (keys.length > 0 && !DB_NAMES.some((db) => db in v)) return false;
  return DB_NAMES.every((db) => !(db in v) || (Array.isArray(v[db]) && (v[db] as unknown[]).every(isPathwayRow)));
}

/**
 * The transformed view of one loaded track, memoized per (raw, dataset,
 * contrast). Synchronous: safe to call from a render/useMemo.
 *
 * `dataset` is required. It selects the expression unit and decides whether
 * pathways are flattened, so an omitted one used to mean "silently transform
 * this as if it were the macaque atlas".
 */
export function popDataFor(
  raw: RawTrack | null | undefined,
  dataset: Dataset,
  contrast: ResolvedContrast | null,
): PopData | null {
  return getPopData(raw, dataset, contrast);
}
