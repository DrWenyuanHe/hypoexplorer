# CircaDB hypothalamic time-course intake — November 20, 2026

This intake admits the four hypothalamic mouse circadian time courses listed by
[CircaDB](http://circadb.hogeneschlab.org/mouse): the whole-hypothalamus arm of
the Zhang et al. 2014 twelve-organ atlas, two suprachiasmatic-nucleus (SCN)
courses on Affymetrix arrays and one on the custom GNF1M array. `studies.json`
is the admission boundary; `analyses.json` and `config.generated.tsv` are the R
producer's registration outputs.

| Dataset | Source | Arrays | Sampling | Value rule |
|---|---|---:|---|---|
| `mouse_hypo_circadian_gse54650` | GEO GSE54650 (SuperSeries GSE54652), MoGene 1.0 ST | 24 | every 2 h, CT18–CT64, 1 array per time | log2 of the deposited linear GC-RMA |
| `mouse_scn_circadian_gse70384` | GEO GSE70384 (SuperSeries GSE70392), MoGene 1.0 ST | 24 | every 2 h, CT18–CT64, 1 array per time | deposited log2 RMA, unchanged |
| `mouse_scn_circadian_panda2002` | CircaDB gcrma release of Panda et al. 2002, MG-U74Av1 | 22 arrays → 11 timepoint units | every 4 h, CT18–CT62 without CT46 | mean of log2(rep1), log2(rep2) of CircaDB's linear gcrma |
| `mouse_scn_circadian_gnf1m` | CircaDB assay 21 export, GNF1M (31,308 of 31,309 gene probes) | 12 values | every 4 h, CT18–CT62, 1 value per time | log2 of CircaDB's displayed value |

## Design and the registered contrast

Every course is wild type, so there is no case/control axis. Each study
registers one **exploratory** contrast, subjective night (CT mod 24 in [12, 24))
minus subjective day (CT mod 24 in [0, 12)), fitted with limma on the log2
scale (`~ group`, coefficient `groupcase`). No source study ran this
comparison. Each arm groups single units from six (2 h designs) or three (4 h
designs) phases sampled on two cycles, and a gene peaking near CT0 or CT12 can show little day-night
difference despite a strong rhythm. The contrast is a phase summary that lets
these studies join the cross-dataset gene and pathway views; it is not a
rhythm test.

Rhythmicity is tested on the full course in the Circadian tab. The registry
declares `timeSeries.phaseGroups: true`, and the time-series sibling carries
one `course` arm with every array in CT order, so JTK_CYCLE, cosinor and
Lomb–Scargle always see the whole cycle (see the dataset contract). GSE54650 and
GSE70384 are complete 2 h lattices; Panda 2002 has a missing CT46, which JTK
treats as a gap in a regular lattice.

## Source evidence and limits

- **GSE54650 / GSE70384.** Series-matrix protocols state light-dark
  entrainment, release into constant darkness, collection from CT18 and RNA
  pooled from three mice per array, with no replicate arrays. GSE70384 has no
  linked publication. CircaDB lists it as "Mouse 1.OST SCN 2014" without a
  citation; the match rests on platform, design and the external value check
  below.
- **Panda 2002.** The arrays are not in GEO, and the paper's methods are not in
  PubMed Central. The CircaDB release labels two replicates (`rep1`, `rep2`) per
  timepoint. Pooling, entrainment and the independence of the replicates cannot
  be checked against primary text, so each timepoint is one unit: the mean of
  log2(rep1) and log2(rep2). The two arrays are never counted as separate
  observations, which is valid whether they are biological or technical
  replicates. The MAS4 release of
  the same arrays contains negative signals and is retained but not analysed.
  CircaDB's web display averages the two replicates and shows a CT46 value that
  is absent from its own download; no CT46 sample is used.
- **GNF1M SCN.** GEO GSE3751, the series of Miller et al. 2007, describes
  wild-type SCN collected every 4 h from CT18 for 48 h. That paper reports
  liver and muscle only, the SCN arrays were never deposited, and CircaDB cites
  no source. Values were retrieved from CircaDB's per-probe CSV export in
  60-probe batches with `sources/fetch_circadb_assay.py`. Every response and its
  receipt (URL, UTC time, SHA-256) are retained. CircaDB's processing is
  undocumented, so this is the weakest provenance in the corpus: neither the
  per-array values nor the normalization can be checked against a primary
  source. AFFX control probes were not requested.

External CircaDB check (`sources/compare_circadb_display.py`, five retained
requests): CircaDB assay 7 displays exactly the deposited GSE54650 values (78
probes); assay 13 ("SCN 2014") displays the GSE70384 arrays rescaled, every
probe's log2 profile correlating at r ≥ 0.999 with zero lag and a near-constant
+0.36 log2 offset (78 probes); assay 24 displays exactly the mean of the two
linear Panda replicates at every released time, plus a CT46 value for all 41
probes with no source in the release.

Results (night minus day, FDR < 0.05): hypothalamus 2 of 20,955 genes,
GSE70384 SCN 22 of 20,955, Panda 0 of 8,782, GNF1M 0 of 12,476. The SCN calls
are subjective-day genes lower at night (Prok2, Rgs16, Rasl11b, Nr1d1, Sik1,
Dusp4), consistent with known SCN physiology; the small counts reflect phase
pooling, not absent rhythms.

Probe labels use only the GEO platform annotation: a probe gets a symbol when
the annotation gives exactly one symbol and one Entrez Gene ID. Missing or
multi-gene annotations stay unlabelled fit rows. The shared `de_common.R` rules
then average unambiguous same-symbol probes before fitting, and unlabelled rows
stay in the FDR family but are not published.

Author concordance is `not_located` for all four studies. The source papers
report rhythmic genes, not day-night effect tables.

## Commands

Run from the repository root with an R 4.6.0 library holding the pinned
packages (limma 3.68.4, edgeR 4.10.1, fgsea 1.38.0, msigdbr 26.1.0,
org.Mm.eg.db 3.23.0; `R.utils` lets `fread` read gzip). This task's runtime is
`.tmp/circadb-intake/runtime/` (R 4.6.0, a user-local Rtools45, and limma,
edgeR and msigdbr built from their Bioconductor/CRAN source archives).

```powershell
$R = '.tmp/circadb-intake/runtime/R-4.6.0/bin/Rscript.exe'
$env:R_LIBS_USER = (Resolve-Path '.tmp/circadb-intake/runtime/library').Path
$env:R_USER_CACHE_DIR = (Resolve-Path '.tmp/circadb-intake/runtime').Path
python -I -X utf8 data/intake/circadb-2026-11-20/sources/fetch_circadb_assay.py --assay 21 --probes geo_replication/datasets/GNF1M_mmus_scn_circadian/metadata/GPL1073_gene_probe_ids.txt --out geo_replication/datasets/GNF1M_mmus_scn_circadian/raw/circadb_assay21
python -I -X utf8 data/intake/circadb-2026-11-20/sources/prepare_inputs.py
& $R scripts/regen-r460/run_circadb_r460.R --validate-inputs
& $R scripts/regen-r460/run_circadb_r460.R
```

Merge `config.generated.tsv` rows into `geo_replication/config/datasets.tsv`
(CRLF, append only), then:

```powershell
$env:LC_ALL = 'C'
& $R scripts/regen-r460/run_fgsea_r460.R GSE54650 GSE70384 PANDA2002_SCN GNF1M_SCN --force
npm run build:circadb
npm run check:circadb
& $R scripts/regen-r460/run_circadb_r460.R --check
```

`audit.generated.json` re-extracts every value from the original files with
code independent of `prepare_inputs.py`, checks the annotation rule, pre-fit
averaging, public expression, independently recomputed night-minus-day
effects, t = logFC/SE, bundles, pathways and the time-series sibling. It does
not refit empirical-Bayes moderation, normalize CEL files or check CircaDB's
own processing.

## Verification status and remaining steps

Done on 2026-11-20 (task-local R 4.6.0 runtime, exact pinned packages): source
preparation, the R producer and its `--check` replay, FGSEA, bundles,
`npm run check:circadb` (bundles and the audit above), the OXT/AVP audit
refresh (its fingerprints of `src/data/datasets.ts` and
`geo_replication/config/datasets.tsv`), and the author source inventory
(`refresh_author_source_inventory.mts` now accepts several `--dataset`
arguments; the four new rows were added with every other row unchanged). Codex
independently re-derived every prepared value (1,985,076 values, maximum
difference 0) and reviewed the code; its findings were fixed.

The remaining evidence closure needs the full retained audit cache. The
`C:\Github Projects\MONKEYBRAIN` checkout lacks it: `build_internal_qc_r460.mts`
reports 404 unavailable retained inputs and refuses to write, and the
author-validation audit would downgrade nine studies whose discovery sources are
missing. On the original computer (`D:\Monkey Brain\MONKEYBRAIN`), in order:

1. `npx tsx scripts/audit_author_validation.mts`, then
   `npx tsx scripts/compare_author_results.mts`. The audit resolves intake
   datasets through their manifests (`GSE54650` lives under its SuperSeries
   directory; Panda and GNF1M have no GEO accession), and each source manifest
   uses the shared `local_path`/`source_url` columns.
2. Add a CircaDB reader to `scripts/lib/currentIntakePathwayEvidence.mts`
   (it reads only the OXT/AVP audit today; bind this intake's
   `audit.generated.json` the same way), then
   `npx tsx scripts/audit_fgsea_migration.mts` and
   `npx tsx scripts/build_author_validation.mts --require-complete`. CircaDB
   datasets are additive intakes, so they are outside the migration baseline.
3. Refresh the evidence that fingerprints the whole
   `geo_replication/config/datasets.tsv`, which this intake extended by four
   rows from SHA-256 `c2463a8d08af93a8f28c772540b263f4dd0334b68f36d26f44c80b9f3780f9da`
   (53,559 bytes) to `5876b28eeaba8bfcab15f9b5850221f27f0bec68c0129d1e33f62acf6e001102`
   (54,570 bytes), **before** rebuilding internal QC:
   - The six sealed reader reports: write a CircaDB-specific reviewer under
     `data/intake/circadb-2026-11-20/reader-refresh/`, modelled on
     `data/intake/oxt-avp-2026-10-19/reader-refresh/review_reader_refresh.mts`
     but with the pre-intake fingerprint above and the added rows `GSE54650`,
     `GSE70384`, `PANDA2002_SCN` and `GNF1M_SCN`. The OXT/AVP driver hard-codes
     its own fingerprint and `GSE65663`, so it cannot be reused, and its
     before/candidate/review artifacts must stay unchanged. Every status must
     stay the same; only the `datasets.tsv` reference may move.
   - `npx tsx scripts/audit_source_relationship_r460.mts`. Four
     source-relationship records pin the previous `datasets.tsv`; left stale,
     EMTAB6929 loses its source-integrity pass and the internal-QC downgrade
     guard rejects the rebuild even with the full cache.
4. `npx tsx scripts/audit_hfd_intake_r460.mts`, then
   `npx tsx scripts/build_internal_qc_r460.mts`. The vite config refuses to load
   until every registered dataset has an internal QC record, so the app, Vitest
   and knip cannot run on any checkout until this ledger includes the four
   datasets.
5. `npx tsx scripts/regen-r460/build_successor_inventory.mts --finalize` then
   `--check`; `npx tsx scripts/build_quality_report_r460.mts`.
6. `npx tsx scripts/build_verification_advancement.mts` and
   `npx tsx scripts/build_verification_continuation.mts`.
7. `npx tsx scripts/build_upstream_processing.mts` (overrides for the four
   accessions are in `upstream_processing.overrides.json`; the non-GEO keys are
   `CIRCADB-PANDA2002-SCN` and `CIRCADB-GNF1M-SCN`), the query and expression
   indexes, `npm run build:nomenclature`, `npm run build:search-names` and the
   tracker.
8. Agent context: `npm run context:generate`, author the changed review
   fingerprints by the procedure in `docs/agent-context/README.md`, then
   `npm run context:check -- --ref HEAD`. At commit d2a40b76 five generated
   maps and eight review fingerprints are stale; none of the rebuilds above
   repairs them.
9. Sealed checks, the full test suite without `HYPOEXPLORER_RETAINED_CACHE`,
   `npm run build`, and a browser check of the four studies' Explorer and
   Circadian tabs (one `course` arm, CT axis, Panda's CT46 gap).
10. Rebase on current `main`. Before the public export, create and publish a
    data release containing these datasets' track, pathway and time-series
    bundles, and update the `data-release.json` pin (currently
    `data-2026-11-06`); otherwise a fresh public clone restores no CircaDB
    bundles and `data:offline` fails while generating indexes. Then run the
    public export.
