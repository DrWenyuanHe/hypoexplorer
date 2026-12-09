# GSE229159 exclusion sensitivity, continued 2026-12-08

Written before any fit in this folder.

The 2026-12-04 Codex review
(`data/internal-qc/codex-2026-12-04/GSE229159/PLAN.md`, SHA-256
`fedb59947172c1dcc7fdf15764bfaa84a5ef63d8a72e81824c497faf7d1279d0`)
preregistered this analysis. It recovered the authors' 20-rat cohort from the
deposited counts and all 405 Table S1 baseMeans, and identified `control_rat20`
(PH20, GSM7156123) and `stress7d_rat01` (PH01, GSM7156104) as the two registered
libraries the authors excluded. A refuter upheld that reconstruction. The review
then stopped at its exact-table gate:

- The user library it was told to use (edgeR 4.10.7, limma 3.68.5) had no
  AnnotationDbi, so the registered driver could not start.
- A replay using the saved feature map differed from the registered DE table by
  at most 1.6e-10 in logFC.

The inputs copied here from that folder are:
`crosswalk.tsv` (`6779dc93c5a73cd43389dacb3c2fc4bf78adb51d76b29a2e6121987eaac83325`),
`baseMean_check.tsv` (`10e1a020d349f26b5dc9bac4389be13d88749af43fa7971e03abd9def46a3d20`)
and `sensitivity.R` (`b7dae53eecbc08b8500b10a22bcacfc8b31bc9dd3f78c36452e0c09b2fc79ca8`), byte for byte.

## Amendment 1: pinned runtime

Run the unmodified registered driver `scripts/regen-r460/run_dataset_r460.R GSE229159`
with the pinned producer closure from `docs/PROJECT_GUIDANCE.md`:
R 4.6.0, edgeR 4.10.1, limma 3.68.4, AnnotationDbi 1.74.0 and org.Rn.eg.db 3.23.0.
These are the maintainer's prepared executable and private library under
`.tmp/oxt-avp-intake/runtime/` in the maintainer checkout. `profile.R` puts only
that library ahead of the R installation's own and checks both package versions
on load. Output goes to `replay/`, with `HYPO_SKIP_FGSEA=1`.

A trial run of this amendment, made before this plan was written down, in
another local checkout with the same inputs, gave DE SHA-256
`d53f97e4adfe3c6de2236ee79565bbb3bf5439136fef7470efd3f776dfc43c85`. That is
byte-identical to the 2026-12-04 fallback on the newer packages, so package
versions do not explain the difference from the registered
`fa5f0b472752c04c088f87b784778e106a8ea38d96248ef621b7d3c3bb81f204`. The registered
table was produced on the original computer during the 2026-09-25 regeneration.
The remaining difference is numerical, from the machine.

## Amendment 2: replay gate (maintainer decision, 2026-12-08)

The maintainer decided that the exact-table gate is replaced by the project's
historical replay tolerance. That tolerance is used in the pinned GSE229159 replay
record
(`data/internal-qc/advancement-r460-2026-09-25/replays/pinned/GSE229159-c34482de….json`):
absolute 1e-6 + relative 1e-6 on every numeric field.

The gate passes only if all of the following hold:

- the replay has the same rows, symbols, order, `id`, `method` and `direction`
  as the registered table;
- every `logFC`, `stat`, `pvalue` and `padj` satisfies
  |replay − registered| ≤ 1e-6 + 1e-6·|registered|;
- the replay's FDR < 0.05 call set equals the registered one.

Otherwise stop and record the failure.

`sensitivity.R` checks the replay with `identical(readLines(...))`. Rather than
edit that preregistered script, `run.py` runs the gate itself and then runs
`sensitivity.R` with the registered table in place of the replay at that one
check. The fit compares against the registered table either way.

## Analysis (unchanged from the 2026-12-04 plan)

- **Sensitivity fit:**
  - Drop only PH20 and PH01.
  - Keep the registered filtered feature set, including hidden rows in the
    testing family.
  - Refit TMM, dispersion, QL fit, QL test and BH adjustment.
- **Reported:** Pearson and Spearman correlations of logFC, sign agreement,
  FDR < 0.05 calls, gained and lost symbols, and the ten largest absolute logFC
  changes.
- **Interpretation:** the result measures how much keeping the two excluded
  libraries matters. It does not replace the registered output and is not an
  author-cohort reproduction.
- **Pipeline check:** it stays `review` whatever the result, because the
  registered contrast still includes libraries the authors excluded. The note
  states the measured sensitivity.
