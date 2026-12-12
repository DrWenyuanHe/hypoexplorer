# Codex concordance-repair pass, 2026-12-11

Goal: settle the 27 datasets whose author-concordance badge is `review` for reasons other than
study design. The 2026-11-21 pass closed each dataset's author-result search. This pass asks a
narrower question about the blocking concordance checks: is each one a real scientific limitation,
or an artifact of how the comparison was built?

| Batch | Datasets | Blocking checks |
|---|---|---|
| A | 13 | Only identifier compatibility, coverage or the paired-gene minimum |
| B | 14 | Effect definition or the numerical route (correlation or direction), possibly with A checks |

Excluded: datasets whose blocking checks include author cohort or contrast (study design, which
stays a flag), and GSE148252, whose per-contrast route is sealed. `queue.json` lists each dataset's
blocking checks with their notes, current metrics, comparability dimensions and any 2026-11-21
proposal.

Each dataset gets one Codex worker (`gpt-6.2-astra`, reasoning `xhigh`, workspace-write sandbox with
network) and then one Codex refuter. Workers write only their evidence folder
(`continued-sources/<ACCESSION>/codex-2026-12-11/`) and `findings/<datasetId>.json`. Refuters write
`verdicts/` and, when upheld, `corrected/`. Neither edits a ledger. Every proposed comparison is
recomputed with the real builder before it is merged.

Closure states: `fix_proposed`, `limitation_confirmed`, `needs_author_contact`, `not_closed`.

| File | Content |
|---|---|
| `queue.json` | The 27 datasets, generated from the current records |
| `WORKER_PROMPT.md`, `REFUTER_PROMPT.md`, `result.schema.json` | Prompts and the final-message schema |
| `scripts/` | `run_one.sh` (worker then refuter, resumable), `run_wave.sh`, `launch.sh`; `pilot.txt`, `rest.txt`, `gaps.txt`, `all.txt` |
| `findings/`, `verdicts/`, `corrected/` | Worker proposals, refuter verdicts, final proposals |
| `logs/` | Final messages, `progress.log` and `merge-2026-12-11.json`; the full Codex transcripts (`*.log`) stay with the evidence, not in git |
| `check_proposals.cjs`, `check_specs.mts`, `merge.cjs` | Copied unchanged from [the 2026-11-24 pass](../codex-2026-11-24/README.md): proposal keys and enums, spec rules, ledger merge |
| `concordance-reviews.json` | This pass's effect-definition reviews (see Merge) |

Run from the repository root with the retained caches present:
`bash data/author-validation/codex-2026-12-11/scripts/launch.sh pilot.txt 2`, then `rest.txt`.

At 15:16 on 2026-12-11 the `codex` CLI was reinstalled mid-run, so four runs exited at once
(the GSE153495 and GSE153498 workers and the GSE179663 and GSE190389 refuters). `gaps.txt` reran
them; `run_one.sh` skips finished steps.

## Results

All 27 verdicts were `upheld` (2) or `upheld_with_corrections` (25); none was `refuted`. Closures:
4 `fix_proposed` and 23 `limitation_confirmed`. Study-design concerns appear only as `design flag:`
lines in `openIssues` and change no badge.

| Dataset | Closure | Finding |
|---|---|---|
| GSE123983 LepRb STAT3 | fix_proposed | Seven historical symbols map one-to-one through Ensembl 94 and MGI: 195 of 196 selected genes pair, Pearson 0.998960, 194 of 195 directions agree. |
| GSE198437 PVN HFD | fix_proposed | Table 1's centered coefficients give HFD-minus-chow log2 effects (a three-group edgeR refit reproduces them, RMSE 0.0004); the deposited IDs recover 72 pairs: 1,789 of 1,796, Pearson 0.999964, all directions agree. |
| GSE252779 celastrol | fix_proposed | Every registered effect has one author match; a normal-prior DESeq2 fit reproduces the author coefficients (r = 0.99994), so the lower Pearson reflects shrinkage. 14,195 of 14,533 nonzero directions agree (97.67%). |
| GSE292416 ARC Pnoc TRAP | fix_proposed | Ensembl-ID joining repairs the pairing (13,946 pairs, Pearson 0.99980), but the deposited table can cover at most 83.11% of the registered output. Not merged; the badge stays at review. |

Limitations confirmed:

- Coverage just under 90% with both numerical routes passing: GSE135007 (87.96%), GSE240365 (88.89%),
  GSE210311 (88.79%), GSE240484 (84.74%), GSE185074 (76.63%).
- Below the 30-pair minimum: GSE128537 (3), GSE181204 (29), GSE324226 (28), GSE329539 (23).
- Different effect definitions or inputs: GSE281503 (CLC expression values versus total gene reads),
  GSE174753 (count-model effect versus mean log2 FPKM), GSE156859 (linear-scale versus log2-scale
  averaging), GSE153495 and GSE153498 (count-scale fold changes versus means of log abundances).
- Numerical routes below threshold after reconstruction: GSE328990, GSE224254, GSE207494, GSE179663,
  GSE190389.
- Other coverage or identifier limits: GSE278826, GSE65663, GSE299412, GSE107324.

## Merge (2026-12-11)

The maintainer approved merging the three proposals that pass: GSE123983, GSE198437 and GSE252779.
`node merge.cjs --only mouse_leprb_stat3_gse123983,mouse_pvn_hfd_gse198437,mouse_hypo_celastrol_gse252779 --replace-spec`
changed 3 manual-review, 3 comparability and 2 verification records, added the missing GSE252779
verification record, and replaced the GSE123983 and GSE198437 comparison specs in place
(`logs/merge-2026-12-11.json`). Both proposals pass `check_proposals.cjs`, and both specs pass
`check_specs.mts` with the pair counts above.

`compare_author_results.mts` regenerated only those two comparisons and reproduced the proposed
metrics exactly. GSE252779's comparison is unchanged.

GSE198437 and GSE252779 were blocked by the effect definition, which only a source-bound
definition review can settle. The sealed `concordance-reviews.json` cannot take new reviews, so
this pass has its own ledger, `concordance-reviews.json`, listed in `src/data/concordanceReviews.ts`
after the R 4.6.0 successor ledger. Neither dataset had an earlier review, so both entries start a
chain. Each binds the regenerated comparison's fingerprint, its method and orientation strings and
the unchanged `limited` effects note, and pins its sources by SHA-256.
`audit_concordance_review_ledger.mts` verifies 10 active and 8 expired reviews.

Author concordance moves from 33 to 36 passes and from 47 to 44 reviews; no other dataset or
quality area changes. `check:author-validation` passes before and after the merge.

The other 24 proposals (including GSE292416's) are not merged. Their corrected records remain here
for a later merge.

GSE252779 is one of the 28 comparisons that `scripts/audit_author_advancement_2026_09_05.mts`
re-assesses from the live ledgers, so `check:author-validation` reported its retained output stale.
Rerunning the audit rewrote `continued-sources/advancement-comparisons-2026-09-05/comparison-review-results.json`
and its `README.md`. The only change is GSE252779, now listed among the passing assessments, with
its new comparability notes. Nothing tracked pins either file.

Not yet published: the evidence folders (`continued-sources/<ACCESSION>/codex-2026-12-11/`) and the
two regenerated advancement-audit files are not in a data release. Until they are, the two new
reviews' source pins resolve only in the maintainer's checkout.
