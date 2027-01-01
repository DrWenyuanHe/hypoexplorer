# Developer guide

How to run, check and change HypoExplorer from this repository. The
[README](../README.md) has the short version.

## Setup

You need Node.js 22 or later. `package.json` pins pnpm, which Corepack installs.

```bash
corepack enable
pnpm install
pnpm run fetch:query
pnpm run fetch:expression
pnpm dev
```

- `fetch:query` downloads the query and tracker catalogs the app is built against.
  Run it again after installing offline data or when the published indexes change,
  then restart Vite or rebuild the preview. For a custom data origin, set
  `VITE_BUNDLE_BASE_URL` in the shell running the fetch as well.
- `fetch:expression` downloads the GTEx, HPA and Allen reference atlases (about
  230 MB) for the Expression survey. Without them, those three collections show as
  unavailable. The unit tests need them.

### Data origin

The dataset bundles, the cross-dataset query index and the QC files are served
from `https://data.hypoexplorer.com` (Cloudflare R2 behind the edge cache).
`.env.development` and `.env.production` point the dev server and `pnpm run build`
there. To use another origin, set `VITE_BUNDLE_BASE_URL` in
`.env.development.local` or `.env.production.local`. Vite reads those after the
committed files.

Online development enables the mouse HypoMap, the human HYPOMAP atlas (once it is
[published](agent-context/delivery.md#human-hypomap-snrna-seq-atlas)) and the Visium maps. Open the app on
`localhost` or `127.0.0.1` so Vite can fetch those files from the data host.
For a production-style local preview, run `pnpm run build` and then
`pnpm exec vite preview`. Rebuild after changes to the code or hosted catalog.

The app loads all data on demand. `index.html` loads only the JavaScript bundle;
the hub fetches the default dataset's metadata, and the explorer loads a track the
first time it is opened. Cross-dataset questions are answered from the prebuilt
query index in a few requests, not by downloading every study.

### Running without the data origin

The [hypoexplorer-data](https://github.com/DrWenyuanHe/hypoexplorer-data)
releases carry the same dataset bundles and QC reports, so you can
run the app entirely from your own checkout. The repository is private until
publication: `pnpm run fetch:data` downloads through the GitHub API with your
`gh auth login` session or a `GH_TOKEN`, and an account without access gets a
404.

```bash
pnpm install
pnpm run data:offline   # restore the pinned release, then build the query indexes
pnpm run dev:offline    # http://localhost:5173, reading public/ only
```

- `data:offline` runs `fetch:data --no-matrices` (the release in
  `data-release.json`, checked against its SHA-256 values), then
  `build:query-index` and `build:expression-index` over the restored bundles.
- `fetch:data` lists the restored files in `.git/info/exclude` and keeps the
  release's verified `files.tsv` at `git rev-parse --git-path fetch-data/files.tsv`.
- Run `data:offline` again when `data-release.json` changes. Pulling the new pin does
  not update files restored earlier, and `dev:offline` does not check them. Files from
  a release before data-2026-12-28 have wrong sample values for GSE135639 and GSE157077.
  Before data-2026-12-29, the GSE236077 files include a sample that is not hypothalamus.
- `data:offline` skips the matrices. If you restored them, run `pnpm run fetch:data`
  instead, then `pnpm run build:query-index` and `pnpm run build:expression-index`.
- `dev:offline` (`scripts/dev/dev_offline.mjs`) starts Vite in `offline` mode with
  `VITE_BUNDLE_BASE_URL` forced empty, even if your shell sets it, so every bundle
  and index is read same-origin from `public/`. It refuses to start until
  `data:offline` has run. Vite also forces local data paths when started directly
  with `--mode offline`, including when the shell specifies a hosted origin.
- With the offline release installed, `pnpm run fetch:query` saves the hosted query
  metadata under `.tmp/online-query/` by origin. Normal development and hosted builds
  use that snapshot. Offline mode keeps its own pointers and shards in `public/query/`.
  You can switch between `pnpm dev` and `pnpm run dev:offline` without rebuilding.
- **KEGG is not included.** Each pathway bundle keeps an empty KEGG collection, so
  the app shows GO Biological Process, Hallmark and Reactome results and no KEGG
  results. `public/datasets/KEGG_NOT_INCLUDED.md` explains why;
  hypoexplorer.com still shows them.
- **Macaque per-animal values are not included.** The macaque bundles keep their
  DE and FGSEA results but not the per-animal normalized CPM, so that study's
  sample-level plots and exports are empty.
- **Never publish these bundles.** `fetch:data` writes
  `public/datasets/.public-data-release.json` beside them, and
  `pnpm run upload:bundles` refuses to upload while it finds that marker,
  `KEGG_NOT_INCLUDED.md`, an emptied withheld field
  (`scripts/lib/withheldBundleFields.mts`: the macaque CPM and two CircaDB
  studies' per-sample values), a published pathway bundle with no KEGG results, a
  pathway index that names no KEGG pathway or a macaque QC bundle without its KEGG
  summary, including for a single-dataset
  `--only` upload: uploading them would replace the full production bundles on R2.
  Do not delete the marker to get a scoped upload through; upload from a checkout
  that holds only full bundles. `--allow-reduced-bundles` overrides the check.
- The Dataset Tracker page is not available offline; its catalog is not in the
  release.
- The GTEx, HPA and Allen reference atlases are third-party data and are not in
  the release. Run `pnpm run fetch:expression` for them, or the Expression survey
  shows those three collections as unavailable.

## Commands that work from a fresh clone

These run after `pnpm install`. Those marked * also need `pnpm run fetch:query`
first, and `pnpm test` needs `pnpm run fetch:expression` as well.

| Command | What it does |
|---|---|
| `pnpm dev` * | Dev server on http://localhost:5173 |
| `pnpm run build` * | Production build in `dist/`, plus the static study and guide pages. It runs `vite build` only; the scientific checks are separate commands |
| `pnpm run verify:release` | Checks the built release metadata, bootstrap script, guide pages, citation version, reference atlases and tracker catalog (run `prepare:deploy` and `build` first) |
| `pnpm test` * | Vitest unit and component tests |
| `pnpm run test:scripts` | Node tests for the shared script helpers, the split manifest and the contract lock |
| `pnpm run test:smoke` | Playwright smoke tests on the built site: every view and explorer tab, search to study, shared links and history, saved exports, the volcano canvas (run `build` first; install Chromium with `pnpm exec playwright install chromium`) |
| `pnpm run lint` | Biome lint |
| `pnpm run typecheck` | TypeScript for the app, the scripts and the spend-guard Worker |
| `pnpm run test:context` | Tests for the agent-context tooling |
| `pnpm run context:check` | Checks the agent-context maps, links and reviews against the sources ([maintenance](agent-context/README.md)) |
| `pnpm run check:public-safety` | Checks every tracked file for credentials, personal information and missing third-party notices |
| `pnpm run check:split` | Checks that every file has exactly one owner (explorer, data or contract) in `scripts/split/manifest.txt`, that no file returned to a folder that moved to hypoexplorer-analysis and that no import crosses a repository boundary |
| `pnpm run contract:check` | Checks that the files shared with hypoexplorer-analysis match `scripts/split/contract-lock.json` ([how to change one](runbooks/REPOSITORY_SPLIT.md#change-a-contract-file)) |
| `pnpm run deadcode` | knip: unused files, dependencies and exports in `src/` (run `fetch:query` first on a fresh checkout) |
| `pnpm run check:version` | Checks that the version was raised since the last deploy and is the same in `package.json`, `VERSION`, `CITATION.cff` and `CHANGELOG.md` |
| `pnpm run prepare:deploy` | Fetches whatever the production build ships but the repository does not carry (below) |

## Deploying

Deploys are manual. Every deploy gets a new version, because the version badge
is how a visitor sees that the site changed. In the pull request, raise `version` in
`package.json` and `CITATION.cff`, raise `VERSION` (it has a fourth number), and move the
entries under "Unreleased" in `CHANGELOG.md` below a new `## [x.y.z.0] - date` heading.
Raise the last number for fixes and the middle one for new features.

`pnpm run deploy:cf` needs `.env.cfdeploy` with the Cloudflare credentials. It first runs
`check:version` (`scripts/deploy/app_version.mts`), which stops when the four files
disagree, when `CHANGELOG.md` still lists unreleased changes, or when hypoexplorer.com
already runs the same version from another commit. Then it runs:

1. `prepare:deploy` (`scripts/deploy/prepare_deploy.mts`). It fetches the inputs a
   production build ships but this repository does not carry: the query catalog
   from the data origin, the tracker catalog from hypoexplorer.com, and any GTEx,
   HPA or Allen atlas under `public/expression/` that is missing or incomplete.
   Complete local atlases are kept. If the build's selected query pointers differ
   from the data origin's, it stops: the deployed app would pin an index R2 does
   not serve. Upload the index first, or pass `--refresh-query` to take the origin's.
2. `build`. The brotli/gzip sidecars from `precompress` are only for an Apache
   host (`pnpm run deploy:dist` = `build` + `precompress`); Cloudflare compresses
   at the edge and the upload skips them.
3. `verify:release`, which fails if `dist/` lacks an atlas file or the tracker
   catalog, because deploying without them removes them from the live site.
4. `wrangler deploy`, then `verify:deploy` against https://hypoexplorer.com.

`pnpm run deploy:cf:dry` runs `check:version`, steps 1 to 3 and `wrangler deploy --dry-run`.
Uploading dataset bundles to R2 (`pnpm run upload:bundles`) is a separate step;
see the [delivery runbook](agent-context/delivery.md).

The code that builds the dataset bundles, replays evidence or compares against the
authors' results is in the private hypoexplorer-analysis repository; see
[working across the repositories](runbooks/REPOSITORY_SPLIT.md). The index and
expression-index builders here need the full dataset bundles.

## Checks on pull requests

These checks run on every pull request to `main`. The ruleset requires all of them except Public
safety, so read that result before merging:

| Check | Workflow | Runs |
|---|---|---|
| Lint and typecheck | `application.yml` | `lint`, `typecheck`, `deadcode`, `test:context`, `test:scripts`, `test:service`, `context:check`, `check:split`, `contract:check` |
| Unit tests | `application.yml` | `pnpm test` with the fetched catalogs and atlases |
| Build and browser smoke | `application.yml` | `prepare:deploy`, `build`, `verify:release`, `test:smoke` against R2 (one retry; a test that needed it is reported as flaky) |
| Public safety | `public-safety.yml` | `check:public-safety` over every tracked file |
| CodeQL (actions, javascript-typescript, python) | `security.yml` | Code scanning |
| Dependency review | `security.yml` | Fails on a new dependency with a high or critical advisory |

## Where things are

| Path | What it holds |
|---|---|
| `src/hub/`, `src/library/` | The landing page and the dataset library |
| `src/explorer/` | Explorer position, track navigation and tab declarations |
| `src/gene-explorer/`, `src/pathway-explorer/` | Per-study gene and pathway views |
| `src/compare/`, `src/compareset/`, `src/crossdataset/` | Cross-track, compare-set and cross-study reports |
| `src/expression-survey/`, `src/circadian/` | Baseline expression and rhythm views |
| `src/verification/`, `src/qc/` | Evidence badges, verification records and QC tables |
| `src/nomenclature/`, `src/search/` | Symbol authority reference and unified search |
| `src/data/` | The dataset registry, bundle loading and the query index client |
| `scripts/` | Index builders, static page generation, deploy, fetch and verification tools |
| `workers/`, `cloudflare/` | The R2 spend guard and the edge cache and WAF rules |
| `brand/` | Logo masters, exports and the Manrope font (OFL) |

## Further reading

- [CONTEXT.md](../CONTEXT.md): domain vocabulary (dataset, track, group, contrast). Read it before changing the data layer.
- [DATASET_CONTRACT.md](DATASET_CONTRACT.md): the data shapes a dataset bundle must provide.
- [REAL_DATA_SHAPES.md](REAL_DATA_SHAPES.md): quirks of the upstream tables the builders handle.
- [EXPRESSION_SURVEY.md](runbooks/EXPRESSION_SURVEY.md): survey sources, scales and eligibility.
- [AGENT_EXPORT.md](runbooks/AGENT_EXPORT.md): the full analysis-table export.
- [SEO.md](runbooks/SEO.md): static study pages and source attribution.
- [PERF_BASELINE.md](runbooks/PERF_BASELINE.md) and [REFACTOR_CHECKLIST.md](runbooks/REFACTOR_CHECKLIST.md): what to measure and what to preserve.
- [DESIGN.md](../DESIGN.md) and [PRODUCT.md](../PRODUCT.md): the design system and product commitments.
