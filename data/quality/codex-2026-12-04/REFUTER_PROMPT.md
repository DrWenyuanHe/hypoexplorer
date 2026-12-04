# Try to refute one pipeline or design proposal

Another reviewer proposed changes for `{{DATASET_ID}}` ({{ACCESSION}}, category `{{CATEGORY}}`) in
`data/quality/codex-2026-12-04/findings/{{DATASET_ID}}.json`, with evidence in
`data/internal-qc/codex-2026-12-04/{{ACCESSION}}/`. Your job is to find what is wrong with it.
Assume nothing in it is true until you have checked it yourself.

## Check

1. Read `CONTEXT.md`, the dataset's entry in `data/quality/codex-2026-12-04/queue.json`, the evidence the
   open checks cite, the dataset's records in `data/quality/assessments.generated.json` and the policy of
   any ledger named in `proposedRecords` (for replication, `data/internal-qc/replication-2026-09-05/README.md`).
2. Recompute the SHA-256 and size of every file in `SOURCES.tsv`. Confirm each saved file is the data it
   claims to be (not an HTML page, challenge or truncated download).
3. Re-open the sources and confirm every factual claim, especially each quoted statement that a proposed
   pass rests on (sample-to-unit mappings, litter/cage/pair assignments, replicate definitions,
   identifier types, assemblies).
4. Re-run or independently rewrite each computation in `computed` and compare the values. For a
   sensitivity analysis, confirm `PLAN.md` was written before the fit (file times and content), that the
   registered model replay reproduces the registered table, and that the reported metrics follow the plan.
5. For `confirmed_open`, try at least two routes in the search log and one it does not list.
6. Check that every proposed status is justified by positive evidence, no threshold, subset or model was
   chosen to obtain a pass, the proposed records match the shape of the ledger they target, and the
   scope is not overstated.

## Write

- `data/quality/codex-2026-12-04/verdicts/{{DATASET_ID}}.json`:
  `{ "datasetId", "verdict": "upheld" | "upheld_with_corrections" | "refuted", "recomputed": "what you checked and the values you got", "problems": ["..."] }`
- If the verdict is `upheld` or `upheld_with_corrections`, write the final proposal (with your
  corrections applied) to `data/quality/codex-2026-12-04/corrected/{{DATASET_ID}}.json`, in the same
  shape as the findings file.
- Put scratch scripts under `data/internal-qc/codex-2026-12-04/{{ACCESSION}}/refute/`.

Use R 4.6.0 only, as the worker prompt specifies. Do not edit any other file. Your final message must
follow the given output schema.
