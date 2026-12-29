// Make sure a production build has every gitignored input it ships, before
// `pnpm run deploy:cf` builds and uploads it.
//
//   pnpm run prepare:deploy                   # fetch what is missing, refuse on a mismatch
//   pnpm run prepare:deploy --refresh-query   # replace a local query catalog with the origin's
//
// HYPOEXPLORER_APP_ORIGIN overrides the app host the tracker catalog and atlases
// are fetched from (default https://hypoexplorer.com).
//
// A fresh clone has none of these inputs, and a build without them either fails
// (no public/query/tracks.js) or succeeds without the reference atlases and the
// tracker catalog, which a deploy would then remove from the live site. See
// scripts/lib/deployInputs.mts for what each one is.
//
// - Query catalog: the deployed app must pin the catalog the data origin serves.
//   A missing local catalog is fetched from the origin. A local catalog that
//   differs from the origin's (one built by build:query-index in a full checkout,
//   or one fetched before the last upload) stops the deploy: upload it first, or
//   pass --refresh-query to take the origin's.
// - Tracker catalog: fetched from the app host when missing.
// - Reference atlases: any missing or incomplete atlas is fetched from the app
//   host (pnpm run fetch:expression <atlas>). An atlas whose source is tracked
//   here (HYPOMAP Visium) is byte-checked against that source with its builder's
//   --check, and rebuilt when it is missing, incomplete or differs, so a copy
//   built before a source change never ships. (From 2026-12-11 to 12-12 three
//   deploys shipped a Visium atlas built on 2026-11-27: older regional values and
//   no section images, so the gene page lost its carousel and maps.) A complete
//   fetched atlas is kept, so one rebuilt in hypoexplorer-analysis
//   (build:expression-external) and copied here deploys as built.
//
// Exits non-zero, having changed nothing it could not verify, if any input is
// still missing afterwards.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATLAS_DIRS, atlasProblems, BUILT_ATLASES, TRACKER_CATALOG } from '../lib/deployInputs.mjs';
import { REVISED_DIRECTORIES } from '../../src/data/bundleRevisions';
import { buildDataOrigin } from '../lib/buildOrigin.mjs';
import { verifyServedRevisions } from '../lib/bundleRevisions.mjs';
import { diskOrigin, httpOrigin, readQueryGeneration } from '../lib/queryGeneration.mjs';
import { queryRoot } from '../lib/queryRoot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PUBLIC = path.join(ROOT, 'public');
const refreshQuery = process.argv.includes('--refresh-query');
const app = (process.env.HYPOEXPLORER_APP_ORIGIN || 'https://hypoexplorer.com').replace(/\/+$/, '');
// The origin `vite build` compiles in, resolved by Vite (scripts/lib/buildOrigin.mts).
const bundleBase = buildDataOrigin(ROOT);

const catalogRoot = queryRoot(ROOT, bundleBase);
const local = (relative: string) => path.join(relative.startsWith('query/') ? catalogRoot : PUBLIC, relative);
const readLocal = (relative: string) => existsSync(local(relative)) ? readFileSync(local(relative), 'utf8') : null;
function writeLocal(relative: string, text: string): void {
  mkdirSync(path.dirname(local(relative)), { recursive: true });
  writeFileSync(local(relative), text);
  console.log(`  wrote ${path.relative(ROOT, local(relative))} (${text.length.toLocaleString()} bytes)`);
}
async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

const failures: string[] = [];

// ── Query catalog ────────────────────────────────────────────────────────────
console.log(`Query catalog (data origin ${bundleBase || 'same-origin'})`);
if (!bundleBase) {
  // A same-origin build ships public/query itself, so there is no origin to
  // match; it must still hold one complete, consistent generation.
  await readQueryGeneration(diskOrigin(PUBLIC)).catch((error: Error) => failures.push(`${error.message}; build the indexes first`));
} else {
  const remote = await readQueryGeneration(httpOrigin(bundleBase, { headers: { 'cache-control': 'no-cache' } }));
  const pointers = [remote.tracks!, remote.expression];
  const present = pointers.filter((pointer) => readLocal(pointer.key) !== null);
  const differing = pointers.filter((pointer) => {
    const text = readLocal(pointer.key);
    return text !== null && text.replace(/\r\n/g, '\n') !== pointer.text.replace(/\r\n/g, '\n');
  }).map((pointer) => pointer.key);
  if (differing.length && !refreshQuery) {
    const paths = differing.map(key => path.relative(ROOT, local(key))).join(' and ');
    failures.push(
      `${paths} ${differing.length === 1 ? 'differs' : 'differ'} from ${bundleBase}. The deployed app would pin an index `
      + 'the data origin does not serve. '
      + (catalogRoot === PUBLIC ? 'Publish the local index first (pnpm run upload:bundles), or ' : 'Please ')
      + "take the origin's with pnpm run prepare:deploy --refresh-query (or pnpm run fetch:query). "
      + 'If the index was uploaded in the last five minutes, first wait and run this again: the edge may still serve the one before it.',
    );
  } else {
    if (present.length < pointers.length || differing.length) {
      for (const pointer of pointers) writeLocal(pointer.key, pointer.text);
    } else {
      console.log(`  ${path.relative(ROOT, catalogRoot)}/query matches the data origin`);
    }
    if (!readLocal(remote.expressionManifest.key)) writeLocal(remote.expressionManifest.key, remote.expressionManifest.text);
  }
}

// ── Revised study files ──────────────────────────────────────────────────────
// The app asks only for the revisions in src/data/bundleRevisions.json, so a study
// whose revision was committed but not uploaded would not load at all.
if (bundleBase && Object.keys(REVISED_DIRECTORIES).length) {
  console.log('Revised study files');
  for (const { ok, name, detail } of await verifyServedRevisions(ROOT, bundleBase, REVISED_DIRECTORIES, async (url) => {
    const response = await fetch(url);
    return { status: response.status, body: Buffer.from(await response.arrayBuffer()) };
  })) {
    if (ok) console.log(`  ${name} (${detail})`);
    else failures.push(`${name}: not true. ${detail}. Upload it first (pnpm run upload:bundles --only <dataset id>). `
      + 'If it is uploaded, run this again in five minutes: the edge keeps a "not found" answer for a while.');
  }
}

// ── Tracker catalog ──────────────────────────────────────────────────────────
console.log('Tracker catalog');
if (readLocal(TRACKER_CATALOG) === null) writeLocal(TRACKER_CATALOG, await fetchText(`${app}/${TRACKER_CATALOG}`));
else console.log(`  public/${TRACKER_CATALOG} present`);

// ── Reference atlases ────────────────────────────────────────────────────────
console.log('Reference atlases');
const require = createRequire(import.meta.url);
const tsx = (script: string, args: string[] = [], quiet = false) => spawnSync(process.execPath, [require.resolve('tsx/cli'), path.join(ROOT, script), ...args], {
  cwd: ROOT, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, HYPOEXPLORER_APP_ORIGIN: app },
});
const incomplete = ATLAS_DIRS.filter((dir) => atlasProblems(local(`expression/${dir}`), `public/expression/${dir}`).length);
const isBuilt = (dir: string) => BUILT_ATLASES.some((atlas) => atlas.dir === dir);
for (const dir of ATLAS_DIRS) if (!incomplete.includes(dir) && !isBuilt(dir)) console.log(`  public/expression/${dir} complete`);
for (const { dir, builder } of BUILT_ATLASES) {
  if (!incomplete.includes(dir)) {
    // Complete is not current: the tracked source may have changed since this copy was built.
    console.log(`  checking public/expression/${dir} against its tracked source`);
    const check = tsx(builder, ['--check'], true);
    if (check.status === 0) {
      console.log(`  public/expression/${dir} matches its tracked source`);
      continue;
    }
    // The builder's assertion names the first stale file; its full diff is not useful here.
    const reason = `${check.stderr ?? ''}`.split('\n').find((line) => /Error/.test(line))?.trim().slice(0, 240);
    console.log(`  public/expression/${dir} differs from its tracked source${reason ? ` (${reason})` : ''}`);
  }
  console.log(`  building ${dir} from its tracked source`);
  if (tsx(builder).status !== 0) failures.push(`building ${dir} failed`);
}
const toFetch = incomplete.filter((dir) => !isBuilt(dir));
if (toFetch.length) {
  console.log(`  fetching ${toFetch.join(', ')} from ${app}`);
  if (tsx('scripts/fetch/fetch_expression_references.mts', toFetch).status !== 0) failures.push(`fetching ${toFetch.join(', ')} failed`);
}
for (const dir of ATLAS_DIRS) failures.push(...atlasProblems(local(`expression/${dir}`), `public/expression/${dir}`));

if (failures.length) {
  console.error('\nERROR: refusing to deploy without every shipped input:');
  for (const failure of failures) console.error(`  x ${failure}`);
  process.exit(1);
}
console.log('\nEvery deploy input is present.');
