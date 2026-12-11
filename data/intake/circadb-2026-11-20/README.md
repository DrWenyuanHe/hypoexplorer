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

## Verification status

Done on 2026-11-20 (task-local R 4.6.0 runtime, exact pinned packages): source
preparation, the R producer and its `--check` replay, FGSEA, bundles,
`npm run check:circadb` (bundles and the audit above), the OXT/AVP audit
refresh (its fingerprints of `src/data/datasets.ts` and
`geo_replication/config/datasets.tsv`), and the author source inventory
(`refresh_author_source_inventory.mts` now accepts several `--dataset`
arguments; the four new rows were added with every other row unchanged). Codex
independently re-derived every prepared value (1,985,076 values, maximum
difference 0) and reviewed the code; its findings were fixed.

The intake was prepared in MONKEYBRAIN and ported to hypoexplorer on
2026-12-11, where its sources and bundles belong to the data release, not the
repository. The evidence ledgers were then closed on a hypoexplorer checkout
of main with the full retained audit cache laid over it, in this order:

1. `audit_author_validation.mts` and `compare_author_results.mts`: the four
   studies are added and no other record changes.
2. `scripts/lib/circadbIntakeEvidence.mts`, a source-bound reader of this
   audit modelled on the OXT/AVP one, supplies the current-intake pathway
   records and internal QC. `authorPathwayValidation.mts` declares the four
   studies' sources (Panda 2002 and GNF1M under their non-GEO keys). Then
   `audit_fgsea_migration.mts` and `build_author_validation.mts
   --require-complete`. Author results stay unreviewed (`processed_source_match`,
   like 31 other studies); `studies.json` records them as `not_located`.
3. `reader-refresh/review_reader_refresh.mts`, the OXT/AVP reviewer with this
   intake's pre-intake `datasets.tsv` fingerprint (`c2463a8d…`, 53,559 bytes)
   and its four added rows, refreshed the six sealed reader reports: only the
   `datasets.tsv` reference moves, and the scoped validation lists the four
   rows. Then `audit_source_relationship_r460.mts`.
4. `audit_hfd_intake_r460.mts` and `build_internal_qc_r460.mts`: GSE54650,
   GSE70384 and Panda 2002 pass; GNF1M is `review` on normalization, because its
   values exist only as CircaDB's undocumented export. No other dataset changes.
5. `build_successor_inventory.mts --finalize` and `--check`, and
   `build_quality_report_r460.mts`. In hypoexplorer the retained files the
   inventory compares with MONKEYBRAIN commit `83acab3` are untracked, so
   `git diff` lists them although their bytes match; the inventory ran with a
   temporary index that marks those files intent-to-add, never the real one.
6. `build_verification_advancement.mts` and
   `build_verification_continuation.mts` (no change: historical scopes).
7. Upstream processing (four rows), and the query and expression indexes,
   which build over all 166 studies. `data/nomenclature/nomenclature.tsv` is
   sealed evidence (`compare_author_results.mts` reads it) and has not been
   rebuilt for any intake since the initial release, so it stays as it is; a
   rebuild (2,574 new mouse symbols here) needs its own re-sealing.
8. Agent context.

Still to do before the studies go live: publish a data release holding this
intake's `geo_replication/datasets` sources, its bundles and the refreshed
retained evidence, and move the `data-release.json` pin; upload the four
studies' bundles and the rebuilt indexes to the data origin; deploy.
