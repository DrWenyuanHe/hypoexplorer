# Build and delivery

The [package scripts](../../package.json) define the canonical command chains.
`pnpm run build` is `vite build` alone: this repository has no prebuild hook, and
the scientific checks run in hypoexplorer-analysis
([working across the repositories](../runbooks/REPOSITORY_SPLIT.md)). The build needs the gitignored query catalog in
`public/query/` (`pnpm run fetch:query` or `pnpm run prepare:deploy`). When either
offline release marker is present, [queryRoot](../../scripts/lib/queryRoot.mts)
keeps hosted snapshots by origin under `.tmp/online-query/`. Fetch, preflight,
the Vite definitions and release checks use the same location. Same-origin builds
and offline development always use `public/query/` with its local shards.
The Vite watcher skips `.tmp/` and nested `.claude/worktrees/` trees to bound
startup work. Restart the server after refreshing the hosted snapshot.
`pnpm run deploy:dist` builds and writes brotli/gzip sidecars for an Apache
upload; the Cloudflare deploy does not use it (see below).
The app CI workflow runs type checks, lint, `deadcode` (knip), `context:check`, tests and the
built-site Chromium smoke (views, tabs, links, exports and the volcano canvas, with
one retry). Beside the Vitest suite it runs `test:scripts` (the shared script helpers,
the split manifest and the contract lock) and `test:service` (the HypoMap co-detection
service against its golden wire contract). It also runs `check:split`, which fails unless
every file has exactly one owner in the
[repository split manifest](../../scripts/split/manifest.txt) and no import crosses to
hypoexplorer-analysis except through the shared contract, and `contract:check`, which
fails when a contract file differs from `scripts/split/contract-lock.json`. It fetches the
query catalog and the reference atlases from the live origins instead of
building them, so it checks the app against the published data, not the data
itself. The exception is the HYPOMAP Visium atlas, whose extract is tracked: CI
builds it with `pnpm run build:expression-visium`, which replays every value. The atlases are cached under `fetch:expression --identity`, a digest of
each published manifest and validation record, and downloaded again when that
changes. The [publication release procedure](../runbooks/PUBLICATION_RELEASE.md)
documents citation, licensing, exact release identity and local archive packaging.
`verify:release` rejects an app built from different source or data, even if its
version is unchanged. `verify:deploy` compares that identity with `/release.json`
on the deployed site. Exports carry the same identity.
`pnpm run build:agent-export` packages every dataset's published bundle results
as plain CSV with agent instructions, for a manual Zenodo deposit linked from
`/methods/`. It reads `public/datasets/` and writes only the ignored
`dist-export/`; see the [agent export runbook](../runbooks/AGENT_EXPORT.md).
For app-only TypeScript validation use `pnpm exec tsc -p tsconfig.json --noEmit` and
`pnpm exec tsc -p tsconfig.node.json --noEmit`. Both are incremental; delete the
ignored `.tmp/tsc/` to force a full check.

`pnpm run check:bundle-eol` requires every tracked file that
`.gitattributes` marks `-text` or `eol=lf` (dataset bundles, retained sources,
replay tables, DE results and evidence ledgers; Git LFS files excepted) to carry
its committed line endings, because the evidence and expression ledgers pin those
exact bytes. `text=auto` files are exempt, since `core.autocrlf` may write them as
CRLF. A checkout made before a file became `-text` or `eol=lf` can hold CRLF
copies that `git status` reports clean and a plain `git checkout` leaves in place;
five replication sources and 244 files of the September 11 scientific snapshot
were once pinned in exactly that state. `pnpm run restore:bundle-eol` restores copies that
differ only in line endings and reports any with a real edit. The gate compares
file sizes first, so it stays a few seconds. The expression-index builder refuses
to pin such an input rather than record a checksum no other checkout reproduces.

The site is an assets Worker configured in [wrangler.jsonc](../../wrangler.jsonc).
`pnpm run deploy:cf` runs `check:version`, `prepare:deploy`, `build`, `verify:release`,
`wrangler deploy` and `verify:deploy`; `deploy:cf:dry` stops at
`wrangler deploy --dry-run`. [app_version.mts](../../scripts/deploy/app_version.mts)
stops a deploy whose version was not raised since the last one
([how to raise it](../DEVELOPMENT.md#deploying)). [prepare_deploy.mts](../../scripts/deploy/prepare_deploy.mts)
fetches the gitignored inputs the build ships (query catalog, tracker catalog,
reference atlases) when they are missing, builds the Visium atlas from its tracked
extract instead of fetching it, keeps complete local atlases, and stops
when the local query pointers differ from the data origin's, because the app
would pin an index R2 does not serve (`--refresh-query` takes the origin's).
`verify:release` fails when `dist/` lacks an atlas file or the tracker catalog,
and `verify:deploy` checks that the live site serves them. Both `prepare:deploy`
and `verify:deploy` take the data origin the build compiles in from
`buildDataOrigin` ([buildOrigin.mts](../../scripts/lib/buildOrigin.mts)), which
asks Vite's own `loadEnv`; the tracked `.env.production` sets the R2 origin and
outranks `.env.local`, so only `.env.production.local` or the environment changes
it. The verifier checks the selected catalog and immutable expression manifest
against the deployed bytes. When hosted data is in use and the checkout has
reduced or missing sample tracks, the expected SHA-256 values for the two
sampled tracks come from the committed `inputs` in
`data/internal-qc/assessments.generated.json`. Missing hashes fail verification.
Keep the
assets-only site on native Cloudflare delivery. Cloudflare compresses at the
edge and ignores the sidecars, so `public/.htaccess`, `scripts/deploy/precompress_dist.mts`
and `deploy:dist` are kept only as an Apache rollback; `public/_headers` is the
live cache policy.

Hashed files in `/assets/` are immutable by exact path only. Cloudflare applies a
matching `_headers` rule to 404s as well, and a rule cannot test status or
existence. On 2026-12-11 (release b511b091) the old `/assets/*` rule let a browser
that loaded the new `index.html` while an edge still ran the previous version
keep a 404 for the new entry chunk for a year. That browser showed a blank app
in every tab, even after the edge served 200. `public/_headers` now holds a
`# @hashed-assets` marker. The build's `pinHashedAssetHeaders` plugin replaces it
with one rule per emitted file ([hashedAssetHeaders.mts](../../scripts/lib/hashedAssetHeaders.mts)).
An unknown `/assets/` URL then gets a 404 with no caching headers.
Cloudflare allows 100 rules: 86 on 2026-12-11, 78 of them assets, and 99 (91
assets) on 2027-01-01, mostly from the lazy chunks of the gene page's single-cell
atlases, which are emitted even with the atlas flags off. One rule is left, so a change that
adds hashed files must first merge chunks or move to the fallback below. A
`codeSplitting` group over the atlas modules was tried and rejected: under this
config it also captured the modules they import, giving a 270 KB chunk that the
gene page imported statically. The build fails past the cap. The fallback then is a Worker script (`main`, with the
default `run_worker_first: false`), which runs only when no asset matches and
answers 404 with `Cache-Control: no-store`. It ends the assets-only setup, and
those requests count as Worker invocations. A zone Cache Rule is not a substitute:
it governs Worker subrequests, not the assets the Worker serves. `verify:release` rejects
a `dist/_headers` with an `/assets/` pattern, a missing exact rule or too many
rules. `verify:deploy` requires the live entry chunk to be immutable and a
made-up `/assets/` name to return an uncached 404.

The shell also repairs a cached failure. `src/pwa/assetRecovery.ts`, inlined
straight after `<meta charset>`, listens for a failed same-origin `/assets/`
script, module preload or stylesheet. When index.html itself names the file, it
downloads the shell's `/assets/` files again with `cache: 'reload'`, which replaces the
cached 404, and reloads the page. It makes three attempts (0.5 s, 5 s and 20 s after a
failure), then shows a message with a Reload button. For any other `/assets/` file (a
lazy view's chunk, preload or stylesheet, or a `vite:preloadError`), it only refreshes
that file and never reloads the page; the view's error boundary offers the reload, or,
offline, Try again. A browser that cached a 404 before this change recovers on its first
visit to a build that carries the script. Before then, or without JavaScript, the reader
can hard-reload (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) or clear the site's
cached data.

The R2 custom domain `data.hypoexplorer.com` serves bundles directly; no Worker
sits in front of it (the earlier data gate Worker was retired in 2026-10). R2
egress is free, so the cost to bound is Class B reads on edge-cache misses.
[Edge protection](../runbooks/EDGE_PROTECTION.md) documents the data host's edge cache
and WAF rules, the fixed addresses that make cache purges unnecessary, and the scheduled spend guard
Worker that blocks the data host when month-to-date Class B reads reach
8,000,000 (the free allowance is 10 million per month).

Dataset bundles and the query indexes are published together by `upload:bundles`;
inspect [the uploader](../../scripts/deploy/upload_bundles_r2.mts) before use. It refuses
bundles restored from the public data release (`fetch:data`, `data:offline`),
whose KEGG collections and [withheld fields](../../scripts/lib/withheldBundleFields.mts)
(macaque per-animal CPM, two CircaDB studies' per-sample values) are emptied: the
marker `fetch:data` writes, the release's `KEGG_NOT_INCLUDED.md`, an emptied
withheld field, a published pathway bundle with no KEGG results, a pathway index
naming no KEGG pathway or a macaque QC bundle without its KEGG summary stops every
mode, dry runs and `--only` included
([the checks](../../scripts/lib/publicDataRelease.mts)). The withheld-field list
must match hypoexplorer-analysis `WITHHELD_BUNDLE_FIELDS`. `--allow-reduced-bundles`
overrides it. The expression
survey has a separate exact-value index: `pnpm run build:expression-index` builds it
and `pnpm run check:expression-index` verifies the full retained corpus. Both index
builders retain previous immutable generations, reject conflicting writes and
publish their local pointers last. Vite pins the expression manifest's build ID.

Expression-only NeuroSeq and GSE147092 OXT reference products under
`public/expression/` remain site assets. They do not enter the R2 expression index
or receive a synthetic registered contrast. Both are built and replayed in
hypoexplorer-analysis and committed here.
The GTEx, HPA and Allen reference-atlas products under
`public/expression/{gtex,hpa,allen-human}/` are site assets too, but they are
gitignored: about 230 MB in 8,198 JSON files, built in hypoexplorer-analysis from the
retained source downloads. Here,
`pnpm run fetch:expression` (and `prepare:deploy`, for any atlas that is missing)
copies the deployed products from hypoexplorer.com. A deploy uploads
these files as Workers static assets; nothing goes to R2. They are most of
`public/`'s files. A Workers Free version is capped at 20,000 asset files,
so measure the file count before adding another provider. The HYPOMAP Visium atlas
(`public/expression/visium/`, 19.2 MB in 2,050 files, plus 2.1 MB of section
images in 118 files) is built from its tracked extract rather than fetched.
`prepare:deploy` byte-checks a local copy with `build:expression-visium --check`
and rebuilds it on any difference, because a complete copy can still be stale: from
2026-12-11 to 12-13 three deploys from one long-lived worktree shipped a copy built
on 2026-11-27, before the section images and the current regional values, and the
gene page lost its section carousel and its interactive maps until the 2026-12-13
deploy (#173) shipped a current copy. `verify:release`
refuses a `dist/` whose Visium atlas lacks `sections/index.json` or an image it
names, and `verify:deploy` checks that the live site serves that index.
Measured on 2026-11-27 with all four atlases, an off-origin `pnpm run build` wrote
11,079 deployable `dist/` files before the section images (2,050 of them Visium),
11,198 with them; the largest was `nomenclature/table.js` at 17.5 MB, under the 25 MiB
per-file limit. The `.br`/`.gz` sidecars
stay out of the upload (`public/.assetsignore`) and do not count.
The application build runs no statistical refit. Each intake's bundles and audit are
checked in hypoexplorer-analysis (`check:oxt-avp`, `check:circadb` and the others).

The [incremental publisher](../../scripts/lib/r2Incremental.mts) compares a fresh
R2 inventory with the actual stored-byte MD5, size and HTTP metadata. Unchanged
objects are skipped; verified compressed bytes are reused locally. A no-op run
performs metadata reads and zero PUTs. Only current referenced query generations
are candidates for upload; old remote objects are retained. Non-MD5 remote ETags
cannot authorize a skip. The publisher verifies every required payload at R2 before
writing either mutable pointer, then verifies the result. Each payload PUT is tried
up to three times (`R2_PUT_ATTEMPTS`), 2 s and then 8 s apart
([retry](../../scripts/lib/r2PutRetry.mts)). Pointer PUTs are tried once: a delayed
retry would skip the concurrent-publisher check made just before each pointer. After
8 payloads in a row fail every try, the run stops launching PUTs and reports the
rest as not attempted, so a permanent fault (such as a token without R2 write
permission) fails in minutes. A failed object is reported with the last line of
Wrangler's error output, with credentials, token-shaped strings, URL userinfo and
query strings removed. Failed uploads withhold pointers and a rerun skips the objects
that already succeeded. On 2026-11-29, before retries, 897 of 7,299 Visium PUTs
failed transiently (exit 1, or the Windows crash code 0xC0000409) and needed two reruns.

Use `pnpm run upload:bundles --remote-dry-run --env-file .env.local` for a
read-only remote comparison; `.env.local` must set `CLOUDFLARE_ACCOUNT_ID`
beside the R2 token. With `--env-file .env.cfdeploy` the R2 inventory answers
HTTP 401. Add `--expression-only` to limit it to the current
expression generation and its pointer, or `--query-only` to limit it to the current
query build (`query/<build id>/`) and `query/tracks.js`. `--query-only` still runs the
query index `--check` against the local bundles but skips the expression check, and
uploads no dataset, QC or atlas object: use it when the index alone was rebuilt over
bundles R2 already serves, so older local bundles cannot replace newer ones there. Omit `--remote-dry-run` only for an
authorized publication. Offline `--dry-run` makes no remote requests. The source
checks remain enabled; `--skip-index-check` is only for a rerun already verified
in the same session. The ignored compression cache is `.wrangler/r2-upload-cache/`.
The account/bucket lock excludes other local publishers; CI must also serialize
publishers on different hosts. Concurrent remote changes are detected, but the REST
check-and-write sequence is not a distributed atomic transaction.

The [data-origin layout](../../src/data/dataOriginLayout.ts) is the one
statement of the bucket: its trees, the two pointers and each pointer's build-id
format (one parser, `parsePointer`), the prefixes a query generation occupies,
and for any key its tree, mutability, Cache-Control, Content-Type, purge prefix
and whether the edge path rule admits it. The uploader, the edge rules and
purge, deploy preparation and verification, `vite.config.ts` and the app's
origin probe read it. The [query-generation reader](../../scripts/lib/queryGeneration.mts)
reads both pointers and the immutable expression manifest from `public/` or the
origin for `prepare:deploy`, `fetch:query` and the uploader. The uploader
publishes only keys the edge admits (`.js` and `.pdf` under the bundle trees)
and reports any other file there instead of uploading it.

A stored file other than a pointer never changes: the uploader refuses, before any
write, an upload that would change one. A corrected study is stored at
`datasets/<id>/<revision>/`, where the revision is a hash of its files listed in
[bundleRevisions.json](../../src/data/bundleRevisions.json) and written by
`pnpm run revise:bundles <id>`. The app ([bundleRevisions.ts](../../src/data/bundleRevisions.ts),
used by `bundleSource.ts` and the QC report dialog) and the uploader read that one table, so no
upload needs a cache purge ([how to publish a correction](../runbooks/EDGE_PROTECTION.md#freshness-fixed-addresses-and-pointers)).

The uploader stores `public, max-age=300` on `/query/tracks.js` and
`/query/expression-manifest.js`, the only mutable objects, and year-long
immutable caching on everything else. When enabled, the service worker also
limits mutable pointers to 300 seconds. App version 0.14.2 changes their browser URLs to escape
previously cached responses. The edge lifetime of the pointers follows the edge
cache rules described in
[edge protection](../runbooks/EDGE_PROTECTION.md).
`public/query/` is generated and ignored. Off-origin builds remove dataset,
query and QC trees from site assets; the tracker catalog stays origin-relative.
Prerendered public documents are real assets.

The service worker is off by default: unless a build sets
`VITE_SERVICE_WORKER=1`, `vite.config.ts` emits vite-plugin-pwa's self-destroying
`sw.js`, which unregisters a returning visitor's old worker, clears its caches and
reloads its tabs, and `registerUpdates()` registers nothing. On this hosting the
worker no longer paid for itself: cross-origin bundles arrive opaque, so its data
caches stayed empty, and a Worker version replaces the whole asset set at once
(though not on every edge at the same moment; see the hashed-asset rules above). `public/_headers`
keeps `/sw.js` on `no-cache` so the self-destroying stub reaches old installs.
`src/pwa/versionWatch.ts` polls `/version.json` and is the stale-tab detector
either way. The full worker code is kept for a host where it would help. With
the flag on, navigation fallback is scoped to the root document. Updates stay prompt-gated
(`registerType: 'prompt'`, no `skipWaiting`), while `clientsClaim` lets an
activated worker control tabs that had no controller. `applyWaitingWorker()` in
`src/pwa/registerUpdates.ts` reloads on `controllerchange`, reloads plainly when
the update's worker is already active, and falls back to `forceRefresh()` after
an 8-second watchdog.

The [brand guide](../../brand/README.md) identifies the approved raster masters
and regeneration command. Header art and browser/app icons ship from
`public/brand/v1/`; with the service worker enabled, the PWA precaches them
with the shared brand CSS. Confirm
the root document and public pages both emit the shared icon links, and check
`dist/manifest.webmanifest` when changing installed-app icons.

Run only the commands required by the task. Deployment and uploading change
external state and require task authorization. Inspect current site responses,
version, edge rule state and uploader verification output to establish success.
Passing context checks establishes documentation freshness, not delivery health.

The app shell's first paint is bounded by `build.rolldownOptions.output.codeSplitting`
in `vite.config.ts` and the lazy views in `src/appViews.tsx`. The hub loads three
scripts: the entry, `vendor` (React and react-dom, captured first by priority)
and `shell` (the `$initial` app modules). recharts, xlsx, html2canvas and the two
evidence ledgers are separate chunks reached only from the views that use them.
Use groups, not `manualChunks`: Rolldown's shim captures a matched module with
its dependencies, which once put React inside the charts chunk and made every
page download recharts. After a build, check the `modulepreload` links in
`dist/index.html`; [the November 20 record](../records/APP_LOADING_2026-11-20.md) has the
measurements. `public/_headers` gives `/fonts/*` and `/brand/*` one day of
freshness with a week of stale-while-revalidate, since their names are stable
but not hashed. The hub's data-origin light probes with a bodiless HEAD.

The [September 15 loading audit](../records/DATA_LOADING_AUDIT_2026-09-15.md) records baseline
payload measurements; [the implementation report](../records/DATA_LOADING_IMPLEMENTATION_2026-09-15.md)
records the changes and their validation. Immutable
query objects use their data build ID alone as the browser cache key. Mutable
dataset filenames, metadata, nomenclature and query pointers use the first 32
hexadecimal characters of the release fingerprint as their `?v=` cache key,
so a same-version release cannot reuse an earlier generation's cached data.
Unverified development/test builds retain the app-version fallback.

## Circadian tab

The Circadian tab is under development and not offered on hypoexplorer.com:
`VITE_CIRCADIAN_TAB` is unset in `.env.production`, so the build leaves the tab
out and never requests a time-series bundle. The bundles stay on the data host.
Turning it on for a hosted build is a release decision, not a deploy default.

## HypoMap atlas

The HypoMap views are build-flagged: `VITE_HYPOMAP_EXPRESSION` (the gene page's
mouse single-cell tile, [source.tsx](../../src/search/hypomap/source.tsx), and its
HypoMap preview panel), on in `.env.production` since 2026-12-12, and
`VITE_HYPOMAP_COEXPRESSION`, which stays off. When on, they read
the atlas pinned in [hypomap-release.json](../../hypomap-release.json) from
`${VITE_BUNDLE_BASE_URL}/hypomap/<tag>/` ([atlas.ts](../../src/search/hypomap/atlas.ts),
through the shared single-cell release reader
[releaseReader.ts](../../src/search/singlecell/releaseReader.ts)). The tile's C66
sub-lines come from the tracked `src/search/hypomap/c25Children.json`, so they need
no hosted file.
Hosted builds are off-origin, so the atlas lives in R2. `pnpm run fetch:hypomap`
installs it in the ignored `public/hypomap/<tag>/`, from the release asset or from a
local archive path. `build:hypomap` in hypoexplorer-analysis produces that archive from the pinned
CELLxGENE atlas and compares it with the pins ([runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/hypomap/README.md)). A full `upload:bundles`
would also publish it when that directory exists, but it re-sends every dataset tree
too, so the atlas goes up only with `--hypomap-only`, which publishes only the atlas
and skips the dataset, query and QC trees and their checks. The uploader reads only
the pinned tag. Before any remote request it checks `manifest.json` against
`manifestSha256` and every listed file against the manifest's size and SHA-256
([hypomapAtlas.mts](../../scripts/lib/hypomapAtlas.mts)). Off-origin builds also
remove `dist/hypomap/`. The atlas cannot be served same-origin from Workers static
assets, because `public/.assetsignore` excludes `*.gz`. Only the Vite dev server
serves it from `public/`. Co-expression also calls `/hypomap-preview-api/`, which
only the offline dev server proxies to the loopback service in `services/hypomap/`.
The steps below therefore make the expression view deliverable, not co-expression.

Every atlas object is immutable under its tag. The uploader stores the `.json.gz`
files unchanged, with `Content-Type: application/gzip` and no `Content-Encoding`.
R2 returns the HTTP metadata stored with an object, and Cloudflare does not
compress `application/gzip`, so `fetch()` returns the gzip bytes. The release reader
checks them against the manifest's SHA-256 and decompresses them. If an object were stored
with `Content-Encoding: gzip`, for example by a manual upload, the browser would
decode it before `fetch()` returned. The reader would still parse the JSON, but it
would skip that file's checksum, because it verifies only gzip bytes.
`manifest.json` follows the uploader's brotli rule for text; it is checked against
`manifestSha256` after decoding either way. This follows from the uploader and
the reader, not from a live response. The repository's edge path rule
(`cloudflare/http_request_firewall_custom/hypoexplorer_data_paths.json`) admits the
manifest, metadata, search index and `genes-` shards of each published pinned tag, the
mouse and the human one, because `hypomap` and `hypomap-human`
are in `PUBLISHED_ATLAS_RELEASES` in the
[data-origin layout](../../src/data/dataOriginLayout.ts); whether the live
zone rule and the bucket match it is checked against the zone, not this file.

The spend guard counts Class B operations for the whole bucket, and the shutoff
rule blocks the whole data host, so atlas reads are covered without a change. A
gene lookup reads the manifest, metadata and search index once, then one shard.

The reader uses `fetch()`, so the bucket needs a CORS policy for the app
origins whatever `VITE_BUNDLE_CORS` says:

```json
{ "rules": [ { "allowed": { "origins": ["https://hypoexplorer.com", "https://www.hypoexplorer.com"], "methods": ["GET", "HEAD"] } } ] }
```

R2 CORS applies to the whole bucket. It does not change how bundles load; they
stay script tags until `VITE_BUNDLE_CORS` is set, which is a separate decision. The
data host caches every response, and R2's documentation says cached objects keep
their CORS headers until they are refreshed. It is not verified whether a response
first cached for a request without `Origin` (a crawler, `curl`) or for the other
app origin is later served to the app without a matching
`Access-Control-Allow-Origin`. `pnpm run verify:edge --hypomap` tests the
no-`Origin` case; run it again with `APP_ORIGIN=https://www.hypoexplorer.com`. If
either fails, add a response header transform rule on `data.hypoexplorer.com`
for `starts_with(http.request.uri.path, "/hypomap/")` that sets
`Access-Control-Allow-Origin: *`, and purge `data.hypoexplorer.com/hypomap/<tag>/`.
The atlas is public and read without credentials. `edge:apply` does not manage
transform rules, so that rule is added by hand.

Hosted status of the pinned `hypomap-atlas-2026-12-04`, published on 2026-12-12
by the steps below: the edge path and burst rules name the tag, its 404 objects
(141.5 MB) are in R2, `verify:edge --hypomap` passed for both app origins, and
`.env.production` sets `VITE_HYPOMAP_EXPRESSION=1`.

Loopback pages in online development, Vite preview and browser smoke tests use
`/__published/` for the pinned files of the published atlases and the Visium maps. The [Vite proxy](../../scripts/lib/atlasProxy.mts)
accepts only GET and HEAD for published release paths and strips credentials.
Smoke preview reads the data origin from the built `version.json`. Tests use the
same browser requests as a local preview. The hosted app still requests files
directly from the data origin. `verify:edge --hypomap` and `--hypomap-human` check hosted
CORS.

Offline requests stay on the local server. The unpublished macaque release also uses
local files on loopback and requires its flag and installation.
The [reader](../../src/search/singlecell/releaseReader.ts) reports missing files,
refused reads and network errors. Local previews identify disabled viewers.

To publish an atlas tag, in order, each step only with the maintainer's approval:

1. Install the pinned release with `pnpm run fetch:hypomap <archive>` from the
   local archive `build:hypomap` produced in hypoexplorer-analysis (or with no argument, once the release
   asset named in `hypomap-release.json` is attached; R2 delivery does not need it).
   For `hypomap-atlas-2026-12-04` it prints `Verified 404 atlas files`.
2. `pnpm run edge:apply`. The dry run should show updates to
   `hypoexplorer_data_paths` and `hypoexplorer_data_burst` only. Then run
   `pnpm run edge:apply --apply` and `pnpm run verify:edge`.
3. If the bucket's CORS policy is ever replaced, write the policy above to a file
   and run `pnpm exec wrangler r2 bucket cors set hypoexplorer-datasets --file <file>`.
4. `pnpm run upload:bundles --hypomap-only --remote-dry-run --env-file .env.local`,
   then the same command without `--remote-dry-run` for the authorized upload. It
   needs no purge: the tag is part of the address. Never publish the atlas through a full upload. The
   uploader refuses any argument it does not know before doing any work, so a
   mistyped `--<id>-only` stops the run instead of becoming a full upload.
5. `pnpm run verify:edge --hypomap`, once for each app origin.
6. Only then commit `VITE_HYPOMAP_EXPRESSION=1` in `.env.production` and run
   `pnpm run deploy:cf`, with a hosted smoke check that the POMC gene page shows the
   HypoMap tile. In the same commit, update
   [expression.smoke.spec.ts](../../scripts/smoke/expression.smoke.spec.ts). The
   spec expects exactly two species tiles for POMC: `hypomap-mouse`, which ranks GLU-5
   first, and `hypomap-human`, which ranks C4-373 (340 of 417 nuclei) first. A tile is
   drawn as soon as a flag is on and its pin names a built release, before any data
   loads, so a macaque go-live must expect a third tile, `macaque-atlas`.

A new tag repeats steps 1, 2, 4 and 5 on a branch that changes the pin, because the
path rule names the tag and is written from the pin. The rule admits one tag per
release, so
while the flag is on, `edge:apply --apply` stops admitting the tag the deployed build
reads: upload and check the new tag first (R2 uploads do not pass the edge rules),
then run `edge:apply --apply`, `verify:edge --hypomap` and `deploy:cf` back to back,
and expect the tile to fail to load in between.

## Visium section maps

The interactive HYPOMAP Visium maps are build-flagged: `VITE_VISIUM_MAPS`,
on in `.env.production` since 2026-11-29, when the release was uploaded, the edge
rules applied, the bucket CORS policy set and `verify:edge --visium` passed. When on (and `visium-maps-release.json` pins a manifest), the
gene page's Visium tile offers "<GENE> on all 9 sections" for every measured gene,
not only the 12 with precomputed images, and draws the gene on a canvas from its
per-spot counts ([visiumMaps.ts](../../src/search/visiumMaps.ts),
[format](../../src/search/visiumMapFormat.ts)). The release sits under
`${VITE_BUNDLE_BASE_URL}/visium/<tag>/`: `manifest.json`, `geometry.bin.gz`
(285 KB), `shard-hashes.bin` (256 KB) and 7,296 gene shards `genes-NNNN.bin.gz`;
7,299 files, 237.8 MB in all. A first view reads the manifest, geometry and hash
table once, then one shard per gene. The app checks the manifest against
`manifestSha256`, the hash table and the decompressed geometry against the
manifest, and each decompressed shard against the table, before decoding. The
hashes cover decompressed bytes, so a host that adds `Content-Encoding: gzip` (as
the Vite dev server does for `.gz` files) still verifies.

`pnpm run build:visium-maps --from <rds>` builds it from the pinned RDS into the
ignored `public/visium/<tag>/` ([data runbook](../../data/expression/visium/README.md#interactive-maps));
nothing in CI builds or reads it. Off-origin builds remove `dist/visium/`, so a
deploy from a checkout that holds the maps does not ship them as assets. A full
`upload:bundles` publishes the release when that directory exists; `--visium-only`
publishes only it and skips the dataset, query and QC trees and their checks.
Before any remote request the uploader checks the directory with
[visiumMaps.mts](../../scripts/lib/visiumMaps.mts): the manifest against the pin,
the fixed files against the manifest, every decompressed shard against the hash table, and no
extra or missing file. The `.bin.gz` and `.bin` files are stored as-is
(`application/gzip`, `application/octet-stream`, no `Content-Encoding`), like the
atlas's `.json.gz`. The edge path rule admits the pinned tag's three fixed files
and `genes-` + four characters + `.bin.gz`; the burst rule counts the prefix; the
spend guard and the shutoff rule cover it without a change.

The maps are read with `fetch()`, so they need the same bucket CORS policy as the
atlas (above). To publish a maps tag, in order:

1. `pnpm run build:visium-maps --from <rds>` (it refuses any difference from the
   pinned content and stored bytes).
2. `pnpm run edge:apply`. The dry run should show updates to
   `hypoexplorer_data_paths` and `hypoexplorer_data_burst` only. Then
   `pnpm run edge:apply --apply` and `pnpm run verify:edge`.
3. The CORS policy above, if the bucket does not have it yet.
4. `pnpm run upload:bundles --visium-only --remote-dry-run --env-file .env.local`,
   then the same command without `--remote-dry-run` for the authorized upload.
5. `pnpm run verify:edge --visium`, once for each app origin.
6. Only then decide whether a hosted build turns on `VITE_VISIUM_MAPS`.

A new tag repeats steps 1, 2, 4 and 5, because the path rule names the tag.

The section images' region labels are placed from this release's geometry
(`data/expression/visium/sections/region-anchors.tsv`, pinned with the geometry's
SHA-256). Those anchors are where a label may start; the page then reads the region
image and keeps a label only where its own colour fills enough of the label's box
(`placeLabels` in `src/search/visiumSectionIndex.ts`). After a new tag, run
`pnpm exec tsx scripts/place_visium_region_labels.mts`. If the geometry changed,
record the new anchors with `--record` and rebuild with `pnpm run build:expression-visium`.

## Human HYPOMAP snRNA-seq atlas

The second hosted atlas: `VITE_HYPOMAP_HUMAN_EXPRESSION` is `1` in `.env.production` and
`.env.development`. `hypomap-human-release.json` pins the tag, the archive and manifest SHA-256 that
`build:hypomap-human --atlas <human h5ad>` in hypoexplorer-analysis reproduces from the pinned
CELLxGENE H5AD ([runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/hypomap/human/README.md)).
`pnpm run fetch:hypomap-human <archive>` installs it into `public/hypomap/<tag>/` for
`dev:offline`. The release sits under `hypomap/<tag>/` beside the mouse one: 580 files,
223 MB. A first lookup reads the manifest, metadata and search index once (0.8 MB), then
one shard per gene (385 KB averaged over all shards, about 600 KB for a protein-coding
gene, 830 KB at most). A full upload never carries it
([hypomapAtlas.mts](../../scripts/lib/hypomapAtlas.mts)); only `--hypomap-human-only` does.

What it makes public, for every feature, donor and C4 cluster: how many nuclei have a count
and the sum of their values. 245 of the 2,811 donor and cluster pairs that hold any nuclei
hold exactly one, so there the two numbers are that nucleus's own. `metadata.json.gz` also
lists each of the 11 donors with its ID, study, sex, age in years, and sample and nuclei
counts, and how many nuclei it has in each cluster.
CELLxGENE publishes the same IDs, sexes and ages in the source file, and on 2027-01-01 the
maintainer chose to keep the ages.
The app shows donor IDs only. The recorded sexes agree with the release's own counts: XIST is
detected in 84% to 96% of the nuclei of the five female donors and in under 1% of the six
male donors', and UTY the other way round (under 1%; 51% to 89%).

Licence basis, read on 2027-01-01: the authors' Cambridge deposit of the atlas
(doi:10.17863/CAM.111988) is CC BY 4.0 in DataCite, its record and its README, and
CELLxGENE's submission policy offers its datasets under the same licence. The Siletti nuclei
are less certain: those authors' repository names no data licence, and the Allen Institute,
which co-produced them, labels its own copy
[CC BY-NC 4.0](https://alleninstitute.github.io/abc_atlas_access/descriptions/WHB-10Xv3.html).
Either licence allows non-commercial use with credit. Confirm with the Siletti authors
before any commercial use. BICCN's terms ask web applications to credit it and the
laboratories; How to cite does.

Hosted status of the pinned `hypomap-human-2026-12-11`, published on 2027-01-01 with
version 0.18.0: the edge path and burst rules name the tag, its 580 objects (223 MB) are in
R2, and each matches its local file's SHA-256 when downloaded from the data host.
`verify:edge --hypomap-human` passed for both app origins. Online development, `vite preview`
and CI's browser smoke read the data host; `dev:offline` with the flag in
`.env.offline.local` reads the local copy.

A new human tag needs the maintainer's approval of its files and licence, then, in order:

1. Change the pin. `src/data/dataOriginLayout.ts` is a contract file: change it only if the
   admitted releases change, in hypoexplorer-analysis first, and copy it here with
   `contract:sync` ([steps](../runbooks/REPOSITORY_SPLIT.md#change-a-contract-file)).
2. From the branch, [the HypoMap atlas](#hypomap-atlas) step 2 (`edge:apply`). Until the
   branch is merged, run `edge:apply` and `verify:edge` only from it: from `main`,
   `edge:apply --apply` would undo the change, and `verify:edge` would report the new
   manifest as wrongly admitted. That report is no reason to roll back.
3. `pnpm run upload:bundles --hypomap-human-only --remote-dry-run --env-file .env.cfdeploy`,
   then the same command without `--remote-dry-run`.
4. `pnpm run verify:edge --hypomap-human`, once for each app origin.
5. On the branch, update this status, renew the review records that this makes stale, and
   [raise the version](../DEVELOPMENT.md#deploying): `deploy:cf` stops while `CHANGELOG.md`
   lists unreleased changes.
6. Merge into `main`, run `pnpm run deploy:cf`, and check on the POMC gene page that the Human tile and
   its viewer load.

On 2027-01-01 there was no `CLOUDFLARE_EDGE_TOKEN` at hand, and Wrangler's login cannot edit
zone firewall rules. The two rules were written with Cloudflare's `cf` CLI instead:
`cf auth login --scopes zone.read zone-waf.read zone-waf.write`, then
`cf rulesets rules update` with the bodies that `planPhase`
([edgeRules.mts](../../scripts/lib/edgeRules.mts)) computes from the live rules.

## Macaque single-nucleus atlas

Built locally, not published; `VITE_MACAQUE_ATLAS_EXPRESSION` stays off.
`macaque-atlas-release.json` pins the release (tag, archive and both SHA-256), and
[the runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/macaque-atlas/README.md) rebuilds it from the six
maintainer-held per-animal objects, passed only as `HX_MACAQUE_RDS_DIR`. When the
flag is on, [atlas.ts](../../src/search/macaqueAtlas/atlas.ts) reads the schema-3
files from `${VITE_BUNDLE_BASE_URL}/macaque-atlas/<tag>/` through the shared release
reader, which checks `manifest.json` against `manifestSha256` and each gzip file
against the manifest. `pnpm run fetch:macaque-atlas` installs a release asset or a
local archive in the ignored `public/macaque-atlas/<tag>/`; only the Vite dev
server serves it, and off-origin builds remove `dist/macaque-atlas/`.

The archive is 33 MB: 16,283 features in 128 shards, and a gene lookup reads the
manifest, metadata and search index once, then one shard (about 256 KB on average).
The release is not in `PUBLISHED_ATLAS_RELEASES` in the
[data-origin layout](../../src/data/dataOriginLayout.ts), so the data host's path rule
answers `macaque-atlas/<tag>/` with a 403, `upload:bundles --macaque-atlas-only`
refuses it, a full upload never carries it
([hypomapAtlas.mts](../../scripts/lib/hypomapAtlas.mts)) and `verify:edge` checks that
its manifest stays blocked. Publishing first needs the maintainer's decision on the
per-animal aggregates and the source terms. Then add `'macaque-atlas'` to
`PUBLISHED_ATLAS_RELEASES` in hypoexplorer-analysis and copy the file here with
`contract:sync` (it is a contract file). In the same approved go-live commit here, run
`pnpm run edge:apply --write-payloads` and add the regenerated `cloudflare/`
payloads; then follow [the HypoMap atlas](#hypomap-atlas) steps 2 to 6 with
`pnpm run upload:bundles --macaque-atlas-only` (`--remote-dry-run` first),
`pnpm run verify:edge --macaque-atlas` and `VITE_MACAQUE_ATLAS_EXPRESSION=1`. The bucket
CORS policy above already covers the whole bucket. Never a full upload.
