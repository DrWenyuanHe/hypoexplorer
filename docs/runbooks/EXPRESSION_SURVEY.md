# Expression survey

The survey reads per-sample expression in hypothalamic populations, broader
neuronal preparations and tissue, alongside GTEx, Human Protein Atlas, Allen
Human Brain Atlas and HYPOMAP Visium reference atlases. A gene has one home for it: its gene page.
"Where <gene> is expressed" shows one tile per source, and each tile opens that
source's full survey of the gene in place. The population catalog and the
sources with their validation are sections of Methods & statistics
(`PopulationCatalog` and `SurveySourcesValidation` in
`src/expression-survey/SurveyReference.tsx`, each in its own chunk). They load the
catalog and the validation reports, never expression values; a source record
opened there shows its definition and sample metadata only. The `#/expression`
page that compared several genes was retired on 2026-12-01; its address opens
Methods & statistics (`parseRoute` in `src/utils/appLinks.ts`).

`GeneSurvey` in `src/expression-survey/GeneSurvey.tsx` is the survey
workspace. Its scope (`SurveyScope` in `expressionSurvey.ts`)
chooses Populations or Tissue & bulk, then the collection, region, populations or
tissue preparation, and the fed / reference filter. The gene page renders it
through `GenePageSurvey` in its own chunk, loaded when the reader opens a tile. A
tile holds the workspace to its source (`SurveyFocus`): the mode and collection are
fixed and an `include` test narrows the sources, while region, populations and the
fed / reference filter still apply. **All sources and filters** releases it, and so does
**Use dataset library** when the NeuroSeq tile's own list could not load: the library
has none of that tile's sources, so the panel reopens on the library with every source
and filter.

The workspace keeps search and source filters in one panel. The population picker
starts collapsed; export and result-display controls appear once there is a gene.
Interpretation notes remain available in a disclosure below the results.

Opening a tile's survey requests every family's source list, each on its own
(`useSourceLists`), and starts that source's expression-value requests as soon as its
own list is in. The panel waits for, and reports, only the lists its sources come from
(`SurveyFocus.families`). Up to four sources load concurrently; changing
the query or leaving a survey cancels its queued work. Shared requests already in
flight finish normally so later queries can reuse their cached values. A failed source
offers its own retry, which re-requests that source alone; Try again on a failed source
list asks only for the lists that failed, and the validation reports retry separately.

## Scope and interpretation

Population identity groups related preparations for discovery. Each source and
experimental group retains its own measurement scale and sample values. The module
does not calculate a cross-study mean or treat expression as differential expression.
TRAP/RiboTag measures ribosome-associated RNA; manually sorted total RNA, bulk tissue,
and single-cell/nucleus pseudobulk remain distinct preparations even when all use CPM.

All reported states are available. The eligible reference filter is curated per
source and excludes explicit interventions. A control is a reference for its own
experiment, not a universal healthy adult baseline. Unknown feeding state remains
unknown; the NeuroSeq filter retains only the 13 libraries explicitly labeled fed.
Sample counts describe expression profiles, not necessarily independent animals.
Developmental ages, pools and litter pseudobulks retain their study qualifications.

## OXT single-cell reference

The **OXT cell reference** collection adds the deposited GSE147092 CENSUS matrix
as expression-only data: 125 magnocellular and 21 parvocellular OXT cells. Cell
annotations identify P25 PVN samples (GEO describes P23; both source claims are
disclosed) and three animal/pool labels (`M3`, `M4`,
`M1-5`). These are 146 cell profiles, not 146 independent animals. Original
animal/pool labels, plate and fluorogold labeling are retained in the sample
manifest and metadata export. Feeding state is unreported, so these cells are
excluded by the eligible reference filter.

Values retain the authors' estimated mRNA molecules per cell, with no conversion
to TPM or synthetic differential-expression contrast. Source gene IDs remain
separate when symbols collide. The importer, its offline full-value check and the
[source evidence](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/expression/oxt-reference/README.md)
are in hypoexplorer-analysis; the release-local products are committed here under
`public/expression/oxt-reference/`. The dedicated reader validates
source/sample alignment and fetches only the requested gene shards. JSON exports
include the original cell metadata alongside the measured values.

Means are arithmetic means of finite stored values, including measured zeroes.
For a log-transformed source, this is a mean on that stored log scale. Missing genes,
ambiguous symbols and missing measurements are never replaced with zero. Search
matches supported stable feature IDs and source symbols. NeuroSeq prefers an exact
symbol spelling before a case-insensitive fallback. Ambiguous matches require an
unambiguous ID and are never silently merged; placeholder IDs fall back to portal IDs.

## Reference atlases (GTEx, HPA, Allen, HYPOMAP Visium)

The `external` collection holds public reference atlases imported from retained,
hash-pinned releases. They are never fetched from the providers at runtime. The
[implementation plan](../records/EXTERNAL_REFERENCE_EXPRESSION_PLAN_2026-10-29.md) records why,
along with the Phase 0 measurements and the decisions behind this design.

| Source | Survey placement | Values |
| --- | --- | --- |
| GTEx V10 Brain - Hypothalamus | Tissue & bulk (whole hypothalamus; reference atlases) | 257 postmortem donors, per-sample TPM |
| HPA human hypothalamic subregions | Tissue & bulk (reference atlases) | 8 subregions, one published nTPM each |
| HPA human hypothalamus snRNA clusters | Population survey, "Reference atlases (HPA)" | 26 clusters, one published nCPM each |
| HPA mouse and pig hypothalamus | Tissue & bulk (whole hypothalamus; reference atlases) | 4 animals each, per-animal nTPM |
| Allen Human Brain Atlas hypothalamus microarray | Tissue & bulk (reference atlases) | 102 tissue samples from 6 donors, per-sample log2 intensity, one row per probe |
| HYPOMAP human Visium by region | Tissue & bulk (reference atlases) | 23 regional clusters, 143 donor × region samples from 7 donors, FFPE Visium probe-count CPM |

The Allen source is probe-level (`featureLevel: 'probe'`). A gene query returns one
result per probe, each carrying `probe`, and several probes of one gene are not an
ambiguity. Panels and exports name the probe. Its groups are donors,
so n counts tissue samples within one donor. Its log2 values may be negative, which
the reader accepts only for a source whose unit is on a log scale.

Summary sources (`valueKind: 'summary'`) carry the provider's value in the group
result's `summary` field, with no samples, a null mean and n = 0. Panels show it as
"Published value" with "—" for n, and exports label it `published-summary`. Nothing
is averaged from summaries. Per-sample sources behave like every other source.

Gene lookup uses the survey's existing rule. Stable IDs match first, then the exact
symbol, then a case-insensitive symbol. A rodent symbol such as `Pomc` therefore
matches human `POMC`. Each panel then names the matched gene, its ID and the
species. Ambiguous symbols, such as GTEx's `_PAR_Y` copies, are reported and never
merged. Every provider and source credits its release, licence and required
attribution. No reference-atlas group is eligible for the fed / reference filter.

Each provider writes one directory under `public/expression/{gtex,hpa,allen-human,visium}/`
in the format of `src/expression-survey/externalReferenceFormat.ts`: a manifest,
1,024 key-sharded lookup files and feature-sharded value files. GTEx and Allen have
2,048 value files each, HPA and Visium 1,024. One gene costs one lookup request per provider
and one value request per feature (one per Allen probe), about 10–20 KB compressed.
These directories are gitignored build artifacts (about 230 MB in 8,200 files for
GTEx, HPA and Allen; 19.2 MB in 2,050 files for Visium).
The first three are built in hypoexplorer-analysis from retained sources that are
[not in this repository](../PROJECT_GUIDANCE.md#files-not-in-this-repository), so CI
and a fresh checkout run `pnpm run fetch:expression`, which downloads the published
products. The Visium extract is tracked, so `pnpm run build:expression-visium`
builds its products in a few seconds; CI runs it and `prepare:deploy` runs it when
the atlas is missing (see [HYPOMAP Visium by region](#hypomap-visium-by-region)). A missing or inconsistent provider is reported on the page,
and other sources keep working. The builders verify each retained hash, replay every
emitted value against its source, and check each provider's API against retained
checkpoints. See the [GTEx runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/expression/gtex/README.md), the
[HPA runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/expression/hpa/README.md), the
[Allen runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/expression/allen-human/README.md) and the
[Visium runbook](../../data/expression/visium/README.md).

### HYPOMAP Visium by region

`visium-hypomap-regions` holds the human HYPOMAP Visium sections (Tadross et al.
2025, dataset doi:10.17863/CAM.111988, CC BY 4.0) as donor × region pseudobulks.
Spot counts are summed per donor within each of the authors' 23 grouped regional
clusters, across that donor's sections; every donor × region cell is one sample,
and CPM is 10^6 × counts / library size. That gives 143 samples from 7 donors, 9
sections and 86,041 spots. The choices follow HYPOMAP's own conventions:

- Regional clusters are the authors' spot clusters, named after the region
  holding most of their spots, with the names of their abbreviation table
  (Supplementary Table 20). Groups are regions (`groupKind: 'region'`) and
  samples are donors, so n counts donors and one donor appears in several
  regions. Each condition carries its coverage (donors, sections, spots).
- The authors set no minimum spots or donors per region, so none is applied and
  no region is flagged.
- A region's value pools every spot across donors and sections, as the authors
  summarise regions: the condition's `poolWeights` (library sizes) make the
  group's `pooled` value the CPM of its summed counts. `groupValue` ranks it,
  and the summary export writes it with `stat` = `pooled`.
- The authors sort the clusters into no compartments, and neither does the
  source. Unassigned is kept in the data but marked `unassigned` and not ranked,
  as the authors assign no region when Unassigned comes out on top.
- The unit is "FFPE Visium probe-count CPM". It is never put on a scale shared
  with TPM, nTPM, nCPM or Allen intensity.
- A 55 µm spot mixes several cells: region values are tissue averages, not cell
  types.
- Every panel gene is shipped, including six with no counts (stored as measured
  zeros). A gene outside the probe panel (IGF2, HCRT) is reported as "Not
  listed in this Visium probe panel" (`absentLabel`), never as a zero.
- Donors are shown as Donor 1–7, display-local labels. Source donor codes, sex,
  age and BMI are not shipped; sample metadata is allow-listed in the builder.
- Attribution, the dataset DOI, the licence and a "transformed by HypoExplorer"
  notice appear in the provider credit, the gene-page tile, the metadata export
  and, through the `source_credit` column, every CSV row.

Section images: the Phase 2 pilot checked the stored spot coordinates against the
H&E of every section. The source now ships precomputed images of 12 marker genes
on all nine sections (`public/expression/visium/sections/`, listed by
`sections/index.json`; see the [Visium runbook](../../data/expression/visium/README.md#section-images)).
Interactive maps for any measured gene are built (`pnpm run build:visium-maps`,
pinned in `visium-maps-release.json`, 237.8 MB in 7,299 files for the R2 data
origin) and read behind `VITE_VISIUM_MAPS`, on in production builds since the
release was uploaded and verified on 2026-11-29 ([delivery](../agent-context/delivery.md#visium-section-maps)).

### On the gene page

The gene page's "Where <gene> is expressed" section (`GeneExpressionCards` in
`src/search/portalCards.tsx`) reads the same products through
`src/search/searchSummaries.ts`. It is one card with an animal row and a human row of
source tiles. Each tile's **Every …** button opens that source's survey in a panel
under its row, held to the source; one panel is open at a time.

The tiles carry numbers, not paragraphs. Most tiles print the unit of their values
at the top right (TPM, CPM, log2, nTPM, nCPM, % of cells or nuclei), shortened only by a trailing normalization note or abbreviation
(`shortUnit`; the full unit is its title), and keep how to read them (the
statistic, the top N of M, what is left out) behind a (?) beside it
(`SourceTitle`, with `HelpTip` from `src/common/HelpTip.tsx`). The Visium tile has
two units, so it labels each where it is drawn: ln(1+CP10k) under each gene map,
CPM above the region bars. The section's own (?), beside its heading, says how the
sources relate: each keeps its unit and its own scale, **Every …** holds every
cohort and export, what each species tile shown names and on which scale, and the human atlases' postmortem
tissue, never pooled with animal data. Status stays in the open: an unread source,
a symbol a source stores under another name, and the human gene a mouse symbol matched.
The single-cell atlases' and HYPOMAP Visium's credit and licence are behind their tiles' (?)
since 2027-01-01 (the Visium credit with its links); the viewer, the sections dialog and How to cite print them.
A source that does not hold the gene says so in one short text, and its tile gives up its
reserved height (`data-source="lacks"`). How many of a
study-library or tissue tile's sources use another unit (and so are not drawn) is
behind its (?): nearly every gene has some, so it is a note on reading, not a status.

The animal row, "Animal hypothalamus", holds three tiles, under the species row described last:

- NeuroSeq (`loadBaselineTeaser`): each population read through the survey's own
  NeuroSeq reader, the top three of the 15 source groups by the survey's group
  mean. The two SFO boundary records are left out, as the survey leaves them out
  by default. Source groups are not pooled: a population with two groups (NPY
  reporter / AgRP, SO AVP) gets one row per group, labeled with the group,
  because groups within one population can differ several-fold.
- Study library and Tissue & bulk (`loadFamilyTeaser`): each source's highest
  cohort mean, read through the survey's loaders. Sources keep their own units,
  so the tile ranks only the sources in the family's most common unit and says
  how many use another. The study library counts populations, not studies (one
  study can contribute several, as GSE210311 does). Tissue covers animal
  (non-human) tissue and broad neuronal preparations, and the tile names the
  species its sources come from (mouse, rat and pig today); human atlases are in the human
  row. Bars share one signed axis, so a measured zero draws nothing and a
  negative value (the median-baselined rat tissue) is drawn left of zero. A
  source that cannot be read is counted as unread, never as a source that lacks
  the gene: when none can be read the tile says it could not be loaded and a
  later visit retries, and a partial read is stated and not cached.
- Single-cell atlases, "By species": the section's first row
  (`SpeciesRow` in `src/search/portalCards.tsx`), one tile per atlas registered in
  `src/search/singlecell/sources.ts`, headed by its species and an icon that repeats
  the name (`SPECIES_ICONS` in `src/common/toolIcons.tsx`); the row's own heading
  is for screen readers alone. Both the tile and the search result use
  `src/search/singlecell/where.ts` to find the cell type with the highest detection
  percentage. The tile lists up to three types, the leading one in bold, on a fixed
  0–100% scale (`CellBars`). Each row gives the number of cells or nuclei with at
  least one count, the number measured and the percentage, and says them once: words
  (`WhereFacts`) are left for an answer without a bar, such as a zero, a human
  region beside single-cell rows or a failed read. Where the tile's content is
  narrower than 400px the counts go under the names. A class that all listed types
  share is named in the first row only. The finer cluster named after the gene, how
  many types were ranked and the credit are in the tile's (?).
  The tooltip and viewer give the means in ln(1 + counts per 10k).
  - Each atlas pools over its own datasets, donors or animals. All groups with
    a measured value are ranked, regardless of size. Ties follow atlas order.
  - The mouse region with the highest detection percentage is a row of its own under
    the cell types, with its own counts. Human Visium regions are ranked by pooled
    CPM, excluding unassigned spots.
  - If every measured value is zero, the summary reports zero across the
    measured groups. An absent feature or an empty denominator has no value.
    Low positive values retain enough digits to distinguish them from zero.
  - A symbol the atlas does not list reads "No gene by this name": the text names the
    symbol and says that the species' gene may have another one or may not be in the
    atlas. HYPOMAP Visium's regions and its tile say the same (`visiumMiss`).
    A failed read says why when the reason
    is known, and offers "Try again" unless the page is a local preview where every
    try would fail.
  - The viewer includes measured zeros, marks missing values with a dash and gives
    the counts behind each group's percentage. In the matrix, dot area scales with
    detection percentage down to the smallest positive value, and a larger transparent
    target keeps each tooltip accessible by pointer.

  Every mouse and human source is asked for the symbol itself first. If it holds no gene of
  that name, `geneLinks` in `src/data/genePairs.ts` says which gene the symbol means there,
  and the source is asked for that gene's names, current and older (`findGene` for the
  atlases, `loadExpressionGenes` for the survey and the tiles):
  1. A symbol that is a gene of the species itself means that gene alone. CA2 is Car2's other
     name in mice, and GSTM3 never stands for Gstm5, which the lists pair with the human
     GSTM3, because mice have a Gstm3. A tile then shows no numbers for Gstm5 under GSTM3.
     `HUMAN_ONLY` in `genePairs.ts` names the human genes of this kind that the lists leave out
     (RSPH10B2; mouse Rsph10b2 is now Rsph10b). `genePairs.test.ts` reads every human source
     and names any gene that is missing from it, for example after an atlas update.
  2. Otherwise it means its counterparts: TP53 is Trp53 in mice, and TAC3 is Tac2.
  3. The atlases try their own aliases last, of the symbol or else of the gene's other names,
     and only for the species' own genes and for symbols no list knows. ICAM3, which has no
     mouse counterpart, does not show Icam5.

  Two sources give the names. `src/data/genePairs.json` holds the pairs of HGNC and the
  Alliance of Genome Resources, as babelgene 22.9 compiled them in September 2022, and two
  from MGI's gene pages (HBB with Hbb-b1 and Hbb-b2). The
  rename table (`src/data/symbolRenames.ts`) holds the older symbols the site's studies store.
  A retired symbol that no study stores (BXDC2), or that one atlas alone holds (DARC for
  ACKR1 in the Allen data), is in neither and still finds nothing. If the table does not
  load, a source that lacks the symbol fails and can be tried again (`loadOlderNames`): an
  answer worked out without the table can name another gene, and answers are kept.
  - Where the lists name several counterparts (AGTR1: Agtr1a and Agtr1b) and a source holds
    more than one, the page names them and shows no numbers. A tile does so as well when its
    mouse sources would hold different genes, so a tile never mixes two (`mouseGenes` in
    `src/search/searchSummaries.ts`).
  - A gene whose counterpart has a namesake of its own in the other species is left out
    (ALG1L is listed with Alg1, the counterpart of ALG1).
  - Rat, pig and other species are asked for the symbol itself alone.
  - `scripts/hypomap/gene_pairs.py` in hypoexplorer-analysis writes the file with the gene
    names of the pinned HypoMap release. After a new pin, rebuild it;
    `src/__tests__/genePairs.test.ts` fails until `mouseNames` equals the pinned tag.
  - Study results, the cross-study tables and the search index do not use the pairs.

  When the atlas holds the gene under another name, the tile and the search line say whose
  numbers they show and whether that is the counterpart or another name of the same gene
  (`storedNote` in `src/search/singlecell/where.ts`), and the panel's CSV records it. In the
  bulk tiles a bar whose study stores another name says so ("as Car2"). HypoMap's aliases are
  the synonyms and withdrawn symbols of MGI's marker report of 2026-07-20. One can still lead
  to a related gene: CXCL6 is a synonym of Cxcl5, which the Alliance lists with both CXCL5 and
  CXCL6 and the pairs leave to CXCL5. The text does not say that HypoMap has no
  gene by the searched name, because 173 genes are named in HypoMap itself by a symbol
  that MGI has since replaced (0610010K14Rik, now Bacc1). A release whose search index
  holds no aliases (the human 2026-12-11 one) says so in a miss. Each atlas has one build
  flag and one pin, and its tile shows only when the flag is `1` and the pin names a built release;
  a build with an atlas on is deployed only once its release is published (the mouse
  HypoMap since 2026-12-12 and the human HYPOMAP since 2027-01-01; the macaque atlas is off). The
  species sit side by side but are never pooled or ranked against each other. The row and
  the search lines say what the answers name for the species shown (`answerNote` in
  `src/search/speciesWhere.tsx`: the highest % detected, or the highest CPM for human
  regions); the row says it in the section's (?), with which scales cannot be compared. The
  search lines end with the sources, worded as the tiles' credits. The human region is
  HYPOMAP Visium's pooled CPM; the macaque atlas records no region and its tile's (?) says so.
  A build with an atlas on but the human one off shows a Human tile of the Visium regions
  alone. The tile opens the atlas's own viewer (a ranked table, a cell type × unit dot
  matrix and a CSV) under the row.

  - Mouse HypoMap (Steuernagel et al. 2022): `VITE_HYPOMAP_EXPRESSION`,
    `src/search/hypomap/`, pinned by `hypomap-release.json`. The tile ranks its 25
    C25 cell types across the whole hypothalamus, cells pooled over the 18
    contributing datasets; each type's sub-line names the finer C66 clusters it
    holds (`c25Children.json`, counted from the pinned atlas by
    `scripts/hypomap/c25_children.py` in hypoexplorer-analysis). Its panel is the HypoMap preview, which
    opens on By cell type (the shared ranked table and type × dataset matrix) and
    keeps its Spatial and By dataset views. A pooled value no dataset measured is
    blank, never 0. Runbook: [data/hypomap/README.md](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/hypomap/README.md).

  - Macaque nuclei (Lei et al. 2024, the registered `macaque_snrna` dataset):
    `VITE_MACAQUE_ATLAS_EXPRESSION`, `src/search/macaqueAtlas/`. Its 60 registered
    populations, pooled over six animals, with % detected for the three Normal and
    the three Obese animals as descriptive columns (no test), a dashed dot for an
    animal under the DE's 15 nuclei, and a link from each population to its
    obese-vs-normal analysis in the explorer, which holds the DE and pseudobulk CPM.
    Built locally ([runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/macaque-atlas/README.md)), not published.

  - Human HYPOMAP snRNA-seq (Tadross et al. 2025):
    `VITE_HYPOMAP_HUMAN_EXPRESSION`, `src/search/hypomapHuman/`, pinned by
    `hypomap-human-release.json` ([delivery](../agent-context/delivery.md#human-hypomap-snrna-seq-atlas)). The 433,369
    nuclei of 11 donors (8 Tadross, 3 Siletti et al. 2023) are pooled over donors.
    All 452 C4 clusters can rank on the tile. The panel switches to C3 and C2,
    which are exact roll-ups of the C4 counts, and shows detected / eligible
    counts and percentages for each dataset. Each donor's dot shows the counts
    on hover. A cluster's region is the authors' cluster-level assignment, shown
    as a muted note, never as a dissection. Symbols match case-insensitively or
    by Ensembl ID; a missing symbol is looked up under the names `geneLinks`
    gives it (above). The builder, metrics and caveats are in
    [its runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/hypomap/human/README.md).

The human row, "Human hypothalamus", holds five tiles:

- GTEx: the median TPM, named as the median, and the interquartile range across
  its 257 donors; behind its (?), the donor mean, which is the value the source's
  survey ranks.
- Allen: one row per probe, with the median and range of the six donor means in
  log2, never of the pooled tissue samples. A gene with more than three probes (about
  6%; SLC17A6 has 34) lists the first three in the atlas's order, which is no ranking,
  and its column says "3 of 34".
- HPA subregions: the top three by published nTPM.
- HPA snRNA-seq clusters: the top three by published nCPM.
- HYPOMAP Visium (`regionalSummary`), across the row. It leads with a carousel of
  the nine sections across the tile (`VisiumCarousel` in `VisiumSections.tsx`),
  one section's pair per slide, the regional clusters beside the gene, each map
  half the tile wide. A tile narrower than 460px (a phone) shows one map per slide
  at the tile's full width and switches between the gene and the regions in the
  carousel's head. Each gene map's caption names the spot value's unit,
  ln(1+CP10k). What the colour scale measures, the section order and every
  region's colour and name sit behind the carousel's (?), whose panel scrolls
  when it is taller than the room it opens into. The tile has no reserved
  height: until the atlases and the section index answer, `VisiumCarouselFrame`,
  `VisiumReadoutFrame` and hidden placeholders for the sections button and the
  **Every …** button (`.place-frame`) hold each part's settled size at every
  width, so nothing under the tile moves as they land. The carousel's and the
  sections button's places are held only for a gene that will fill them
  (`visiumSectionsExpected`): with `VITE_VISIUM_MAPS` on (hosted builds), any
  gene the maps are not already known to lack; with it off, a curated gene, and
  only once the section index has answered, so a cold first visit in such a build
  can still grow the tile. A map that turns out to hold no spots, or that cannot
  be read, keeps the carousel in place, its gene frames empty and captioned
  "No <GENE> spots" or "Map not loaded · Try again"; the sections button then
  says the map is empty in the same place. A gene outside the probe panel
  settles to its one-line note (only the atlas's answer says so, and few genes
  are outside it), and an index that cannot be read lets both places go.
  Under the carousel: the three regional clusters with the highest pooled value,
  each a bar at that value with a dot per donor on the same scale and, where
  it has fewer donors than the atlas's seven, their number ("LTN · 6 donors").
  Unassigned spots are not ranked. Its groups are regions, so the GTEx/Allen donor
  spread does not apply: it would count regions as donors. The tile's (?) carries
  the source credit, with its links. For a gene with
  section images it offers "<GENE> on all 9 sections" (`VisiumSections.tsx`), a
  modal with the nine sections, each as a labelled regional-cluster map beside
  the gene (light grey to dark green), a colour bar, a cluster legend and the credit;
  for any other measured gene it names the curated genes, or, with
  `VITE_VISIUM_MAPS` on, offers the same modal with the gene drawn on a canvas
  from its per-spot counts (`visiumMaps.ts`).

Each source keeps its own unit, its bars are scaled to its own highest value, and
published values are printed as published, with thousands separated by a comma. When the
page's symbol differs from the human gene's (`Pomc` → `POMC`), the column names the
match. A provider that cannot be read marks only its own source.

## NeuroSeq source

- [Live gene TPM viewer](https://neuroseq.janelia.org/heatmap/d/gene_tpm).
- [Sugino et al., eLife 2019](https://elifesciences.org/articles/38619).
- [Sample metadata supplement](https://cdn.elifesciences.org/articles/38619/elife-38619-supp2-v2.xlsx).
- [GSE79238](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE79238).

The live viewer identifies its measurement as gene-level TPM from HTSeq counts,
Gencode.vM4. Its public API supplies values at two decimal places. Those processed
TPM values are imported directly, not reconstructed from the deposited raw counts.
The dedicated expression manifest is independent of the differential-expression
dataset registry: no artificial contrast is added for the atlas.

The HY catalog contains **15 display populations, 17 original source groups and 54
libraries**. SFO contributes two display populations and three libraries. These
source-defined boundary records stay in the catalog but are excluded by default
from the hypothalamus-proper survey (13 populations, 51 libraries).

Original display labels, internal source groups, sample labels, age, sex, cell counts,
GEO crosswalks and feeding evidence are retained in the manifest and source catalog.
NPY reporter samples retain that identity even when grouped with AgRP studies.
Metadata supports ten candidate shared fed libraries with Henry GSE68177; this is
not independent replication. Matching raw-read fingerprints remains a separate
question. Henry's originally deposited TPM and NeuroSeq processing also differ;
their numerical values must not be substituted for one another.

## Existing datasets

`src/expression-survey/existingCatalog.ts` curates 32 expression source records from
30 registered tracks. `existingExpression.ts` reads a dedicated lossless gene index.
The app pins its immutable manifest and fetches only the requested gene buckets;
selected sources share those requests. It never uses differential-expression logCPM
or fold changes as sample expression. `existingExpressionValues.ts` retains the
original full-track adapter as the offline numerical reference.
POMC/Drd2 arms and PNOC immunoprecipitated/input RNA have separate source identities.
The Henry GSE68177 sources are labeled manual fluorescent neuron sorting, correcting
the expression view's description without changing historical DE evidence records.
The GSE65663 SON source retains deposited median-baselined log2 RMA values from
five independent five-rat RNA pools per arm; it represents bulk tissue.
The GSE162563 POA source is the GnRH-depleted supernatant of a TRAP pull-down, so it is
cataloged as tissue, never as a GnRH-neuron population.

## Data delivery and validation

The existing-source index lives under `public/query/expression/<buildId>/` and uses
the configured R2 data origin in production. Its 512 shards retain exact sample
values and original identifiers, including nondefault tracks. App builds pin the
SHA-256 build ID, so they do not need to fetch a mutable discovery pointer at runtime.
Both immutable URLs and JavaScript globals include that identity; app releases do
not add cache-busting query strings to immutable expression objects. A missing or
inconsistent index fails visibly instead of downloading full tracks. Transport
failures are retryable; inconsistent data requires a corrected app/data publication.

Run `pnpm run build:expression-index` after source or catalog changes, then
`pnpm run check:expression-index`. The check compares every indexed source query to
the original adapter, independently aligns raw sample columns and verifies every
generated product. See [the lossless-index runbook](../../data/expression/existing/README.md)
and [retained validation](../../data/expression/existing/validation.json).

`public/expression/neuroseq/` ships same-origin, with a manifest, gene index, small
gene shards and validation report. It does not use the separate DE bundle origin.
Fetches are lazy, cached for the session, release-versioned and retryable after
failure; `src/expression-survey/sourceJson.ts` applies these rules, and a per-family
file allow-list, to NeuroSeq, the OXT reference and the external atlases alike.

The NeuroSeq builder, its source files and its full-matrix check are in
hypoexplorer-analysis; the products are committed here. See
[the acquisition runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/expression/neuroseq/README.md) for the original
response archive, hashes and catalog metadata.

Numerical fidelity compares every imported value to the retained public API response.
Independent browser checkpoints are Lepr 27.94 TPM in POMC sample 383, Agrp 3034.68
TPM in NPY sample 100 and Pomc 22795.34 TPM in POMC sample 383. Agreement at the
portal's published precision verifies this import; it does not validate the original
biological experiment or establish agreement with unrelated normalization pipelines.

Validation after a change includes the NeuroSeq builder's check mode (in
hypoexplorer-analysis), expression adapter and route tests, both TypeScript projects, and browser tests of search,
population/condition filters, missing genes, exports and desktop/mobile layouts.
When revising the catalog, inspect the underlying sample groups and stored units.
Update this document and maintained context alongside source changes.

See [the original loading audit](../records/DATA_LOADING_AUDIT_2026-09-15.md) and
[implemented loading changes](../records/DATA_LOADING_IMPLEMENTATION_2026-09-15.md) for measured
request footprints, upload behavior and cache limits.

## Implementation verification — 2026-09-15

- NeuroSeq offline replay: 1,909,332 exact values, 3/3 browser checkpoints and
  6/6 values from a separate API query. Original values are published to two decimals.
- Focused app checks: 64 tests passed across expression adapters, UI, routes and the
  home tool index. The existing-source tests read every one of the 29 local tracks.
- App and script TypeScript projects passed. Focused Biome lint and a Vite production
  build passed. The Vite command checks compilation; it does not substitute for the
  broader scientific prebuild checks or a deployment check.
- Browser checks covered the home entry, NeuroSeq sample details, four-source AgRP
  comparisons, reference filtering, multigene matrices, missing genes, bulk and ARC
  tissue, the complete catalog and SFO subset, and numerical validation. A real JSON
  download contained 39 measurements for three genes across 13 eligible libraries,
  with 13 matching metadata records and no unreported feeding states. At 390 px,
  gene and validation views fit the page; data tables scroll within their panels.
- The full suite initially reported 167 passing files and six failing files. Its
  home-row-count assertion was updated for the new tool and passed in the focused
  rerun. Five historical evidence suites remain blocked by missing ignored source
  archives and pre-existing LF/CRLF fingerprint mismatches, including
  `scripts/de_gse135639.R`. The relevant tracked sources match HEAD. Three small
  missing GEO caches were restored with their recorded byte counts and SHA-256;
  historical evidence, scripts and review ledgers were not changed.

This implementation was tested locally and has not been deployed.
