# Macaque single-nucleus atlas release

The macaque panel in the gene page's animal single-cell lane
(`src/search/macaqueAtlas/`) reads one release built from the six per-animal
objects of Lei et al. 2024 (*Cell Metabolism* 36(2):438–453.e6,
[doi:10.1016/j.cmet.2024.01.003](https://doi.org/10.1016/j.cmet.2024.01.003),
CNGB CNP0003785), the study the registered `macaque_snrna` dataset analyses:
346,100 hypothalamic nuclei from six cynomolgus macaques, three normal and three
obese. `macaque-atlas-release.json` pins the release the app installs, and
[`provenance.json`](provenance.json) pins every input, the 378 nuclei counts, the
aggregates and the release.

## Inputs

| Input | Where it comes from | Tracked |
| --- | --- | --- |
| `HCA_Macaque001_S001.rds` … `S006.rds` | The per-animal Seurat objects the registered analysis (`data/raw/scripts/run_atlas_r460.R`) reads. They are maintainer-held: the folder is passed as `HX_MACAQUE_RDS_DIR` and never recorded or copied | No |
| `public/datasets/macaque_snrna/meta.js` | The registered populations, labels and classes | Yes |
| The `run_atlas_r460.R` stage-1 pseudobulk folder (`population_cell_counts.tsv` and one gene × animal count matrix per population) | Maintainer-held; optional, read with `--pseudobulk-dir` to reconcile the count sums | No |
| `data/nomenclature/nomenclature.tsv` | HGNC rows that give the search index its aliases (see Symbols below) | Yes |

`provenance.json` records each object by file name, size, SHA-256 and nuclei, and the
feature list by count and SHA-256 (16,283 names joined by LF). `meta.js` is pinned
by SHA-256. For `nomenclature.tsv`, `symbolAliases` pins the alias map the build
derives from it (its count and the SHA-256 of its compact JSON), not the table's
bytes, so a table change that leaves the macaque aliases alone does not change the
release. A missing, partial or cloud-only placeholder file stops the run before an
object is read.

## Rebuilding the release

Two steps. The first needs R 4.6.0 with SeuratObject, Matrix, data.table, jsonlite and
openssl at the versions `aggregation.runtime` records. It reads one object at a time
(about four and a half minutes on the maintainer's desktop):

```sh
HX_MACAQUE_RDS_DIR=<raw_data dir> <Rscript 4.6.0> scripts/macaque-atlas/aggregate_atlas.R \
  --pseudobulk-dir=<pseudobulk dir>
pnpm run build:macaque-atlas          # python scripts/macaque-atlas/build_macaque_release.py
```

The aggregator writes `build/<tag>/aggregates/` (gitignored): per animal,
`<animal>.detected.tsv.gz` and `<animal>.logsum.tsv.gz` (feature × 63 populations) and
`<animal>.nuclei.tsv`, plus `AGGREGATE_provenance.tsv` (versions, rules, input and
output SHA-256, no paths) and `sessionInfo.txt`. It refuses to start unless every
input matches its pin, and stops unless:

- every nucleus falls in exactly one of the 63 populations, by the registry rules
  copied from `run_atlas_r460.R` (`tolower(trimws(celltype_level3_abbr))`; a neuronal
  code matches `^code([:_]|$)`, a non-neuronal label matches exactly);
- the nuclei per population and animal equal the 378 pinned counts (63,087,
  59,787, 51,276, 42,756, 52,804 and 76,390 nuclei per animal);
- with `--pseudobulk-dir`, every population's count sums equal its pseudobulk file
  (the 2026-12-11 run: 0 of 378 columns differ);
- the discovered labels rebuild the pinned registry.

`--check` rebuilds into a temporary folder and compares the decompressed content
SHA-256 of every output with `--out` and with `aggregation.outputs`; it exits 1 on
any difference. Content hashes, not file hashes, because gzip headers are not part
of the result.

`build:macaque-atlas` (Python 3.12 with NumPy and pandas) checks the aggregates and
the alias map against the pins, exports the schema-3 release through
`scripts/hypomap/cell_atlas_wire.py` into `build/<tag>/release/export/` and packages
`build/<tag>/release/macaque-atlas.tar.gz`. The pinned timestamp and shard size make
both byte-reproducible; compressed bytes depend on the zlib version that
`release.runtime` records. It compares both hashes with the pins and exits 1 if
either differs. `--pin` (after an intended change) writes the new aggregate, alias and
release hashes into `provenance.json` and `macaque-atlas-release.json` instead.

The 2026-12-11 release holds 16,283 features in 128 shards of 128 genes (about
33 MB; a shard averages about 256 KB) and 574 aliases. To use a local build in the
app:

```sh
pnpm run fetch:macaque-atlas data/macaque-atlas/build/<tag>/release/macaque-atlas.tar.gz
```

Then start the app with `VITE_MACAQUE_ATLAS_EXPRESSION=1`.
`src/__tests__/macaqueAtlasInstalledAtlas.test.ts` checks the installed release
against the numbers below.

## Metric definitions

- **Detection:** a raw count of at least 1 in the RNA assay's `counts` layer.
- **Value:** ln(1 + 10,000 × count / nucleus total), summed over detected nuclei.
  The nucleus total is the column sum of the `counts` layer over all 16,283
  features. **Not `nCount_RNA`:** in these objects it is not the layer's column sum
  (it differs in all 42,756 nuclei of S004, by −10,283 to +1,162 counts), while the
  objects' `data` layer equals ln(1 + 10,000 × count / column sum) to within 1e-15.
- **Reported per population:** % detected (detected / nuclei), mean when detected
  (log sum / detected) and mean over all nuclei (log sum / nuclei), pooled over the
  six animals; per animal in the dot matrix and the CSV; and % detected pooled over
  each group's three animals (Normal, Obese), descriptive, with no test.
- **Populations:** the 60 registered for `macaque_snrna`, with their labels and
  classes, holding 343,111 of the 346,100 nuclei. e27, e47 and h46 hold the other
  2,989 (2,864, 23 and 102; 2,616 of them e27 nuclei of S001) but are not registered:
  their nuclei are recorded in the metadata (`extra.unregistered`) and left out of
  the panel, whose cohort line says so. The client refuses a release whose registered
  and unregistered nuclei are not these.
- **Small populations:** an animal with fewer than 15 nuclei of a population
  (the analysis's MIN_CELLS, so left out of its DE) is drawn as a dashed dot. In
  the 2026-12-11 release that is S006 in COP, S001 in e36, e38 and e39, and S004 in
  i43.
- **Missing features:** every animal holds the same 16,283 features, so a gene is
  present in all six or absent from the release. The client reports an absent
  feature as unavailable, never as zero.

## Reference values (2026-12-11 release)

POMC in e9 (POMC/TBX3): 6,781 of 9,855 nuclei (68.81%), mean when detected 3.0489,
mean over all 2.098; Normal 4,395/6,301 (69.75%, 3.1868), Obese 2,386/3,554
(67.14%, 2.7950). Pooled over the six animals, POMC is detected in 1,044 of 5,393 i23
(AGRP/MCTP2) nuclei and AGRP in 2,582 of them; AGRP reaches 211 of the 9,855 e9 nuclei.

Per-animal detected nuclei, log sums and means are not recorded in this repository:
whether they may be published is an open maintainer decision (only the per-animal
nuclei counts in `provenance.json` are public). The maintainer keeps them, with the
check that each animal's POMC count sum equals its maintainer-held pseudobulk file,
in the ignored `data/macaque-atlas/build/<tag>/expected-per-animal.json`.
`src/__tests__/macaqueAtlasInstalledAtlas.test.ts` checks every probe in it when the
file and the release are both present, and skips them otherwise. Each probe is
`{gene, population, animal, positive, eligible}` with optional `detection`, `mean`
and `logSum`, `animal` being the label's prefix (`S004`).

## Caveats

- **Ambient RNA.** Detection is one count, so abundant transcripts reach nuclei of
  other populations: pooled over the six animals, POMC is detected in 19.4% of i23
  (AGRP/MCTP2) and 25.0% of Tanycyte B nuclei, at a lower mean when detected (1.58
  and 2.10, against 3.05 in e9) and mean over all nuclei (0.31 and 0.53, against
  2.10); the share varies between animals. Read % detected with the mean over all
  nuclei.
- **Symbols.** The feature space is gene symbols as deposited in the per-animal
  objects (mostly HGNC-style human-ortholog symbols). 355 contain lower case (`ar`,
  `Hsp90ab1`, `C6H5orf15`), and some are not HGNC symbols at all (`IL-5R alpha`,
  `Mafa-DRA`). Search is case-insensitive. A feature stored under a previous HGNC
  symbol or an alias is also found under its current symbol when `nomenclature.tsv`
  maps it to exactly one current symbol that no feature holds: 574 aliases, so IFT54
  finds `TRAF3IP1`, LMTK1 `AATK` and MT-ND4 `ND4`. `COX2` names two current genes
  (MT-CO2 and PTGS2) and adds neither. A symbol that still misses is retried once
  under its HGNC rename partners (`src/data/symbolRenames.ts`); either way the panel
  names the stored symbol. Features `nomenclature.tsv` has no HGNC row for stay under
  their deposited symbol only: `T` (TBXT's previous symbol) is not found as TBXT.
- **The raw-count CSV trap.** In the maintainer's copy of the per-population
  raw-count CSVs, the `raw_counts_*_i40.csv` files hold e33 (KISS1/ESR1) nuclei, so
  they cannot check i40. The release reads only the six objects, never those CSVs.
- **Not the explorer's measure.** The explorer's DE and pseudobulk CPM (TMM) come
  from the registered analysis; the panel never mixes them in and links to the
  explorer instead.

## Publishing checklist

Nothing is published yet, and `VITE_MACAQUE_ATLAS_EXPRESSION` stays off. Before a
hosted build turns it on:

1. Publish `macaque-atlas.tar.gz` as the release asset `macaque-atlas-release.json`
   names, then run `pnpm run fetch:macaque-atlas`.
2. Delivery is generalised but holds this release back: `upload:bundles --macaque-atlas-only`
   refuses it and the edge path and burst rules leave `macaque-atlas/<tag>/` out until
   `'macaque-atlas'` joins `PUBLISHED_ATLAS_RELEASES` in `src/data/dataOriginLayout.ts`.
   In the go-live commit, add it there and regenerate the `cloudflare/` payloads; then
   apply the edge rules (the bucket CORS policy already covers the whole bucket)
   ([delivery](../../docs/agent-context/delivery.md#macaque-single-nucleus-atlas)).
3. Upload, verify the edge, then add the Methods text and the citation. The commit
   that sets `VITE_MACAQUE_ATLAS_EXPRESSION=1` in `.env.production` also changes
   `scripts/smoke/expression.smoke.spec.ts` to expect the macaque tile beside the
   mouse HypoMap tile in the animal lane; the spec checks only the HypoMap tile, so
   it does not fail by itself when the macaque tile appears.
4. Settle the licence: CNP0003785's terms are not recorded, so the CSV says so.

## Methods text (draft)

> Per-nucleus detection in the macaque hypothalamus was computed from the six
> per-animal objects of Lei et al. (2024; CNGB CNP0003785), three normal and three
> obese cynomolgus macaques (346,100 nuclei). Nuclei were assigned to the 63
> populations of the registered analysis by their level-3 annotation; the 343,111
> nuclei of the 60 registered populations are shown. A nucleus was counted as
> detecting a gene when its raw count was at least 1. Expression was ln(1 + 10,000 ×
> count / the nucleus's total raw count), averaged over detecting nuclei (mean when
> detected) or over all nuclei (mean over all). Values are pooled over animals; the
> Normal and Obese columns are descriptive, with no statistical test. Differential
> expression is reported separately from the pseudobulk analysis.
