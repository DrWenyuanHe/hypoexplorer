// Recognize dataset bundles restored from the public data release.
//
// The hypoexplorer-data release that `pnpm run fetch:data` (and `data:offline`)
// restores is reduced: every KEGG collection is an empty list, KEGG names are
// gone from the pathway indexes, and the fields listed in withheldBundleFields.mts
// (the macaque per-animal CPM, the CircaDB per-sample values of two studies) are
// emptied (docs/DEVELOPMENT.md). Those bundles run the app offline, but
// uploading them to R2 would replace the full production bundles with them.
//
// Independent signs, so one surviving is enough:
// - the marker fetch:data writes beside the bundles (a dotfile, never uploaded);
// - the KEGG_NOT_INCLUDED.md note the release adds to public/datasets/;
// - a bundle a withheld-field rule covers whose field is present and empty;
// - a dataset whose pathway bundles hold KEGG collections and every one is
//   empty. Every dataset of the full corpus has KEGG results (no full
//   pathway bundle holds an empty KEGG collection), so this is checked per
//   dataset, including for a single-dataset upload (`--only`).
// The two path-based signs apply to every upload, whatever its scope; the
// content signs cover exactly the datasets the upload publishes.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { getDataset } from '../../src/data/datasets';
import { datasetBundlePaths, readOptionalJsonp } from './bundleReader.mjs';
import { WITHHELD_BUNDLE_FIELDS, type WithheldBundleField } from './withheldBundleFields.mjs';

/** Written by fetch:data, relative to public/. Dotfiles are never uploaded. */
export const PUBLIC_RELEASE_MARKER = 'datasets/.public-data-release.json';
/** Added by the release, relative to public/. */
export const KEGG_NOTE = 'datasets/KEGG_NOT_INCLUDED.md';

export interface ReducedBundleScope {
  /** Only this dataset's bundles are being published (`upload:bundles --only`). */
  only?: string | null;
}

/** A withheld-field rule resolved to the one dataset directory it covers. */
interface ResolvedRule {
  rule: WithheldBundleField;
  datasetId: string;
  /** Which bundle locator names the files: `track_<id>.js` or `timeseries_<id>.js`. */
  kind: 'track' | 'timeSeries';
  pattern: RegExp;
  optional: RegExp[];
}

const RULE_GLOB = /^public\/datasets\/([^/*]+)\/([^/]+)$/;
const KINDS: Record<string, ResolvedRule['kind']> = { 'track_*.js': 'track', 'timeseries_*.js': 'timeSeries' };
const nameRegExp = (glob: string) => new RegExp(`^${glob.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);

function splitGlob(glob: string): { datasetId: string; name: string } {
  const match = RULE_GLOB.exec(glob);
  if (!match) throw new Error(`withheld-field glob ${glob}: expected public/datasets/<id>/<file name>`);
  return { datasetId: match[1], name: match[2] };
}

/** Every withheld-field rule, resolved; throws for one the guard cannot check. */
export function resolveWithheldRules(rules: readonly WithheldBundleField[] = WITHHELD_BUNDLE_FIELDS): ResolvedRule[] {
  const resolved: ResolvedRule[] = [];
  for (const rule of rules) {
    for (const glob of rule.files) {
      const { datasetId, name } = splitGlob(glob);
      const kind = KINDS[name];
      if (!kind) throw new Error(`withheld-field glob ${glob}: the upload guard checks only track_*.js and timeseries_*.js`);
      const optional = (rule.optional ?? []).map((other) => {
        const split = splitGlob(other);
        if (split.datasetId !== datasetId) throw new Error(`withheld-field glob ${other}: not in datasets/${datasetId}`);
        return nameRegExp(split.name);
      });
      resolved.push({ rule, datasetId, kind, pattern: nameRegExp(name), optional });
    }
  }
  return resolved;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** How many KEGG collections a pathway bundle's text holds, and how many are empty. */
export function keggCollections(text: string): { total: number; empty: number } {
  let total = 0;
  let empty = 0;
  for (const match of text.matchAll(/"KEGG"\s*:\s*\[\s*(\])?/g)) {
    total++;
    if (match[1]) empty++;
  }
  return { total, empty };
}

/**
 * Reasons to believe `publicRoot` (the checkout's public/) holds bundles from the
 * public data release. An empty list means none was found.
 */
export async function reducedBundleFindings(publicRoot: string, scope: ReducedBundleScope = {}): Promise<string[]> {
  if (scope.only != null && (!/^[A-Za-z0-9_.-]+$/.test(scope.only) || /^\.+$/.test(scope.only))) {
    throw new Error(`--only ${JSON.stringify(scope.only)}: expected a dataset id (one directory under public/datasets/)`);
  }
  const findings: string[] = [];
  const markerPath = path.join(publicRoot, PUBLIC_RELEASE_MARKER);
  if (existsSync(markerPath)) {
    let tag = '';
    try { tag = JSON.parse(await readFile(markerPath, 'utf8')).tag ?? ''; } catch { /* still a marker */ }
    findings.push(`public/${PUBLIC_RELEASE_MARKER} records a restore of the public data release${tag ? ` ${tag}` : ''} (pnpm run fetch:data)`);
  }
  if (existsSync(path.join(publicRoot, KEGG_NOTE))) {
    findings.push(`public/${KEGG_NOTE} is present; the public data release adds it beside its reduced bundles`);
  }

  const datasetsRoot = path.join(publicRoot, 'datasets');
  if (!existsSync(datasetsRoot)) return findings;

  for (const resolved of resolveWithheldRules()) {
    if (scope.only && scope.only !== resolved.datasetId) continue;
    const finding = await withheldFieldFinding(publicRoot, resolved);
    if (finding) findings.push(finding);
  }

  const reduced: string[] = [];
  let collections = 0;
  for (const entry of (await readdir(datasetsRoot, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || (scope.only && entry.name !== scope.only)) continue;
    let total = 0;
    let empty = 0;
    for (const name of await readdir(path.join(datasetsRoot, entry.name))) {
      if (!name.endsWith('.pathways.js')) continue;
      const counts = keggCollections(await readFile(path.join(datasetsRoot, entry.name, name), 'utf8'));
      total += counts.total;
      empty += counts.empty;
    }
    if (total > 0 && empty === total) {
      reduced.push(entry.name);
      collections += total;
    }
  }
  if (reduced.length) {
    const named = reduced.length > 5 ? `${reduced.slice(0, 5).join(', ')} and ${reduced.length - 5} more` : reduced.join(', ');
    findings.push(`${reduced.length} dataset${reduced.length === 1 ? ' has' : 's have'} every KEGG collection empty (${collections} in all: ${named}), as in the public release`);
  }
  return findings;
}

/**
 * Every bundle `resolved` covers that the upload would publish: the tracks
 * meta.js declares AND every matching file in the folder, since the uploader
 * walks the whole directory (a missing meta.js or an undeclared file must not
 * slip past the check). Each is named and parsed by the bundle reader; a
 * malformed or misplaced bundle throws (BundleReadError) rather than passing as
 * "not reduced": the upload stops on it in every mode.
 */
async function withheldFieldFinding(publicRoot: string, resolved: ResolvedRule): Promise<string | null> {
  const { rule, datasetId, kind, pattern, optional } = resolved;
  const dataset = getDataset(datasetId);
  if (!dataset) throw new Error(`${datasetId} is not in the dataset registry`);
  const paths = datasetBundlePaths(dataset, { publicRoot });
  const locate = (trackId: string) => (kind === 'track' ? paths.track(trackId) : paths.timeSeries(trackId));
  const meta = readOptionalJsonp<{ populations?: string[] }>(paths.meta.file, paths.meta.global);
  const trackIds = new Set(meta?.populations ?? []);
  if (existsSync(paths.dir)) {
    const prefix = kind === 'track' ? 'track_' : 'timeseries_';
    for (const name of (await readdir(paths.dir)).sort()) {
      if (!pattern.test(name) || optional.some((skip) => skip.test(name))) continue;
      const trackId = name.slice(prefix.length, -'.js'.length);
      if (path.resolve(locate(trackId).file) !== path.resolve(paths.dir, name)) {
        throw new Error(`datasets/${datasetId}/${name}: not a bundle its locator names; cannot check it`);
      }
      trackIds.add(trackId);
    }
  }
  let present = 0;
  let withheld = 0;
  for (const trackId of trackIds) {
    const bundle = locate(trackId);
    const payload = readOptionalJsonp<Record<string, unknown>>(bundle.file, bundle.global);
    if (!payload) continue;
    present++;
    if (typeof payload === 'object' && rule.field in payload && sameJson(payload[rule.field], rule.empty)) withheld++;
  }
  if (!withheld) return null;
  const files = kind === 'track' ? 'track' : 'time-series';
  return `${withheld} of ${present} datasets/${datasetId} ${files} bundles have an empty \`${rule.field}\` (${rule.label}), as the public release withholds it`;
}
