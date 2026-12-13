# Human HYPOMAP snRNA-seq atlas release

The gene page's human single-cell lane (`src/search/hypomapHuman/`) reads one release
built from the published human HYPOMAP single-nucleus atlas (Tadross et al. 2025,
*Nature*, [doi:10.1038/s41586-024-08504-8](https://doi.org/10.1038/s41586-024-08504-8)):
433,369 nuclei from 11 donors, as deposited on CELLxGENE Discover. 121,405 of those
nuclei, from 3 donors, are the hypothalamus nuclei of Siletti et al. 2023 (*Science*
382:eadd7046), which HYPOMAP integrated. `hypomap-human-release.json` pins the release
the app installs, and [`provenance.json`](provenance.json) pins the input and the
expected outputs.

The release holds aggregates only: for every feature, per donor and per C4 cluster, the
number of detected nuclei and the sum of their log-normalised values. It contains no
per-nucleus data.

## Input

| Input | Where it comes from | Tracked |
| --- | --- | --- |
| `source/af06d70d-a2bc-43c1-8378-bc545bc8ee2c.h5ad` (5.2 GB) | CELLxGENE Discover collection `d0941303-7ce3-4422-9249-cf31eb98c480`, dataset `a2c833f7-b7f1-4f4d-ad31-cae478b601b7`, dataset version `af06d70d-a2bc-43c1-8378-bc545bc8ee2c` (`atlas.url` in `provenance.json`; CELLxGENE schema 7.1.0) | No |

`data/hypomap/source/` is gitignored. `build_human_release.py` checks the file's size and
SHA-256 against `provenance.json` before building and refuses to build on a mismatch.

## Rebuilding the release

```sh
pnpm run build:hypomap-human --atlas <human h5ad>   # python scripts/hypomap/build_human_release.py
python scripts/hypomap/build_human_release.py --atlas <human h5ad> --out <empty folder>
```

`--atlas` reads a copy kept elsewhere, which is still checked against the pin; without
it the builder reads `data/hypomap/source/<datasetVersion>.h5ad`. The pinned runtime is
`release.runtime` in `provenance.json` (system Python 3.12 with NumPy, SciPy, pandas and
h5py; compressed bytes depend on the zlib version and rounded sums on NumPy and SciPy).

The exporter (`scripts/hypomap/export_human_atlas.py`) reads the obs metadata, then
streams `raw/X` in chunks of 25,000 rows, never the whole matrix. Rows are not
contiguous by donor or Dataset, so each nucleus is mapped to its (donor, C4 cluster)
pair (2,811 non-empty pairs) and each chunk is added with sparse indicator products.
On a desktop with 30 GB of memory the build takes about 10 minutes, most of it
validating and writing the shards, and peaks at about 5 GB. It writes
`build/<tag>/` (gitignored):

- `export/`: the browser files (`manifest.json`, `metadata.json.gz`,
  `search-index.json.gz` and 577 `genes-NNNN.json.gz` shards of 64 genes), written by
  `scripts/hypomap/cell_atlas_wire.py` (schema 3).
- `hypomap-human-atlas.tar.gz`: those files packaged by `package_release.py`.

The release's pinned timestamp and shard size are passed through, so a matching input
and runtime reproduce the manifest and archive byte for byte; the script compares both
hashes with the pins and exits non-zero if either differs. To cut a new release, set the
new `tag` (`hypomap-human-YYYY-MM-DD`, the build date) and `generatedAt`
(`YYYY-MM-DDT00:00:00+00:00`) in both `provenance.json` and `hypomap-human-release.json`,
then run the builder with `--pin`, then once more without it into a fresh `--out` to
confirm the bytes.

To use a local build in the app:

```sh
pnpm run fetch:hypomap-human data/hypomap/build/<tag>/hypomap-human-atlas.tar.gz
```

then set `VITE_HYPOMAP_HUMAN_EXPRESSION=1` in `.env.offline.local` and run
`pnpm run dev:offline`. `src/__tests__/humanHypomapInstalledAtlas.test.ts` checks the
installed release against the values below and is skipped where it is not installed.

### What the builder refuses

- a missing (-1) category code anywhere it reads, or a blank or `NA` label at C0–C4;
- a C4 cluster with more than one parent at any level or more than one region, and a
  C4 label carrying a C3 code that is not its own C3 parent's label;
- a donor in more than one Dataset (or with two sexes, ages or primary-data flags);
- duplicate Ensembl IDs, `raw/var` that differs from `var`, or a `raw/X` shape other
  than 433,369 × 36,924;
- a stored count that is not a finite positive integer, unordered or duplicate entries,
  or a nucleus without counts;
- totals that do not reconcile: detected (feature, nucleus) pairs must equal the
  1,150,647,101 stored counts, no pair may have more detected than eligible nuclei,
  and eligible nuclei must add up to the atlas.

## Metric definitions

The mouse HypoMap contract, shared by every single-cell atlas on the gene page:

- **Detection:** a stored `raw/X` count of at least 1.
- **Nucleus total:** the sum of the nucleus's `raw/X` counts over all 36,924 features.
  It is not `nCount_RNA`, which the authors computed before CELLxGENE filtered features
  and which runs 0.7–16% larger (median 5.5%).
- **Value:** ln(1 + 10,000 × count / nucleus total), summed over detected nuclei as the
  log sum and rounded to 6 decimals.
- **% detected** = 100 × detected / eligible nuclei; **mean when detected** = log sum /
  detected; **mean over all nuclei** = log sum / eligible.
- **Units** are the 11 donors (`donor_id`), the replicate unit: 8 Tadross donors and 3
  Siletti donors, listed by Dataset and then by donor ID. Pooled values add the donors.
  There are no test statistics.
- **Cell types** are the 452 C4 clusters (`C4_named`), in hierarchy order (C3 number,
  then C4 number; the 37 C3 clusters the authors did not split keep their C3 label at
  C4 and sort first within their C3). Each names its C0 class. The panel's C3 (156) and
  C2 (52) levels add each donor's detected nuclei, log sums and eligible nuclei over the
  child C4 clusters exactly; the hierarchy is strictly nested.
- **Regions:** `region`, 21 deposited labels. A region is a function of the C4 cluster
  (the authors' cluster-level assignment), not a dissection. `NA` (180,472 nuclei) is
  no region; `Thalamaus` (512) and `Thalamus` (1,278) stay separate as deposited.
  Display names follow the Visium reference (`scripts/build_visium_reference.mts`).

The release keeps the full cohort, Siletti's 121,405 nuclei included, although CELLxGENE
marks them `is_primary_data = False` (they are also published in Siletti's own
collection). Within this atlas every nucleus is distinct, so none is counted twice.

The search index holds each feature's `feature_name` and its unversioned Ensembl ID.
There is no alias layer: 45 names repeat across 445 features (`Y_RNA` ×134, `U3`, `U6`,
snoRNAs), and searching one of them reports every feature by its Ensembl ID. The client
retries a missing symbol once through its HGNC rename group
(`src/data/symbolRenames.ts`); the tile and the panel then name the stored symbol. MGI and
RGD rename groups are never read. The rename table holds only renames the corpus stores, so
an HGNC alias outside it (IFT54 for TRAF3IP1) still misses here. Applying the macaque
exporter's `hgnc_aliases` rule to the human features finds 124 stored under an HGNC
previous or alias symbol whose current symbol no feature holds; 16 are reachable through
the rename table and 108 are not (IL36R, ZBTB35, ASPNAT, IL33R and IFT54 among them).
Because the index has no aliases, the lane words such a miss as "not found under this
symbol in HYPOMAP snRNA-seq" rather than saying the gene is absent. The next human tag
should build the index aliases with that rule (`aliases=` to `write_release`, the count and
SHA-256 pinned in `provenance.json` as the macaque `symbolAliases` pin is) and add an
installed-release assertion such as IFT54 → TRAF3IP1; the wording then reverts by itself,
because it follows the index.

## Caveats

- **Region is cluster-assigned.** The tile's sub-line names the cluster code and its
  class; the panel shows "Region (cluster-assigned): …" as a muted note and a separate
  CSV column. Spatial questions belong to the HYPOMAP Visium tile.
- **The Siletti donors dominate the neurons.** Most neuron nuclei come from the 3
  Siletti donors, so per-donor dots are noisy (a donor with fewer than 15 nuclei of a
  cluster draws a dashed dot) and the HYPOMAP and Human Protein Atlas snRNA-seq tiles,
  which share those nuclei, are not independent evidence.
- **Ambient RNA.** % detected counts any nucleus with a count; for abundant transcripts
  it includes ambient RNA. Mean over all nuclei is the steadier signal, and the panel can
  rank by it.
- **Small clusters.** 31 C4 clusters hold fewer than 100 nuclei (median 271); the tile
  ranks only clusters with at least 100, and the panel marks the rest `n < 100`.
- **Not the CELLxGENE X.** The derived cluster tables built from `X` (normalised by
  `nCount_RNA`) give the same detected counts but means about 1–2% lower: POMC C3-129
  averages 2.2398 there and 2.2830 here.
- **No ortholog mapping.** Symbols match case-insensitively, so `Pomc` finds `POMC`; a
  mouse-only symbol misses, even when a mouse or rat rename group links it to a symbol
  HYPOMAP stores (`Mtap2` does not reach `MAP2`).

## Verification

The pinned release reproduces an independent full `raw/X` stream, whose detected counts
agree with the derived C3 tables for POMC, AGRP, NPY and OXT:

| Gene | Level | Cluster | Detected / eligible | % | Mean when detected |
| --- | --- | --- | --- | --- | --- |
| POMC | C4 | C4-373 Mid-2 GABA-GLU-3 POMC PRDM12 | 340 / 417 | 81.53 | 2.5822 |
| POMC | C4 | C4-374 Mid-2 GABA-GLU-3 POMC CALCR | 204 / 371 | 54.99 | 2.3953 |
| POMC | C4 | C4-375 Mid-2 GABA-GLU-3 POMC ANKRD30A | 147 / 357 | 41.18 | 1.4351 |
| POMC | C3 | C3-129 Mid-2 GABA-GLU-3 POMC | 691 / 1,145 | 60.35 | 2.2830 |
| POMC | C2 | C2-44 Mid-2 GABA-GLU-3 | 1,418 / 5,608 | 25.29 | 1.4698 |
| AGRP | C4 | C4-355 Mid-2 GABA-GLU-1 RGS22 AGRP | 122 / 373 | 32.71 | 1.0197 |
| AGRP | C3 | C3-58 Mid-1 GABA-5 GAL | 125 / 739 | 16.91 | 0.7783 |
| OXT | C4 | C4-313 Mid-3 GLU-4 OXT | 303 / 309 | 98.06 | 4.4164 |
| NPY | C4 | C4-184 Pre-2 GABA-3 NXPH2 NPY | 198 / 227 | 87.22 | 3.2883 |

POMC is detected in 13,652 of 433,369 nuclei, AGRP in 1,514. In C3-129, the Siletti
donors hold 679 of 1,097 detected (61.90%) and the Tadross donors 12 of 48 (25.00%);
five Tadross donors have no nuclei of it and are blank, not 0%.

## Attribution

Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular map of the
human hypothalamus. *Nature*. 2025;639(8055):708–716. doi:10.1038/s41586-024-08504-8.
Atlas from CZ CELLxGENE Discover (collection d0941303-7ce3-4422-9249-cf31eb98c480, dataset
version af06d70d-a2bc-43c1-8378-bc545bc8ee2c), CC BY 4.0, transformed by HypoExplorer
(per-donor, per-cluster aggregates). 121,405 nuclei: Siletti K, et al. *Science*.
2023;382:eadd7046.

The CELLxGENE curation API reports no licence for this dataset; the CC BY 4.0 basis is
CELLxGENE Discover's data submission policy and must be confirmed before publication.

## Publishing checklist (no action taken)

None of these steps has been taken. Each needs the maintainer's approval.

1. Confirm the CC BY 4.0 basis and the attribution wording above.
2. Decide to publish the derived per-donor, per-cluster aggregates (a 222 MB archive; 223 MB served) on R2
   under `hypomap/<tag>/`.
3. Delivery is generalised but holds this release back: `upload:bundles --hypomap-human-only`
   refuses it and the data host's path and burst rules leave it out until
   `'hypomap-human'` joins `PUBLISHED_ATLAS_RELEASES` in `src/data/dataOriginLayout.ts`.
   In the go-live commit, add it there and regenerate the `cloudflare/` payloads
   (`pnpm run edge:apply --write-payloads`); then `edge:apply --apply`, a human-only
   upload (never a full upload) and `verify:edge --hypomap-human` for both app origins
   (`docs/agent-context/delivery.md`).
4. Optionally attach `hypomap-human-atlas.tar.gz` to the pinned tag on the data
   repository, so `fetch:hypomap-human` works without an argument.
5. Add the How to cite entry, the Methods text and the changelog entry below, then
   commit `VITE_HYPOMAP_HUMAN_EXPRESSION=1` in `.env.production` and deploy. In the
   same commit, change `scripts/smoke/expression.smoke.spec.ts` to expect the human
   lane and its tile; it expects exactly one `[data-lane]` (the mouse HypoMap's
   `cells-animal` lane), so it fails until it expects two.

## Methods text (draft)

For the integrator; not shown anywhere yet.

> **Human HYPOMAP snRNA-seq.** The human row's single-cell tile reads the HYPOMAP
> single-nucleus atlas (Tadross et al. 2025; CELLxGENE Discover dataset version
> af06d70d-a2bc-43c1-8378-bc545bc8ee2c): 433,369 nuclei from 11 donors, 121,405 of them
> from Siletti et al. 2023. A nucleus counts as detected when its raw count is at least 1;
> its value is ln(1 + 10,000 × count / the nucleus's total raw count over all 36,924
> features). For each donor and each of the authors' 452 C4 clusters HypoExplorer stores
> the detected nuclei and the sum of those values; % detected, the mean when detected and
> the mean over all nuclei pool the donors. C3 and C2 are exact sums of their C4 clusters.
> The tile ranks clusters with at least 100 nuclei by % detected. A cluster's region is the
> authors' cluster-level assignment, not a dissection. Most neuron nuclei come from the
> three Siletti donors, which the Human Protein Atlas snRNA-seq clusters also draw on, so
> the two tiles are not independent. No statistical test is made.

## How to cite (draft)

For `src/acknowledgements/references.ts`; not added yet.

> Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular map of the
> human hypothalamus. Nature. 2025;639(8055):708–716. doi:10.1038/s41586-024-08504-8.
> HYPOMAP snRNA-seq atlas from CZ CELLxGENE Discover (dataset version
> af06d70d-a2bc-43c1-8378-bc545bc8ee2c), CC BY 4.0, transformed by HypoExplorer.

and, on the existing Siletti et al. 2023 entry: "121,405 of its hypothalamus nuclei are
part of the HYPOMAP snRNA-seq atlas."
