# Release parts: data-2026-11-27

Two evidence parts for the `data-2026-11-27` hypoexplorer-data release, built by
[build_release_parts.mts](build_release_parts.mts) under the same rules as the
[2026-11-21 part](../codex-2026-11-21/build_release_bundle.mts) and the data
repository's README. Run it with the pinned release's `files.tsv`, `scrubbed.json`
and `sources.json` in one folder; `--out` must be a staging folder under `.tmp/`:

```sh
python -I data/author-validation/release-2026-11-27/check_copied_text.py --write
pnpm exec tsx data/author-validation/release-2026-11-27/build_release_parts.mts --release <folder>
python -I data/author-validation/release-2026-11-27/check_copied_text.py --part <unpacked parts>
```

The packer writes the parts, their `files.tsv`, `sources.json` and `scrubbed.json`,
and in `merged/` the release metadata: the pinned release's plus these.

| Part | Files | Packed | Unpacks to |
|---|---:|---:|---|
| `evidence-turbo-2026-11-15` | 275 | 0.17 MB | `continued-sources/<ACCESSION>/turbo-2026-11-15-*/` and `turbo-2026-11-16-wave2/` (95 accessions, 105 pass folders) |
| `evidence-codex-2026-11-24` | 22 | 0.04 MB | `continued-sources/{GSE128537,GSE314970}/codex-2026-11-24/` |

The turbo passes ([turbo-2026-11-15](../turbo-2026-11-15/README.md)) ran on
2026-11-15/16 on the maintainer's original computer. Their evidence folders were
never released; the copy here comes from the verified 2026-11-24 handoff of that
computer. The 2026-11-24 review's folders were lost with the computer; the two that
comparison specs pin were rebuilt on 2026-11-27 from the Codex transcripts and fresh
downloads, and each carries a `RECONSTRUCTION.md`
([README](../codex-2026-11-24/README.md#evidence-reconstruction-2026-11-27)). The
other 17 datasets of that review have no folder.

## What is redistributed and what is not

- **Redistributed:** the passes' own scripts, `SOURCES.tsv` indexes, README and
  search logs, JSON records and `RECONSTRUCTION.md`. Two files were scrubbed of
  retained-cache paths (`scrubbed.json`).
- **Listed, not redistributed** (369 new `sources.json` entries):
  - 160 third-party files: every file a `SOURCES.tsv` records with a URL (GEO and
    Ensembl downloads, publisher supplements, papers, Europe PMC and API responses,
    author-deposited notebooks and scripts), and the eight in
    [third-party.json](third-party.json): five the 2026-11-27 reconstruction
    re-downloaded without a `SOURCES.tsv` row (among them the GSE128537 authors'
    GitHub code) and three publisher supplements whose row gives the URL in prose.
    Files extracted from an archive say so in a `note`: the URL is the archive's
    and the SHA-256 the member's.
  - 82 receipts: `SOURCES.tsv` rows with a URL, SHA-256 and file name whose file
    was not retained (most from the lost 2026-11-24 folders). Their `note` says the
    hash comes from the receipt. Rows that name no file (`(inspected, not
    retained)`, `-` and the like) stay only in their shipped `SOURCES.tsv`. A receipt
    whose URL alone does not give its bytes (a POST search, a byte range) says how
    in its `note` ([third-party.json](third-party.json) `receipts`).
    Archive-member notes are not given to the error and challenge pages a server
    returned in place of an archive.
  - 127 derived files: tables and figure crops the pass scripts write; JSON records
    holding table rows; two records over the copied-text limit
    ([copied-text.json](copied-text.json)); and 27 records that reproduce author
    table rows, transcribed cells or a sample-sheet entry
    ([author-tables.json](author-tables.json)).
- **Already covered:** four inputs the pinned `sources.json` lists at the same path
  and SHA-256, and one file the pinned release carries (the GSE232510 feature map,
  kept by its pass under another path).

`SOURCES.tsv` columns are read by name: the turbo passes wrote the path column as
`file`, `path`, `local_path` or `local_file`, and some put `url` first. The packer
stops if a pinned path holds different bytes or a review list is missing.

The merged `sources.json` also strips signing parameters (`OSSAccessKeyId`,
`security-token`, `Key-Pair-Id`, `Policy`, `x-oss-*`) that four inherited entries
kept after the 2026-11-21 scrub removed their signatures; no other inherited field
changes.

## Checks run

- **Copied publication text:** [check_copied_text.py](check_copied_text.py) reads
  every file the packer could ship, from the source tree, and compares it with every
  third-party file kept for the same accession in any pass, including worksheet
  cells and archives inside archives. A shared run of 40 or more words, of any kind
  and including search logs and `SOURCES.tsv` notes, withholds the file. Shorter quotations stay, as in the
  2026-11-21 records: single sentences, legends and labels cited with their
  location.
- **Author table values:** the same script pairs gene-like terms with three-digit
  decimals in each row of the sources and each line or JSON object of a candidate.
  Every file sharing three or more such values was read: the confirmed ones are
  withheld through `author-tables.json`, and three GSE262407 records whose matches
  are our own correlations beside mouse IDs are kept (its `kept` list, which also
  records GSE282067's GEO sample titles: public GEO metadata, as in the released
  sample sheets). A single
  cited author value inside an observation stays, as in the 2026-11-21 records.
- **Independent review:** three read-only Codex reviews on 2026-11-28 (the last: go with
  three metadata changes, all made) found the table
  rows above, the inherited signing parameters and the packer and provenance
  defects fixed here, and agreed with the two kept decisions.
- **Rescan of the built parts:** `--part` finds no withheld record, no file over
  the word limit and no unreviewed table values; it fails on an empty folder.
- **Public safety:** the app's rules (`scripts/lib/publicSafety.mts`) find nothing
  in the parts; a planted token and home path were caught. In the merged metadata
  the only findings are a writing-rule term in inherited 2026-11-21 file names
  (records of published dissertations).
- **Integrity:** the parts unpack to exactly the 297 files in `files.tsv`, all
  hashes match, two builds give identical bytes, and `fetch:data`'s tar reader and checks pass on the staged release.
