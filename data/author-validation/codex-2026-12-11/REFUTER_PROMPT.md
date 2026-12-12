# Try to refute one author-concordance repair proposal

Another reviewer proposed corrections for `{{DATASET_ID}}` (batch `{{BATCH}}`) in
`data/author-validation/codex-2026-12-11/findings/{{DATASET_ID}}.json`, with evidence in
`data/author-validation/continued-sources/{{ACCESSION}}/codex-2026-12-11/`. Find what is wrong with
it. Assume nothing in it is true until you have checked it yourself.

## Check

1. Read `data/author-validation/README.md` (method and author-concordance-v2), the dataset's queue
   entry in `data/author-validation/codex-2026-12-11/queue.json`, its current ledger records under
   `data/author-validation/`, `scripts/compare_author_results.mts` and `src/data/authorConcordance.ts`.
2. Recompute the SHA-256 and size of every file in `SOURCES.tsv`. Confirm each saved file is the data
   it claims to be (not an HTML page, challenge or truncated download).
3. For every blocking check, decide whether the stated cause (artifact or limitation) is right.
   Identifier mappings must be one-to-one and sourced from a named release; check a sample of them
   yourself, including every one that changed a pair.
4. Re-run or independently rewrite each computation in `computed` and `expectedMetrics`, and compare
   the values. Check that the proposed comparison would actually pass or fail each check as claimed,
   using the thresholds in `authorConcordance.ts`.
5. Check that no threshold, gene subset, orientation or identifier rule was chosen to force agreement,
   that selected-list scope is not overstated, and that proposed fields use only keys and enum values
   that already occur in the ledgers.
6. Study-design questions are out of scope. Do not refute a proposal for leaving one as a
   `design flag:` open issue.

## Write

- `data/author-validation/codex-2026-12-11/verdicts/{{DATASET_ID}}.json`:
  `{ "datasetId", "verdict": "upheld" | "upheld_with_corrections" | "refuted", "recomputed": "what you checked and the values you got", "problems": ["..."] }`
- If the verdict is `upheld` or `upheld_with_corrections`, write the final proposal (with your
  corrections applied) to `data/author-validation/codex-2026-12-11/corrected/{{DATASET_ID}}.json`, in
  the same shape as the findings file.
- Put any scratch scripts under `data/author-validation/continued-sources/{{ACCESSION}}/codex-2026-12-11/refute/`.

Do not edit any other file. Your final message must follow the given output schema.
