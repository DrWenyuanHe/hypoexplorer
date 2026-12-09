# Closable validation items, 2026-12-08

This pass follows the 2026-12-04 validation pass. It takes the open items that local
evidence could settle. Every check here was planned before it was computed, and each
plan is kept with its outputs.

| Dataset | Question | Outcome | Where it lands |
|---|---|---|---|
| GSE229159 (`rat_rph_noise_stress_gse229159`) | How much does the registered fit depend on the two libraries the authors excluded? | Measured. The status stays Review | Note appended to the reviewed source/model limitation (`data/quality/closable-2026-12-08/pipeline-measurements.json`) |
| GSE309435 (`gse309435`) | The methods say Bonferroni. Do the adjusted P values match it? | No. They are Benjamini–Hochberg | `manual-review.json` flag rewritten |
| GSE314029 (`mouse_hypo_glp1_gse314029`) | Which Gr2/Gr4 label is right, the workbook's or BioSample's? | Inconclusive: the answer splits by tissue | `manual-review.json` flag extended; question for the authors below |
| GSE132308 (`mouse_vlpo_galanin_sleep_gse132308`) | Can the held full-table comparison be admitted? | Yes. Author concordance moves from not assessed to pass | `additional-comparison-specs.json` |
| GSE262407 (`gse262407`) | Can the three held astrocyte specs be admitted? | No. This needs a builder change | Not changed (see below) |

## GSE229159: exclusion sensitivity

`GSE229159/PLAN.md` holds the plan and two amendments:

1. The pinned R 4.6.0 runtime is used.
2. Maintainer decision of 2026-12-08: accept the historical replay tolerance as the gate.

`run.py` reruns the registered producer and compares its output with the registered table
(`gate.json`):

- every row and label is identical;
- the FDR < 0.05 call set is identical;
- the largest logFC difference is 1.6e-10.

`run.py` then runs `sensitivity.R`. It refits the registered filtered features without
library PH20 (control) and PH01 (seven-day), which the authors excluded. Those libraries
were identified from the deposited counts and all 405 Table S1 baseMeans
(`crosswalk.tsv`, `baseMean_check.tsv`).

Results, from `fit/sensitivity/metrics.json`:

- logFC Pearson 0.957 and Spearman 0.932 against the registered fit;
- the same sign for 11,565 of 12,993 genes;
- 14 FDR < 0.05 calls instead of 55 (44 lost, 3 gained), with 8 instead of 10 residual
  degrees of freedom.

The registered output is unchanged. `src/data/reviewedPipelineMeasurements.ts` appends
the measurement to the sealed check without changing its status. The quality build
re-verifies every pinned evidence file (`scripts/lib/pipelineMeasurements.mts`).

## GSE309435: adjustment method

`GSE309435/check_adjustment.py` fits three adjustments to Tables 8 and 10 of the
publisher's Additional file 1 (`13293_2026_855_MOESM1_ESM.rar`, SHA-256 a16134ce…):
Bonferroni, Holm and Benjamini–Hochberg (BH). Rows are deduplicated by Ensembl ID before
fitting.

BH reproduces every adjusted P to within 1e-15:

- Table 8 (males): m = 17,294;
- Table 10 (females): m = 17,025.

Bonferroni and Holm each fit at most three rows (`adjustment.json`). This identifies the
subgroup adjustment. It does not supply the pooled strain coefficient, so the dataset's
author status is unchanged.

## GSE314029: Gr2/Gr4 labels

`GSE314029/PLAN.md` states the prediction before the computation. Within a tissue,
`Gr2 − Gr4` should follow the GLP1:GIP effect (`Gr3 − Vhcl`) if Gr2 is the triple
combination, and run opposite to it if Gr4 is.

`labels.json` shows the Spearman correlation for each tissue, over all genes and over
the top 500:

| Tissue | All genes | Top 500 | Agrees with |
|---|---:|---:|---|
| Liver | 0.34 | 0.70 | Workbook |
| White fat | 0.39 | 0.52 | Workbook |
| Muscle | 0.53 | 0.54 | Workbook |
| Hypothalamus | −0.32 | −0.64 | BioSample |
| Brainstem | −0.22 | −0.54 | BioSample |

Either the codes differ between the brain and peripheral libraries, or the two drugs
interact by tissue. The registered contrast (Gr3 versus vehicle) does not use either
arm.

**Question for the authors.** In the GEO deposit, are the Gr2 and Gr4 codes the same for
the brain libraries (hypothalamus, brainstem) and the peripheral libraries (liver, white
fat, quadriceps)? Which arm received GLP-1/GIP/lanifibranor in each?

## GSE132308: full-table comparison

The 2026-11-16 review held this comparison until author-side coverage could count every
author row. The new spec does that:

- It reads all 13,856 rows of Additional file 2, sheet `DEG`, column `SDvsSS_6hr.FC`,
  directly from the original workbook.
- Author Ensembl IDs are joined through the registered feature map, which is pinned with
  `compare_zt6.cjs` and the 2026-11-16 derived table.

Results:

| Measure | Value |
|---|---|
| Paired genes | 13,184 (95.2% of author rows) |
| Pearson | 0.945 |
| Spearman | 0.958 |
| Same direction | 95.0% |
| Same direction, strong effects | 99.1% |

The author FDR is a four-timepoint F test, so inference is not compared. The 2026-11-16
records already described this scope. The new result is that author concordance now
counts: it goes from not assessed to pass, and that column's summary goes from 32 to 33
passed.

## GSE262407: not closable here

The three held astrocyte specs
(`data/author-validation/continued-sources/GSE262407/turbo-2026-11-15-partial4/proposed-additional-specs.json`)
still match their recorded values. They cannot be admitted for two reasons:

- `compare_author_results.mts` and `build_author_validation.mts` key every comparison by
  `datasetId`, so a dataset can have only one.
- The per-track selected-scope route (`scripts/lib/scopedAuthorEvidence.mts`) is sealed
  to GSE148252.

Admitting them needs one of two things: a per-track comparison record in the shared
builders, or a ledger owner's choice of one context.

## Evidence kept out of git

The publisher archive, the extracted workbooks, the replayed producer outputs
(`GSE229159/replay/`, `GSE229159/fit/replay/`) and `fit/sensitivity/by_symbol.tsv`
(1.4 MB) are retained-cache files. Their checksums are pinned in
`pipeline-measurements.json` or listed above.
