# Release metadata: data-2026-11-29

The `data-2026-11-29` hypoexplorer-data release reissues one archive,
`evidence-codex-2026-11-21`, first published in `data-2026-11-22`. The
2026-11-21 scrub removed the signatures from two journal-supplement URLs but kept
the other signing parameters, so five shipped files still carried them:

| File (under `data/author-validation/continued-sources/`) | Parameters |
|---|---|
| `GSE261833/codex-2026-11-21/SOURCES.tsv`, `retrieval.json` | Aliyun OSS STS `OSSAccessKeyId` and `security-token` |
| `GSE133293/codex-2026-11-21/SOURCES.tsv`, `SEARCH_LOG.md`, `retrieval.json` | CloudFront `Key-Pair-Id` |

Without their signatures the URLs could not be used, but the data repository's
rule is that released text carries no signing parameters.
[build_release_bundle.mts](../codex-2026-11-21/build_release_bundle.mts) now
strips `OSSAccessKeyId`, `security-token`, `Key-Pair-Id`, `Policy` and `x-oss-*`
too, as the [2026-11-27 packer](../release-2026-11-27/build_release_parts.mts)
does. The 2026-11-27 release had already stripped the same parameters from four
inherited `sources.json` entries.

## How it was built

The pass's evidence folders and recovered sources come from the retained audit
cache, laid over a checkout at their repository paths. Use the files.tsv of
`data-2026-11-06`, the release the part was first built against: a later one
already lists the part's own files, which the packer would then drop as release
copies.

```sh
RELEASE_FILES_TSV=<data-2026-11-06 files.tsv> pnpm exec tsx data/author-validation/codex-2026-11-21/build_release_bundle.mts --out .tmp/codex-2026-11-21
pnpm exec tsx data/author-validation/release-2026-11-29/build_release_metadata.mts --release <data-2026-11-27 folder> --part .tmp/codex-2026-11-21 --out .tmp/data-2026-11-29
```

[build_release_metadata.mts](build_release_metadata.mts) swaps the part's
`files.tsv` rows and `scrubbed.json` entries into the `data-2026-11-27` copies in
place. It stops if the part gains or loses a file, if an original's SHA-256
changes, or if a signing parameter with a value remains in the part's files, the
merged `files.tsv`, the merged `scrubbed.json` or `sources.json`. `sources.json`
is carried over from `data-2026-11-27` unchanged.

| Part | Files | Packed | SHA-256 |
|---|---:|---:|---|
| `evidence-codex-2026-11-21` | 1,040 | 2.61 MB | `d478161ab9d65d9c95475e680acca3259c8008450dca8564b7c462710233b902` |

## Checks run

- **Same inputs:** with the old rule, the packer and the cached inputs rebuild
  the published 2026-11-22 archive (`f1051752…`) byte for byte, with its
  `files.tsv` and `scrubbed.json`.
- **Only the five files change:** 1,035 of the 1,040 files are byte-identical to
  the 2026-11-22 archive. `scrubbed.json` keeps its 538 entries and original
  SHA-256 values; only the five files' `pre-signed URL query` counts rise. The
  stripped URLs keep the separators the earlier scrub left (`…docx?&&`).
- **No signing parameter:** the metadata script finds none in the part or the
  release metadata, and fails on the 2026-11-22 archive. Remaining matches of the
  names are code in three `retrieve.py` files that tests for `X-Amz-Signature=`,
  with no value. A scan of every file `fetch:data` restores finds none either.
- **Public safety:** the app's rules (`scripts/lib/publicSafety.mts`) give the
  same findings for the old and new archives: the 2026-11-21 records' citations
  of published theses.
- **Integrity:** two builds give identical bytes; the uploaded release assets
  match their local SHA-256.
- **Real `fetch:data` test:** `pnpm run fetch:data --no-matrices` from a fresh
  worktree verified every part, including the reissued one.
