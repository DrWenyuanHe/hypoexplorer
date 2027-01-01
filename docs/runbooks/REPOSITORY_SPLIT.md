# Working across the repositories

HypoExplorer is kept in three repositories since 2026-12-22:

| Repository | Holds |
|---|---|
| `hypoexplorer` (this one, public) | The app, its build, delivery and edge rules, the index builders, and the reviewed data files the site ships |
| `hypoexplorer-analysis` (private) | The R producers, bundle and evidence builders, audits, intake records and their tests |
| `hypoexplorer-data` (private until publication) | Releases of the redistributable study data, pinned in `data-release.json` |

The analysis code's history up to commit
[`631f6bfe`](https://github.com/DrWenyuanHe/hypoexplorer/tree/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1)
stays public in this repository. Links in the docs to a removed file point there; they show the file
as it was at the split, and the current version is in hypoexplorer-analysis.

[`scripts/split/manifest.txt`](../../scripts/split/manifest.txt) gives every file here one owner,
and `pnpm run check:split` enforces it:

- `explorer`: edit it here.
- `data`: written by an analysis builder. Never edit it by hand; replace it with a rebuilt copy.
- `contract`: edit it in hypoexplorer-analysis and copy it here with `contract:sync`.

Its `analysis` lines name the folders and script families that moved. `check:split` fails on a file
that comes back there, for example from the merge of an old branch: delete the file, or make it a
contract file if both repositories need it.

This repository is public and the other two are private, so whatever is copied here is published by
the next push. The Public safety workflow runs only after a push. Before committing copied files,
stage them and run `pnpm run check:public-safety --staged`, with `HYPOEXPLORER_PRIVATE_PATTERNS` set
or a `.public-safety.local.json` in the checkout. Its last line counts the private rules; 0 means that
only the generic rules ran. `pnpm run hooks:install`, once per clone, makes every commit run the check.

## Add or change a dataset

1. In hypoexplorer-analysis: run the analysis, add the registry entry (`src/data/datasets.ts`, the
   generated study lists and `src/data/tracker/explorerAccessions.json` are contract files), build the
   bundles and close the evidence there. Merge it.
2. Here, on a branch: sync the contract, then copy the rebuilt data files (next two sections).
3. The tests of the registry and the quality badges pin their expected values here too, so they fail
   after such a sync. Update the snapshot with
   `pnpm exec vitest run src/__tests__/datasetsRegistry.test.ts -u` and the counts in the quality tests
   by hand, and check that the diff shows the intended change and nothing else: arm labels and their
   order, contrast direction, expression unit.
4. Refresh the publication records the study pages use, `data/seo/studySources.json`
   ([how](SEO.md#sources-and-attribution)), and review the diff.
5. In a checkout that holds the full bundles: `pnpm run build:query-index` and
   `pnpm run build:expression-index`. If the change replaces files the data host already has, run
   `pnpm run revise:bundles <id>` and commit `src/data/bundleRevisions.json`: corrected files get a new
   address, so no cache has to be purged
   ([why](EDGE_PROTECTION.md#freshness-fixed-addresses-and-pointers)). Then upload what changed: `pnpm run upload:bundles --only <id>`
   for each dataset, then `--expression-only`, and `--query-only` last, each with `--remote-dry-run` first
   ([delivery](../agent-context/delivery.md)). Do not run it without one of these options: a full
   upload also covers every other local bundle, and a single outdated one makes it stop. Upload
   before merging the branch: the browser smoke in CI reads the live data host. The live site
   follows a new index at once, so merge and deploy soon after.
6. Merge, then deploy.

## Bring rebuilt data files back

The builders write to the same paths in the analysis checkout. Copy only what changed:

| Files | Here |
|---|---|
| `public/datasets/<id>/meta.js`, `public/nomenclature/*.js`, `public/pop_meta.js`, `public/expression/neuroseq/`, `public/expression/oxt-reference/` | Commit them |
| `src/search/hypomap/c25Children.json` and `src/data/genePairs.json` (after a new mouse HypoMap pin) | Commit them |
| The other files in `public/datasets/<id>/`, and `public/qc/` | Do not commit. They go to R2: the datasets with `upload:bundles --only <id>`, the QC reports with `--only qc` |
| `public/tracker/catalog.js`, `public/expression/{gtex,hpa,allen-human}/` | Git-ignored. Copy them into the checkout that deploys |

`public/nomenclature/` is derived from `data/nomenclature/nomenclature.tsv`, a contract file. Take both
from the same analysis commit. Name that commit in the message. Run `pnpm run check:public-safety --staged`
before committing (above), and `pnpm run check:bundle-eol` and `pnpm test` before pushing.

## Change a contract file

1. Edit it in hypoexplorer-analysis and merge it there.
2. Fetch in the local analysis checkout, then here:

   ```sh
   pnpm run contract:sync --from <analysis checkout>
   pnpm run contract:check
   ```

3. Stage the copied files and `scripts/split/contract-lock.json`, run
   `pnpm run check:public-safety --staged`, and commit them together, with any app change they need. The
   sync applies the same rules to each changed file and copies nothing when one fails, but only the
   staged check covers the rest of the commit.

The sync takes the tip of the analysis `origin/main` (`--commit` names an older commit on it) and
refuses a commit that is not merged there or a file with uncommitted edits here. The lock holds that
commit and the SHA-256 of each file's git blob. CI runs `contract:check`, which cannot reach the private
repository: it catches an edited file, not an edited lock. When reviewing a lock change, rerun the sync
from the commit it names and expect no difference.

To add a file to the contract or drop one, change its line in the manifest here and in
`split/contract-files.txt` in hypoexplorer-analysis, and rerun the sync. A file that only the app imports
belongs to the explorer.

## Checkouts that hold retained evidence

Some maintainer worktrees of this repository hold retained evidence that git does not track. Do not
update or merge such a worktree past the split until its evidence has been copied onto a
hypoexplorer-analysis checkout and checked there. The update deletes the scripts and ledgers that read
the evidence. Git does not ignore most of it, and this repository is public: stage files by name, never
with `git add -A`, and run `pnpm run check:split` before committing. It fails on a new or staged file in a
folder that moved. It does not catch full bundles added under `public/datasets/`.
