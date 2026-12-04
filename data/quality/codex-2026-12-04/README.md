# Codex review of open pipeline and design checks, 2026-12-04

Goal: settle open Pipeline QC and Experimental design checks with new, reproducible evidence.
The queue took 27 datasets from `data/quality/assessments.generated.json`. Each one had a check
in `review` or `not_assessed` that new public evidence or a local replay could plausibly change.
Each dataset got one Codex worker (`gpt-6.2-astra`, reasoning `xhigh`, workspace-write sandbox
with network), then one Codex refuter. The method follows
[the 2026-11-24 author pass](../../author-validation/codex-2026-11-24/README.md), with prompts
written for pipeline and design checks.

| File | Content |
|---|---|
| `queue.json`, `scripts/build_queue.cjs`, `scripts/all.txt` | The 27 datasets, their category and the open checks with their notes and evidence |
| `WORKER_PROMPT.md`, `REFUTER_PROMPT.md`, `result.schema.json` | Prompts and the final-message schema |
| `findings/`, `verdicts/`, `corrected/` | Worker proposals, refuter verdicts, final proposals |
| `logs/` | Final messages and `progress.log`; the full Codex transcripts (`*.log`) stay with the evidence |
| `scripts/run_one.sh`, `scripts/run_wave.sh` | Worker then refuter for one dataset (resumable); six datasets at a time |
| `source-scope-decisions.json`, `source-replay-decisions.json`, `replication-decisions.json` | Approved decisions read by the QC builder (see below) |
| `scripts/build_decisions.mts` | Writes the last two files from the corrected proposals (`--check` verifies them) |
| [`AUTHOR_QUESTIONS.md`](AUTHOR_QUESTIONS.md) | The questions only the authors can answer |

Evidence for each accession is in `data/internal-qc/codex-2026-12-04/<ACCESSION>/`. It holds the
downloads, `SOURCES.tsv`, `SEARCH_LOG.md`, scripts with their outputs, and the refuter's `refute/`.
Like other evidence under `data/internal-qc/`, it is not in this repository.

The run's worker prompt named the R 4.6.0 executable and library by their absolute paths on the
machine. Before commit those two paths were replaced with a description; nothing else in the prompts
changed. Workers could not edit ledgers, the registry, DE tables, sample sheets or producers. R work used
R 4.6.0 with edgeR 4.10.7 and limma 3.68.5. These are later Bioconductor 3.23 patch releases
than the pinned 4.10.1 and 3.68.4, and each output records its `sessionInfo()`. The fits were
sensitivity analyses and replays and replace no registered output.

## Categories

- **Source integrity** (3): re-download the official files and trace every difference from the
  registered input.
- **Blocking sensitivity** (6): recover litter, cage or pair assignments, write a plan before fitting,
  replay the registered model, then fit the blocked model.
- **Species mapping** (1): GSE314184's *Rhabdomys* identifiers and the missing mating-pair crosswalk.
- **Replication crosswalk** (17): link each library to an independent animal, pool or culture.

## Results

Of 27 verdicts, 1 was `refuted`, 6 `upheld` and 20 `upheld_with_corrections`.

| Accession | Category | Closure | Verdict | Proposed checks |
|---|---|---|---|---|
| GSE185074 | source integrity | resolved | refuted | `source_integrity` not_assessed → pass |
| GSE205313 | source integrity | resolved | upheld with corrections | `source_integrity` not_assessed → pass |
| GSE87544 | source integrity | resolved | upheld | `source_integrity` not_assessed → pass |
| GSE236077 | blocking sensitivity | bounded | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE289461 | blocking sensitivity | needs author contact | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE201408 | blocking sensitivity | needs author contact | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE135007 | blocking sensitivity | needs author contact | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE247825 | blocking sensitivity | bounded | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE229159 | blocking sensitivity | not closed | upheld with corrections | `reviewed_source_model_limitations` review |
| GSE314184 | species mapping | bounded | upheld with corrections | `source_species_feature_mapping` review; `source_pairing_model` review |
| GSE284408 | replication crosswalk | needs author contact | upheld | `independent_replication` not_assessed |
| GSE235479 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE294478 | replication crosswalk | bounded | upheld with corrections | `independent_replication` not_assessed → review |
| GSE157077 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE329555 | replication crosswalk | bounded | upheld | `independent_replication` not_assessed |
| GSE224780 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed → review |
| GSE229838 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE234483 | replication crosswalk | bounded | upheld with corrections | `independent_replication` not_assessed |
| GSE252779 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE254155 | replication crosswalk | bounded | upheld with corrections | `independent_replication` not_assessed |
| GSE212491 | replication crosswalk | resolved | upheld with corrections | `independent_replication` not_assessed → pass |
| GSE280030 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE160467 | replication crosswalk | needs author contact | upheld | `independent_replication` not_assessed |
| GSE270378 | replication crosswalk | needs author contact | upheld | `independent_replication` not_assessed |
| GSE275887 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |
| GSE253875 | replication crosswalk | needs author contact | upheld | `independent_replication` not_assessed |
| GSE218188 | replication crosswalk | needs author contact | upheld with corrections | `independent_replication` not_assessed |

The rows with no status change still carry new evidence: recovered crosswalks, sensitivity fits,
exhausted search logs and the exact author questions. They are recorded here and in the evidence
folders. The ledgers keep their current notes.

## Integrated decisions

The maintainer approved six status changes on 2026-12-04. The design ledger
`data/internal-qc/replication-2026-09-05/reviewed-specifications.json` and the September source
readers are pinned by sealed evidence and stay byte-identical. The decisions are applied instead by
two successor readers in `scripts/build_internal_qc_r460.mts`. A decision replaces only a
`not_assessed` check. At every rebuild the reader re-verifies the pinned files, the registered
configuration and the arm membership. If anything differs, the earlier check stays, with a note
saying why.

- **GSE185074, comparison scope** (`source-scope-decisions.json`, `scripts/lib/sourceComparisonScope.mts`).
  The refuter rejected the dataset-wide pass because no record documents how the workbook was
  converted to the registered TSV. Two cells in libraries no registered comparison reads differ by
  at most 1.09e-11. The maintainer approved a pass for the registered `hfd_vs_ncd` comparison only.
  The reader recomputes, exactly and with no tolerance, that all 312,718 values in its seven libraries
  equal the complete source reconstruction, and that no other differences exist. Because this is the
  dataset's only registered comparison, the dataset-level check also passes. Its note names both
  differing cells.
- **GSE205313 and GSE87544, source replay** (`source-replay-decisions.json`,
  `scripts/lib/reviewedDecisions20261204.mts`). The registered preparation, run on fresh official
  downloads, reproduces the registered input byte for byte.
- **GSE212491 → pass, GSE294478 → review, GSE224780 → review, independent replication**
  (`replication-decisions.json`, same reader).

Afterwards Pipeline QC has 145 passed, 16 review and 1 not assessed. Experimental design has
86 passed, 62 review and 14 not assessed.

## Rebuilding

The ledgers were rebuilt in a worktree with the retained cache from the original checkout laid over
it (only missing files added). As in the 2026-11-27 rebuild, `GIT_ALTERNATE_OBJECT_DIRECTORIES`
pointed at that checkout's objects, and its `data/raw/scripts/run_atlas_r460.R` was swapped in for
the QC build and then restored. The new inputs were declared with
`scripts/regen-r460/build_successor_inventory.mts --finalize --ledger=data/internal-qc/assessments.generated.json`.
`git diff` against the pre-swap commit then read the retained evidence through a temporary index
(`GIT_INDEX_FILE`, filled by `git read-tree` of that commit), because those files are not tracked
here. The new `successor-inventory.json` is a retained file. Its SHA-256 is pinned in
`scripts/lib/historicalEvidence.mts` and `scripts/historical_evidence.py`, and it must replace the
copy in the retained cache.
