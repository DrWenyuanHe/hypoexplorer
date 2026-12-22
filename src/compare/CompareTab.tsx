import { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react';
import type { CSSProperties } from 'react';
import { writeWorkbook } from '../utils/workbook';
import { writeCsv } from '../utils/csv';
import { useExportAction } from '../utils/exportAction';
import { withExportEvidence } from '../utils/lazyExport';
import { columnsSubject, exportName, exportProvenance } from '../utils/exportProvenance';
import { useChartScale } from '../common/chartScaleStore';
import { scaleNamePart } from '../utils/chartScale';
import { useTrackColumns, type TrackColumnPolicy } from '../data/trackColumns';
import { trackLabel } from '../data/datasetMeta';
import { nomenclatureAuthorityForStoredDatasetSymbols } from '../data/nomenclature';
import { GenePicker } from '../common/GenePicker';
import { CellSelectorPopup } from '../common/CellSelectorPopup';
import { Spinner } from '../common/Spinner';
import { HandoffButton } from '../common/focusHandoff';
import { useCompactLayout } from '../common/useCompactLayout';
import { usePresence } from '../common/motion';
import { FONT_SANS } from '../styles/constants';
import { ComparePathwayView, useComparePathwayView } from './ComparePathwayView';
import { CompareGenesView, GENE_BLOCK_ATTR, TILE_ATTR } from './CompareGenesView';
import { POPULATION_NOUN, columnsForPops } from './compareColumns';
import { pathwayPending, type PathwayColumnInput } from './comparePathways';
import { compareGenesCsv, compareGenesWorkbook, compareValuesCsv } from './compareSummary';
import { chartTileExport, saveChartBlocksPng, saveChartTilesZip, saveElementPng, type ChartTileFile } from './compareFigureExport';
import { compareCell } from './compareCell';
import { useSymbolRenames } from '../data/useSymbolRenames';
import { DownloadIcon, DownloadMenu, type DownloadMenuItem } from './DownloadMenu';
import type { Dataset, DatasetMeta, PopData, ResolvedContrast } from '../types';
import type { CompareViewState } from '../utils/analysisState';
import { compareLink, openCompareView, sameCompareLink, type CompareMode, type CompareSeed } from './compareView';
import { useGeneSelection } from '../explorer/explorerSession';
import { geneVocabulary, useBoundGeneSelection } from '../explorer/geneVocabulary';
import { trackNouns } from '../explorer/CellNavigator';
import { useTabList } from '../common/tabList';
import { useSelectionIndicator } from '../common/selectionIndicator';

const COMPARE_MODES = ['genes', 'pathways'] as const satisfies readonly CompareMode[];
const COMPARE_MODE_LABELS: Record<CompareMode, string> = { genes: 'Genes', pathways: 'Pathways' };

interface CompareTabProps {
  /** The active dataset's metadata (labels, colors) — a value from App's state,
   *  not an ambient global. Null mid dataset-switch; ids degrade to themselves. */
  meta: DatasetMeta | null;
  /** The dataset these tracks belong to. Required: it decides the expression
   *  unit and whether pathways are flattened. */
  dataset: Dataset;
  /** The contrast the shell has selected. Required: this view used to build
   *  popData with neither, so it rendered the dataset's DEFAULT contrast while
   *  the shell showed another one. */
  contrast: ResolvedContrast | null;
  /** The pair Compare opens on (comparePair), from this dataset's own
   *  populations. Required: a missing pair once fell back to the macaque
   *  atlas's e9 / i23 for any dataset. */
  defaultPops: string[];
  /** Where to start: a Compare link's view, or the one last left. Read once,
   *  on mount — the shell remounts this view to land somewhere else. */
  initialView?: CompareViewState;
  /**
   * What the explorer was showing when Compare was entered: the population on
   * screen and the genes selected there. A Compare with no `initialView` (not
   * opened on this dataset before) opens on them (compareView.ts); a held
   * view is opened as written, even an empty one. Read once, on mount, and
   * left out for a link that has just landed from a URL.
   */
  seed?: CompareSeed;
  /** Told what Compare shows after every change, defaults left out, so the
   *  shell can keep it in the URL and resume it. */
  onViewChange?: (view: CompareViewState) => void;
}

// Each selected population is a track column. Pathways included (the Pathways
// sub-tab); the track list trusted, because every id here came from this
// dataset's own track list (the cell selector, or the shell's default pair).
const COMPARE_POLICY: TrackColumnPolicy = { pathways: 'include', trackList: 'trust' };

// More failed populations than this fold into one alert with "Retry all": a
// dropped connection fails every bundle at once, and sixty alert rows were a
// wall of red between the toolbar and the charts.
const MAX_FAILED_ROWS = 3;

// Per-gene chart downloads listed in the Download menu itself; past this the
// menu would outgrow the screen, and each gene's row keeps its own button.
const MAX_GENE_MENU_ITEMS = 6;

// Room for the longest "Loading 60 of 60 populations…" line, kept beside the
// Download button whether or not the line is showing.
const LOADING_SLOT_WIDTH = 196;

const COMPARE_FILENAME_PARTS = ['hypoexplorer_compare'];

// The same short-window threshold responsive.css uses for the explorer frame.
const SHORT_VIEWPORT_QUERY = '(max-height: 700px)';

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

const downloadTrigger: CSSProperties = {
  gap: 6, fontSize: 12, fontWeight: 600, padding: '5px 12px', fontFamily: FONT_SANS, borderRadius: 6,
};

/**
 * `next` under the reference last returned, for as long as `same` holds. A
 * list rebuilt with the same members is then the same list to every memo
 * below it, so a population that starts loading redraws no chart.
 */
function useKept<T>(next: T, same: (a: T, b: T) => boolean): T {
  const kept = useRef(next);
  if (kept.current !== next && !same(kept.current, next)) kept.current = next;
  return kept.current;
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

function sameEntries<T>(a: Record<string, T>, b: Record<string, T>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && a[key] === b[key]);
}

/** The same columns in the same load states, over the same data: nothing in the matrix to redraw. */
function samePathwayInputs(a: readonly PathwayColumnInput[], b: readonly PathwayColumnInput[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i];
    return x.column.key === y.column.key && x.column.label === y.column.label && x.column.color === y.column.color
      && x.column.chartLabel === y.column.chartLabel && x.column.qc === y.column.qc
      && x.source.status === y.source.status && x.source.pathwaysSettled === y.source.pathwaysSettled
      && x.source.pathwaysUnreadable === y.source.pathwaysUnreadable
      && x.source.pathwaysRetryable === y.source.pathwaysRetryable
      && x.source.popData === y.source.popData && x.source.dataset === y.source.dataset;
  });
}

export function CompareTab({ meta, dataset, contrast, defaultPops, initialView, seed, onViewChange }: CompareTabProps) {
  const tabIndicator = useSelectionIndicator<HTMLDivElement>();
  // Where to start, read once: the link's view with its left-out defaults
  // filled back in, or, for a Compare with no view held, what the explorer
  // was showing (compareView.ts).
  const [opened] = useState(() => openCompareView(initialView, defaultPops, seed, meta?.populations ?? []));
  const [selectedPops, setSelectedPops] = useState(opened.pops);
  // The picker's tick and chip answer the press at once; the columns that
  // follow from it (and every chart they redraw) are rendered behind it, in
  // work the next press can interrupt.
  const shownPops = useDeferredValue(selectedPops);
  // What this dataset calls its tracks: "population" on the atlas, "track" elsewhere.
  const nouns = trackNouns(dataset);
  // The Compare tab's gene selection is its OWN — independent of the Gene
  // Explorer's. Two instances of the same concept is what makes useGeneSelection
  // a seam rather than a hoist.
  const geneSelection = useGeneSelection(opened.genes);
  const { busy: exporting, done: exported, run: runExport } = useExportAction();
  const chartScale = useChartScale();
  const [chosenMode, setCompareMode] = useState<CompareMode>(opened.mode);
  // A dataset without enrichment results has no Pathways sub-tab, so a link
  // that names it lands on Genes.
  const pathwaysSupported = dataset.supportsPathways;
  const compareMode: CompareMode = pathwaysSupported ? chosenMode : 'genes';
  const modeTabs = useTabList(COMPARE_MODES, compareMode);
  // The pathways view's search, filters and open pathway live here, above the
  // sub-tab switch, so Genes and back finds them as they were left.
  const pathwayView = useComparePathwayView();
  // Report every change to the shell, which writes it into the URL: a refresh,
  // Back or a copied link then reopens exactly this comparison. Compared by
  // value, so a render that changes nothing reports nothing.
  const link = compareLink({ pops: selectedPops, genes: geneSelection.genes, mode: compareMode }, defaultPops);
  const reported = useRef<CompareViewState | null>(null);
  useEffect(() => {
    if (reported.current && sameCompareLink(reported.current, link)) return;
    reported.current = link;
    onViewChange?.(link);
  });
  const rootRef = useRef<HTMLDivElement>(null);

  // On a phone, or a laptop window under 700px tall, the fixed rows (cells,
  // gene search, toolbar, status) plus a fixed table footer left the charts a
  // strip a few pixels high. There the whole panel scrolls as one column
  // instead, and every part keeps its natural height.
  const compact = useCompactLayout();
  const shortViewport = useMediaQuery(SHORT_VIEWPORT_QUERY);
  const stacked = compact || shortViewport;

  // Only the pops the user actually wants to compare are fetched, each through
  // the track-column module — NOT the explorer store's quiet path, whose catch
  // swallowed a failed bundle and left this tab showing "Loading X…" forever.
  // A column knows loading from failed, and a failed one offers Retry below.
  // Columns read popData at the CURRENT contrast, so a contrast switch reloads
  // nothing; a hydrating pathway sibling re-reads on its own.
  const trackRequests = useMemo(
    () => shownPops.map((trackId) => ({ dataset, trackId, contrast })),
    [shownPops, dataset, contrast],
  );
  const trackColumns = useTrackColumns(trackRequests, COMPARE_POLICY);
  const loadingPops = trackColumns.filter((c) => c.status === 'loading');
  const failedPops = trackColumns.filter((c) => c.status === 'failed' || c.status === 'unknown-track');

  // The loaded populations and their data, each under one reference for as
  // long as its members are the same. A population that starts loading, or
  // fails, changes the track columns but not these, so nothing drawn from
  // them is drawn again.
  const activePops = useKept(
    useMemo(() => trackColumns.filter((c) => c.status === 'ready').map((c) => c.trackId), [trackColumns]),
    sameIds,
  );
  const popDataMap = useKept(useMemo(() => {
    const map: Record<string, PopData | null> = {};
    for (const c of trackColumns) if (c.status === 'ready') map[c.trackId] = c.popData;
    return map;
  }, [trackColumns]), sameEntries);

  // The loaded populations as COLUMNS — the shape the genes and pathways views
  // draw from, shared with the compare-set view where a column is a study.
  const columns = useMemo(() => columnsForPops(meta, activePops, popDataMap), [meta, activePops, popDataMap]);
  // What the charts and tables below draw from. A population that has just
  // loaded joins them in deferred work, so the charts it adds never hold up
  // a press; every download, the views' own included, waits for it (`drawn`).
  const grid = useDeferredValue(useMemo(() => ({ columns, popDataMap }), [columns, popDataMap]));
  const drawn = grid.columns === columns && shownPops === selectedPops;
  // The pathway matrix gets EVERY selected population with its load state and
  // decides for itself which can be in it (comparePathways.ts): a population
  // whose bundle is ready but whose pathway sibling is still in flight has an
  // empty pathway list, which would read "not detected" down the whole matrix.
  // One list for as long as nothing in it changed, deferred like the grid.
  const pathwayInputs = useKept(useMemo(() => {
    const all = columnsForPops(meta, trackColumns.map((c) => c.trackId), popDataMap);
    return trackColumns.map((source, i) => ({ column: all[i], source }));
  }, [meta, trackColumns, popDataMap]), samePathwayInputs);
  const shownPathwayInputs = useDeferredValue(pathwayInputs);
  // Populations in, enrichment tables still arriving: what only Pathways shows.
  const pathwaysLoading = trackColumns.filter((c) => c.status === 'ready' && pathwayPending(c)).length;

  // The selection is bound to the UNION of the loaded populations' genes,
  // each under the dataset's authority — one species, so a gene keeps its
  // stored spelling and its chip can say "now X". A gene one population lacks
  // still gets its "No detected expression" panel below.
  const vocabulary = useMemo(() => {
    const authority = nomenclatureAuthorityForStoredDatasetSymbols(dataset);
    return geneVocabulary(Object.values(popDataMap)
      .filter((pd): pd is PopData => pd !== null)
      .map((pd) => ({ geneNames: pd.geneNames, authority })));
  }, [popDataMap, dataset]);
  const selection = useBoundGeneSelection(geneSelection, vocabulary);
  const { genes: selectedGenes, remove: removeGene } = selection;
  // The table CompareGenesView reads renamed genes with: downloads use it too, so they match the tiles.
  const renames = useSymbolRenames();

  // ── Downloads ─────────────────────────────────────────────────────────────
  // Block every download until every selected pop has loaded: exporting while
  // one is loading, or after one failed, would silently drop its columns.
  // `drawn` too: for the moment a tick or a fresh load is still on its way to
  // the grid, the charts on screen are not yet the selection.
  const allLoaded = drawn && selectedPops.length === activePops.length;
  const hasGenes = selectedGenes.length > 0;
  // Counted among what is selected now, so a population just unticked is not
  // counted as loaded while the grid catches up.
  const nLoaded = selectedPops.filter((id) => activePops.includes(id)).length;
  // Once nothing is still loading, the wait is over: what blocks is a failure,
  // and the way on is its Try again, not more waiting.
  const blockedReason = !allLoaded
    ? (loadingPops.length === 0 && failedPops.length > 0
      ? `Downloads are available once every selected ${nouns.singular} has loaded. Could not load ${failedPops.length} of them; use Try again above (${nLoaded} of ${selectedPops.length} loaded).`
      : `Downloads are available once every selected ${nouns.singular} has loaded (${nLoaded} of ${selectedPops.length} loaded).`)
    : !hasGenes ? 'Add a gene above to download its data and charts.' : undefined;
  // The downloads inside the views below (a gene's row of charts, one chart
  // tile, the pathway tables) write what the grid shows, and the grid is a
  // deferred copy: for a moment after a population is unticked it still shows
  // that population. They wait on the same readiness as the menu. No counts in
  // these words, so they are one string for the whole of a load and the
  // memoised views are not redrawn for each population that arrives.
  const inlineBlockedReason = allLoaded ? undefined
    : (loadingPops.length === 0 && failedPops.length > 0
      ? `Downloads are available once every selected ${nouns.singular} has loaded. Use Try again above for the ones that could not load.`
      : `Downloads are available once every selected ${nouns.singular} has loaded.`);
  // Only true when some did load: "the others are shown" with none on screen is false.
  const othersShown = activePops.length > 0 ? ` The other ${nouns.plural} are shown.` : '';

  // Data and chart exports record the QC ledger in their provenance; it loads
  // on the first export (withExportEvidence).
  const exportExcel = () => runExport(() => withExportEvidence(() => {
    const { filename, sheets } = compareGenesWorkbook(columns, popDataMap, selectedGenes, renames);
    return writeWorkbook(filename, sheets);
  }));
  const exportCsv = () => runExport(() => withExportEvidence(() => {
    const csv = compareGenesCsv(columns, popDataMap, selectedGenes, renames);
    writeCsv(csv.filename, csv.columns, csv.rows, { provenance: csv.provenance, rowProvenance: csv.rowProvenance });
  }));
  const exportValuesCsv = () => runExport(() => withExportEvidence(() => {
    const csv = compareValuesCsv(columns, popDataMap, selectedGenes, renames);
    writeCsv(csv.filename, csv.columns, csv.rows, { provenance: csv.provenance, rowProvenance: csv.rowProvenance });
  }));
  // Every drawn chart tile as its own file, a folder per gene. A tile is only
  // drawn for a population that detected the gene, so the archive holds
  // exactly the charts on screen.
  // Set when the charts had still not drawn after the export's wait; said in
  // place beside the menu, and withdrawn after a few seconds.
  const [chartsNotDrawn, setChartsNotDrawn] = useState(false);
  useEffect(() => {
    if (!chartsNotDrawn) return;
    const id = setTimeout(() => setChartsNotDrawn(false), 4000);
    return () => clearTimeout(id);
  }, [chartsNotDrawn]);
  // The note leaves as it came (motion-notice), like the one on a chart tile.
  const notDrawnNote = usePresence(chartsNotDrawn);
  const exportChartsZip = (format: 'png' | 'svg') => {
    setChartsNotDrawn(false);
    const tiles: ChartTileFile[] = [];
    for (const block of geneBlocks()) {
      const gene = block.getAttribute(GENE_BLOCK_ATTR);
      if (!gene) continue;
      for (const el of block.querySelectorAll<HTMLElement>(`[${TILE_ATTR}]`)) {
        const col = columns.find((c) => c.key === el.getAttribute(TILE_ATTR));
        const cell = col ? compareCell(col, popDataMap, gene, renames) : null;
        if (!col || cell?.kind !== 'measured') continue;
        const { pd, de } = cell;
        const file = chartTileExport({ pd, gene: de.gene, label: col.chartLabel ?? col.label, pValue: de.PValue, chartScale });
        tiles.push({ el, folder: gene, ...file });
      }
    }
    const subject = columnsSubject(columns, popDataMap);
    if (tiles.length) {
      runExport(() => withExportEvidence(async () => {
        const saved = await saveChartTilesZip(tiles, format,
          exportName(subject, ['bar_charts', format, ...scalePart()], 'zip'),
          exportProvenance('compare', subject, { figure: 'bar_charts', format, genes: selectedGenes.join(', '), chartScale }));
        if (!saved) setChartsNotDrawn(true);
        // "Downloaded" is for a file that was written.
        return saved;
      }));
    }
  };
  // The gene blocks CompareGenesView rendered, found by their marker: the
  // figures are snapshots of what is on screen.
  const geneBlocks = () => [...(rootRef.current?.querySelectorAll<HTMLElement>(`[${GENE_BLOCK_ATTR}]`) ?? [])];
  const scalePart = () => scaleNamePart(columns.map((col) => popDataMap[col.key]?.expressionUnit), chartScale);
  const chartsName = (gene?: string) =>
    exportName(columnsSubject(columns, popDataMap), [...(gene ? [gene, 'bar_charts'] : ['all_bar_charts']), ...scalePart()], 'png');
  const exportAllCharts = () => {
    const blocks = geneBlocks().map((el) => ({ el, filename: chartsName(el.getAttribute(GENE_BLOCK_ATTR) ?? undefined) }));
    if (blocks.length) runExport(() => saveChartBlocksPng(blocks, chartsName()));
  };
  const exportGeneCharts = (gene: string) => {
    const block = geneBlocks().find((el) => el.getAttribute(GENE_BLOCK_ATTR) === gene);
    if (block) runExport(() => saveElementPng(block, chartsName(gene)));
  };

  const blocked = blockedReason !== undefined;
  const loadingLabel = `Loading ${loadingPops.length} of ${selectedPops.length} ${selectedPops.length === 1 ? nouns.singular : nouns.plural}…`;
  // The populations are in and their enrichment tables, which only Pathways
  // shows, are still arriving: a wait the matrix does not name as an absence.
  // Worded to fit the slot kept for the line above.
  const pathwayLoadingLabel = `Loading ${pathwaysLoading} of ${selectedPops.length} pathway tables…`;
  const slotLabel = loadingPops.length > 0 ? loadingLabel
    : compareMode === 'pathways' && pathwaysLoading > 0 ? pathwayLoadingLabel : null;
  const slotTitle = loadingPops.length > 0 ? loadingPops.map((c) => c.trackId).join(', ') : undefined;
  // One object for as long as the noun is the same: the genes view is
  // memoised, and a fresh literal on every render would redraw it.
  const emptyState = useMemo(() => ({
    title: `Search for a gene above to compare it across these ${nouns.plural}.`,
    hint: `Add one or more genes to see side-by-side bar charts and a summary table for every selected ${nouns.singular}.`,
  }), [nouns.plural, nouns.singular]);
  // Prose follows the dataset's noun; the workbook's column names do not change.
  const columnNoun = useMemo(
    () => ({ ...POPULATION_NOUN, singular: nouns.singular, plural: nouns.plural }),
    [nouns.singular, nouns.plural],
  );
  // A chart tile is drawn only where a population detected the gene; with
  // none drawn, the figure downloads would write nothing.
  const hasTiles = useMemo(
    () => selectedGenes.some((gene) => columns.some((col) => compareCell(col, popDataMap, gene, renames).kind === 'measured')),
    [selectedGenes, columns, popDataMap, renames],
  );
  const NO_TILES = 'No charts on screen to download.';
  const figuresBlocked = blocked || !hasTiles;
  const figureNote = (description: string) => (!blocked && !hasTiles ? NO_TILES : description);
  const nPops = selectedPops.length;
  // A gene no population detected has no chart to put in its image.
  const geneHasTiles = (gene: string) => columns.some((col) => compareCell(col, popDataMap, gene, renames).kind === 'measured');
  const geneItems: DownloadMenuItem[] = selectedGenes.length > 1
    ? selectedGenes.slice(0, MAX_GENE_MENU_ITEMS).map((gene) => {
      const hasChart = blocked || geneHasTiles(gene);
      return {
        key: `gene:${gene}`,
        label: `${gene} charts (PNG)`,
        description: hasChart ? `Every ${nouns.singular}'s ${gene} chart, in one image.` : `No ${nouns.singular} detected ${gene}, so there is no chart to download.`,
        onSelect: () => exportGeneCharts(gene),
        disabled: blocked || !hasChart,
      };
    })
    : [];
  // The sub-tab's body fills the panel and scrolls inside it; stacked genes
  // take their own height on the page.
  const bodyBox: CSSProperties = compareMode === 'pathways' || !stacked
    ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
    : { flexShrink: 0, display: 'flex', flexDirection: 'column' };

  const downloadSections = [
    {
      heading: 'Data',
      items: [
        {
          key: 'xlsx', label: 'Data workbook (Excel)', disabled: blocked, onSelect: exportExcel,
          description: `One row per gene × population (${nPops}): logFC, P, FDR, group n, mean and SEM. A Values sheet lists every sample's value for replotting.`,
        },
        {
          key: 'csv', label: 'Summary (CSV)', disabled: blocked, onSelect: exportCsv,
          description: 'The Excel summary sheet as one CSV, one row per gene × population.',
        },
        {
          key: 'values-csv', label: 'Per-sample values (CSV)', disabled: blocked, onSelect: exportValuesCsv,
          description: 'One row per sample: gene, population, group, sample and value, for replotting.',
        },
      ],
    },
    {
      heading: 'Figures',
      items: [
        {
          key: 'charts', label: 'All charts in one image (PNG)', disabled: figuresBlocked, onSelect: exportAllCharts,
          description: figureNote('Every chart on screen in one image; one image per gene if the grid is too large.'),
        },
        {
          key: 'zip-png', label: 'Individual charts (ZIP of PNG)', disabled: figuresBlocked, onSelect: () => exportChartsZip('png'),
          description: figureNote('Each chart as its own PNG, in a folder per gene.'),
        },
        {
          key: 'zip-svg', label: 'Individual charts (ZIP of SVG)', disabled: figuresBlocked, onSelect: () => exportChartsZip('svg'),
          description: figureNote('Each chart as an editable vector, in a folder per gene.'),
        },
        ...geneItems,
      ],
    },
  ];

  return (
    <div ref={rootRef} className="explorer-tab compare-tab" style={{
      display: 'flex', flexDirection: 'column', height: '100%',
      overflow: stacked ? undefined : 'hidden', overflowY: stacked ? 'auto' : undefined,
    }}>
      {/* Population selector — own row so chips never push the gene search
          around. The selector keeps itself to one line until expanded. */}
      <div style={{ flexShrink: 0, padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', minWidth: 0 }}>
        <CellSelectorPopup meta={meta} selectedPops={selectedPops} onChange={setSelectedPops} defaultSelection={defaultPops}
          nouns={nouns} compact={compact} />
      </div>

      {/* Genes / Pathways sub-tab toggle, with the downloads at the right. The
          pathways view keeps its own exports beside the tables they write. */}
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
        {/* Genes is the only view a dataset without enrichment results has,
            so it gets no tab of its own there. */}
        {pathwaysSupported && (
          <div role="tablist" aria-label="Compare view" className="motion-indicator" ref={tabIndicator} style={{ display: 'flex' }}>
            {COMPARE_MODES.map((id, index) => (
              <button type="button" key={id} {...modeTabs.tabProps(id, index)} onClick={() => setCompareMode(id)}
                className={compareMode === id ? 'tab-btn tab-btn--active' : 'tab-btn'}>
                <span className="bold-stable" data-text={COMPARE_MODE_LABELS[id]}>{COMPARE_MODE_LABELS[id]}</span>
              </button>
            ))}
          </div>
        )}
        {/* Populations still on their way: a count, not the ids (sixty ids on
            one line said nothing a count does not). On this strip, which is
            always there, rather than a row of its own that pushed the charts
            down while it lasted; after the usual beat, so a cached load never
            flashes it. */}
        <div style={{ marginLeft: 'auto', padding: '4px 0', display: 'flex', alignItems: 'center', gap: 8, minHeight: 28 }}>
          {/* The line's place is kept whether or not it is showing, so the
              strip is the same width before, during and after a load. On a
              narrow window there is no room to keep: the ring stands alone
              there, and its words are still read out. */}
          <span style={{ display: 'inline-flex', justifyContent: 'flex-end', flexShrink: 0, minWidth: compact ? 12 : LOADING_SLOT_WIDTH }}>
            {slotLabel && (
              <span className="motion-delayed" title={slotTitle}
                style={{ display: 'inline-flex', alignItems: 'center' }}>
                {compact
                  ? <><Spinner size={12} /><span role="status" className="visually-hidden">{slotLabel}</span></>
                  : <Spinner size={12} label={slotLabel} />}
              </span>
            )}
          </span>
          {compareMode === 'genes' && (<>
            {notDrawnNote.mounted && (
              <span role="status" className="motion-notice" data-closing={notDrawnNote.closing || undefined}
                style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                The charts are still drawing. Try again in a moment.
              </span>
            )}
            <DownloadMenu menuLabel="Download comparison" sections={downloadSections}
              busy={exporting} done={exported} busyLabel="Preparing…" notice={blockedReason}
              title={blockedReason ?? 'Download the summary data or the charts'}
              triggerStyle={downloadTrigger}>
              <DownloadIcon />Download <span aria-hidden="true" className="motion-chevron" style={{ fontSize: 9, color: 'var(--text-muted)' }}>▾</span>
            </DownloadMenu>
          </>)}
        </div>
      </div>

      {/* Gene search — own fixed row, genes mode only. Below the Genes /
          Pathways strip, so that strip stays put when this row comes and goes. */}
      {compareMode === 'genes' && (
        <div style={{ flexShrink: 0, padding: '8px 12px', borderBottom: '1px solid var(--border)' }}>
          <GenePicker selection={selection} scopeLabel={`the selected ${nouns.plural}`} filenameParts={COMPARE_FILENAME_PARTS} />
        </div>
      )}

      {/* The failure lines and what is below them share a box: a retry takes its
          own line away, and keyboard focus then goes to the box, so the next
          Tab is on to the charts (focusHandoff.tsx). */}
      <div style={bodyBox}>
      {/* A population that could not be read is said so, with a retry, while
          the populations that did load stay on screen below. */}
      {failedPops.length > MAX_FAILED_ROWS ? (
        <div role="alert" style={{ flexShrink: 0, padding: '6px 12px', background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>Could not load {failedPops.length} of {selectedPops.length} {nouns.plural}.{othersShown}</span>
            <HandoffButton onClick={() => { for (const c of failedPops) c.retry(); }} className="inline-action">Try all again</HandoffButton>
          </div>
          <details style={{ marginTop: 4 }}>
            <summary className="disclosure-summary" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
              Show the {failedPops.length} that failed
            </summary>
            <ul style={{ margin: '4px 0 0', padding: 0, listStyle: 'none', maxHeight: 160, overflowY: 'auto' }}>
              {failedPops.map((c) => (
                <li key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0' }}>
                  <span>{trackLabel(meta, c.trackId)}</span>
                  <HandoffButton onClick={c.retry} aria-label={`Try loading ${c.trackId} again`} className="inline-action">Try again</HandoffButton>
                </li>
              ))}
            </ul>
          </details>
        </div>
      ) : failedPops.map((c) => (
        <div key={c.key} role="alert" style={{ flexShrink: 0, padding: '6px 12px', background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <span>Could not load {trackLabel(meta, c.trackId)}.{othersShown}</span>
          <HandoffButton onClick={c.retry} aria-label={`Try loading ${c.trackId} again`} className="inline-action">Try again</HandoffButton>
        </div>
      ))}

      {/* The sub-tab's body fades in on each switch (motion.css .motion-fade). */}
      <div key={compareMode} className="motion-fade" {...(pathwaysSupported ? modeTabs.panelProps : {})} style={bodyBox}>
      {compareMode === 'pathways' ? (
        <ComparePathwayView inputs={shownPathwayInputs} pathwayView={pathwayView} columnNoun={columnNoun}
          downloadsBlocked={inlineBlockedReason
            // (A pathway table still on its way: the view itself holds both
            // workbooks for it, matrix.pending.)
            // The matrix draws from a deferred copy too: its workbooks wait for it.
            ?? (shownPathwayInputs === pathwayInputs ? undefined : `Downloads are available once every selected ${nouns.singular} has loaded.`)} />
      ) : (
        <CompareGenesView
          columns={grid.columns}
          popDataMap={grid.popDataMap}
          selectedGenes={selectedGenes}
          onRemoveGene={removeGene}
          chartDownloads
          downloadsBlocked={inlineBlockedReason}
          layout={stacked ? 'flow' : 'fill'}
          // One row per gene × population, read down: with many populations
          // the wide table was a row you scrolled sideways past.
          summaryLayout="long"
          // Folded until asked for: the charts are what Compare opens on.
          summaryStartsOpen={false}
          columnHeading={nouns.singular.charAt(0).toUpperCase() + nouns.singular.slice(1)}
          emptyState={emptyState}
        />
      )}
      </div>
      </div>
    </div>
  );
}
