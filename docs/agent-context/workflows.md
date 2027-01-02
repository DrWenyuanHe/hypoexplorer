# Task routes

## dataset-change

Studies are analyzed and their bundles built in the private hypoexplorer-analysis
repository. Read [working across the repositories](../runbooks/REPOSITORY_SPLIT.md)
first: it gives the order from the analysis to the deploy, which rebuilt files are
committed here, and how a contract change is made. The
[dataset contract](../DATASET_CONTRACT.md), [real shapes](../REAL_DATA_SHAPES.md) and
[dataset map](generated/datasets.md) describe what arrives. The builders, commands and
"Adding a dataset" steps in the first two are for hypoexplorer-analysis; do not run them here.

Inputs here are a merged analysis commit and its rebuilt files. `src/data/datasets.ts`,
the generated study lists, `src/data/tracker/explorerAccessions.json`, the bundle writer
and reader (`scripts/lib/bundleWriter.mts`, `scripts/lib/bundleReader.mts`) and the
evidence ledgers are contract files: change them in hypoexplorer-analysis and run
`pnpm run contract:sync`. Never hand-edit a file the
[manifest](../../scripts/split/manifest.txt) gives to `data`.

Expected outputs are the synced contract, the reviewed registry snapshot
(`src/__tests__/datasetsRegistry.test.ts`), the committed data files (each study's
`meta.js`, `public/nomenclature/`), the refreshed `data/seo/studySources.json` and new
query and expression indexes. In a checkout
that holds the full bundles, `pnpm run build:query-index` and
`pnpm run build:expression-index` build the indexes. `pnpm run check:query-index`
rebuilds the query index in memory (`buildQueryIndex`) and compares every file the writer
emits, card files included, byte for byte, through the shared index generation in
`scripts/lib/indexProducts.mts`. A bundle directory the registry does not name is
reported, never read. Context generation does not rebuild scientific data.

The registry's `expressionUnit` is authoritative for display: `buildPopData`,
`loadTimeSeries` and the agent export (through `resolveExpressionUnit`) prefer it to the
unit stamped in a bundle, so a unit relabel need not rebuild hash-pinned bundle bytes. A
unit used by an expression-survey source needs `pnpm run build:expression-index`.

Expression-only sources follow the [survey runbook](../runbooks/EXPRESSION_SURVEY.md)
instead of creating a contrast. A source's descriptive cell-profile count is not an
independent-animal count; reference eligibility remains source-specific. The builders of
NeuroSeq, the GSE147092 OXT reference and the GTEx, HPA and Allen atlases are in
hypoexplorer-analysis; the first two sources' products are committed here, and
`pnpm run fetch:expression` or `pnpm run prepare:deploy` fetches the three atlases. Allen
is probe-level: one result per probe, never collapsed. HYPOMAP Visium is built here
(`scripts/build_visium_reference.mts`): its donor × region extract is tracked in
[`data/expression/visium/`](../../data/expression/visium/README.md), so
`pnpm run build:expression-visium` builds `public/expression/visium/` in any checkout (CI
and `prepare:deploy` do), and `--fetch` re-extracts it from the pinned RDS with
`scripts/extract_visium_reference.R`. Its groups are regions, not donors
(`groupKind: 'region'`), so summaries use `regionalSummary`, never a donor spread.

## verification

The evidence audits, their retained inputs and the ledger builders are in
hypoexplorer-analysis. A review decision or a ledger rebuild is made there and arrives
here through `pnpm run contract:sync`
([working across the repositories](../runbooks/REPOSITORY_SPLIT.md)). The
[author-verification guide](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/author-validation/README.md)
and the [earlier version of this section](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/docs/agent-context/workflows.md#verification)
show the procedure as it stood at the split.

What this repository owns is how the evidence is read and shown. Read the
[domain vocabulary](../../CONTEXT.md) and keep pipeline QC, experimental design and author
concordance separate. The app reads `src/data/datasetQualityR460.ts`, `pipelineQc.ts` and
`authorConcordanceR460.ts`; the pinned `datasetQuality.ts` and `authorConcordance.ts` serve
sealed producers only. All of them are contract files. The ledgers they read are
`data/author-validation/validation-records.generated.json`, the review files beside it and
`data/internal-qc/assessments.generated.json`.
A single population of a multi-population dataset can carry its own author comparison. The
app applies it only when that track and contrast are selected
(`assessTrackAuthorConcordance`).
A study taken off the site keeps its records in these ledgers. The Data verification page counts
and lists only the studies `getDataset` returns.
Expected outputs are accurately qualified statuses: missing evidence is never shown as a
pass, and a successful command alone does not establish scientific agreement.

## ui-change

Read the [refactor checklist](../runbooks/REFACTOR_CHECKLIST.md),
[code map](generated/codebase.md), [shared contracts](generated/contracts.md)
and [CONTEXT.md](../../CONTEXT.md). Inputs are the requested view/route and its
dataset, track and contrast state. Routing uses appRouter/appLinks, and what a
route means (registry checks, refusals, the default track, the page it opens) is
decided once in `src/routeLanding.ts` for boot and every later URL. The router
runs one navigation attempt at a time with its own history write policy, so a
new shell control that moves the explorer calls the router's `supersede()`
before `navigate`, and a value a view reports back starts an attempt only when
it actually changes; every explorer
move (track, Compare, tab, contrast, an open from another view) is a navigation
intent applied by src/explorer/explorerPosition.ts, which owns the tab rule and
the reset/load each move costs, so no caller sets that state directly. A view
that loads tracks outside the main explorer uses `src/data/trackColumns.ts`
(per-column loading, failed and Try again states); every download names itself and
writes its Metadata through `src/utils/exportProvenance.ts`; every CSV is written
by `src/utils/csv.ts` (escaping, formula guard, BOM/CRLF, per-row provenance for
long tables, and a metadata JSON split down its column under Excel's cell limit);
multi-file downloads are stored ZIPs from `src/utils/zip.ts`; every gene picker is
`GenePicker` over `src/explorer/geneVocabulary.ts`; a text field whose own
keydown handler acts on Enter, Escape or the arrows returns early on
`isImeComposing` (`src/utils/imeComposing.ts`) so an IME's confirming keys never
search half-typed text; a table that lists tracks by
significance reads each row's `tier` (set once by `geneRow` / `pathwayRow` from
`src/statistics/policy.ts`), takes what leads, the order and the counts from
`listCrossStudy` in `src/statistics/crossStudyListing.ts`, its mode words and nominal caveat from `src/statistics/listingWords.ts` and any direction-coloured text from `directionTextColor` in `src/statistics/direction.ts`, for the mode
`listingModeStore` holds (with its `ListingModeToggle`, whose `help` prop puts the view's own reading notes behind the same (?) instead of a paragraph), and decides only how
much to show and what starts folded; it labels rows with
`src/statistics/TierLabel.tsx`, explains q / FDR / padj columns with `QTerm`,
and keeps counts on the FDR call in both modes; sample
values and export labels use sampleValues; what a Compare column says about a
gene (unavailable, not detected or measured, with per-arm n / mean / SEM) comes
from `src/compare/compareCell.ts`, and which columns a Compare pathway matrix
holds (only those whose enrichment table was read; settled absences are named
beside it, columns still arriving are counted as a wait) from
`src/compare/comparePathways.ts`; bundle loading uses trackData.
Header identity uses BrandLink and the shared brand asset constants. For logo,
favicon or typography changes, read the [brand guide](../../brand/README.md);
check the app headers and prerendered public pages at desktop and mobile sizes.
Typography uses `public/fonts/typography.css` for Hanken Grotesk text and
headings (600), with Source Sans 3 as the fallback for Greek, Cyrillic and
missing symbols, and `--font-mono` (Geist Mono, then IBM Plex Mono) for figures;
inline styles use the constants in `src/styles/constants.ts`, where `FONT_MONO`
stays a literal list so exported SVG figures keep their font. Preserve explicit
monospace data labels.
App renders every view except the landing hub through `src/appViews.tsx`:
each page, explorer tab, the dataset info modal and the study-details
verification body is a `lazyView` (`src/common/lazyView.tsx`) in its own chunk,
with its own Suspense fallback. A new view joins that list rather than being
imported into App, or the hub's first paint pays for it again. App warms the
likely next chunk on idle (the results page from the hub, the reports from the
results page). A test that renders App awaits `preloadAppViews()` in a
`beforeAll`, so its synchronous queries still find the view. A module the hub
or the results page imports must not reach the evidence ledgers
(`internalQc.ts`, `authorValidation.ts`) statically; `csv.ts` takes its
provenance columns from `exportProvenanceFormat.ts` for that reason. Export
provenance reads the internal QC ledger through `exportEvidence()` in
`src/utils/lazyExport.ts`, which loads it on the first export and throws if it
is not loaded. Run every new export entry point inside `withExportEvidence()`
(it runs synchronously once the ledger is loaded), and load it with
`loadExportEvidence()` in a test that calls an export builder directly.
Expected outputs are the requested behavior and relevant regression coverage.
Run the app and script TypeScript checks documented in
[project guidance](../PROJECT_GUIDANCE.md) and focused Vitest tests. Use a browser
for navigation, loading, accessibility or layout changes. The built-site browser
smoke (`scripts/smoke/`, `pnpm run test:smoke`) opens every view and explorer tab on
a desktop and a phone and fails on page errors, failed requests or sideways
overflow. A new view or tab needs an entry in `scripts/smoke/viewLinks.ts` and a
ready check in `views.smoke.spec.ts`; `smokeViewLinks.test.ts` fails without the
link. Feature specs beside it walk one journey each: the pathway table, its
filters and a pathway's detail (`pathways`), Compare's pathway matrix and the
compare set built from the library (`compare`), the library's filters and study
record (`library`), a gene page's expression panel and the population catalog on
Methods (`expression`), the message and retry after a refused data file
(`recovery`), the tracker's filters and study record, the verification guide's
sections and study links and the nomenclature table's filters (`reference`), and
the Quality control tab's summaries, report and row selection (`qc`);
`exports.smoke.spec.ts` reads back the gene, pathway, Compare (workbooks, chart
image and chart ZIPs), survey and nomenclature files on the desktop only. These
run on Chromium; the `firefox` and `webkit` projects run only the view and
volcano specs, at desktop size. The studies and
populations they open are named in `viewLinks.ts`, which `smokeViewLinks.test.ts`
checks against the registry. A renamed label or heading those specs query is
changed there too.

Circadian changes also follow [the numerical validation runbook](../runbooks/CIRCADIAN_VALIDATION.md).
Keep effective JTK period families, unsupported-design reasons, missing-value
handling and within-gene versus gene-wise corrections explicit in the UI and
exports. A matched numerical reference does not establish biological calibration
or measured human usability. `CircadianTab.tsx` owns state, the per-arm scan
queue (`scan.ts`, every arm scanned, the selected arm first) and selection;
controls, notes, the results table and the per-arm statistics strip are their
own components. Any display, plot, sort or announcement of a peak time uses
`hasEstimablePeak` in `src/circadian/peak.ts`; p, q, period and amplitude keep
their own field rules. Statements about attainable p-values (the Lomb–Scargle
floor) appear only when `armLombScargleFloor` (`src/circadian/lombScargleFloor.ts`)
verifies them for every scored sampling pattern and every scored p; it leaves
`rhythmicity.ts` byte-stable. Whether a gene is rhythmic, and its per-arm verdict,
come from `src/circadian/rhythmCall.ts`. Raw-value exports cover every listed gene; the workbook is built and
serialised in `circadianWorkbook.worker.ts` (ES-module worker, `worker.format`
in vite.config.ts), with the same builder as an in-thread fallback.

The Circadian tab is under development and sits behind `VITE_CIRCADIAN_TAB`
(`circadianTabEnabled` in `src/explorer/explorerTabs.ts`): off in hosted builds,
so the tab is absent and a `/circadian` link degrades to the Gene Explorer; on in
`.env.development` and `.env.offline`. Its unit tests render the tab directly; the
browser smoke checks that a hosted build leaves it out.

Single-cell atlases lead "Where <gene> is expressed" as one tile per species:
`SpeciesRow` in `portalCards.tsx` sets a tile per enabled atlas from the registry
`src/search/singlecell/sources.ts` (Mouse HypoMap, Human HYPOMAP snRNA-seq, Macaque
nuclei). The tile and search result show the leading cell type and region with
their measured counts and rates. All groups with eligible observations enter the
ranking, and measured zeros, missing features and empty groups stay distinct
(`src/search/singlecell/where.ts`). Each tile lists up to three cell types
and opens the atlas's viewer. Values are never pooled or ranked across species. The
human region comes from HYPOMAP Visium; a build with an atlas but without the human one
keeps a Human tile of those regions alone. The search page's gene match shows the same
answers as one line per species (`GeneWhereLines` in `src/search/speciesWhere.tsx`), with
the sources under them and, where another name led to the gene, whose numbers they are
(`geneLinks` in `src/data/genePairs.ts` says which gene a symbol means in each species),
loaded from the gene page's chunk because a chunk of its own would pass the header-rule
cap ([delivery](delivery.md)); its "Open viewer" hands the species to the gene page in
memory (`singlecell/viewerRequest.ts`), so it is not part of the URL. A
descriptor (`src/search/<atlas>/source.tsx`) is an atlas's only integration point: it
is enabled only when its build flag (`VITE_HYPOMAP_EXPRESSION`,
`VITE_MACAQUE_ATLAS_EXPRESSION`, `VITE_HYPOMAP_HUMAN_EXPRESSION`) is `1` and its pin
(`hypomap-release.json`, `macaque-atlas-release.json`, `hypomap-human-release.json`)
carries a 64-hex `manifestSha256`. `.env.production` turns on the mouse and human
flags, so hosted builds draw those two tiles and request no `/macaque-atlas` files. The
browser smoke (`scripts/smoke/expression.smoke.spec.ts`) asserts exactly those two tiles,
each one's first cell type for POMC and both viewers, so the commit that flips another
flag also updates that assertion ([delivery](delivery.md#hypomap-atlas)). The shared modules in `src/search/singlecell/` hold the one metric contract
(detected = raw count ≥ 1; ln(1 + 10,000 × count / cell total); an absent feature is
null, never 0), the verified release reader, the schema-3 wire reader, the shared
table, dot matrix and CSV, and the panel frame; `scripts/hypomap/cell_atlas_wire.py`
in hypoexplorer-analysis writes schema-3 releases for the human and macaque builders. The
edge admits only the releases in `PUBLISHED_ATLAS_RELEASES`
(`src/data/dataOriginLayout.ts`, today the mouse and human ones). The human release goes
up only with `upload:bundles --hypomap-human-only`, never in a full upload, and the
macaque one only with `--macaque-atlas-only` after its go-live commit adds it there. HypoMap views in `src/search/hypomap/` sit behind two build flags:
`VITE_HYPOMAP_EXPRESSION`, on in hosted builds since 2026-12-12, adds the mouse tile, whose
panel is the atlas preview (By cell type, the default, then Spatial and By dataset;
`CellTypes.tsx` renders the shared `CellAtlasBody` over the C25 metrics of manifest
schema 2 that `atlas.ts` requires, each type with its C66 sub-lines from
`src/search/hypomap/c25Children.json`), and `VITE_HYPOMAP_COEXPRESSION`, still off in
hosted builds, replaces the co-expression placeholder. The preview reads the export pinned in
`hypomap-release.json` (installed by `pnpm run fetch:hypomap`). `build:hypomap` in
hypoexplorer-analysis rebuilds that release and the service's comparison index from the
pinned CELLxGENE atlas ([runbook](https://github.com/DrWenyuanHe/hypoexplorer/blob/631f6bfe262dc08f0a5fab3f4d282d21cbd6f4c1/data/hypomap/README.md)). Co-expression needs
the loopback service in `services/hypomap/`, reached only through the offline dev
server's proxy and only via the client `src/search/hypomap/codetection.ts`, which
fails closed when the service's export hash disagrees with the pin and keeps
unsupported datasets visible. The card's Region picker offers the export's named
regions and sends `region` only when it is not the whole hypothalamus; the client
requires the response to echo it, names measured datasets with no cells there and
reports `empty` when none has any. The top 5 ranking stays whole-hypothalamus.
`services/hypomap/codetection_wire.json` pins the
wire for both the Python and vitest tests. Hosted builds read the atlas from R2 under `/hypomap/<tag>/`.
`src/data/dataOriginLayout.ts` defines the atlas file shape for the data host's
path rule and the uploader; `scripts/lib/hypomapAtlas.mts` verifies an installed
release before `upload:bundles --hypomap-only` publishes it. The path rule names the
pinned tag, so a tag change regenerates the Cloudflare payloads. The manual rule,
CORS and upload steps are in [delivery](delivery.md#hypomap-atlas). A build with an
atlas's flag on is deployed only once that atlas's steps are done: the mouse one's since
2026-12-12, the human one's since [2027-01-01](delivery.md#human-hypomap-snrna-seq-atlas).

Interaction and motion follow DESIGN.md §6–7. A press always answers; a
one-click action that throws work away (Clear all, Clear filters, the compare
set's Clear) acts at once and offers `useUndo` (`src/common/UndoNotice.tsx`)
where the content was, never a confirm dialog; a failed load renders
`LoadFailed` (`src/common/LoadFailed.tsx`: "Could not load …" with a "Try
again" that really retries, offered only when a retry can help); files are
offered by `ExportButton` as "Download <format>" (`.btn` by default), which
reads "Preparing…" and then "✓ Downloaded" from `useExportAction`'s `busy`
and `done` without changing width; Share copies the link and says so on the
button, opening its dialog only when the clipboard refuses; a control that can
do nothing right now is hidden (a one-track study has no navigator) or
disabled with its reason in `title`. `btnStyle` is size only, so an element
that uses it carries `.btn` for its fill, hover, press and disabled looks. The
gene selection survives track switches and Compare (`RESET_MATRIX` in
`src/explorer/explorerSession.ts`); a new view opens at its top and Back, or Go back
from a refused link, restores its scroll (`src/common/viewScroll.ts`) and, on the gene, pathway and search pages, the
lists and folds the reader opened (`useEntryMemory` in `src/common/entryMemory.ts`,
keyed by page). A table that scrolls in its own frame, or a mark drawn as a
background color, needs a line in `src/styles/print.css` to reach paper whole: print
the view on A4 and Letter and count its rows. Motion uses only the tokens in `index.html` and the
primitives in `src/styles/motion.css`: popovers and menus render through
`usePresence` (`src/common/motion.ts`) with `.motion-pop` so they leave as well
as arrive, the shared `Modal` plays its own exit, carets are one `▾` with
`.motion-chevron`, swapped content uses `.motion-fade`, disclosures
`.motion-reveal`. A tab list or segmented control carries `.motion-indicator`
(`--fill` for a segmented thumb) with `useSelectionIndicator`
(`src/common/selectionIndicator.ts`), so one mark slides between its options;
option labels that turn bold sit in `.bold-stable`; a label that changes in
place stacks its alternatives in `.motion-swap`. A control inside a `Modal`
that closes it calls `useModalClose`, so the exit plays. Nothing animates
width, height or position, autocomplete lists, row hovers and plots do not
animate, and reduced motion turns travel into fades.

Nothing moves under the pointer, and the system keeps what the reader set.
Space that late content needs is held from the first frame (gene-page tiles,
search-row summaries, library counts, a compare-set row's status line, the
Visium dialog's status row); a control that changes a long list sits above
what it changes ("Show all measured tracks" is beside the listing toggle) or
keeps its place when pressed; an Undo offer or a notice has a fixed slot and
never a row of its own that collapses on a timer. A toggle's two labels use
`SwapLabel` (`src/common/SwapLabel.tsx`); every close, remove or clear × is
`.icon-x`; a sortable header is `SortableTh`, whose arrow slot is always
there; a quiet text button is `.text-action`; recomputing results stay on
screen under `.stale-dim`; a sideways scroller with a hidden scrollbar is
`.scroll-fade`; an in-page jump uses `scrollToSection`
(`src/common/scrollToSection.ts`); every `<details>` summary is
`.disclosure-summary` with the turning chevron. A confirmation ("✓ Downloaded",
"✓ Link copied", "✓ Added", "Saved") stays for `CONFIRM_DWELL_MS`
(`src/common/motion.ts`). A failed export says so beside its button
(`src/common/ExportFailure.tsx`), never in a browser alert. A view that scrolls
a pane of its own marks it `data-view-scroller`, so `viewScroll` restores it on
Back, with the page around it where a narrow window scrolls both (at 900px and
below the library and nomenclature tables are such panes, so their headers stay). A removed control hands keyboard focus to its neighbour, never to the
page; a region that takes that focus from script is `.focus-handoff`, whose
inset ring shows it to the keyboard. A button that may remove itself (Try again)
is a `HandoffButton` (`src/common/focusHandoff.tsx`), which hands its focus to the
nearest part of the page still standing. A `Modal` with `height="auto"` is the size of its content and anchored
toward the top, so growing content never re-centres it; pointer presses inside
a dialog are ignored until its entrance has played, and on a coarse pointer
(`prefersCoarsePointer()`) a dialog or menu does not focus a text field on
opening. Touch-target sizes apply under `(max-width: 600px), (pointer: coarse)`;
layout rules stay keyed to width. Heavy lists answer the control first: the
library and Compare's chart grid keep the input urgent and give the list a
deferred copy. Compare opened from the explorer with nothing held is
seeded with the population on screen and the selected genes
(`untouchedCompareLink` in `src/compare/compareView.ts`); a link that names
anything opens as written. The explorer starts on the study a link names
(`bootDataset` in `src/App.tsx` reads the landing once, synchronously), so the
first frame never shows the default atlas under another study's link, and
until a study's metadata loads `CellNavigator` holds the layout the registry
expects (`expectsSeveralTracks`: no rail for the one-track bulk shape). While a track
loads, the explorer keeps the previous track's body under the delayed veil; the track's
name, comparison, counts and the tab bar stay above it and usable, and Quality control,
which does not read the track file, gets no veil; the pathway search,
page size, each statistic's cutoff and the chart mode
(`src/common/chartModeStore.ts`) survive a track switch. The expression survey
keeps settled panels mounted while new sources load and gathers sources that
hold nothing for the gene into one list (`surveyCoverage`); the
nomenclature filters persist for the tab.
A full-page view's `lazyView` fallback is a `PageShell` with its breadcrumb, so
the chrome stays while a chunk loads, and likely next chunks are preloaded on
idle (`preloadWhenIdle`) or when the pointer or focus reaches a hub control
that leads to them (`HUB_INTENT` in `src/App.tsx`, matched by the control's
own words; a control that matches nothing loads on the press).

On-screen vocabulary is fixed (export column names are not affected): "study"
for the unit a reader selects or counts, "comparison" for a contrast, `p` /
"p-value", "FDR" (never q or padj outside the Circadian tab), "log₂FC", an en
dash for a missing value, "Could not load …" for a failure, "Cleared filters"
for that notice, sentence case for names ("Quality control"). The low-power
sentence is `LOW_POWER_EXPLANATION` in `src/utils/qcFlags.ts`. Text drawn into
a chart that can be downloaded as an image keeps its wording.

Responsive layouts share the 900px breakpoint in `useCompactLayout` and
`src/styles/responsive.css`. `ResponsiveSidebar` keeps cell navigation and
compare-set studies in a desktop rail or a mobile dialog, using the shared Modal,
a native `<dialog>` opened with `showModal()` whose browser behaviour supplies the
focus trap, inert page, Escape and focus restoration. A popup that portals
(`HelpTip`, `QualityBadge`, `ResultBars`, `EffectPreview`) mounts into
`portalHost(anchor)` so it stays above and live inside an open dialog, and one
that handles Escape itself calls `preventDefault()` so the dialog stays open.
Those popups and `LibraryPopover` open through `useAnchoredPopover`
(`src/common/anchoredPopover.ts`): `popover="manual"` in the top layer, placed by
CSS anchor positioning where supported, with a JavaScript placement for browsers
without it (`placeAnchored`, shared by `HelpTip` and `EffectPreview`, which also
share `useAnchoredDismiss`: a small scroll keeps the popup, losing its trigger
from the screen closes it). Toolbar menus (`ToolbarPopover`, `DownloadMenu`,
`SaveGeneListMenu`) close through `useMenuPopover` instead: `popover="auto"`
where both APIs exist, so the browser light-dismisses them, and an in-place
dropdown with its own outside-press listener otherwise. Escape stays the hook's
in both, cancelled so it reaches neither a dialog nor a page-level handler. The
menu's `usePresence` `mounted` is passed as the hook's `shown`, so the popover
stays in the top layer while its exit plays. The dataset library has no
rail: `LibraryToolbar` puts a view menu, sort, active-filter chips and an
add-filter menu (with the same disjunctive facet counts) above a table-first
record grid, and its chips scroll sideways on phones, where (600px and under)
the library starts on cards instead. A study opens as a record
page (`StudyRecord`, `#/library/<id>`) in place of the hidden list: header
actions, a fact strip, Overview/Verification tabs and a details panel that
stacks below them under 900px; Escape and the breadcrumb return to the list. Selection and filters
remain owned by their existing views. The explorer shows the study as one
compact line (name, organism, modality, arm pills and any exploratory-contrast
warning) at every width; with more than one dataset registered the name is the
button that opens the library at that study. Region, preparation and the dataset
verification record sit behind its "Study details & verification" toggle. The
volcano toolbar is one row at rest (search and Gene list ▾, view, statistic,
a thresholds summary that opens the cutoff inputs ("Thresholds" alone on phones, where
the plot's dashed lines show the cutoffs and a line above the table states them), and an
"N pass ▾" menu; `src/common/ToolbarPopover.tsx`); its counts and key are the plot's top
line, and the view buttons appear beside the selection count. Nothing is folded on
phones: the row wraps to two lines. Compare's link carries its view
(`/compare[/pathways]?pops=…&genes=…`, parsed in `src/utils/appLinks.ts`), so a
refresh, Back or a copied link reopens the same comparison; the compare set's link
carries its genes the same way (`/compare-set/<studies>?genes=…`); its summary table
reads down, one row per gene × population. Compare keeps its population chips to one line
("+N more" expands them), scrolls as one column under 900px or 700px tall, and
offers long-format data (Excel with Compare, Values and Metadata sheets: one row
per gene × population and one per animal; matching CSVs) and charts (one stitched
PNG, or a ZIP of per-chart PNG or SVG drawn from each chart's own SVG through
`src/compare/compareFigureExport.ts`) from one Download menu. The selected population, comparison
and Plot/Table switch remain visible. Mobile pages use document scrolling and a
minimum chart height; wide result tables scroll within their own containers,
except the cross-study table the gene and pathway pages share, which restacks
each track under 640px so the change, q/FDR and actions stay on screen. On phones the hub nav stays one line that scrolls
sideways beside the compare pill, and the explorer's header controls form an
even 3 × 2 grid. The explorer header has no breadcrumb: the logo and the
header utilities (`src/common/headerControl.css`, 28px on desktop) share one
row at desktop widths. A scroller that holds absolutely positioned screen-reader
labels (`.portal-table-wrap`) is itself positioned, or the labels escape it and
widen the page. When changing these layouts, check 320px and 390px phones,
768px tablets and a 1024px laptop, including a short landscape viewport, dialog
dismissal, filtering, cell selection and rotation across the breakpoint. On a
phone, also confirm `window.innerWidth` equals the device width after load: a
mobile browser widens the layout viewport (zooming the page out) to fit any
overflow, even with `overflow-x: hidden` on the body. Volcano taps hit-test the
tap coordinates directly, without requiring a previous hover.

The compare-set view uses a left sidebar to select studies, with no study cards above the results.
Selecting a study changes the volcano; every study remains in the comparison.
Contrast labels stay visible, while each study's Details disclosure contains
sample counts, verification evidence and its explorer link.

The hub is search-first: the logo, `HubSearch` and one list of entry rows
(library, expression survey and, when the atlas study is registered, the macaque
atlas with its own Compare button); a top nav and the footer route to every
other tool. Search
is unified: `HubSearch`, the results page and both reports' headers (variant
`report`) share `UnifiedSearchBox`, one combobox whose suggestions list genes
and pathways in two groups, and one rule holds wherever it is mounted: Enter on
typed text opens `SearchPage` at `#/search/<query>` (`/genes` or `/pathways`
appended for a breakdown other than the default All), a picked gene suggestion
opens that gene's page (`onPickGene`; from a gene page the study-category scope
is carried) and a picked pathway suggestion opens that pathway's report
(`onPickPathway`). A box mounted without a pick handler falls back to
`onSearch`. An empty results page offers the nearest symbols ("Did you mean"),
a registered study when the query is its accession or name, and the dataset
library; a suggestion never redirects by itself. Matching lives
in `src/search/searchVocabulary.ts`: symbols, authority gene names and selected
aliases from the generated `public/nomenclature/names.js`
(`build:search-names` in hypoexplorer-analysis, from `data/nomenclature/nomenclature.tsv`),
plus the curated common names in `searchSynonyms.ts`, so "oxytocin" resolves to
OXT; pathway ids are matched word by word against readable titles. The
names builder excludes unresolved `ambiguous` authority rows before grouping:
candidate diagnostics, aliases and dataset reach from those rows are not search
names. Valid records from other authorities can still supply names for the same
uppercase symbol; gene-index symbol search remains available. The same builder
writes `public/nomenclature/renames.js`, the rename groups (`src/data/symbolRenames.ts`,
CONTEXT.md): members of a group are always each other's search aliases, a
retired placeholder member gets its own row, and an alias its own authority
uses as another stored gene's current symbol is dropped. The gene report and
search summaries read a study under another member of the queried symbol's
group in that study's authority (`queryGeneViaIndex` and the full-download
path in `src/data/crossDataset.ts`, one row per track by `readStored`, the
rule `resolveGeneCI` also uses),
mark such rows `storedAs`, and the gene page names those studies above the
table and tags each row; the expression preview looks the row up under its
stored symbol (`resolveReportedGene`: the first row by case, the one the
report listed). Compare and the compare set pass the table to `compareCell`.
vocabulary loads when a pointer first reaches the box or it is first focused, so
the hub fetches no query data until a visitor reaches for the search. The box's
suggestions follow `subscribeSearchVocabulary`: named genes show as soon as the
same-origin `names.js` lands, and the data origin's symbol and pathway indexes
fold in when they arrive. The results page waits for the full vocabulary
(`loadSearchVocabulary`), so its counts never shift under the reader. A name list
that failed is named in the vocabulary's `missing`, so search says it could not
load instead of that nothing matches, and Try again or the `online` event fetches
it again. A symbol absent from `names.js` has an unknown study count (`null`), not zero.
The same builder
writes `public/nomenclature/renames.js`, the rename groups (`src/data/symbolRenames.ts`,
CONTEXT.md): members of a group are always each other's search aliases, a
retired placeholder member gets its own row, and an alias its own authority
uses as another stored gene's current symbol is dropped. The gene report and
search summaries read a study under another member of the queried symbol's
group in that study's authority (`queryGeneViaIndex` and the full-download
path in `src/data/crossDataset.ts`, one row per track by `readStored`, the
rule `resolveGeneCI` also uses),
mark such rows `storedAs`, and the gene page names those studies above the
table and tags each row; the expression preview looks the row up under its
stored symbol (`resolveReportedGene`: the first row by case, the one the
report listed). Compare and the compare set pass the table to `compareCell`.
Genes and pathways read the same way. A direct gene or pathway match leads the
page as one featured row, followed by "Also matching": the others of its kind
the query matched (POMCA and POMCB for POMC), eight under All and every one on
its breakdown; the other kind's list follows. Every gene and pathway row reads
an index-only summary (`loadGeneSummary` / `loadPathwaySummary`: significant or
enriched studies, tracks up and down, the strongest change with its comparison; never
the per-track bundle fallback) and opens the gene or pathway page; rows do not explain
why they matched. The first eight rows load at once; later rows of a long list load
when scrolled near.

The gene page (`GeneReport`) holds the gene's detail; it no longer draws a
forest plot. Its cross-study table is `src/crossdataset/StudyAreaTable.tsx`,
which the pathway page (`PathwayReport`) shares: the same card, header line,
research-area folds, row cells and actions, with the effect (log2FC or NES), its
words ("4.1× lower in Stat3 KO", "Up in Stat3 KO"), the preview and the Open
tab passed in. First, where the gene is expressed (`src/search/portalCards.tsx`): a
species row (one single-cell tile per species), an animal row (NeuroSeq, the study library,
tissue & bulk) and a
human row (the HYPOMAP Visium sections and region values across it, then GTEx, per-probe
Allen and the HPA subregions and snRNA clusters). The human tiles read the reference-atlas
products through `loadReferenceAtlases`, each atlas in its own unit. Most tiles print their
unit at the top right and keep their reading notes behind a (?) beside the heading (`SourceTitle`),
outside the h4 so the tile's section keeps the source's name; the Visium tile, with two units,
labels each where it is drawn, and the section's (?) sits beside its h2. The credit and licence of
the single-cell atlases and HYPOMAP Visium are in their (?) too; status (an unread
source, a stored-as symbol) stays visible on the tile. The table's axis note is behind its "About this table" (?) with the rest of the help. Then "Differential expression across studies":
the tracks of the selected studies and visible categories, grouped by research
area (most significant tracks first, each area with its tally; measured areas
with none are named in one line), significant tracks only until the toggle adds
every measured one. Each area's header folds it: areas with a significant track
start open, those "Show all" adds start folded (all open when nothing is
significant), and a folded header still shows its tally and leading change. Direction is stated, never inferred: a legend says each
change is the gene in the comparison's first group relative to the second, the
first group is bold, and the change reads as a fold, "4.1× lower in Stat3 KO",
built from the contrast's `caseGroup` label (log2FC is case against baseline),
never by splitting the display label. The study cell names the population,
then the species, preparation and GEO accession from the registry; the study's
full name, which mostly restates the comparison, is its title and the Info
link's label. A bar on one shared axis shows size and sign. The change cell opens the track's expression preview, and each row
carries Info (library record), Open (explorer at that track) and the
compare-set toggle for that track. Last, the pathways enriched in the tracks where the gene is significant,
under the same scope, and a reserved co-expression slot. The study filters sit
inside the differential-expression card, above the table they narrow, and stay
there while it loads or when the selection is empty. The header keeps Share
analysis and the compare-set button. The condition-pathways card (`loadConditionPathways` in
`src/search/searchSummaries.ts`) follows at most 12 significant tracks and reads
one `trackpaths/t<NNN>.js` file per track from the query index's track-pathways
family (rows copied from the pathway shards at padj < 0.05, checked by
`build_query_index.mts --check`); a manifest without that family, or one that
fails the freshness check for those studies, keeps the reserved slot. The card
draws a matrix: one column per followed condition, grouped by the gene's
direction there and headed by the comparison's first group and the gene's
log2FC; one row per pathway; a cell filled with its NES (red above 0, blue
below) where it is enriched, and conditions without a pathway analysis kept as
marked columns. The ranking explanation sits behind "How is this ranked?". Each row
also carries the pathway's corpus base rate (tracks significant, tracks tested),
and `src/search/pathwaySpecificity.ts` ranks pathways by the hypergeometric tail
of their recurrence among the followed tracks given that rate, so ubiquitous
sets such as ribosome do not lead; raw recurrence is the tie-break and stays in
the table. This tail is a display ranking aid, not a calibrated biological
significance test across independent samples. The base rate is on the rows,
not in `tracks.js`, to keep the
manifest small; `--check` compares the rows, counts included, exactly. Full
reports stay one click away: a pathway's name and its Open report link both
open the pathway page (`onOpenPathway`), the card's only pathway handler. The hub's search box is its only gene and pathway
search; the hub nav has no separate Genes or Pathways entrance, and a report's
header carries the same box rather than a search of its own. A report always
names its term (`#/gene/<symbol>`, `#/pathway/<id>`) and carries its study
filters in a collapsed Study filters section. The term-less `#/gene`,
`#/gene/in/<cats>` and `#/pathway` landings are retired:
`isRetiredSearchLanding` in `src/utils/appLinks.ts` sends them, with or without
a saved `?analysis=`, to the empty results page (`#/search`), and the router
replaces such a history entry rather than stacking it.

Study selection is one module, `src/crossdataset/studySelection.ts`,
parameterized by report kind. Its value (`{ categories, datasetIds, filters }`)
is stored by the router, one per report kind, and App passes it with the
router's setter straight to GeneReport or PathwayReport. `useStudySelection`
derives catalog readiness, eligibility, the selected studies, the typed query
(`{ term, datasets }`), the visible result groups and the reset;
`useReportQuery` keeps request loading and cancellation. Both reports render
`StudySelectionPanel` and key their error boundary on the term alone.
`selectionFromLink` / `selectionLink` are the selection's URL form, used by
boot, Back/Forward and the URL writer alike. The value and its URL form live in
`src/crossdataset/studySelectionLink.ts` because the router is in the entry
bundle: it must not import `studySelection.ts`, whose catalog and quality
imports pull in both evidence ledgers. `src/__tests__/lazyChunkBoundaries.test.ts`
fails if the entry graph reaches either ledger.

A sample-count filter waits for the catalog request to settle, including
registry-only fallback, then excludes unknown counts. Without that filter,
queries may start from registry cards. Gene/pathway categories narrow the
requested studies. Pathway selection always excludes studies
without pathway support. The gene page is about the stored symbol: it
upper-cases the term from the address for its title and its query, which
matches symbols without regard to case, so `#/gene/pomc` is the POMC page.
The expression survey a gene-page tile opens keeps the address's own spelling
(`surveySymbol` on `GeneExpressionCards`), because the survey writes its query
into the names and cells of its downloads. Pathway queries keep the incoming
spelling. Selection rules, parameterized by report
kind, and the link form are tested at the module's interface in
`src/__tests__/studySelection.test.tsx`; the App scope tests keep one copied-link
smoke per report and the check that a category toggle does not remount a report.

Gene and Pathway Explorer's suggested-search cards select study categories without
supplying or submitting a search term. Categories combine as a union; sample-size and quality
filters narrow that union, followed by the expandable individual-study selection.
No filters means all applicable datasets; Pathway Explorer includes only studies
with pathway results. All datasets resets every filter, while an explicit
empty individual selection remains empty. The router retains each report's whole
selection independently through report remounts. Gene categories are also the
gene route's path scope; pathway categories travel in the analysis snapshot.
Query identity includes the selected dataset IDs so the loader requests the
selected corpus.

Larger groups requires at least five measured samples in each arm of the default
population and comparison, using the same catalog as the dataset library. Unknown
counts are excluded; counts may differ in other populations, and sample size is
not a statistical-power assessment. Pipeline QC, Experimental design and Author
concordance are independent optional filters. Each selected filter requires an
explicit pass in that domain; an unselected domain does not restrict the search.
A missing, not-assessed or not-applicable status does not qualify as a pass.

Gene and pathway pages keep the shared header and compare-set cart above an independently
scrolling results pane. Study filters collapse after search. Result rows show the
comparison, population and statistics; Info opens the existing library
record for sources and verification, Open enters the dataset explorer at the
row's population, and Compare toggles the row's own population in the shared
set. Pathway Open links select the dataset's Pathway tab.
Both pages share StudyAreaTable, forestReport.css and the EffectPreview interaction
shell. A bar past the shared axis ends in an arrow (`data-cut`), and the note under the
table explains it only when one is listed. StudyAreaTable names what the query could not
read above the table: failed studies (`error`) and partial ones (`failedTracks`, rows
kept), with Try again only where `retryable` is not false. "The rows below" is said only
when there are rows; with none, each page's `missingIn` limits the miss to "the tracks
that loaded" or "any selected study that loaded".
For gene results, hover, keyboard focus or tap on a row's change opens the
existing expression bar chart for that exact
population and contrast; for pathway results it opens the running enrichment
score. Previews load on demand through the track-column module
(`useTrackColumn` in `src/data/trackColumns.ts`) with pathways omitted and the
report's own track id trusted, so neither meta.js nor QC is requested; unavailable
sample values are reported without drawing zero bars.

Pathway score previews use the existing RunningScorePlot and retain its leading-edge
approximation label. They load through `useTrackColumn` with pathways included,
wait for the pathway sibling to settle, then read popData at the report's exact
contrast and match the pathway database and name. Missing pathway data or usable ranks remain
unavailable, with a retry action; no QC bundle is requested. Large studies initially
show significant populations, with the full list available on request. About enrichment
scores keeps the ranking explanation in a disclosure beneath the results.

## delivery

Read the [delivery runbook](delivery.md). Inputs are the intended source revision,
build configuration, matching scientific bundles and deployment authorization.
Inspect package scripts, Vite configuration, worker configuration, the deploy
preparation and verify scripts. The gitignored deploy inputs (query catalog,
tracker catalog, reference atlases) come from `pnpm run prepare:deploy`, and
`upload:bundles` refuses bundles restored from the public data release.
Expected outputs are a validated build and, when explicitly requested,
a verified deployment. Retrieve current deployment and edge rule state during the
task; generated context contains no live operational state.
