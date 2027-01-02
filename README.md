<p align="center">
  <a href="https://hypoexplorer.com"><img src="brand/exports/hypoexplorer-brain.png" alt="" width="96"></a>
</p>

<h1 align="center">HypoExplorer</h1>

<p align="center">
  Where a gene is expressed in the hypothalamus, and how it changes across 165 public studies.
</p>

<p align="center">
  <a href="https://hypoexplorer.com"><strong>hypoexplorer.com</strong></a> ·
  <a href="https://hypoexplorer.com/methods/">Methods</a> ·
  <a href="https://hypoexplorer.com/how-to-cite/">How to cite</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <a href="https://github.com/DrWenyuanHe/hypoexplorer/actions/workflows/application.yml"><img src="https://github.com/DrWenyuanHe/hypoexplorer/actions/workflows/application.yml/badge.svg?branch=main" alt="Application checks"></a>
  <a href="https://github.com/DrWenyuanHe/hypoexplorer/actions/workflows/security.yml"><img src="https://github.com/DrWenyuanHe/hypoexplorer/actions/workflows/security.yml/badge.svg?branch=main" alt="Security checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-2f5f8f" alt="Code license: MIT"></a>
  <img src="https://img.shields.io/badge/status-beta-c66b0b" alt="Status: beta">
</p>

<p align="center">
  <img src="docs/images/gene-explorer.png" alt="Gene Explorer on the mouse arcuate nucleus study (GSE225038): a volcano plot of HFD versus chow with Pomc, Agrp and Npy selected" width="900">
</p>

HypoExplorer is a browser app for differential expression and pathway enrichment in
public hypothalamus transcriptomics. It covers 165 studies in 11 themes and 12
species, from a 60-population macaque snRNA-seq atlas to bulk RNA-seq and
microarray studies of diet, fasting, aging, hormones, circadian time and disease.
Every number belongs to one study and one comparison. The cross-study views
line studies up side by side and never pool them.

## What you can do

- **Look up a gene in one study.** Expression by group with each sample shown,
  a volcano plot with adjustable thresholds, and a summary table of log2FC,
  P and FDR. Searches resolve aliases and previous symbols through MGI, RGD
  and HGNC.
- **Browse pathways.** FGSEA results for GO, KEGG, Reactome and Hallmark (where a study has them), with
  leading-edge heatmaps and running enrichment curves.
- **Follow a gene or pathway across every study.** One report per gene or
  pathway, on a shared axis, with each study's own confidence interval.
- **Compare studies you pick.** Add up to 12 studies to a compare set. Each
  becomes a column, and the URL is a link you can share.
- **Survey baseline expression.** Expression by cell population, study condition
  and tissue, including the GTEx, HPA and Allen human references.
- **Check the evidence.** Each study shows separate badges for pipeline QC,
  experimental design and agreement with the original authors' results, with
  the checks and remaining limitations behind each one.
- **Export.** CSV, Excel and PNG exports carry the study, contrast, units and
  release identity, so a result can be traced back to its source.

<p align="center">
  <img src="docs/images/library.png" alt="The dataset library table: studies with region, contrast, replicate counts, significant genes and pathways, and accession links" width="900">
</p>

## Run it locally

You need [Node.js](https://nodejs.org) 22 or later. Corepack installs the pinned
[pnpm](https://pnpm.io).

```bash
corepack enable
pnpm install
pnpm run fetch:query        # query and tracker catalogs the app is built against
pnpm run fetch:expression   # optional: GTEx, HPA and Allen atlases (~230 MB)
pnpm dev                    # http://localhost:5173
```

The dataset bundles (about 1.2 GB) are not in this repository. The app reads them
from `https://data.hypoexplorer.com`. To run without it, `pnpm run data:offline`
restores them from the [data release](https://github.com/DrWenyuanHe/hypoexplorer-data)
and `pnpm run dev:offline` serves them locally; that copy has no KEGG results.
The data repository is private until publication, so the restore needs a GitHub
account with access to it (`gh auth login`, or `GH_TOKEN`).
[The developer guide](docs/DEVELOPMENT.md) covers configuration, the checks CI
runs and what each folder holds.

## What is in this repository

This is the source of hypoexplorer.com: the React and TypeScript app, the dataset
registry, the scripts that build and deliver the site, the static study pages, and
the Cloudflare Worker and edge rules that serve it.

The analysis code (R producers, bundle builders, evidence audits) moved to a private
repository, hypoexplorer-analysis, on 2026-12-22; its history up to commit
[`631f6bfe`](https://github.com/DrWenyuanHe/hypoexplorer/tree/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1)
stays public here. Raw study downloads, publisher supplements, KEGG-derived tables
and the retained evidence stay with the maintainer.

## Citing HypoExplorer

Cite the original publication and the deposited dataset first, then HypoExplorer
for the interface and the analysis you used. The
[how-to-cite page](https://hypoexplorer.com/how-to-cite/) gives a suggested
reference, and [`CITATION.cff`](CITATION.cff) feeds GitHub's
**Cite this repository** button. Record the release identifier from your export,
so the exact build can be identified.

## Contributors

- **Wenyuan He**: creator and maintainer
- **Helene Li**: creator and contributor

Questions, corrections and feedback: open an
[issue](https://github.com/DrWenyuanHe/hypoexplorer/issues) or write to
wenyuan.he@mail.utoronto.ca.

## License

The application code is MIT-licensed ([`LICENSE`](LICENSE)). The original studies,
data deposits and derived analysis outputs keep their own terms; see
[`REUSE.md`](REUSE.md) before reusing data or figures.

### Mouse and human single-cell atlases

`pnpm run fetch:hypomap` (mouse HypoMap) and `pnpm run fetch:hypomap-human` (human
HYPOMAP snRNA-seq) install and verify the pinned browser exports.
Until an export is attached to a data release, pass its archive as a positional argument.
Offline development serves them from `public/hypomap`. Hosted builds turn on
`VITE_HYPOMAP_EXPRESSION` and `VITE_HYPOMAP_HUMAN_EXPRESSION` and read the atlases from
the R2 data host: the data host's path rule
([`cloudflare/http_request_firewall_custom/hypoexplorer_data_paths.json`](cloudflare/http_request_firewall_custom/hypoexplorer_data_paths.json))
admits only the pinned tags' atlas files, and `pnpm run upload:bundles` with
`--hypomap-only` or `--hypomap-human-only` publishes one verified atlas. A new tag changes the pin on a branch, then follows the
manual steps in [the delivery runbook](docs/agent-context/delivery.md#hypomap-atlas):
upload the atlas, then apply the rules, verify the edge and deploy back to back,
because the rules admit one tag per atlas at a time.
`VITE_HYPOMAP_COEXPRESSION` stays off for hosted builds: co-expression needs the
loopback comparison service, which only the offline dev server reaches.

The Spatial tab uses the same heatmap for every gene with HypoMap spatial data.
Its legend shows mean expression among detected cells in `ln(1 + counts per 10k)`.
The color range runs from zero to the highest mean among regions shown on the
coronal schematic for that gene. Selecting a region keeps that range fixed.
Separate swatches identify regions with no detected cells and regions with
unavailable data.
