// The raw-track back-compat reader: the single place the LEGACY bundle shapes
// are spelled out.
//
// A track bundle has been generated in more than one shape over the life of the
// resource, and every reader has to know the same two rules:
//
//   1. DE table — multi-contrast bundles carry `deByContrast` keyed by contrast
//      id; older single-contrast bundles carry only `de`.
//   2. Per-group sample ids — the migration added `meta.groupSamples`; older
//      macaque bundles carry only the `normalSamples` / `obeseSamples` pair.
//
// Both rules used to be hand-spelled twice each (buildPopData + the cross-dataset
// fallback path; buildPopData + sampleIds), which is how a comment in sampleIds
// came to say it "mirrors buildPopData's groupSamples resolution" — a mirror
// nothing enforced. They resolve here instead.
//
// What deliberately stays at the CALL SITES: the default for "this track states
// nothing". `groupSamplesOf` returns null for that case rather than inventing a
// record, because the two callers genuinely disagree about what nothing means —
// buildPopData yields the two empty macaque arms (popData.groupSamples is
// non-optional and its consumers index it by group key), while the QC tab's
// reader yields `{}` (it enumerates the record). Folding either default in here
// would silently change the other surface.

import { DB_NAMES } from './constants';
import type { GeneDERecord, PathwayDatabase, PathwaySibling, RawTrack } from '../types';

/**
 * The DE table a track exposes for one contrast.
 *
 * Prefers the active contrast's `deByContrast` entry and falls back to the
 * legacy single-contrast `de`. `[]` when the track states neither — a malformed
 * or pathway-only bundle must not crash a `.map`, and both call sites already
 * coalesced to the empty table.
 */
export function deTableFor(
  raw: RawTrack | null | undefined,
  contrastId: string | undefined,
): GeneDERecord[] {
  return (contrastId ? raw?.deByContrast?.[contrastId] : undefined) ?? raw?.de ?? [];
}

/**
 * The STRICT twin of `deTableFor` (DATASET_CONTRACT.md): legacy `de` is the
 * REGISTERED DEFAULT's table, so only the registered default contrast may fall
 * back to it. A non-default contrast must be witnessed explicitly in
 * `deByContrast`, and no contrast at all yields the empty table — never a
 * guess. Residual: a bundle predating a registry default swap is
 * indistinguishable from a fresh one here; that staleness is the manifest
 * freshness check's job, not this reader's.
 */
export function strictDeTableFor(
  raw: RawTrack | null | undefined,
  contrastId: string | undefined,
  registeredDefaultId: string | undefined,
): GeneDERecord[] {
  if (!contrastId) return [];
  const explicit = raw?.deByContrast?.[contrastId];
  if (explicit) return explicit;
  return contrastId === registeredDefaultId ? raw?.de ?? [] : [];
}

/**
 * The per-group sample ids a track declares, or null when it declares none.
 *
 * Prefers the migration-added `meta.groupSamples`; else derives the record from
 * the legacy `normalSamples` / `obeseSamples` pair. Null — never a fabricated
 * record — is what lets each caller keep its own "nothing declared" default
 * (see the module note).
 */
export function groupSamplesOf(raw: RawTrack | null | undefined): Record<string, string[]> | null {
  const meta = raw?.meta;
  if (!meta) return null;
  if (meta.groupSamples) return meta.groupSamples;
  if (meta.normalSamples || meta.obeseSamples) {
    return { normal: meta.normalSamples ?? [], obese: meta.obeseSamples ?? [] };
  }
  return null;
}

// ── Pathway sibling shapes (rule 3, added with the multi-contrast bundles) ────
// A sibling bundle is either a plain PathwayDatabase (legacy single-contrast)
// or the wrapper `{ default, byContrast }` (see the PathwaySibling type). The
// two accessors below are the sanctioned shape-sniff for consumers that want
// the resolved blocks (track hydration); strictSiblingPathwaysFor is the
// sanctioned STRICT resolution (crossDataset.findPathway and
// build_query_index.mts), which those permissive accessors cannot express.

/** The default contrast's pathway block of a sibling value; null when absent. */
export function siblingDefaultPathways(v: PathwaySibling | null | undefined): PathwayDatabase | null {
  if (!v) return null;
  return 'byContrast' in v ? v.default ?? null : v;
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
 * Whether a value is a pathway block the app may show: an object whose
 * databases, where present, are lists of whole pathway rows. A database may be
 * absent, but one that is present must be a list: `[]` is a database read with
 * no rows, while `null` was never a list, and accepting it would let the block
 * pass as a read, empty table. Every key must be one of the known databases:
 * the readers that walk a block's entries (the cross-dataset query, the index
 * builder) would otherwise report rows under a key this check never looked at
 * and the track's own table never shows. So an empty object is an empty block,
 * and a wrapper missing its `byContrast` (keys `default`, ...) is no block. Every app reader of a sibling block goes through this
 * (readSiblingBlocks, and the cross-dataset query's strict lookup).
 */
export function isPathwayBlock(v: unknown): v is PathwayDatabase {
  if (!isPlainObject(v)) return false;
  // Remembered by identity: the bundle seam hands out the same cached block on
  // every read, and a full-download pathway search scans every track's block,
  // so each is checked once per session rather than once per search.
  const known = checkedBlocks.get(v);
  if (known !== undefined) return known;
  const ok = Object.keys(v).every((key) => (DB_NAMES as readonly string[]).includes(key))
    && DB_NAMES.every((db) => !(db in v) || (Array.isArray(v[db]) && (v[db] as unknown[]).every(isPathwayRow)));
  checkedBlocks.set(v, ok);
  return ok;
}

// Blocks are read-only once loaded (only their track is hydrated, never the
// block), so a verdict per object stays true.
const checkedBlocks = new WeakMap<object, boolean>();

/**
 * A sibling value's blocks that the app may attach to a track: the default
 * block and the per-contrast blocks, each validated on its own (the contract
 * stores them separately), so one malformed block costs only its contrast.
 * `malformed` says a block was present but refused, or the value could not be
 * read at all. Both the lazy hydration (trackData) and the eager seed
 * (explorerStore) attach through this.
 */
export function readSiblingBlocks(sibling: unknown): {
  defaultBlock: PathwayDatabase | null;
  byContrast: Record<string, PathwayDatabase> | null;
  malformed: boolean;
} {
  let rawDefault: unknown;
  let rawByContrast: unknown;
  try {
    rawDefault = siblingDefaultPathways(sibling as PathwaySibling | null | undefined);
    rawByContrast = siblingPathwaysByContrast(sibling as PathwaySibling | null | undefined);
  } catch {
    return { defaultBlock: null, byContrast: null, malformed: true };
  }
  const defaultBlock = isPathwayBlock(rawDefault) ? rawDefault : null;
  const kept = isPlainObject(rawByContrast)
    ? Object.entries(rawByContrast).filter((entry): entry is [string, PathwayDatabase] => isPathwayBlock(entry[1]))
    : [];
  const malformed = (rawDefault != null && defaultBlock === null)
    || (rawByContrast != null && (!isPlainObject(rawByContrast) || kept.length < Object.keys(rawByContrast).length));
  return { defaultBlock, byContrast: kept.length > 0 ? Object.fromEntries(kept) : null, malformed };
}

/** The non-default per-contrast pathway blocks of a sibling value; null on legacy shapes. */
export function siblingPathwaysByContrast(
  v: PathwaySibling | null | undefined,
): Record<string, PathwayDatabase> | null {
  return v && 'byContrast' in v ? v.byContrast ?? null : null;
}

/**
 * How strictSiblingPathwaysFor arrived at its block — callers audit on this.
 *
 * `explicit` is the only one whose contrast attribution the BYTES witness: the
 * block was keyed by the requested contrast id. The other two serving sources
 * are unverifiable-by-content and exist so callers can say so out loud —
 * `legacy-default` (a wrapper's unkeyed `default` block) and `legacy-plain` (a
 * whole sibling predating the wrapper, which names no contrast at all).
 */
export type StrictSiblingSource = 'explicit' | 'legacy-default' | 'legacy-plain' | 'refused';

/**
 * The STRICT default-witness resolution of a pathway sibling for one contrast
 * (DATASET_CONTRACT.md): a wrapper's `default` block IS the registered
 * default's table and `byContrast` carries the non-defaults, so a non-default
 * contrast must be witnessed explicitly in `byContrast`, while the registered
 * default may fall back to `default` ('legacy-default' — the contract shape
 * deliberately does NOT repeat the default inside `byContrast`, and the block
 * carries no contrast id, so attribution is unverifiable-by-content). A plain
 * legacy sibling serves only the registered default, reported as
 * 'legacy-plain': it names no contrast either, so its attribution is exactly
 * as unverifiable as a wrapper's default block and callers must be able to
 * audit it the same way. When NEITHER side names a contrast (an unregistered
 * caller, both ids undefined) the plain shape still serves, matching the query
 * index's treatment of legacy bundles. Wrapper fallback additionally requires a
 * named contrast, so an unregistered caller is 'refused' there.
 */
/**
 * strictSiblingPathwaysFor over a value read from a file, which may be
 * anything. 'malformed' when it is not a sibling the contract allows: not an
 * object, or a wrapper whose `byContrast` is not an object (`{ byContrast:
 * null }` would otherwise throw a TypeError mid-selection). null and undefined
 * are no sibling, as strictSiblingPathwaysFor reads them. The selected block
 * still goes through isPathwayBlock. Both the cross-dataset pathway query and
 * the index builder select through this, so they classify a value alike.
 */
export function strictSiblingBlockFor(
  sibling: unknown,
  contrastId: string | undefined,
  registeredDefaultId: string | undefined,
): { db: PathwayDatabase | null; source: StrictSiblingSource } | 'malformed' {
  if (sibling === null || sibling === undefined) return strictSiblingPathwaysFor(null, contrastId, registeredDefaultId);
  if (!isPlainObject(sibling)) return 'malformed';
  if ('byContrast' in sibling && !isPlainObject(sibling.byContrast)) return 'malformed';
  return strictSiblingPathwaysFor(sibling as PathwaySibling, contrastId, registeredDefaultId);
}

export function strictSiblingPathwaysFor(
  sibling: PathwaySibling | null | undefined,
  contrastId: string | undefined,
  registeredDefaultId: string | undefined,
): { db: PathwayDatabase | null; source: StrictSiblingSource } {
  if (!sibling) return { db: null, source: 'refused' };
  if ('byContrast' in sibling) {
    const explicit = contrastId ? sibling.byContrast[contrastId] : undefined;
    if (explicit) return { db: explicit, source: 'explicit' };
    if (contrastId && contrastId === registeredDefaultId && sibling.default) {
      return { db: sibling.default, source: 'legacy-default' };
    }
    return { db: null, source: 'refused' };
  }
  if (contrastId === registeredDefaultId) return { db: sibling, source: 'legacy-plain' };
  return { db: null, source: 'refused' };
}
