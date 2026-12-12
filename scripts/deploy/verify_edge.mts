// Read-only live probes of the data host's zone edge rules. Run AFTER
// `npm run edge:apply -- --apply` (docs/runbooks/EDGE_PROTECTION.md). About a dozen small
// requests; it never probes the rate limit (that would block this address).
//
//   npm run verify:edge
//   npm run verify:edge -- --allow-gate      # before the gate Worker is deleted
//   npm run verify:edge -- --hypomap         # also probe the published HypoMap atlas
//   npm run verify:edge -- --hypomap-human   # also probe the human HYPOMAP atlas, once published
//   npm run verify:edge -- --macaque-atlas   # also probe the macaque atlas, once published
//   npm run verify:edge -- --visium          # also probe the published Visium section maps
//   DATA_ORIGIN=https://data.example.org npm run verify:edge
//
// Checks:
//   1. the cache key ignores ?v=: the same pointer fetched with two fresh random
//      ?v= values is a cache HIT the second time;
//   2. both query pointers carry the layout's pointer TTL (max-age=300);
//   3. a disallowed method and disallowed paths are blocked (403) by the WAF,
//      with no sign of an R2 response (no ETag / Last-Modified / cf-cache-status),
//      including the manifest of every pinned atlas release that is not in
//      PUBLISHED_ATLAS_RELEASES (src/data/dataOriginLayout.ts);
//   4. GET and HEAD of a real object still succeed;
//   5. no response carries x-hypoexplorer-gate (the retired gate Worker is gone);
//   6. with --hypomap (or --hypomap-human, --macaque-atlas), after that pinned
//      atlas release is published and uploaded and the bucket has a CORS policy:
//      the atlas answers app-origin reads with CORS, its .json.gz files arrive as
//      gzip bytes without Content-Encoding, and a cached response to a request
//      without Origin still carries CORS for the app. An atlas that is not in
//      PUBLISHED_ATLAS_RELEASES fails without a probe: the path rule refuses it.
//      APP_ORIGIN overrides the app origin (default https://hypoexplorer.com).
//   7. with --visium, the same for the pinned Visium section maps: manifest.json
//      with CORS, geometry.bin.gz as gzip bytes without Content-Encoding, and
//      shard-hashes.bin with CORS after a cached no-Origin response.
import { randomBytes } from 'node:crypto';
import {
  ATLAS_RELEASE_IDS, ATLAS_RELEASES, HYPOMAP_KEY_PREFIX, POINTER_MAX_AGE_SECONDS, POINTER_NAMES, POINTERS, PUBLISHED_ATLAS_RELEASES, VISIUM_KEY_PREFIX,
} from '../../src/data/dataOriginLayout';

const HYPOMAP_PATH_PREFIX = `/${HYPOMAP_KEY_PREFIX}`;
const VISIUM_PATH_PREFIX = `/${VISIUM_KEY_PREFIX}`;

const origin = (process.env.DATA_ORIGIN ?? 'https://data.hypoexplorer.com').replace(/\/+$/, '');
const appOrigin = (process.env.APP_ORIGIN ?? 'https://hypoexplorer.com').replace(/\/+$/, '');
const checkAtlases = ATLAS_RELEASE_IDS.filter((id) => process.argv.includes(`--${id}`));
const checkVisium = process.argv.includes('--visium');
// --allow-gate: the cutover check run while the retired gate Worker is still
// routed (runbook step 3). It skips check 5 and only reports whether the gate answered.
const allowGate = process.argv.includes('--allow-gate');
let gateSeen = false;
const POINTER_PATHS = POINTER_NAMES.map((name) => `/${POINTERS[name].key}`);
const results: Array<{ ok: boolean; name: string; detail: string }> = [];
const check = (name: string, ok: boolean, detail: string) => results.push({ ok, name, detail });
const version = () => randomBytes(16).toString('hex');

async function probe(method: string, path: string): Promise<Response & { bodyBytes: number }> {
  const response = await fetch(`${origin}${path}`, {
    method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    headers: { 'user-agent': 'hypoexplorer-verify-edge/1' },
  });
  const bodyBytes = method === 'HEAD' ? 0 : (await response.arrayBuffer()).byteLength;
  const gate = response.headers.get('x-hypoexplorer-gate');
  if (gate !== null) gateSeen = true;
  if (!allowGate) check(`no gate header: ${method} ${path}`, gate === null, gate === null ? 'absent' : `x-hypoexplorer-gate: ${gate}`);
  return Object.assign(response, { bodyBytes });
}

function maxAge(cacheControl: string | null): number | null {
  const match = /(?:^|[,\s])max-age=(\d+)/i.exec(cacheControl ?? '');
  return match ? Number(match[1]) : null;
}

const describe = (response: Response) =>
  `HTTP ${response.status}, cf-cache-status=${response.headers.get('cf-cache-status') ?? '-'}, cache-control=${response.headers.get('cache-control') ?? '-'}`;

// 1 + 2 + 4: query-string-insensitive cache and the pointer TTL.
for (const pointer of POINTER_PATHS) {
  const first = await probe('GET', `${pointer}?v=${version()}`);
  const second = await probe('GET', `${pointer}?v=${version()}`);
  check(`GET ${pointer} succeeds`, first.status === 200 && second.status === 200, `${describe(first)}; ${describe(second)}`);
  check(`cache key ignores ?v= (${pointer})`, second.headers.get('cf-cache-status') === 'HIT',
    `first ${first.headers.get('cf-cache-status') ?? '-'}, second (new random ?v=) ${second.headers.get('cf-cache-status') ?? '-'}`);
  const age = maxAge(second.headers.get('cache-control'));
  check(`${POINTER_MAX_AGE_SECONDS} s browser TTL (${pointer})`, age === POINTER_MAX_AGE_SECONDS, `cache-control: ${second.headers.get('cache-control') ?? '(none)'}`);
}
const head = await probe('HEAD', POINTER_PATHS[0]);
check(`HEAD ${POINTER_PATHS[0]} succeeds`, head.status === 200, describe(head));

// 3: WAF blocks, answered before cache or R2.
const blocked = async (method: string, path: string, rule: string) => {
  const response = await probe(method, path);
  const fromOrigin = ['etag', 'last-modified', 'cf-cache-status'].filter((name) => response.headers.has(name));
  check(`${rule}: ${method} ${path} blocked`, response.status === 403 && !fromOrigin.length,
    `HTTP ${response.status}${fromOrigin.length ? `, origin headers present: ${fromOrigin.join(', ')}` : ''}`);
};
await blocked('POST', POINTER_PATHS[0], 'method rule');
await blocked('OPTIONS', POINTER_PATHS[0], 'method rule');
await blocked('GET', `/robots.txt?v=${version()}`, 'path rule');
await blocked('GET', `/elsewhere/${version()}.js`, 'path rule');
await blocked('GET', `/datasets/${version()}.txt`, 'path rule');
await blocked('GET', `${HYPOMAP_PATH_PREFIX}${version()}.json`, 'path rule');
await blocked('GET', `/hypomap/${version()}/manifest.json`, 'path rule');
await blocked('GET', `${VISIUM_PATH_PREFIX}${version()}.bin`, 'path rule');
await blocked('GET', `/visium/${version()}/manifest.json`, 'path rule');
await blocked('GET', `/macaque-atlas/${version()}/manifest.json`, 'path rule');
// Pinned but unpublished atlas releases stay refused until their go-live commit.
for (const id of ATLAS_RELEASE_IDS.filter((id) => !PUBLISHED_ATLAS_RELEASES.includes(id))) {
  await blocked('GET', `/${ATLAS_RELEASES[id].keyPrefix}manifest.json`, `path rule (unpublished ${id})`);
}

/** One release file, fetched with or without the app's Origin. */
async function releaseFile(prefix: string, file: string, withOrigin: boolean) {
  const response = await fetch(`${origin}${prefix}${file}`, {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    headers: { 'user-agent': 'hypoexplorer-verify-edge/1', ...(withOrigin ? { origin: appOrigin } : {}) },
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const cors = response.headers.get('access-control-allow-origin');
  return { response, bytes, cors, corsOk: cors === '*' || cors === appOrigin };
}

// 6 (--hypomap, --hypomap-human, --macaque-atlas): each published atlas is served as the app reads it.
for (const id of checkAtlases) {
  const release = ATLAS_RELEASES[id];
  if (!PUBLISHED_ATLAS_RELEASES.includes(id)) {
    check(`${id} atlas is published`, false, `${release.pinFile} (${release.tag}) is not in PUBLISHED_ATLAS_RELEASES; the path rule refuses it`);
    continue;
  }
  const atlas = (file: string, withOrigin: boolean) => releaseFile(`/${release.keyPrefix}`, file, withOrigin);
  const manifest = await atlas('manifest.json', true);
  check(`${id} atlas manifest.json served with CORS`, manifest.response.status === 200 && manifest.corsOk,
    `${describe(manifest.response)}, access-control-allow-origin=${manifest.cors ?? '-'}`);
  const metadata = await atlas('metadata.json.gz', true);
  const encoding = metadata.response.headers.get('content-encoding');
  check(`${id} atlas metadata.json.gz is gzip bytes without Content-Encoding`,
    metadata.response.status === 200 && metadata.corsOk && !encoding && metadata.bytes[0] === 0x1f && metadata.bytes[1] === 0x8b,
    `${describe(metadata.response)}, content-type=${metadata.response.headers.get('content-type') ?? '-'}, content-encoding=${encoding ?? '-'}, access-control-allow-origin=${metadata.cors ?? '-'}`);
  // A response cached for a request without Origin must not strip CORS from later app reads.
  await atlas('search-index.json.gz', false);
  const after = await atlas('search-index.json.gz', true);
  check(`${id} atlas CORS survives a cached no-Origin response`, after.response.status === 200 && after.corsOk,
    `${describe(after.response)}, access-control-allow-origin=${after.cors ?? '-'}`);
}

// 7 (--visium): the published Visium maps are served as the app reads them.
if (checkVisium) {
  const maps = (file: string, withOrigin: boolean) => releaseFile(VISIUM_PATH_PREFIX, file, withOrigin);
  const manifest = await maps('manifest.json', true);
  check('Visium maps manifest.json served with CORS', manifest.response.status === 200 && manifest.corsOk,
    `${describe(manifest.response)}, access-control-allow-origin=${manifest.cors ?? '-'}`);
  const geometry = await maps('geometry.bin.gz', true);
  const encoding = geometry.response.headers.get('content-encoding');
  check('Visium maps geometry.bin.gz is gzip bytes without Content-Encoding',
    geometry.response.status === 200 && geometry.corsOk && !encoding && geometry.bytes[0] === 0x1f && geometry.bytes[1] === 0x8b,
    `${describe(geometry.response)}, content-type=${geometry.response.headers.get('content-type') ?? '-'}, content-encoding=${encoding ?? '-'}, access-control-allow-origin=${geometry.cors ?? '-'}`);
  await maps('shard-hashes.bin', false);
  const after = await maps('shard-hashes.bin', true);
  check('Visium maps CORS survives a cached no-Origin response', after.response.status === 200 && after.corsOk && after.bytes.length === 8192 * 32,
    `${describe(after.response)}, ${after.bytes.length} bytes, access-control-allow-origin=${after.cors ?? '-'}`);
}

for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}  (${result.detail})`);
if (allowGate) console.log(`INFO  gate Worker ${gateSeen ? 'still answers (expected before its deletion)' : 'did not answer'}; rerun without --allow-gate after deleting it.`);
const failures = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failures}/${results.length} checks passed against ${origin}.`);
if (failures) {
  console.error('Edge protection is not in the expected state. docs/runbooks/EDGE_PROTECTION.md lists the rollback for each step.');
  process.exitCode = 1;
}
