// Bulk-upload public/datasets/** to a Cloudflare R2 bucket via wrangler, so the
// HypoExplorer app can serve its data bundles off-origin instead of from the app
// host. Flip the app over by setting VITE_BUNDLE_BASE_URL to the bucket's public
// URL (see the BUNDLE_BASE comment in src/data/datasets.ts) — no code changes.
//
// Object keys mirror the app's request paths EXACTLY. The loaders fetch
//   `${bundleBaseUrl}/datasets/<id>/<file>`  (loadDatasetMeta.ts, loadTrack.ts)
// so a local file  public/datasets/<id>/<file>  must land at R2 key
//   datasets/<id>/<file>     ← key is relative to public/, NOT public/datasets/.
// A corrected study is the exception on both sides: datasets/<id>/<revision>/<file>
// (src/data/bundleRevisions.ts).
//
// Auth: Wrangler resolves/refreshes API or OAuth credentials; the current token
// is captured only in memory for the official metadata-list API. R2 read/write
// permission is required. The account comes from CLOUDFLARE_ACCOUNT_ID or the
// repository's wrangler.jsonc. S3 access keys are a different credential type.
//
// Usage:
//   pnpm run upload:bundles                      # upload public/{datasets,query,qc}
//   pnpm run upload:bundles --dry-run            # list keys, upload nothing
//   pnpm run upload:bundles --remote-dry-run     # compare origin metadata, 0 PUTs
//   pnpm run upload:bundles --expression-only    # new expression index + pointer
//   pnpm run upload:bundles --query-only         # new query index build + tracks.js pointer
//   pnpm run upload:bundles --env-file .env.cfdeploy # explicit Wrangler env
//   pnpm run upload:bundles --only macaque_snrna # one dataset subtree
//   pnpm run upload:bundles --only qc            # the QC report PDFs
//   pnpm run upload:bundles --skip-index-check   # skip the index/corpus verify
//   R2_BUCKET=other-bucket pnpm run upload:bundles   # override bucket name
//   R2_CONCURRENCY=4 pnpm run upload:bundles     # parallel uploads (default 8)
//   R2_PUT_ATTEMPTS=5 pnpm run upload:bundles    # tries per object PUT (default 3)
//   pnpm run upload:bundles --replace-in-place   # overwrite stored files, then purge the edge (see below)
//   pnpm run upload:bundles --replace-in-place --no-purge   # the same, purging by other means
//   pnpm run upload:bundles --allow-reduced-bundles  # publish bundles that look like the public release
//   pnpm run upload:bundles --hypomap-only       # the pinned HypoMap atlas alone
//   pnpm run upload:bundles --hypomap-human-only # the pinned human HYPOMAP atlas alone, once published
//   pnpm run upload:bundles --macaque-atlas-only # the pinned macaque atlas alone, once published
//   pnpm run upload:bundles --visium-only        # the pinned Visium section maps alone
// (pnpm passes a literal `--` through to the script, so do not add one.) Any other
// argument stops the run before any work (unknownUploadArgument), so a mistyped flag
// never becomes a full upload.
//
// HypoMap atlas: when public/hypomap/<tag>/ is installed (pnpm run fetch:hypomap,
// tag pinned in hypomap-release.json), a full upload also publishes it under
// hypomap/<tag>/, after verifying every file against the pinned manifest
// (scripts/lib/hypomapAtlas.mts). Only the pinned tag is read; other installed
// tags and temporary install directories are ignored. --hypomap-only publishes
// the atlas without the dataset, query and QC trees, and skips their checks.
// The atlas is versioned by tag, so every object is immutable. The .json.gz
// files are stored as-is with Content-Type application/gzip and no
// Content-Encoding: the app verifies their checksums on the gzip bytes and
// decompresses them itself. manifest.json follows the usual brotli rule below.
//
// Human HYPOMAP snRNA-seq and macaque atlas releases (hypomap-human-release.json
// under hypomap/<tag>/, macaque-atlas-release.json under macaque-atlas/<tag>/):
// never part of a full upload, installed or not. --hypomap-human-only and
// --macaque-atlas-only publish one alone, with the same checks, and refuse
// unless the release is in PUBLISHED_ATLAS_RELEASES (src/data/dataOriginLayout.ts),
// which only its approved go-live commit adds (docs/agent-context/delivery.md).
//
// Visium section maps: the same, for public/visium/<tag>/ (built by
// scripts/build_visium_maps.mts, tag and manifest pinned in visium-maps-release.json,
// checked by scripts/lib/visiumMaps.mts: every shard against the hash table). A
// full upload includes them when installed; --visium-only publishes them alone.
// Their .bin.gz and .bin files are stored as-is, like the atlas's .json.gz.
//
// Reduced bundles: the public data release (fetch:data, data:offline) empties
// every KEGG collection and the fields in scripts/lib/withheldBundleFields.mts
// (the macaque per-animal CPM, two CircaDB studies' per-sample values).
// Publishing it would replace the full production bundles, so the uploader
// refuses when it finds signs of it (scripts/lib/publicDataRelease.mts), in
// every mode including the dry runs; under --only the content checks cover
// that dataset. --allow-reduced-bundles overrides that, for a deliberate reduced
// publication or a reviewed false positive.
//
// Edge cache: every stored file but the two pointers is cached for a year, and the
// data host's cache rule ignores the query string, so ?v= does not separate
// releases at the edge. An upload therefore never changes a stored file: corrected
// study files go to a new address (src/data/bundleRevisions.ts, written by
// `pnpm run revise:bundles`), and the run stops before any write if a stored file
// other than a pointer would change. No purge is needed. --replace-in-place lifts
// that rule and then purges the changed keys by prefix (the whole host past 100
// prefixes), using CLOUDFLARE_EDGE_TOKEN (Cache Purge permission; read from the
// environment, --env-file or .env.local); it refuses to start without the token
// unless --no-purge is given, and exits non-zero if the purge fails.
// docs/runbooks/EDGE_PROTECTION.md.
//
// Bundles are loaded as classic scripts (JSONP-style globals), so cross-origin
// serving needs no CORS config on the bucket — that is the reason the convention
// exists. CORS is OPTIONAL here, and only buys the loading bar its numbers: with
// an Access-Control-Allow-Origin policy on the bucket (plus VITE_BUNDLE_CORS=true
// at build time) the app reads bundles with a streaming fetch and can report
// "1.4 MB of 2.4 MB"; without it the bar is indeterminate. Nothing else differs.
//
// Compression: R2 does no Accept-Encoding negotiation — the bucket serves the
// exact bytes stored, so identity uploads would ship the 1-10 MB bundles at
// ~4-6x their compressed size (the .htaccess sidecar trick has no R2
// equivalent). Instead, text objects >= MIN_COMPRESS_BYTES are stored as
// brotli-11 bytes with `Content-Encoding: br` object metadata. This REQUIRES
// serving through a Cloudflare custom domain (which R2 production serving
// requires anyway — r2.dev is rate-limited and dev-only): the proxy transcodes
// br -> gzip/identity for the rare client that does not accept br, per
// https://developers.cloudflare.com/speed/optimization/content/compression/.
// Fetched directly from r2.dev, a no-br client would get raw brotli bytes.
//
// Which keys exist, their Content-Type and their Cache-Control live in the
// data-origin layout (src/data/dataOriginLayout.ts): immutable-for-a-year
// everywhere (same ?v= contract as same-origin), except the two mutable query
// pointers. Only keys the data host's path rule admits are published; any other
// file under a bundle tree is reported and left out, since it would upload and
// then answer 403.

import { spawn, spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import {
  ATLAS_RELEASE_IDS, ATLAS_RELEASES, BUNDLE_TREES, generationPrefixes, trackGenerationPrefix, inGeneration, isPointerKey, POINTER_NAMES, POINTERS,
  uploadDecision, VISIUM_KEY_PREFIX,
} from '../../src/data/dataOriginLayout';
import { acquireR2LocalLock, ImmutableOverwriteError, prepareR2Object, synchronizeR2Objects, type R2PreparedObject } from '../lib/r2Incremental.mjs';
import { createR2InventoryReader } from '../lib/r2RemoteInventory.mjs';
import { createCloudflareClient, resolveEdgeCredentials } from '../lib/cloudflareApi.mjs';
import { manualPurgeInstructions, purgeEdgeCache, purgeRequestForKeys } from '../lib/edgePurge.mjs';
import { BUNDLE_REVISIONS, storedKey } from '../../src/data/bundleRevisions';
import { revisedDirectory, REVISIONS_FILE, staleRevisions } from '../lib/bundleRevisions.mjs';
import { reducedBundleFindings } from '../lib/publicDataRelease.mjs';
import { DATA_HOST } from '../lib/edgeRules.mjs';
import { AtlasUploadError, atlasUploads, type AtlasUpload } from '../lib/hypomapAtlas.mjs';
import { unknownUploadArgument } from '../lib/uploadPublication.mjs';
import { installedVisiumMaps } from '../lib/visiumMaps.mjs';
import { diskOrigin, generationOf, httpOrigin, readQueryGeneration, waitUntilServed } from '../lib/queryGeneration.mjs';
import { BundleReadError, listDiskCorpus, readOptionalJsonp } from '../lib/bundleReader.mjs';
import { MANIFEST_FILE, MANIFEST_GLOBAL } from '../../src/data/queryWire';
import { PutNotAttemptedError, putAttemptsFromEnv, putRetryDelayMs, retryingPut, wranglerFailureDetail } from '../lib/r2PutRetry.mjs';

const PRODUCTION_BUCKET = 'hypoexplorer-datasets';
const BUCKET = process.env.R2_BUCKET ?? PRODUCTION_BUCKET;
const PUBLIC_ROOT = path.resolve('public'); // keys are computed relative to here
const CONCURRENCY = Number(process.env.R2_CONCURRENCY ?? 8);
if (!Number.isInteger(CONCURRENCY) || CONCURRENCY < 1) {
  throw new Error('R2_CONCURRENCY must be a positive integer.');
}
// A failed payload PUT is retried (scripts/lib/r2PutRetry.mts) before it counts as a
// failure; pointer PUTs are not (see that file).
const PUT_ATTEMPTS = putAttemptsFromEnv(process.env.R2_PUT_ATTEMPTS);

// The immutable contract for the data bundles. The cache headers themselves are
// defined per key in src/data/dataOriginLayout.ts (IMMUTABLE_CACHE_CONTROL /
// POINTER_CACHE_CONTROL) and set by this uploader; the edge cache rule ignores the
// query string. (An Apache .htaccess once stated the same policy; nothing Apache
// serves these paths any more.) Clients version each bundle URL with ?v=<first 32
// hex of the release ID, else the app version> (bundleSource.ts), while immutable
// query shards carry no ?v= because their path already names the build. The edge
// policy MUST stay immutable, or every PoP revalidates on a one-day clock URLs the
// opt-in service worker treats as permanent. Safe ONLY as long as a stored file
// never changes, which the overwrite refusal below enforces.

// The one exception: query/tracks.js is the mutable POINTER naming the current
// index build. Its content changes on every index rebuild under the same key,
// and a pinned stale pointer parks clients on the (safe but slow) full-download
// fallback — the build-id check in queryIndex.ts rejects shards from a build
// the pointer does not name. Five minutes bounds that window at the edge, and a new
// ?v= refreshes the browser copy.


// Every public/ subtree the app fetches from bundleBaseUrl.
//
// `query` is the sharded cross-dataset index (scripts/build_query_index.mts).
// It MUST ship alongside `datasets`: the client tries the index first and falls
// back to downloading every track bundle when it is absent, so an upload that
// covers only `datasets` leaves production silently on the slow path — a working
// site that moves ~284 MB per cross-dataset query instead of ~100 KB, with
// nothing failing to signal it.
//
// Upload the two together, and always AFTER rebuilding the index, or the shards
// and the manifest can end up from different builds — the client detects that
// via the build id and falls back, which is safe but again silently slow.
//
// `qc` is the per-population QA report PDFs (QCTab's report modal fetches
// `${bundleBaseUrl}/qc/<file>`), stored uncompressed.
const UPLOAD_DIRS = BUNDLE_TREES;

const argv = process.argv.slice(2);
// Before any work: a mistyped flag (--macaque-only) would otherwise be ignored, and the run would be a full upload.
const unknownArgument = unknownUploadArgument(argv);
if (unknownArgument !== null) {
  console.error(`Error: unknown argument ${unknownArgument}. See the usage at the top of scripts/deploy/upload_bundles_r2.mts.`);
  process.exit(2);
}
const dryRun = argv.includes('--dry-run');
const remoteDryRun = argv.includes('--remote-dry-run');
// Overwrite stored files under the address they have. The exception, not the way
// to publish a correction: every cache keeps the old bytes until it is purged
// (docs/runbooks/EDGE_PROTECTION.md). For the same content stored differently,
// such as another brotli encoder or new HTTP metadata.
const replaceInPlace = argv.includes('--replace-in-place');
// With --replace-in-place: skip the edge purge that follows, for a publisher that
// purges by other means.
const noPurge = argv.includes('--no-purge');
const expressionOnly = argv.includes('--expression-only');
// Publishes the local query build (query/<build id>/ and query/tracks.js) and
// nothing else: no dataset, QC, expression, atlas or Visium object. For a
// rebuild of the query index alone over bundles R2 already serves, where a full
// upload would also republish local bundles that may be older than R2's.
const queryOnly = argv.includes('--query-only');
const allowReduced = argv.includes('--allow-reduced-bundles');
// --hypomap-only, --hypomap-human-only or --macaque-atlas-only: one atlas release.
const atlasOnlyIds = ATLAS_RELEASE_IDS.filter((id) => argv.includes(`--${id}-only`));
if (atlasOnlyIds.length > 1) throw new Error(`Publish one atlas release at a time: ${atlasOnlyIds.map((id) => `--${id}-only`).join(', ')}.`);
const atlasOnly = atlasOnlyIds[0] ?? null;
const visiumOnly = argv.includes('--visium-only');
// Publishes one pinned release and none of the dataset, query and QC trees.
const releaseOnly = atlasOnly !== null || visiumOnly;
const envFileIndex = argv.indexOf('--env-file');
const envFile = envFileIndex >= 0 ? argv[envFileIndex + 1] : undefined;
if (envFileIndex >= 0 && (!envFile || envFile.startsWith('--'))) throw new Error('--env-file requires a filename.');
const wranglerArgs = envFile ? ['--env-file', envFile] : [];
// Resolve the same explicit environment for authentication, LIST and PUT.
// In particular, --env-file must not point writes at a different account than
// the account whose fresh metadata justified skipping those writes.
const wranglerEnv = { ...process.env, ...(envFile ? parseEnv(await readFile(envFile, 'utf8')) : {}) };
// Bypass for re-running an upload whose index was already verified this
// session. Never set it to get past a failure: the check's whole subject is
// data that looks fine and is not.
const skipIndexCheck = argv.includes('--skip-index-check');
const onlyIdx = argv.indexOf('--only');
let only: string | null = null;
if (onlyIdx >= 0) {
  const val = argv[onlyIdx + 1];
  if (!val || val.startsWith('--')) {
    console.error('Error: --only requires a dataset id, e.g. --only macaque_snrna');
    process.exit(2);
  }
  only = val;
}
const onlyPrefix = only && (only === 'qc' ? 'qc/' : `datasets/${only}/`);
if (only && expressionOnly) throw new Error('--only and --expression-only cannot be combined.');
if (queryOnly && (only || expressionOnly)) throw new Error('--query-only cannot be combined with --only or --expression-only.');
if (atlasOnly && (only || expressionOnly || queryOnly)) throw new Error(`--${atlasOnly}-only cannot be combined with --only, --expression-only or --query-only.`);
if (visiumOnly && (only || expressionOnly || atlasOnly || queryOnly)) throw new Error('--visium-only cannot be combined with --only, --expression-only, --query-only or an atlas --<id>-only flag.');


// Store these as brotli bytes (Content-Encoding: br) when big enough to matter.
// Same 4 KB floor as precompress_dist.mts: below it the win is a packet or two.
// Deliberately NOT every known content type: PDFs carry their own internal
// compression, so brotli buys nothing and would force the proxy to transcode
// for the PDF viewers that don't send Accept-Encoding: br.

// Resolve the wrangler CLI entry so we can run it with `node <bin>` — this avoids
// npx overhead per call and the Windows .cmd/shell-quoting trap (the repo path
// contains a space), and passes args literally with no shell involved.
const require = createRequire(import.meta.url);
const wranglerPkgPath = require.resolve('wrangler/package.json');
const wranglerPkg = JSON.parse(await readFile(wranglerPkgPath, 'utf8')) as { bin: string | Record<string, string> };
const binRel = typeof wranglerPkg.bin === 'string' ? wranglerPkg.bin : wranglerPkg.bin.wrangler;
const WRANGLER_BIN = path.join(path.dirname(wranglerPkgPath), binRel);

// Bundles and index pointers are read through the bundle reader
// (lib/bundleReader.mts): parsed without evaluation, under the global their
// locator names. An absent file is null; a malformed or wrong-global one is a
// BundleReadError, which the freshness check reports. The query pointers are
// read by the generation reader (lib/queryGeneration.mts), whose failures abort
// the upload.
function readBundleProblem(error: unknown): string {
  if (error instanceof BundleReadError) return `${path.relative(PUBLIC_ROOT, error.file).split(path.sep).join('/')}: ${error.detail}`;
  throw error;
}

// Verify the local query index was built against the local bundles. Publishing
// datasets whose track lists disagree with the index re-opens the exact hole
// the build-id scheme closed: the manifest still names every dataset, so the
// client's coverage check passes, but the index omits new tracks ("gene not
// detected" for data never read) or resurrects removed ones. Freshness of
// VALUES is covered separately: the build id now digests every emitted row, so
// a data-only reprocess yields a new id — but only if the index was actually
// rebuilt, which is precisely what this check cannot see for --only uploads
// (hence the warning printed there).
async function indexFreshnessProblems(): Promise<string[]> {
  const problems: string[] = [];
  let manifest: { tracks?: Array<{ ds: string; trackId: string }> } | null;
  try {
    manifest = readOptionalJsonp(path.join(PUBLIC_ROOT, 'query', MANIFEST_FILE), MANIFEST_GLOBAL);
  } catch (error) {
    return [readBundleProblem(error)];
  }
  if (!manifest) return problems;   // index absence is gated separately below
  if (!Array.isArray(manifest.tracks)) return ['query/tracks.js is unparseable or has no track list'];

  const byDs = new Map<string, string[]>();
  for (const t of manifest.tracks) {
    const arr = byDs.get(t.ds);
    if (arr) arr.push(t.trackId);
    else byDs.set(t.ds, [t.trackId]);
  }

  // The registry decides which directories are studies; one it does not name
  // is uploaded by the walk below but no index can cover it, so it is a problem.
  const corpus = listDiskCorpus({ publicRoot: PUBLIC_ROOT });
  for (const dir of corpus.unregistered) {
    problems.push(`datasets/${dir} is not in src/data/datasets.ts — the query index does not cover it`);
  }
  const dirs = [...corpus.datasets.map(({ dataset }) => dataset.id), ...corpus.unregistered];
  for (const { dataset, paths } of corpus.datasets) {
    const ds = dataset.id;
    let meta: { populations?: string[] } | null;
    try {
      meta = readOptionalJsonp(paths.meta.file, paths.meta.global);
    } catch (error) {
      problems.push(readBundleProblem(error));
      continue;
    }
    if (!meta?.populations?.length) {
      problems.push(`datasets/${ds}/meta.js is missing or declares no populations — cannot verify the index against it`);
      continue;
    }
    const indexed = byDs.get(ds);
    if (!indexed) {
      problems.push(`dataset "${ds}" is on disk but absent from query/tracks.js — the index predates it`);
      continue;
    }
    if (indexed.join(' ') !== meta.populations.join(' ')) {
      problems.push(
        `dataset "${ds}": query/tracks.js indexes ${indexed.length} track(s) but meta.js declares ` +
        `${meta.populations.length} — the track lists differ`,
      );
    }
  }
  for (const ds of byDs.keys()) {
    if (!dirs.includes(ds)) problems.push(`query/tracks.js names dataset "${ds}", which no longer exists under public/datasets/`);
  }
  return problems;
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

/** The file's plain key: its path under public/. storedKey() gives the object key it is uploaded to. */
const toKey = (absFile: string): string => path.relative(PUBLIC_ROOT, absFile).split(path.sep).join('/');

// Credential values that must never reach the log, from the Wrangler env and the
// resolved token. wranglerFailureDetail also removes anything token-shaped.
function secretValues(): string[] {
  const named = Object.entries(wranglerEnv)
    .filter(([name, value]) => /TOKEN|SECRET|KEY|PASSWORD/i.test(name) && typeof value === 'string')
    .map(([, value]) => value as string);
  return resolvedToken ? [resolvedToken, ...named] : named;
}
let resolvedToken = '';

const payloadPuts = retryingPut(putObject, {
  attempts: PUT_ATTEMPTS,
  delayMs: putRetryDelayMs,
  stopAfter: 8,
  describe: (object) => object.key,
  onRetry: (object, attempt, error) => console.warn(`  ↻ ${object.key}: try ${attempt}/${PUT_ATTEMPTS} after ${error instanceof Error ? error.message : 'a failed PUT'}`),
});

function putObject(object: R2PreparedObject): Promise<void> {
  // Content-Type stays the SOURCE file's type — encoding is carried separately,
  // so the object is "javascript, brotli-encoded", not "a .br file".
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        WRANGLER_BIN, 'r2', 'object', 'put', `${BUCKET}/${object.key}`,
        '--file', object.uploadPath,
        '--content-type', object.httpMetadata.contentType!,
        ...(object.httpMetadata.contentEncoding ? ['--content-encoding', object.httpMetadata.contentEncoding] : []),
        '--cache-control', object.httpMetadata.cacheControl!,
        '--remote', ...wranglerArgs,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], env: wranglerEnv },
    );
    // Keep only the tail, and print only a redacted line of it (wranglerFailureDetail).
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8192); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) { resolve(); return; }
      const detail = wranglerFailureDetail(stderr, secretValues());
      reject(new Error(`Wrangler object PUT failed (exit ${code}): ${object.key}${detail ? ` (${detail})` : ''}`));
    });
  });
}

// The query generation being published: the build ids the local pointers name,
// read and validated by the same reader prepare_deploy and fetch:query use.
// Only that generation's keys are candidates; older local builds stay local.
const generation = only || releaseOnly ? null
  : generationOf(await readQueryGeneration(diskOrigin(PUBLIC_ROOT), { tracks: !expressionOnly }));
const queryPrefixes = generation ? generationPrefixes(generation) : [];
// --query-only: the tracks build and its pointer, never the expression side.
const trackPrefixes = generation?.tracks ? [trackGenerationPrefix(generation.tracks), POINTERS.tracks.key] : [];
const inTrackGeneration = (key: string): boolean =>
  trackPrefixes.some((prefix) => (prefix.endsWith('/') ? key.startsWith(prefix) : key === prefix));
const files: string[] = [];
const refused: string[] = [];
const perDir: Record<string, number> = {};
for (const dir of releaseOnly ? [] : UPLOAD_DIRS) {
  const abs = path.join(PUBLIC_ROOT, dir);
  if (!existsSync(abs)) {
    // `query` is generated, not committed in every checkout — say so rather than
    // uploading a partial set in silence.
    console.warn(`  ! public/${dir}/ does not exist — skipping.` +
      (dir === 'query' ? ' Run `npx tsx scripts/build_query_index.mts` to generate it.' : ''));
    continue;
  }
  let n = 0;
  for await (const f of walk(abs)) {
    const key = toKey(f);
    // --only takes one dataset subtree, or the QC PDF pool; the query index is
    // global and never part of it.
    if (onlyPrefix && !key.startsWith(onlyPrefix)) continue;
    if (expressionOnly && !(generation && inGeneration(key, generation))) continue;
    if (queryOnly && !inTrackGeneration(key)) continue;
    // Dotfiles are leftover server config (public/datasets/.htaccess, an Apache
    // policy dormant since the R2 cutover) or local markers, never data.
    const decision = uploadDecision(key, generation);
    if (decision === 'refused') refused.push(key);
    if (decision !== 'selected') continue;
    files.push(f);
    n++;
  }
  perDir[dir] = n;
}
// The mouse atlas is optional on a full upload (the HypoMap views are
// build-flagged), and every atlas is required with its --<id>-only flag and never
// part of --only / --expression-only / --query-only / --visium-only. A full upload
// never carries the human or macaque release (scripts/lib/hypomapAtlas.mts).
let atlases: AtlasUpload[];
try {
  atlases = await atlasUploads(PUBLIC_ROOT, only || expressionOnly || queryOnly || visiumOnly ? 'none' : atlasOnly ?? 'full');
} catch (error) {
  if (!(error instanceof AtlasUploadError)) throw error;
  console.error(`Error: ${error.message}`);
  process.exit(2);
}
for (const { release, files: atlasFiles } of atlases) {
  if (!atlasFiles) {
    console.log(`  · public/${release.keyPrefix} is not installed; the ${release.name} is not part of this upload.`);
    continue;
  }
  files.push(...atlasFiles);
  perDir[release.keyPrefix.slice(0, -1)] = atlasFiles.length;
}
if (!releaseOnly && !only && !expressionOnly && !queryOnly) {
  const held = ATLAS_RELEASE_IDS.filter((id) => !atlases.some((upload) => upload.release.id === id)
    && existsSync(path.join(PUBLIC_ROOT, ATLAS_RELEASES[id].keyPrefix, 'manifest.json')));
  for (const id of held) console.log(`  · public/${ATLAS_RELEASES[id].keyPrefix} is installed but never part of a full upload; it goes up only with --${id}-only.`);
}
const atlasPrefixes = atlases.filter((upload) => upload.files).map((upload) => upload.release.keyPrefix);
// The Visium maps likewise: optional on a full upload (the interactive maps are
// build-flagged), required with --visium-only.
const visiumFiles = only || expressionOnly || queryOnly || atlasOnly ? [] : await installedVisiumMaps(PUBLIC_ROOT) ?? [];
if (visiumOnly && !visiumFiles.length) {
  console.error(`Error: --visium-only needs public/${VISIUM_KEY_PREFIX}. Run tsx scripts/build_visium_maps.mts first.`);
  process.exit(2);
}
if (!only && !expressionOnly && !queryOnly && !atlasOnly && !visiumFiles.length) console.log(`  · public/${VISIUM_KEY_PREFIX} is not installed; the Visium section maps are not part of this upload.`);
if (visiumFiles.length) {
  files.push(...visiumFiles);
  perDir.visium = visiumFiles.length;
}
if (refused.length) {
  console.warn(`  ! leaving out ${refused.length} file(s) the data host's path rule would refuse (403): ${refused.slice(0, 5).join(', ')}${refused.length > 5 ? ', …' : ''}`);
}
// Publish order matters. query/tracks.js is the POINTER: it names the build id
// that every shard URL derives from, so it must be written only AFTER every
// shard of that build is in place. Uploading it early opens a window where
// clients resolve a build whose shards are still arriving — they degrade to the
// safe full-download path, but silently and for as long as they cache the
// pointer. Sorting gives deterministic output; the completion barrier below
// keeps the pointer out of the concurrent work queue and suppresses it if any
// required object fails. (The pointer is also the one non-immutable object.)
files.sort((a, b) => {
  const ka = toKey(a), kb = toKey(b);
  if (isPointerKey(ka) !== isPointerKey(kb)) return isPointerKey(ka) ? 1 : -1;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
});

const summary = Object.entries(perDir).map(([d, n]) => `${n} in public/${d}/`).join(', ');
console.log(`Found ${files.length} files (${summary})${only ? ` (filtered: ${only})` : ''} → bucket "${BUCKET}"`);
if (only && !files.length) {
  console.error(`\nERROR: --only ${only}: public/${onlyPrefix} holds no file to upload.`);
  process.exit(1);
}
// Before any index check: those pass on the public release too, because its
// query indexes are rebuilt from the same reduced bundles.
// The atlas and --visium-only uploads publish no dataset bundles, so the reduced-release check has nothing to protect.
const reduced = releaseOnly ? [] : await reducedBundleFindings(PUBLIC_ROOT, { only });
if (reduced.length && !allowReduced) {
  console.error('\nERROR: refusing to publish — these bundles look restored from the public data release:');
  for (const finding of reduced) console.error(`  ✗ ${finding}`);
  console.error('\nThat release has KEGG emptied and the fields in scripts/lib/withheldBundleFields.mts withheld');
  console.error('(macaque per-animal CPM, CircaDB per-sample values); uploading it would replace the full');
  console.error('production bundles. Publish from the full analysis bundles instead.');
  console.error('The marker and the KEGG note describe the whole checkout: do not delete them to let a');
  console.error('single dataset or an index through. Upload from a separate checkout whose public/ holds only');
  console.error('full bundles; delete them only in a checkout whose every dataset was rebuilt from the full');
  console.error('analysis bundles. Without them the guard sees only KEGG-less pathway bundles and indexes and');
  console.error('the withheld fields in the published files, not any other reduction.');
  console.error('--allow-reduced-bundles overrides this.');
  process.exit(1);
}
if (reduced.length) {
  console.warn('\nWARNING: --allow-reduced-bundles: publishing bundles that look like the public data release:');
  for (const finding of reduced) console.warn(`  ! ${finding}`);
}

if (!only && !releaseOnly) {
  const requiredPointers = expressionOnly ? [POINTERS.expression.key]
    : queryOnly ? [POINTERS.tracks.key] : POINTER_NAMES.map((name) => POINTERS[name].key);
  for (const key of requiredPointers) {
    if (!files.some((file) => toKey(file) === key)) throw new Error(`Required query pointer is missing: ${key}. Rebuild the indexes before publication.`);
  }
}

// A full upload that ships datasets without the query index leaves production on
// the fallback path: correct results, but ~284 MB per cross-dataset query
// instead of ~100 KB, with nothing failing to signal it. That is precisely the
// kind of regression a CI run should refuse to publish, so exit non-zero rather
// than warn. `--only` targets a single dataset subtree and is exempt.
if (!only && !releaseOnly && !perDir.query) {
  console.error('\nERROR: no query-index files staged (public/query/ is missing or empty).');
  console.error('Publishing datasets alone would silently leave production on the full-download');
  console.error('path — ~284 MB per cross-dataset query instead of ~100 KB.');
  console.error('\nBuild it first:  npx tsx scripts/build_query_index.mts');
  console.error('Then re-run this. To upload one dataset subtree only, use --only <id>.');
  process.exit(1);
}

// Refuse to publish an index that was not built against these bundles. On
// --only the query tree is not uploaded, so a local mismatch does not change
// what lands on R2 — demoted to a warning so a staged dataset can still ship.
const staleness = expressionOnly || releaseOnly ? [] : await indexFreshnessProblems();
if (staleness.length) {
  if (only) {
    console.warn('\nWARNING: the local query index disagrees with public/datasets metas:');
    for (const p of staleness) console.warn(`  ! ${p}`);
    console.warn('Rebuild it before the next full upload:  npx tsx scripts/build_query_index.mts');
  } else {
    console.error('\nERROR: refusing to publish — query/tracks.js was not built against these bundles:');
    for (const p of staleness) console.error(`  ✗ ${p}`);
    console.error('\nRebuild the index:  npx tsx scripts/build_query_index.mts');
    console.error('Then re-run this upload.');
    process.exit(1);
  }
}

// VALUE freshness, not just structure — and deliberately NOT nested inside the
// branch above. indexFreshnessProblems() compares dataset ids and track LISTS,
// which a data-only reprocess leaves untouched: new logFC / p / expression in
// the bundles, the same tracks, so `staleness` is EMPTY in precisely the case
// this gate exists to catch. Every shard URL is immutable and cached for a
// year, so publishing that pairing is not a transient inconsistency — it is
// last month's numbers served forever from a deploy that reported success.
//
// The generator's --check re-reads the corpus, rebuilds the index in memory and
// compares every emitted file with it byte for byte (card files included), which
// is the only thing that actually witnesses value drift. It
// costs one full pass over public/datasets/ (~357 MB off local disk); an upload
// about to push hundreds of megabytes over the network can afford it.
// --skip-index-check exists for re-running an upload that already passed.
if (!only && !expressionOnly && !releaseOnly && !skipIndexCheck) {
  console.log('\nverifying the query index against the source bundles (build_query_index.mts --check)…');
  const check = spawnSync(
    process.execPath,
    [require.resolve('tsx/cli'), 'scripts/build_query_index.mts', '--check'],
    { stdio: 'inherit' },
  );
  if (check.status !== 0) {
    console.error('\nERROR: refusing to publish — the local query index does not match the local bundles.');
    console.error('Rebuild it:  npx tsx scripts/build_query_index.mts');
    console.error('Then re-run this upload. (--skip-index-check bypasses this, at your own risk.)');
    process.exit(1);
  }
}
if (!only && !releaseOnly && !queryOnly && !skipIndexCheck) {
  console.log('\nverifying the lossless expression index against the source bundles (build_expression_index.mts --check)…');
  const check = spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/build_expression_index.mts', '--check'], { stdio: 'inherit' });
  if (check.status !== 0) throw new Error('Refusing to publish: the expression index does not match its source bundles. Run npm run build:expression-index.');
}
if (only && only !== 'qc') {
  console.warn('\nNOTE: --only uploads dataset bundles WITHOUT the query index. If this upload changes');
  console.warn('any values (a reprocess with new logFC/p), the deployed index keeps serving the OLD');
  console.warn('numbers from immutable shard URLs until it is rebuilt and uploaded too:');
  console.warn('  pnpm run build:query-index && pnpm run upload:bundles --query-only');
}

// A listed directory is stored under the hash of its files, so the table must describe these files.
// An index is built from every study, so its upload answers for all the listed ones.
const carried = new Set(files.map((file) => revisedDirectory(toKey(file)) ?? ''));
if (files.some((file) => toKey(file).startsWith('query/'))) {
  for (const directory of Object.keys(BUNDLE_REVISIONS)) if (directory !== 'qc') carried.add(directory);
}
const stale = staleRevisions(PUBLIC_ROOT, BUNDLE_REVISIONS, carried);
if (stale.length) {
  console.error(`\nERROR: ${REVISIONS_FILE} does not describe the local files of ${stale.join(', ')}.`);
  console.error(`If the local files are the corrected ones:  pnpm run revise:bundles ${stale.map((directory) => directory.replace('datasets/', '')).join(' ')}`);
  console.error('If they are not, get the corrected files first. An index built from these would show the earlier results.');
  process.exit(1);
}

if (dryRun) {
  for (const f of files.slice(0, 20)) console.log(`  ${storedKey(toKey(f))}`);
  if (files.length > 20) console.log(`  … and ${files.length - 20} more`);
  console.log('(dry run — nothing uploaded)');
  process.exit(0);
}

// Only an upload that overwrites stored files needs a purge. Every other upload
// writes new addresses and the two pointers, which expire on their own within
// POINTER_MAX_AGE_SECONDS. Resolve the credential BEFORE any PUT.
const edge = resolveEdgeCredentials({ envFile });
const edgeClient = replaceInPlace && !remoteDryRun && !noPurge && edge.token ? createCloudflareClient(edge.token) : null;
if (replaceInPlace && !remoteDryRun && !noPurge && !edgeClient) {
  console.error('\nERROR: CLOUDFLARE_EDGE_TOKEN is not set (environment, --env-file or .env.local).');
  console.error('--replace-in-place must purge the changed keys from the edge cache afterwards: the data host');
  console.error('ignores ?v= in its cache key. Create the token described in docs/runbooks/EDGE_PROTECTION.md');
  console.error('(Zone > Cache Purge > Purge), or pass --no-purge and purge the data host yourself.');
  process.exit(2);
}
// Every key a PUT was attempted for, including failed attempts: purging an
// unchanged key costs one cache refill, missing a changed one serves stale data.
const attemptedKeys: string[] = [];
async function purgeAfterUpload(): Promise<void> {
  if (!replaceInPlace || remoteDryRun || !attemptedKeys.length) return;
  const request = purgeRequestForKeys(attemptedKeys);
  if (!request) return;
  if (noPurge) {
    console.warn(`\nWARNING: --no-purge: ${attemptedKeys.length} changed object(s) were NOT purged from the edge cache.`);
    console.warn(manualPurgeInstructions(edge.zoneId));
    return;
  }
  const scope = 'prefixes' in request ? `${request.prefixes.length} prefix(es)` : `host ${request.hosts.join(', ')}`;
  try {
    await purgeEdgeCache(edgeClient!, edge.zoneId, request);
    console.log(`Purged the edge cache for ${scope}.`);
  } catch (error) {
    console.error(`\nERROR: objects were uploaded but the edge purge failed: ${error instanceof Error ? error.message : String(error)}`);
    console.error(manualPurgeInstructions(edge.zoneId));
    process.exitCode = 1;
  }
}

// Resolve credentials using Wrangler's documented refresh flow. Capture stdout
// in memory only; printing a failed child's buffers could expose a token.
const config = await readFile(path.resolve('wrangler.jsonc'), 'utf8');
const account = wranglerEnv.CLOUDFLARE_ACCOUNT_ID ?? /"account_id"\s*:\s*"([a-f0-9]{32})"/i.exec(config)?.[1];
if (!account) throw new Error('Set CLOUDFLARE_ACCOUNT_ID or account_id in wrangler.jsonc.');
wranglerEnv.CLOUDFLARE_ACCOUNT_ID = account;
const authentication = spawnSync(process.execPath, [WRANGLER_BIN, 'auth', 'token', '--json', ...wranglerArgs], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: wranglerEnv,
});
if (authentication.status !== 0) throw new Error('Wrangler authentication failed. Verify the configured R2 credentials.');
let token: string;
try {
  const auth = JSON.parse(authentication.stdout);
  if ((auth.type !== 'api_token' && auth.type !== 'oauth') || typeof auth.token !== 'string') throw new Error();
  token = auth.token;
  resolvedToken = token;
} catch { throw new Error('Wrangler did not return a supported API/OAuth token.'); }
const releasePrefixes = [...atlasPrefixes, ...(visiumFiles.length ? [VISIUM_KEY_PREFIX] : [])];
const list = createR2InventoryReader({ account, bucket: BUCKET, token, prefixes: releaseOnly ? releasePrefixes
  : expressionOnly ? queryPrefixes : queryOnly ? trackPrefixes : onlyPrefix ? [onlyPrefix]
  : [...UPLOAD_DIRS.filter((dir) => dir !== 'query').map((dir) => `${dir}/`), ...queryPrefixes, ...releasePrefixes] });
const releaseLock = await acquireR2LocalLock(path.join(os.tmpdir(), 'hypoexplorer-r2-locks'), account, BUCKET);
try {
  const cache = path.resolve('.wrangler/r2-upload-cache');
  const prepared: R2PreparedObject[] = [];
  let cursor = 0;
  console.log('\nHashing source files and verifying/reusing stored-byte compression cache…');
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, async () => {
    while (cursor < files.length) {
      const file = files[cursor++];
      prepared.push(await prepareR2Object(file, storedKey(toKey(file)), cache));
      if (prepared.length % 100 === 0 || prepared.length === files.length) console.log(`  prepared ${prepared.length}/${files.length}`);
    }
  }));
  prepared.sort((a, b) => a.key.localeCompare(b.key));
  let settled = 0;
  let result: Awaited<ReturnType<typeof synchronizeR2Objects>>;
  try {
    result = await synchronizeR2Objects(prepared, {
      concurrency: CONCURRENCY, dryRun: remoteDryRun, refuseOverwrite: !replaceInPlace,
      list,
      put: (object) => {
        // Record the key before its first try, so the purge also covers an
        // interrupted or ambiguous write; objects the breaker skips are never written.
        if (isPointerKey(object.key)) { attemptedKeys.push(object.key); return putObject(object); }
        if (!payloadPuts.stopped()) attemptedKeys.push(object.key);
        return payloadPuts.put(object);
      },
      onSettled: () => { settled++; if (settled % 20 === 0) console.log(`  ${settled} changed objects processed`); },
    });
  } finally {
    // Also after a failed or interrupted publication: whatever reached R2 must
    // not stay shadowed by the edge cache.
    await purgeAfterUpload();
  }
  const storedBytes = prepared.filter((object) => result.uploaded.includes(object.key)).reduce((sum, object) => sum + object.storedSize, 0);
  const plannedBytes = prepared.filter((object) => result.planned.includes(object.key)).reduce((sum, object) => sum + object.storedSize, 0);
  console.log(`\n${result.unchanged.length} unchanged objects verified at R2; ${result.planned.length} require upload (${plannedBytes.toLocaleString()} stored bytes).`);
  console.log(`${prepared.filter((object) => object.cacheHit).length}/${prepared.length} reused verified local compression/staging bytes.`);
  if (result.unverifiable.length) console.warn(`${result.unverifiable.length} remote ETags were not single-part MD5 hashes; those objects require verified replacement.`);
  if (remoteDryRun) console.log('Remote dry run: 0 PUT requests; no objects or metadata changed.');
  else console.log(`Uploaded ${result.uploaded.length} objects / ${storedBytes.toLocaleString()} stored bytes to "${BUCKET}".`);
  if (result.skippedPointers.length) console.error(`Pointers withheld: ${result.skippedPointers.join(', ')}`);
  const notAttempted = result.failures.filter((failure) => failure.error instanceof PutNotAttemptedError);
  for (const failure of result.failures) {
    if (failure.error instanceof PutNotAttemptedError) continue;
    console.error(`  ✗ ${failure.object.key}: ${failure.error instanceof Error ? failure.error.message : 'upload failed'}`);
  }
  if (notAttempted.length) console.error(`  ✗ ${notAttempted.length} more objects not attempted: 8 objects in a row failed every try, which points to a permanent fault (credentials, permissions, network) rather than a transient one.`);
  if (result.failures.length) process.exitCode = 1;
  // Also for a pointer that was already stored: an earlier run may have ended before the edge served it.
  const pointers = new Map(prepared.map(({ key }) => key).filter(isPointerKey).map((key) => [key, readFileSync(path.join(PUBLIC_ROOT, key), 'utf8')]));
  if (pointers.size && !remoteDryRun && !result.failures.length && BUCKET === PRODUCTION_BUCKET) {
    console.log(`Checking that https://${DATA_HOST} serves this ${[...pointers.keys()].join(' and ')} (up to five minutes after a change)…`);
    const late = await waitUntilServed(httpOrigin(`https://${DATA_HOST}`), pointers, { attempts: 37, intervalMs: 10_000 });
    if (late.length) {
      console.error(`  ✗ ${late.join(' and ')}: stored, but the data host still serves another version after six minutes. Do not deploy until it serves this one.`);
      process.exitCode = 1;
    } else console.log('  served.');
  }
} catch (error) {
  if (!(error instanceof ImmutableOverwriteError)) throw error;
  const named = [...new Set(error.keys.map(revisedDirectory).filter((directory) => directory !== null))];
  // A listed directory passed the staleness check above, so its address already names this content.
  const directories = named.filter((directory) => !BUNDLE_REVISIONS[directory]);
  const sameContent = named.filter((directory) => BUNDLE_REVISIONS[directory]);
  console.error(`\nERROR: nothing was uploaded. ${error.message}`);
  for (const key of error.keys.slice(0, 10)) console.error(`  ✗ ${key}`);
  if (error.keys.length > 10) console.error(`  … and ${error.keys.length - 10} more`);
  if (directories.length) {
    console.error('If these are corrected files, give them a new address, commit the table, then upload again:');
    console.error(`  pnpm run revise:bundles ${directories.map((directory) => directory.replace('datasets/', '')).join(' ')}`);
  }
  if (sameContent.length) {
    console.error(`${sameContent.join(', ')}: the content is the same and only its storage differs (brotli encoder or HTTP metadata).`);
    console.error('That needs no upload. To store it again anyway, use --replace-in-place.');
  }
  console.error('If the stored files are the newer ones, take those instead of uploading.');
  console.error('--replace-in-place overwrites stored files, and then has to purge the edge cache.');
  process.exitCode = 1;
} finally { await releaseLock(); }
