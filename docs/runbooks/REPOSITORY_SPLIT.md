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

## Add or change a dataset

1. In hypoexplorer-analysis: run the analysis, add the registry entry (`src/data/datasets.ts` and the
   generated study lists are contract files), build the bundles and close the evidence there. Merge it.
2. Here, on a branch: sync the contract, then copy the rebuilt data files (next two sections).
3. In a checkout that holds the full bundles: `pnpm run build:query-index` and
   `pnpm run build:expression-index`, then `pnpm run upload:bundles`
   ([delivery](../agent-context/delivery.md)). Upload before merging the branch: the browser smoke in
   CI reads the live data host.
4. Merge, then deploy.

## Bring rebuilt data files back

The builders write to the same paths in the analysis checkout. Copy only what changed:

| Files | Here |
|---|---|
| `public/datasets/<id>/meta.js`, `public/nomenclature/*.js`, `public/pop_meta.js`, `public/expression/neuroseq/`, `public/expression/oxt-reference/` | Commit them |
| The other files in `public/datasets/<id>/`, and `public/qc/` | Do not commit. They go to R2 with `upload:bundles` |
| `public/tracker/catalog.js`, `public/expression/{gtex,hpa,allen-human}/` | Git-ignored. Copy them into the checkout that deploys |

`public/nomenclature/` is derived from `data/nomenclature/nomenclature.tsv`, a contract file. Take both
from the same analysis commit. Name that commit in the message, and run `pnpm run check:bundle-eol` and
`pnpm test` before pushing.

## Change a contract file

1. Edit it in hypoexplorer-analysis and merge it there.
2. Fetch in the local analysis checkout, then here:

   ```sh
   pnpm run contract:sync --from <analysis checkout>
   pnpm run contract:check
   ```

3. Commit the copied files and `scripts/split/contract-lock.json` together, with any app change they need.

The sync takes the tip of the analysis `origin/main` (`--commit` names an older commit on it) and
refuses a commit that is not merged there or a file with uncommitted edits here. The lock holds that
commit and the SHA-256 of each file's git blob. CI runs `contract:check`, which cannot reach the private
repository: it catches an edited file, not an edited lock. When reviewing a lock change, rerun the sync
from the commit it names and expect no difference.

To add a file to the contract or drop one, change its line in the manifest and rerun the sync. A file
that only the app imports belongs to the explorer.

## Checkouts that hold retained evidence

Some maintainer worktrees of this repository hold retained evidence that git does not track. Do not
update or merge such a worktree past the split until its evidence has been copied onto a
hypoexplorer-analysis checkout and checked there. The update deletes the scripts and ledgers that read
the evidence. The `.gitignore` rules for those paths stay, so evidence left in a checkout is not
committed here.
