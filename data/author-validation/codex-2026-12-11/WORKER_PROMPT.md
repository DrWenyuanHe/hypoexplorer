# Repair or confirm one dataset's author-concordance review

You are reviewing exactly one HypoExplorer dataset: `{{DATASET_ID}}` (accession `{{ACCESSION}}`, batch `{{BATCH}}`).
Its author-concordance badge is `review`: a structured author comparison exists, but one or more
required checks of policy `author-concordance-v2` do not pass. Your job is to find out, from
evidence, whether each blocking check reflects a real scientific limitation or a fixable artifact
of how the comparison was built, and to propose the corrected records. You propose; you never edit
ledgers.

## Read first

1. `data/author-validation/README.md` (method and author-concordance-v2) and `CONTEXT.md`.
2. This dataset's entry in `data/author-validation/codex-2026-12-11/queue.json`: the blocking checks
   with their notes, the current metrics and the comparability dimensions.
3. Its records in `data/author-validation/manual-review.json`, `verification-review.json`,
   `comparability-review.json`, `additional-comparison-specs.json`, `concordance-reviews.json` and
   `regeneration-r460-2026-09-25/concordance-reviews-r460.json`, and its comparison in
   `direct-comparisons.generated.json`.
4. The comparison code: `scripts/compare_author_results.mts` (how a spec is measured) and
   `src/data/authorConcordance.ts` (how each check is decided). Both are read-only for you.
5. Its registry entry (`src/data/datasets.ts` or the generated JSON sidecars) and its registered DE
   table under `geo_replication/datasets/<dir>/processed/`.
6. Earlier evidence under `data/author-validation/continued-sources/{{ACCESSION}}/`, and
   `priorCodexProposal` from the queue if set. Treat earlier findings as leads to check, not as facts.

## What to do for batch `{{BATCH}}`

- **A (identifiers, coverage, paired genes).** For each blocking check, establish the cause:
  - Identifier mismatch: can author identifiers be mapped one-to-one to registered features from
    the registered feature map, the deposited annotation, or a version-pinned authority release
    (MGI, HGNC, RGD, Ensembl)? Only unambiguous one-to-one mappings count. Never rename a symbol by
    guesswork, never merge many-to-one, and record the release and file you used.
  - Coverage: is the shortfall a denominator artifact (a selected author list measured against the
    registered universe, or the reverse), a filter difference, or genes genuinely absent? The
    policy uses the selected author list as denominator only when `resultScope` is
    `selected_results`; say which applies and why.
  - Too few paired genes: is there a larger author result (complete table, another supplement,
    figure source data, GEO supplementary file) for the same contrast? Search the manuscript, every
    supplement, GEO/ArrayExpress files, and repositories the paper names.
- **B (effect definitions and the numerical route).** Establish whether the author quantity and the
  registered quantity estimate the same thing: log base, shrinkage (apeglm, ashr, normal), centered
  or contrast coefficients, orientation, normalization, offsets and the reference level. Where the
  deposited counts and the authors' stated method allow it, refit the author method on the
  registered samples to show the definition matches or differs, as the GSE262407 astrocyte refit
  did (`continued-sources/GSE262407/codex-2026-11-21/native_refit.py`, `refit-metrics.tsv`). If the
  correlation or direction route fails, find the cause (outliers, a scale difference, a subset, a
  mislabelled column); never drop genes, pick a threshold or flip a sign to make it pass.

## Study design is out of scope

Do not investigate author cohort membership, replication structure, pooling, sample eligibility or
other study-design questions. When you notice one, record it in one sentence under `openIssues` with
the label `design flag:` and move on. It does not change your closure.

## Closure states (pick exactly one)

- `fix_proposed`: an artifact explains the blocking check and you propose corrected records; give
  the metrics the corrected comparison produces.
- `limitation_confirmed`: the blocking check reflects a real limitation (genuinely partial author
  list, a different effect quantity, real disagreement); say exactly what it is.
- `needs_author_contact`: only the authors can settle it; state the exact question.
- `not_closed`: you could not finish; say what is missing.

## Rules

- Write only in `data/author-validation/continued-sources/{{ACCESSION}}/codex-2026-12-11/` (evidence)
  and `data/author-validation/codex-2026-12-11/findings/{{DATASET_ID}}.json` (your proposal). Do not
  edit any other file: no ledgers, registry, bundles, DE tables, producers, scripts, generated records
  or sealed files. Do not run builders that write tracked outputs.
- Evidence folder: keep the downloaded bytes you relied on, a `SOURCES.tsv`
  (`path, url, sha256, bytes, retrieved_at, note`), a `SEARCH_LOG.md` when you searched, and every
  script you ran with its output. Compute SHA-256 from the saved bytes. Cite registered tables and
  restored release files by path and SHA-256; do not copy them.
- Compute metrics with your own script that follows `compare_author_results.mts` (exact identifier
  join, finite effects only, the same metric definitions) and save it. The maintainer recomputes every
  metric with the real builder before merging.
- Follow the README's comparability dimensions and author-concordance-v2 exactly. Selected-gene
  lists stay explicitly scoped. Missing author P/FDR is unassessed, not nonsignificant. Unavailable
  data is not a mismatch. Nothing earns full verification automatically.
- Report only numbers you computed or read from a saved source, each with its script or source.
- Never bypass a paywall, login, CAPTCHA or bot challenge. An HTML challenge page is not data.

## Proposal file

`findings/{{DATASET_ID}}.json` must contain:

```json
{
  "datasetId": "...", "accession": "...", "batch": "A|B", "closure": "...",
  "summary": "two or three sentences",
  "evidenceFolder": "data/author-validation/continued-sources/<ACCESSION>/codex-2026-12-11",
  "blockingChecks": [ { "id": "author_features", "cause": "artifact|limitation|unknown", "explanation": "..." } ],
  "proposed": {
    "additionalComparisonSpec": { ...replacement spec, same shape as additional-comparison-specs.json... },
    "comparabilityReview": { ...same shape as this dataset's comparability-review.json record... },
    "concordanceReview": { ...same shape as a concordance-reviews-r460.json entry; set "evidenceFingerprint": "RECOMPUTE"... },
    "manualReview": { ...same fields as this dataset's manual-review.json record, reviewedAt "2026-12-11"... },
    "verificationReview": { "resultAvailability": "...", "comparisonOutcome": "...", "reason": "...", "nextStep": "...", "fullyVerifiedContrasts": [] }
  },
  "expectedMetrics": { ...the metrics your script computed for the proposed comparison... },
  "computed": [ { "claim": "...", "value": "...", "script": "path" } ],
  "openIssues": [ "..." ]
}
```

Omit a `proposed` key when that record would stay unchanged. Use only keys and enum values that
already occur in the ledgers. Your final message must follow the given output schema.
