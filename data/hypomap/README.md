# Mouse HypoMap atlas release

The HypoMap views (`src/search/hypomap/`) and the co-detection service
(`services/hypomap/`) read one release built from the published mouse HypoMap
atlas (Steuernagel et al. 2022, *Nature Metabolism*,
[doi:10.1038/s42255-022-00657-y](https://doi.org/10.1038/s42255-022-00657-y)):
384,925 cells from 18 datasets, as deposited on CELLxGENE Discover.
`hypomap-release.json` pins the release the app installs, and
[`provenance.json`](provenance.json) pins every input and the expected outputs.

Helene Li wrote the exporter and packaging recipe (DrWenyuanHe/hypoexplorer-data#1).
They live in `scripts/hypomap/` with the export logic unchanged.

## Inputs

| Input | Where it comes from | Tracked |
| --- | --- | --- |
| `source/<datasetVersion>.h5ad` (3.8 GB) | The CELLxGENE dataset version pinned in `provenance.json` (`atlas.url`) | No |
| `HypoMap_study_display_card.csv` | One row per study, curated by Helene Li against the paper's Supplementary Table 1. Its `GEO_Acc` column names the datasets, and `N_cells_in_HypoMap` must match the atlas. The HypoMap By dataset view shows the label, publication and link, technology, cells or nuclei, region, sex, age stage, condition and `N_cells_in_HypoMap`; its CSV adds publication and technology | Yes |
| `source/mgi/MRK_List1.rpt.gz`, `source/mgi/MGI_Gene_Model_Coord.rpt` | MGI reports downloaded 2026-07-20, used for symbols, names and aliases. MGI publishes only the current reports, so these exact bytes come from Helenel430/hypoexplorer-mini | No |

`source/` is gitignored. `build_release.py` checks each file's size and SHA-256
against `provenance.json` before building, and refuses to build on any mismatch.

## Rebuilding the release

```sh
pnpm run build:hypomap      # python scripts/hypomap/build_release.py
python scripts/hypomap/build_release.py --atlas /path/to/existing.h5ad   # reuse a copy
```

`--atlas` reads a copy kept elsewhere, which is still checked against the pin.

Requires Python 3.11+ with h5py, NumPy, pandas and SciPy. The build reads one
dataset at a time from `raw/X` (about 2.5 minutes on a desktop with 30 GB of
memory) and writes `build/<tag>/` (gitignored):

- `export/`: the browser files (`manifest.json`, `metadata.json.gz`,
  `search-index.json.gz` and 401 `genes-NNNN.json.gz` shards of 128 genes, 141 MB;
  one gene's shard averages 348 KB).
- `hypomap-atlas.tar.gz`: those files packaged for the release (141 MB).
- `comparison-index/`: per-dataset detection bitsets and cell-to-gene lists for
  `services/hypomap/comparison_service.py` (3.8 GB; kept on the service host,
  never published).

The release's pinned timestamp and shard size are passed through, so a matching
input reproduces the manifest and archive byte for byte. Output bytes do not depend
on the operating system (fixed gzip headers, LF line endings), but compressed bytes
depend on the zlib version; `release.runtime` in `provenance.json` records the one
used. The script compares both
hashes with the pins and exits non-zero if either differs.

To use a local build in the app:

```sh
pnpm run fetch:hypomap data/hypomap/build/<tag>/hypomap-atlas.tar.gz
```

Then start the app with `VITE_HYPOMAP_EXPRESSION=1` (for example in `.env.offline.local`
with `pnpm run dev:offline`; `.env.development` reads R2, whose CORS policy names only
the two hosted origins, so a localhost dev server is refused the atlas). The gene page then shows the HypoMap tile in its animal single-cell lane,
and the tile's button opens the HypoMap preview on By cell type. For co-expression,
also set `VITE_HYPOMAP_COEXPRESSION=1` and run the service against the comparison index
(`services/hypomap/README.md`). With the release installed,
`src/__tests__/hypomapInstalledAtlas.test.ts` checks the real values (Pomc, Agrp, Avp,
Oxt, TAC3) through the client; without it the suite is skipped.

## C66 children of each cell type

The release names a C25 cell type only by HypoMap's generic label ("C25-5: GLU-5").
`scripts/hypomap/c25_children.py` counts the cells of each C66 cluster inside each C25
type from the pinned H5AD and writes `src/search/hypomap/c25Children.json`; the gene
page shows the names under each type, largest first (C25-5 holds Pomc.GLU-5, Tac2.GLU-5
and Bace2.GLU-5: 4,655, 2,284 and 1,661 cells). No atlas rebuild or new tag is needed.

```sh
python scripts/hypomap/c25_children.py --atlas <mouse h5ad>          # write the JSON
python scripts/hypomap/c25_children.py --atlas <mouse h5ad> --check  # compare with the committed file
```

The script checks the H5AD's size and SHA-256 against `provenance.json` (without
`--atlas` it reads `source/<datasetVersion>.h5ad`) and the cell total against
`atlas.cells`. It reads only the obs categoricals `C25_named` and `C66_named`, never
the expression matrix. Blank and `NA` become *Unannotated C25* and *Unannotated C66*,
and it refuses a C66 cluster that spans two C25 types. The JSON records the source
dataset version and SHA-256, the licence (CC BY 4.0) and the attribution. It sits in
`src/` because `check:split` forbids `src` importing `data/**`. Its per-type totals
equal the release's `c25_eligible_cells` summed over datasets.

Without the H5AD, `pnpm run test:hypomap-build` (in CI) still holds the committed file to
the pin: its `source` must equal `atlas.datasetVersion` and `atlas.sha256`, its cells must
sum to `atlas.cells`, and its bytes must be what the script writes. When the atlas is
re-pinned, rerun the script against the new H5AD in the same change.

## Metric definitions

- **Detection:** a stored count of at least 1 in `raw/X`.
- **Expression when detected:** ln(1 + 10,000 × count / the cell's total `raw/X`
  counts), summed over detected cells. The app divides by detected cells.
- **Mean over all cells:** the same log sum divided by every eligible cell, so an
  undetected cell counts as 0 (the shared single-cell contract in
  `src/search/singlecell/model.ts`). No new release field is needed.
- **Regions:** `Region_summarized`. Blank and `NA` become *No HypoMap region*.
- **Populations:** `C7_named`. Blank and `NA` become *Unannotated C7*.
- **Cell types:** `C25_named`, in cluster order (C25-1 to C25-25), each with the one
  C7 class it nests in (`metadata.c25_parents`; the build refuses a type that spans
  two classes). Blank and `NA` become *Unannotated C25*; the pinned atlas has none.
  Each gene record's fourth field holds detected cells and log sums per type for every
  dataset (manifest schema 2). Cell types cover the whole hypothalamus, not each region,
  and per type they add up to the whole. The gene page's tile lists the top three by
  pooled % detected among types with at least 100 cells; the HypoMap By cell type view
  ranks every type by pooled % detected or by mean over all cells and draws each study's
  share as a dot.
- **Pooled metrics** add cells across the datasets that measured the gene. Every
  dataset shares the atlas's single feature list, so the feature list says nothing
  about per-study assay coverage. A scope or type no dataset measured has no pooled
  value (blank in a CSV), never 0 detected cells.

The exporter does not read `is_primary_data`, and does not need to. CELLxGENE marks
21,421 cells as non-primary (363,504 primary). All of them, and only them, are the
Mousebrainorg10x dataset (Zeisel et al. 2018), which CELLxGENE also publishes as
primary data in its own collection. They are not copies of other HypoMap cells, so
no cell is counted twice in the pooled metrics. The release keeps HypoMap's full
384,925-cell cohort (`COHORT` in `src/search/hypomap/atlas.ts`).

## Publishing

`hypomap-release.json` points `fetch:hypomap` at a release asset on
DrWenyuanHe/hypoexplorer-data that has not been published yet. The pinned
`hypomap-atlas-2026-12-04` replaces `hypomap-atlas-2026-11-26`, which was never
published either; it adds the cell-type metrics and halves the shard size to 128 genes, so
one gene still loads about as many bytes. Its region and whole-hypothalamus values match
2026-11-26 for every gene (`provenance.json`, `release.supersedes`). 2026-11-26 replaced
`hypomap-atlas-2026-11-05`, built from an H5AD that is not the pinned CELLxGENE file.
The archive holds only aggregated counts and sums per gene, dataset, region and cell type, plus the symbol
index; it contains no per-cell data. Before attaching it, confirm the
redistribution terms and attribution for the CELLxGENE atlas, the MGI reports
and the study card. Also note that hypoexplorer-data is a private repository,
so an anonymous `fetch:hypomap` cannot download from it.

## Hosted status and go-live (approval-gated)

Published on 2026-12-12 by steps 1 to 3 below: the live WAF path and burst rules name
`hypomap-atlas-2026-12-04`, its 404 objects are in R2, and `verify:edge --hypomap` passed
for both app origins (`https://hypoexplorer.com`, `https://www.hypoexplorer.com`).
Step 4's commit sets `VITE_HYPOMAP_EXPRESSION=1` in `.env.production`.

A new tag works on a branch that changes the pin, since the edge rules and the
uploader read the pin: install the release (`pnpm run fetch:hypomap <archive>`), upload
it (step 2; uploads do not pass the edge rules), then run `edge:apply --apply`,
`verify:edge --hypomap` and `deploy:cf` back to back. The rules admit one tag, so the
deployed tile cannot read its atlas between `edge:apply` and the deploy.

Each step below needs the maintainer's explicit approval, in this order
(`docs/agent-context/delivery.md`, HypoMap atlas):

1. `pnpm run edge:apply` (dry run: only `hypoexplorer_data_paths` and
   `hypoexplorer_data_burst` change, from the 2026-11-26 tag to 2026-12-04), then
   `pnpm run edge:apply --apply` and `pnpm run verify:edge`.
2. `pnpm run upload:bundles --hypomap-only --remote-dry-run --env-file .env.local`, then
   the same without `--remote-dry-run`: 404 objects, about 141 MB. Never a full upload.
3. `pnpm run verify:edge --hypomap`, once with each app origin (`APP_ORIGIN`).
4. Commit `VITE_HYPOMAP_EXPRESSION=1` in `.env.production`, run `pnpm run deploy:cf` and
   check on the hosted POMC gene page that the HypoMap tile shows GLU-5 55.7%,
   GABA-7 25.6% and GABA-6 23.0%. In the same commit, change
   `scripts/smoke/expression.smoke.spec.ts` to expect the animal lane and its HypoMap
   tile, or the required "Build and browser smoke" job fails on the flag commit. The
   flag commit (2026-12-12) made this spec change; the smoke reads the release through
   `scripts/smoke/support.ts`, because the bucket's CORS policy does not name the
   smoke server's origin.

The release asset on DrWenyuanHe/hypoexplorer-data (for an argument-free
`fetch:hypomap`) is a separate decision; R2 delivery does not depend on it.

## Methods text

Shown on the Methods & statistics page ("Mouse single-cell atlas (HypoMap)",
`src/methodology/MethodologyView.tsx`) since the flag commit; keep the two in step.

> **Mouse single-cell atlas (HypoMap).** The gene page's mouse single-cell tile and
> panel read an aggregate of the HypoMap atlas (Steuernagel et al. 2022, *Nat Metab*,
> doi:10.1038/s42255-022-00657-y; CELLxGENE Discover dataset
> dbb4e1ed-d820-4e83-981f-88ef7eb55a35, version 2408fb24-d43f-42a2-8962-72ad13b899e8,
> CC BY 4.0): 384,925 cells from 18 datasets, pooled per gene over the datasets that
> measured it. A cell counts as detected when its stored raw count is at least 1;
> % detected is detected cells divided by eligible cells. Each cell's value is
> ln(1 + 10,000 × count / cell total), where the cell total is the sum of all of that
> cell's stored raw counts in the atlas. *Mean when detected* averages that
> value over detected cells; *mean over all cells* averages it over every eligible cell,
> counting undetected cells as 0. Cell types are HypoMap's 25 C25 clusters across the
> whole hypothalamus, each with its C7 class and the finer C66 clusters it holds; the
> tile lists the three most detected types with at least 100 cells. For highly
> expressed transcripts, % detected can include ambient RNA (Pomc is detected in about
> a quarter of GABA-7, GABA-6 and GABA-4 cells), so mean over all cells, which stays near
> 0 where only stray counts occur (Pomc: 1.97 in GLU-5, at most 0.27 elsewhere), is the
> steadier rank; the panel ranks by either. HypoExplorer holds no QC or replication
> evidence for the atlas; the release tag and manifest SHA-256 in every download
> identify the exact export read.
