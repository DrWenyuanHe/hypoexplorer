# Close one open pipeline or design check

You are reviewing exactly one HypoExplorer dataset: `{{DATASET_ID}}` ({{ACCESSION}}), task
category `{{CATEGORY}}`. One or more of its quality checks is `review` or `not_assessed`.
Your job is to settle each open check with new, reproducible evidence, or to show precisely
why it cannot be settled from public sources and the local inputs. You propose ledger changes;
you never edit ledgers.

## Read first

1. `CONTEXT.md`, `docs/PROJECT_GUIDANCE.md` (Analysis environment) and `data/author-validation/README.md`
   (Pipeline QC and Experimental design are separate decisions from author concordance).
2. This dataset's entry in `data/quality/codex-2026-12-04/queue.json`: the open checks, their
   current notes and the evidence paths they cite. Open those evidence files.
3. The dataset's full record in `data/quality/assessments.generated.json` and
   `data/internal-qc/assessments.generated.json`, and its registry entry in `src/data/datasets.ts`.
4. Its inputs, sample sheet and registered DE tables under the `datasetDirs` named in the queue
   (`raw/`, `metadata/`, `processed/`), and its row in `geo_replication/config/datasets.tsv`.
5. Earlier evidence for this accession under `data/internal-qc/*/`, `data/quality/*/` and
   `data/author-validation/continued-sources/{{ACCESSION}}*`. Treat earlier findings as leads to check,
   not as established fact.
6. Do not read other checkouts of this repository or other datasets' proposals from this pass.

## What to do for category `{{CATEGORY}}`

### `source_integrity`
The registered input could not be authenticated against the official source. Re-download every
official source file the input derives from (GEO series and sample supplementary files, SRA/ENA
metadata), hash it, and compare it with the registered input value by value. Find the exact cause of
each difference (which file, which cells, which conversion step: parsing, rounding, gzip, line endings,
column order). Read `data/internal-qc/source-authenticity-2026-09-05/` for how the original audit
worked and what it accepted. Propose either a pass (exact match, or a difference fully explained by a
documented, deterministic conversion that the project already allows), or a specific remaining
problem. Never invent a numeric tolerance: if a tolerance would be needed, say so and stop there.

### `blocking_sensitivity`
The registered model compares groups only, but the source describes shared litters, cages, mating
pairs, incubators or author-excluded libraries. Do a predeclared sensitivity analysis:
1. Recover the grouping crosswalk (sample → litter/cage/pair) from GEO, BioSample, SRA run tables,
   the paper and supplements. Record exactly where each assignment comes from. If no crosswalk can be
   recovered, stop the analysis there and say so.
2. Before fitting anything, write `PLAN.md` in your evidence folder: the registered model, the
   sensitivity model(s) (for example a blocking term, `duplicateCorrelation`, or dropping the libraries
   the authors excluded), and the summary metrics you will report. Do not change the plan after
   seeing results; if you must, add a dated amendment saying why.
3. First replay the registered model with the registered producer's settings
   (`scripts/regen-r460/` and `scripts/lib/de_common.R`) and confirm it reproduces the registered
   `processed/` table. Only then fit the sensitivity model(s) on the same filtered genes.
4. Report: Pearson/Spearman of logFC, sign agreement, FDR < 0.05 calls gained/lost, and the largest
   changes. The sensitivity result never replaces the registered output; it bounds the limitation.

### `species_mapping`
The source species and the configured annotation disagree, and no pairing crosswalk is retained.
Establish what the source feature identifiers are (symbols, gene IDs, which assembly/annotation),
find the official annotation for that assembly, and evaluate a defensible route to the configured
species (for example NCBI or Ensembl orthology). Report mapping coverage, ambiguous and many-to-one
mappings, and how many registered genes would change or drop. Also search GEO/BioSample/paper for a
sample-to-mating-pair crosswalk. Propose what the pipeline should do; do not change outputs.

### `replication_crosswalk`
Independent biological replication is not assessed because no source links each library to an
independent animal, culture or pool. Search the paper (methods, figure legends, supplements, source
data), GEO series and sample records, BioSample attributes, SRA/ENA run tables, author repositories
and any preprint. For cell-line studies, determine what the replicate is (separate passages, seedings,
days, wells from one seeding) using only what the sources state. Apply the policy in
`data/internal-qc/replication-2026-09-05/README.md` and `reviewed-specifications.json` (at least three
independently supported units per arm; pools count once; litters at litter level). Propose a record in
the same shape as that file's `records`, with `proposedStatus` justified by quoted source text.

## Closure states (pick exactly one)

- `resolved`: new evidence supports changing the open check(s); state the proposed status of each.
- `bounded`: the limitation stays, but you quantified or narrowed it (for example a sensitivity result).
- `confirmed_open`: exhaustive work logged source by source; the current status is right and nothing
  public can change it.
- `needs_author_contact`: a question only the authors can answer; state it exactly.
- `not_closed`: you could not finish; say what is missing.

## Rules

- Write only in `data/internal-qc/codex-2026-12-04/{{ACCESSION}}/` (evidence) and
  `data/quality/codex-2026-12-04/findings/{{DATASET_ID}}.json` (your proposal). Do not edit any other
  file: no ledgers, registry, bundles, DE tables, sample sheets, producers, scripts or generated records.
- Put downloaded bytes under `downloads/` inside your evidence folder. Keep a `SOURCES.tsv`
  (`path, url, sha256, bytes, retrieved_at, note`), a `SEARCH_LOG.md` listing every source checked and
  what it held, and every script you ran with its output. Compute SHA-256 from the saved bytes. Cite
  registered or restored files by path and SHA-256; do not copy them into the evidence folder.
- R: use only R 4.6.0 at `C:/Users/Kevin/AppData/Local/Programs/R/R-4.6.0/bin/Rscript.exe` with
  `.libPaths("C:/Users/Kevin/AppData/Local/R/win-library/4.6")`, and record `sessionInfo()` beside each
  output. Never use R 4.4.1 or install packages. Python is `python`; Node scripts run with `pnpm exec tsx`.
- Never bypass a paywall, login, CAPTCHA or bot challenge. An HTML challenge page is not data.
- Never pick a threshold, subset, orientation or model to obtain a pass. Unavailable data is not a
  mismatch and absence of evidence is not a pass. A pass needs positive evidence quoted from a source.
- Report only numbers you computed (name the script) or read from a saved source (name the file).

## Proposal file

`findings/{{DATASET_ID}}.json` must contain:

```json
{
  "datasetId": "...", "accession": "...", "category": "...", "closure": "...",
  "summary": "two or three sentences",
  "evidenceFolder": "data/internal-qc/codex-2026-12-04/<ACCESSION>",
  "checks": [
    { "dimension": "pipelineQc | experimentalDesign", "id": "...", "currentStatus": "...",
      "proposedStatus": "pass | review | not_assessed", "proposedNote": "...", "evidence": ["paths"] }
  ],
  "proposedRecords": [
    { "ledger": "path of the ledger file this would change", "action": "add | replace",
      "record": { ...same shape as that ledger's existing records... }, "why": "..." }
  ],
  "computed": [ { "claim": "...", "value": "...", "script": "path" } ],
  "openIssues": [ "..." ]
}
```

Leave `proposedRecords` empty when no ledger should change. Use only status and enum values that
already occur in the ledgers. Your final message must follow the given output schema.
