# HYPOMAP human Visium reference, by region

Retained source for the expression survey's Visium source
(`visium-hypomap-regions`): the human hypothalamus 10x Visium sections of
HYPOMAP (Tadross et al. 2025), reduced to donor × region pseudobulk counts. It
is an expression-only reference and not a registered dataset. Per-spot section
maps are a separate, later piece of work and are not built from these files.

## Source

| | |
| --- | --- |
| Publication | Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular map of the human hypothalamus. *Nature* 2025;639(8055):708–716. [doi:10.1038/s41586-024-08504-8](https://doi.org/10.1038/s41586-024-08504-8), PMID 39910307 |
| Dataset | University of Cambridge repository, [doi:10.17863/CAM.111988](https://doi.org/10.17863/CAM.111988) |
| File | `humanHYPOMAP_spatial.rds` (Seurat V4 object), 2,632,769,082 bytes, MD5 `b7cab4381a6a279d14bc35f03e7061e2` (the repository's checksum), SHA-256 `9a49bc028cf4cfa0f89551f7f0cea6d51fb60e3c7ecd3778db25e3d4291d1cf3` |
| Licence | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Contents | 86,041 spots × 18,085 genes (probe panel; gene symbols, no Ensembl IDs) from 9 FFPE sections of 7 donors, with the authors' region labels |

The RDS is not committed. `source-manifest.json` pins it by URL, bytes, MD5 and
SHA-256, and pins every retained file by bytes and SHA-256.

## Files

| File | What it is |
| --- | --- |
| `source-manifest.json` | The pinned RDS, the extractor script's SHA-256 and runtime, and each retained file's bytes and SHA-256 |
| `cells.tsv` | One row per donor × region cell (143): display-local donor, the authors' grouped region, spots, sections, library size (sum of the cell's spot counts) |
| `counts.tsv.gz` | Gene, then one integer count column per cell in `cells.tsv` order, genes in the object's panel order (18,085 rows; gzip level 9, content also pinned uncompressed) |
| `sections.tsv` | Spots per donor × section × region, for section coverage |
| `labels.tsv` | The authors' named region label (`regional_clusters_named`), its grouped label (`regional_clusters_grouped`) and spots |

[`scripts/extract_visium_reference.R`](../../../scripts/extract_visium_reference.R)
writes these four tables from the RDS. It sums each donor's spot counts within
each grouped region across that donor's sections, so a cell is a donor × region,
not a donor × section × region. Donors are written only as `Donor 1`–`Donor 7`,
numbered in the C-locale order of the source donor codes. Source donor codes,
sex, age, BMI and spot coordinates are not written, so they are in neither the
retained files nor the products.

## Commands

```bash
pnpm run build:expression-visium    # verify the retained tables, write products, read back and recompute every value
pnpm run check:expression-visium    # byte-compare existing products instead
pnpm exec tsx scripts/build_visium_reference.mts --fetch                   # download the RDS, re-extract; refuses any change
pnpm exec tsx scripts/build_visium_reference.mts --fetch --from <rds>      # the same from an RDS already on disk
```

`--fetch` needs R with Seurat, SeuratObject and Matrix to read the Seurat object
(Seurat supplies the VisiumV1 image class); `HYPOEXPLORER_RSCRIPT` names `Rscript`
when it is not on the path. The retained tables were first extracted
under R 4.4.1 (SeuratObject 5.1.0, Matrix 1.7.0) and re-extracted on 2026-11-27
under R 4.6.0 (Seurat 6.0.0, SeuratObject 5.4.0, Matrix 1.7.5); all four tables
were byte-identical, and the manifest records the R 4.6.0 runtime. SeuratObject 5.4
turned the `slot =` argument of `GetAssayData` into an error, so the extractor uses `layer =`,
which SeuratObject 5.1 also accepts. `--fetch` compares the
re-extracted tables' content with the pinned hashes; `--fetch --record` is for a
deliberate source update and rewrites the hashes.

Because the extract is tracked, a checkout builds the products itself in about
five seconds: CI runs `pnpm run build:expression-visium`, and `prepare:deploy`
builds the atlas when it is missing, incomplete or no longer byte-identical to what
the tracked extract produces (`--check`), instead of fetching it from the app host.

## Derivation

- Groups are the authors' 23 grouped regional clusters
  (`regional_clusters_grouped`). These are clusters of spots, named after the
  hypothalamic region holding most of their spots, not hand-drawn anatomy; LH
  1–3, MAM 1–2 and Thalamus 1–2 are merged as the authors merge them. Names
  follow the authors' abbreviation table (Tadross et al. 2025, Supplementary
  Table 20, with "commisure" spelled "commissure"); compound labels such as
  LH/RCN (lateral hypothalamus / retrochiasmatic nucleus) join its entries, and
  the authors give no expansion for Vascular, Thalamus or Unassigned.
- Samples are all 143 donor × region cells. The authors set no minimum number of
  spots, donors or sections for a region, so none is applied here; a cell with
  one spot is a sample, and its donor dot is as noisy as one spot.
- CPM = 10^6 × count / library size, where both are summed over the cell's
  spots. Stored to six significant digits (`toPrecision(6)`); a zero count is 0.
  The unit is "FFPE Visium probe-count CPM". It is not TPM, HPA nTPM/nCPM or
  microarray intensity, and the app never puts it on a scale shared with them.
- Groups are regions and samples are donors, so n counts donors and one donor
  appears in several regions.
- A region's value is pooled, as the authors summarise regions over all of a
  region's spots across sections and donors: the CPM of the region's summed
  counts. Each condition carries its samples' library sizes (`poolWeights`), and
  the reader computes the pooled value as the library-weighted mean of the
  stored donor CPMs. The survey ranks and exports it (`stat` = `pooled`); each
  donor's own value stays beside it.
- Like the authors, the build sorts the regional clusters into no compartments.
  Only Unassigned is set apart (`unassigned: true`): it stays in the data but is
  not ranked as a region, as the authors assign no region when Unassigned comes
  out on top.
- All 18,085 panel genes are included. Six (BPIFB6, HNRNPCL3, LRRC70, PRH2,
  PVRIG, TSPY1) have no count in any spot and are stored as measured zeros.
  Genes outside the panel, such as IGF2 and HCRT, are reported as "Not measured
  in this Visium probe panel", never as zero.

## What the build checks

- The four retained files match their pinned bytes and SHA-256, and the counts
  table's uncompressed content matches its own pin.
- Each cell's counts sum to its library size, so every count of every spot is in
  the table. Spot totals agree between `cells.tsv`, `sections.tsv` and
  `labels.tsv`, and section counts agree with `sections.tsv`.
- The grouped labels equal the builder's region map; gene symbols are unique
  (also case-insensitively); the zero-count genes and the off-panel genes are as
  listed above.
- Sample metadata carries only allow-listed fields (display donor, region,
  spots, sections, library size).
- All 2,188,285 emitted values are read back and compared exactly, then each is
  recomputed from its count and library size by a separate routine: within half
  a unit of the sixth significant digit, and exactly 0 for a zero count.

Independently of the builder, the retained counts were rebuilt from the
spot-level counts of a Parquet export of the same RDS with DuckDB, and agreed in
all 2,586,155 values (143 cells × 18,085 genes; 2,161,091 nonzero), with the
same spots, sections and library sizes per cell. That check is a one-off
recorded here; it needs the Parquet export, which is not in this repository.

Agreement is with the CPM derived from the retained counts. The authors did not
publish region CPM, so there is no published value to compare against.

## Section images

Precomputed images of 12 marker genes (POMC, AGRP, NPY, CARTPT, KISS1, GHRH, SST,
TRH, CRH, OXT, AVP, PMCH) on all nine sections, each beside a map of the authors'
regional clusters, from the Phase 2 pilot (alignment checked against the H&E in
every section). They are tracked in `sections/`:

- `<GENE>/section-<n>.webp` and `regions/section-<n>.webp`: the images.
- `frames.tsv`: each section's image size and spots.
- `region-labels.tsv`: the renderer's positions for the main nuclei. Still
  pinned as renderer output, but the page no longer reads it.
- `region-anchors.tsv`: where every region can be labelled (see below).
- `legend.tsv`: the value colour stops and each cluster's colour.

The manifest's `sectionImages` pins every rendered file by bytes and SHA-256, with
the renderer's hash and runtime. `sectionLabels` pins `region-anchors.tsv`, with
the placer's hash and the map geometry it was placed from.

- `scripts/render_visium_sections.R` draws them from the RDS with array
  operations, not a graphics device, so the pixels depend only on the data and
  the rules below.
- **Value:** the authors' per-spot log1p(count / spot library × 10^4) on a
  fixed 0–3 scale, with higher values at the top colour (the scale of their
  Extended Data Fig. 3). It is coloured from light grey (zero) through mint and
  teal to dark green, the colours of HypoMap's earlier analysis figures, on
  white.
- **Regions map:** each spot is coloured by its grouped regional cluster.
  Every cluster except Unassigned can be labelled on a section that holds at
  least 20 of its spots. `scripts/place_visium_region_labels.mts` reads the
  interactive maps' spot geometry (below), which uses the same frames, and
  writes up to six candidate points per section and region to
  `region-anchors.tsv`. Candidates are the region's own spots at least 24 px
  from any other cluster, nearest its median position first, or the deepest
  spots of a thin region, each at least 48 px from earlier ones. Rows run the
  main nuclei first (MPOA, SCN, SON, PVN, ARC, ME, VMH, DMH, TMN, MAM), then the
  other clusters, largest first. The page places labels in that order, each at
  its first candidate that clears the labels already placed at the size the map
  is drawn. A region with no room is left unlabelled, and the colour key behind
  the tile carousel's (?) and in the dialog still names it. The carousel draws
  each map at half the tile (at least about 210 px) or, on a tile under 460 px,
  at the tile's full width, where every region fits on most sections; in the
  dialog's 145 px columns, the diffuse clusters (Vascular, Periventricular,
  Fx/OT/ac) are the ones most often left out.
  `pnpm exec tsx scripts/place_visium_region_labels.mts` re-derives the table
  from the published geometry and refuses any change; `--record` records a new
  one (needed after a new maps release changes the geometry); `--from <file>`
  reads a local `geometry.bin.gz`. The renderer's own `region-labels.tsv` labels
  only the main nuclei that hold at least 150 spots, so 14 of 22 clusters are
  never labelled there.
- **Spots:** each spot is a disc 1.25 × the 100 µm spacing across, so
  neighbours touch. The authors' dot plots leave gaps, which tripled the file
  size.
- **Size:** each section is cropped to its spots and scaled to 560 px on its
  longer side (WebP quality 55).
- **Order:** sections are numbered 1–9 in the authors' anterior-to-posterior
  order; capture names and donors are not shown.
- The builder checks:
  - every pinned file's bytes and SHA-256;
  - each image's size, read from its WebP header, against `frames.tsv`;
  - each frame's spots against `sections.tsv`;
  - that label anchors sit inside their frame, and that each region's spots on
    a section match `sections.tsv`;
  - that the cluster colours cover the 23 regional clusters.

  It then ships the files with `sections/index.json` under
  `public/expression/visium/sections/` (118 files, 2.1 MB).
- `--fetch --sections` re-renders them from the RDS and refuses any change;
  `--fetch --sections --record` records new ones. On 2026-11-27 a re-render under
  R 4.6.0 (Seurat 6.0.0, RANN 2.6.3, webp 1.3.0) reproduced every file byte for
  byte.

## Interactive maps

Every measured gene on all nine sections, drawn in the browser from the
authors' per-spot counts. The release is too large to commit or ship as site
assets (237.8 MB in 7,299 files), so it is built locally and published to the R2
data origin under `visium/<tag>/`; `visium-maps-release.json` (repository root)
pins it. The app reads it only with `VITE_VISIUM_MAPS` on, as production builds
do since 2026-11-29.

- `scripts/export_visium_spots.R` exports, from the RDS:
  - each section's frame (the section images' frames: same crop, margin and
    560 px scale) and disc radius;
  - each spot's position in quarter pixels of that frame, its grouped regional
    cluster and its library, in geometry order (Section 1–9, array row, array
    column);
  - the counts as one sparse column per gene.

  Barcodes, capture names and donors are not exported.
- `scripts/build_visium_maps.mts` encodes them in the format of
  `src/search/visiumMapFormat.ts`: a gzip geometry file, 8,192 FNV-1a gene
  shards (7,296 hold a gene) of varint spot gaps and counts, and a table of each
  shard's SHA-256 after decompression (so a host that serves the files with
  `Content-Encoding: gzip` still verifies, and the table does not depend on the
  zlib build). It is lossless: the page computes log1p(count / library ×
  10^4) itself, on the same 0–3 scale and colours as the section images.
- Before writing, it checks:
  - each section's frame and spot count against `sections/frames.tsv`;
  - each donor × section × region spot count against `sections.tsv`;
  - each spot's library against the sum of its counts over all 18,085 genes;
  - each gene's counts, summed per donor × region, against `counts.tsv.gz`
    exactly (all 345,289,428 nonzero spot counts), and each donor × region
    library against `cells.tsv`.
- The pin holds `contentSha256` (the decoded geometry and shards, independent
  of the zlib build) and `manifestSha256` (the manifest the app verifies first,
  which also lists the stored geometry's size and SHA-256).
  Without `--record` a rebuild must match both.

```bash
HYPOEXPLORER_RSCRIPT=<Rscript> pnpm run build:visium-maps --from <humanHYPOMAP_spatial.rds>   # export, build, check against the pin
pnpm run build:visium-maps --export <dir>                                              # reuse an earlier export
pnpm run build:visium-maps --from <rds> --record                                       # pin a new build
```

On 2026-11-29 the build under R 4.6.0 (Seurat 6.0.0, SeuratObject 5.4.0,
Matrix 1.7.5, RANN 2.6.3) passed every check above, and a rebuild from the same
export reproduced both pinned hashes. In the browser, POMC drawn from the maps
matched its precomputed section images to within WebP compression. Publishing it
is an operator step ([delivery](../../../docs/agent-context/delivery.md#visium-section-maps)).

## Interpretation limits

A 55 µm Visium spot mixes several cells, so a region value is a tissue average,
not a cell type. Region labels are the authors' spatial clusters. Sections and
donors cover regions unevenly (ARC has 7 donors and 3,503 spots; MAM has 3
donors and 279 spots), and postmortem FFPE
probe capture differs from fresh-tissue RNA-seq. Feeding and circadian state are
unknown, so no group is eligible for the fed / reference filter.

## Attribution

Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular
map of the human hypothalamus. Nature 2025;639(8055):708–716,
doi:10.1038/s41586-024-08504-8. Visium data from the University of Cambridge
repository, doi:10.17863/CAM.111988, used under CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Transformed by HypoExplorer:
spot counts summed per donor and region and converted to CPM.
