import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { flushSync } from 'react-dom';
import { withExportEvidence, withHtml2Canvas } from '../utils/lazyExport';
import { pToStar, fmtP, fmtSigned } from '../utils/format';
import { rawValueRows, groupMeanColumns } from '../utils/excelExport';
import { writeWorkbook } from '../utils/workbook';
import { useExportAction, downloadFile } from '../utils/exportAction';
import { LP_TH, LP_TD, btnStyle, FONT_MONO, FONT_SANS } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import { exportName, metadataSheet, trackSubject } from '../utils/exportProvenance';
import type { ExportKind } from '../utils/exportProvenance';
import { VolcanoPlot, type VolcanoExportMenu } from './VolcanoPlot';
import './volcanoToolbar.css';
import { BarSEMChart, type ChartComparison } from './BarSEMChart';
import { SummaryTable } from './SummaryTable';
import { ContrastMatrix, type ContrastSlice } from './ContrastMatrix';
import { exportGenesCSV, exportGenesExcel, geneExportProvenance } from './geneExport';
import { noResultNote } from './noResult';
import { snapshotOptions, untilChartsDrawn } from '../compare/compareFigureExport';
import { Modal } from '../common/Modal';
import { ExportButton } from '../common/ExportButton';
import { MenuGroup, MenuItem } from '../common/ToolbarPopover';
import { ChartScaleToggle } from '../common/ChartScaleToggle';
import { useChartScale } from '../common/chartScaleStore';
import { scaleNamePart } from '../utils/chartScale';
import { useChartMode } from '../common/chartModeStore';
import { GenePickerSearch, GeneSelectionBar, SelectionSearchBox, useSelectionUndo } from '../common/GenePicker';
import { DbPill } from '../common/DbPill';
import { PathwayDetailPanel } from '../pathway-explorer/PathwayDetailPanel';
import { pathwayDetailSheets } from '../pathway-explorer/pathwayExport';
import { activateRow } from '../pathway-explorer/pathwayTable';
import { designCells } from '../data/contrasts';
import type { NomenclatureAuthority } from '../data/nomenclature';
import type { PathwayRecordWithDb, PopData } from '../types';
import type { GeneSelection, VolcanoDisplay, VolcanoView } from '../explorer/explorerSession';
import { geneVocabulary, useBoundGeneSelection, type BoundGeneSelection } from '../explorer/geneVocabulary';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { prefersCoarsePointer } from '../common/useCompactLayout';
import type { VolcanoTableQuery } from './VolcanoTable';

/**
 * What a view pop-up shows once its last gene is removed from inside it (the
 * view buttons only appear with a selection, but the pop-up stays open when
 * the selection empties under it). It says what it needs and hands over the
 * means to supply it. The search box is the SAME component as the toolbar's,
 * so anything the toolbar can find (aliases, previous symbols, redirects) is
 * findable from here too.
 */
function SelectGenesPrompt({
  view, selection,
}: {
  view: 'charts' | 'table' | 'contrasts';
  selection: BoundGeneSelection;
}) {
  const what = view === 'charts'
    ? 'group mean bar charts with SEM, one panel per gene'
    : view === 'table'
      ? 'a row per gene with log₂FC, p, FDR and group means'
      : 'a column for each comparison in the study';
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 14, padding: '48px 24px', textAlign: 'center',
    }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', fontFamily: FONT_SANS }}>
        Select a gene
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.6, color: 'var(--text-muted)', fontFamily: FONT_SANS, maxWidth: '46ch' }}>
        This view shows {what}. Search for a gene below, or close this and press any
        point on the volcano plot.
      </div>
      <SelectionSearchBox selection={selection} autoFocus />
    </div>
  );
}

interface GeneExplorerTabProps {
  /** The gene list plus its operations. Owned by App so it survives a tab
   *  switch; the tab is handed the selection, not four raw setters. */
  geneSelection: GeneSelection;
  /** The volcano's metric + thresholds. Separate from the selection because the
   *  Compare tab holds a gene selection and has no volcano. */
  volcano: VolcanoView;
  /** Plot or table, and the pass list: the explorer session's, so they
   *  survive a track switch. Omitted, the volcano holds its own. */
  volcanoDisplay?: VolcanoDisplay;
  popData: PopData;
  /** Namespace for this dataset's stored gene symbols. */
  nomenclatureAuthority?: NomenclatureAuthority | null;
  /**
   * One (contrast, popData) slice per contrast the dataset declares — the same
   * raw track transformed under each contrast. Present (length > 1) only for
   * multi-contrast datasets; it unlocks the "Across comparisons" pop-up that
   * reads a selected gene from every angle of a factorial design at once.
   */
  contrastSlices?: ContrastSlice[];
  /** The volcano table's search, filter and sort, held by the explorer so a
   *  track switch (which remounts this tab) keeps them. */
  volcanoTableMemory?: RefObject<VolcanoTableQuery | null>;
  /** Genes another tab has just added to the selection (see GeneArrival). */
  arrival?: GeneArrival | null;
}

/**
 * Genes added to the selection from another tab (a pathway's "+ Add N → Gene
 * Explorer"), on their way here. The tab offers the selection as it was
 * (Undo) in its selection strip, where the reader lands, and then calls
 * `onShown` so the offer is made once.
 */
export interface GeneArrival {
  /** Distinguishes one arrival from the next. */
  id: number;
  /** The selection before the add. */
  previous: readonly string[];
  /** How many genes the add brought that were not already selected. */
  added: number;
  onShown: () => void;
}

/** The bar-chart pop-up draws this many charts until asked for all. */
const CHART_CAP = 50;

/** A table cell with no value: the en dash, read out as "not available". */
const MISSING = <><span aria-hidden="true">–</span><span className="visually-hidden">not available</span></>;

export function GeneExplorerTab({
  geneSelection,
  volcano,
  volcanoDisplay,
  popData,
  contrastSlices,
  nomenclatureAuthority,
  volcanoTableMemory,
  arrival,
}: GeneExplorerTabProps) {
  const chartModeSeg = useSelectionIndicator<HTMLFieldSetElement>();
  // The selection bound to THIS track's vocabulary: one source, the dataset's
  // authority. Everything that enters it — typed, loaded, clicked on the
  // volcano — goes through the vocabulary's case policy, and its chips carry
  // the authority's notes.
  const vocabulary = useMemo(
    () => geneVocabulary([{ geneNames: popData.geneNames, authority: nomenclatureAuthority ?? null }]),
    [popData.geneNames, nomenclatureAuthority],
  );
  const selection = useBoundGeneSelection(geneSelection, vocabulary);
  const { genes: selectedGenes, add: addGene, addMany: addGenes, remove: removeGene } = selection;

  // A gene that arrived from outside the vocabulary (a link, a gene page's
  // "Open →") is kept as written: PER1 from a human gene page, where this mouse
  // track stores Per1. Once the track's symbols are here, the selection takes
  // the spelling the track stores, so the gene is drawn, charted and exported
  // rather than listed as not detected.
  const { replace: replaceSelection } = selection;
  useEffect(() => {
    if (selectedGenes.some((gene) => vocabulary.keyOf(gene) !== gene)) replaceSelection(selectedGenes);
  }, [selectedGenes, vocabulary, replaceSelection]);

  // "Add all N to selection" can merge thousands of genes in one press, and the
  // Load dialog's "Replace the selection" throws the current one away, so both
  // offer the previous selection back (any later change withdraws the offer).
  const selectionUndo = useSelectionUndo(selection);
  const addAllPassing = (genes: string[]) => {
    const prev = [...selectedGenes];
    const have = new Set(prev);
    const fresh = new Set(genes.filter((g) => !have.has(g))).size;
    addGenes(genes);
    if (fresh === 0) return;
    selectionUndo.offer(`Added ${fresh.toLocaleString()} gene${fresh === 1 ? '' : 's'}`, prev);
  };
  // The same offer for genes that arrived from another tab: made here, once,
  // because this is where the reader is looking when they land.
  const offerUndo = selectionUndo.offer;
  const shownArrival = useRef<number | null>(null);
  useEffect(() => {
    if (!arrival || shownArrival.current === arrival.id) return;
    shownArrival.current = arrival.id;
    offerUndo(`Added ${arrival.added.toLocaleString()} gene${arrival.added === 1 ? '' : 's'}`, arrival.previous);
    arrival.onShown();
  }, [arrival, offerUndo]);
  const chartScale = useChartScale();
  const exportSettings = useMemo(() => ({
    volcano: { metric: volcano.metric, logFCThresh: volcano.logFCThresh, sigThresh: volcano.sigThresh },
    chartScale,
  }), [volcano.metric, volcano.logFCThresh, volcano.sigThresh, chartScale]);

  // The view buttons share the toolbar's control vocabulary (volcanoToolbar.css):
  // bordered, 24px. They used to be large filled blue/orange/green buttons,
  // which read as data colours (down, the active selection, KEGG) and
  // outweighed the plot they sit above.

  // PNG snapshot is the one genuinely-async export (html2canvas can take a
  // second on a large grid), so surface a busy state while it runs. Through the
  // export-action seam like every other button: the hand-rolled `.finally()`
  // this replaces had neither a re-entrancy check (a second click started a
  // second html2canvas pass) nor an unmount guard (closing the pop-up mid-render
  // set state on a gone component).
  const { busy: exportingPNG, done: donePNG, run: runPNGExport } = useExportAction();
  // The CSV and Excel downloads go through the same seam: the first one loads
  // the QC ledger, so without a busy state a second click wrote a second file.
  const { busy: exportingCSV, done: doneCSV, run: runCSVExport } = useExportAction();
  const { busy: exportingExcel, done: doneExcel, run: runExcelExport } = useExportAction();

  // The PNG covers the whole selection, whatever the pop-up's display cap: it
  // draws every chart for the snapshot and returns to the cap afterwards.
  const [exportAllCharts, setExportAllCharts] = useState(false);

  const hasGenes = selectedGenes.length > 0;

  // Hundreds of charts freeze the tab, so the pop-up draws the first
  // CHART_CAP and offers the rest; the summary table and the downloads always
  // cover every gene. Falls back to capped when the selection shrinks below it.
  const [showAllCharts, setShowAllCharts] = useState(false);
  useEffect(() => { if (selectedGenes.length <= CHART_CAP) setShowAllCharts(false); }, [selectedGenes.length]);
  const chartGenes = showAllCharts || exportAllCharts ? selectedGenes : selectedGenes.slice(0, CHART_CAP);

  // Which on-demand view is popped open: 'charts' (bar charts), 'table'
  // (summary table), 'contrasts' (across-comparisons matrix; multi-contrast
  // datasets only), or null. All hidden by default so the volcano stays the
  // focus; the buttons beside the selection count open them as modals.
  //
  // The buttons appear with the first selected gene, on the selection's own
  // line. With nothing selected the toolbar stays one row: the search
  // placeholder and the plot's "Click a point to add the gene" say how to
  // start, and these views have nothing to draw until then.
  const [viewModal, setViewModal] = useState<'charts' | 'table' | 'contrasts' | null>(null);
  // NOTE: deliberately no "close the modal when the selection empties" effect.
  // Clearing the last gene from inside a pop-up now lands on its empty state
  // (which can refill it) rather than throwing the view away underneath you.
  const hasContrastMatrix = (contrastSlices?.length ?? 0) > 1;

  // ── The design's conditions, and the charts pop-up's two modes ─────────────
  //
  // A factorial dataset has more conditions than any one comparison draws, and
  // the two-bar chart can only ever show the pair the active contrast names.
  // GSE135639 is the case in hand: four cells (maternal chow/HFD × P0/P21), four
  // declared contrasts, and no way to see a gene's level in all four at once —
  // "is the diet effect there at P0 too, or only after weaning?" was a question
  // you had to answer by switching contrasts and remembering the last picture.
  //
  // So the charts pop-up gains a mode. 'contrast' is the historical chart,
  // unchanged and still the default. 'conditions' puts every design cell on one
  // axis and brackets EACH declared contrast with its OWN p-value — which is the
  // reason this is not just "draw more bars": the active contrast's p says
  // nothing about the other three, and a single star over four bars would be a
  // lie about three of them.
  const designGroups = useMemo(
    () => designCells((contrastSlices ?? []).map((s) => s.contrast)),
    [contrastSlices],
  );
  const hasConditionsMode = designGroups.length > 2;
  // One pick shared with the pathway detail panel and kept for the session
  // (chartModeStore). Untouched, these charts open on the active comparison,
  // so an untouched download covers what it always has.
  const [chartMode, setChartMode] = useChartMode('contrast');
  const conditionsMode = hasConditionsMode && chartMode === 'conditions';

  // Snapshot the bar-chart grid (rendered inside the charts pop-up) to PNG.
  const exportChartsPNG = useCallback(() => {
    if (!document.getElementById('bar-chart-grid')) return;
    // html2canvas is fetched on first use (see utils/lazyExport). The busy state
    // is already up, so the one-off chunk download is covered by the same
    // spinner that covers the render itself.
    runPNGExport(() => withHtml2Canvas(async (html2canvas) => {
      flushSync(() => setExportAllCharts(true));
      try {
        const el = document.getElementById('bar-chart-grid');
        if (!el) return;
        // The chart chunk loads lazily: wait until every tile has drawn.
        await untilChartsDrawn([...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement), 3000);
        // Closing the charts pop-up during the wait cancels the download; it is
        // not a failure to report.
        if (!el.isConnected) return;
        let canvas: HTMLCanvasElement;
        try {
          canvas = await html2canvas(el, snapshotOptions(2));
        } catch (err) {
          if (!el.isConnected) return;
          throw err;
        }
        // Named by every comparison it draws, like the CSV and Excel beside it.
        const contrasts = conditionsMode ? contrastSlices?.map((slice) => slice.contrast) : undefined;
        downloadFile(exportName(trackSubject(popData, { contrasts }), ['bar_charts', ...scaleNamePart([popData.expressionUnit], chartScale)], 'png'),
          canvas.toDataURL('image/png'));
      } finally {
        setExportAllCharts(false);
      }
    }));
  }, [popData, conditionsMode, contrastSlices, runPNGExport, chartScale]);

  // One bracket per declared contrast, carrying that contrast's own star and its
  // stats. A gene the contrast's table does not carry has no star, so the chart
  // draws no bracket for it: "ns" would report a test nobody ran. The chart
  // says how many comparisons that is and lists them with the others' stats.
  const comparisonsFor = useCallback((gene: string): ChartComparison[] =>
    (contrastSlices ?? []).map((s) => {
      const de = s.popData.deByGene[gene];
      return {
        from: s.contrast.baseline.key,
        to: s.contrast.caseGroup.key,
        star: de ? pToStar(de.PValue) : null,
        title: de
          ? `${s.contrast.label}: log₂FC ${fmtSigned(de.logFC, 3)} · p = ${fmtP(de.PValue)}`
            + ` · FDR ${de.FDR == null ? '–' : fmtP(de.FDR)}`
          : `${s.contrast.label}: ${noResultNote(s.popData, gene, s.contrast)}`,
      };
    }), [contrastSlices]);

  // What the pop-up's CSV/Excel cover — the same scope the chart draws, so a
  // download taken from under the four-condition view carries all four cells'
  // samples and every comparison's statistics, not the active contrast's pair.
  const exportScope = useMemo(() => ({
    ...(conditionsMode ? { groups: designGroups, slices: contrastSlices } : {}),
    settings: { ...exportSettings, chartMode: conditionsMode ? 'all-conditions' : 'active-contrast' },
  }), [conditionsMode, designGroups, contrastSlices, exportSettings]);

  // A pop-up's title. The gene count is dropped when there is none, because
  // "· 0 genes" reads as a failure state on a view that is working exactly as
  // intended — it is waiting for you.
  const modalTitle = useCallback((label: string) => (
    hasGenes
      ? `${label} · ${popData.meta?.code} · ${selectedGenes.length} gene${selectedGenes.length === 1 ? '' : 's'}`
      : `${label} · ${popData.meta?.code}`
  ), [hasGenes, popData.meta?.code, selectedGenes.length]);

  // Leading-edge pathway modal state
  const [modalGene, setModalGene] = useState<string | null>(null);
  const [modalPathway, setModalPathway] = useState<PathwayRecordWithDb | null>(null);
  const [modalShowGenes, setModalShowGenes] = useState(false);
  const { busy: exportingModal, done: doneModal, run: runModalExport } = useExportAction();
  // Where the pathway list was scrolled, so returning from a pathway's detail
  // lands on the row the reader opened rather than at the top.
  const listScroll = useRef(0);

  const closeModal = useCallback(() => {
    setModalGene(null);
    setModalPathway(null);
    setModalShowGenes(false);
    listScroll.current = 0;
  }, []);
  const backToList = useCallback(() => { setModalPathway(null); setModalShowGenes(false); }, []);

  const modalPathways = useMemo<PathwayRecordWithDb[]>(() => {
    if (!modalGene || !popData?.allPathways) return [];
    return popData.allPathways
      .filter((p) => p.leadingEdge?.includes(modalGene))
      .sort((a, b) => (a.padj ?? 1) - (b.padj ?? 1));
  }, [modalGene, popData.allPathways]);

  // Close modal if the gene it's showing gets removed from the selection
  useEffect(() => {
    if (modalGene && !selectedGenes.includes(modalGene)) closeModal();
  }, [selectedGenes, modalGene, closeModal]);

  const exportModal = useCallback(() => {
    if (!modalGene || !popData?.meta) return;
    const meta = popData.meta;
    const contrasts = contrastSlices?.length ? contrastSlices.map((slice) => slice.contrast) : (popData.contrast ? [popData.contrast] : []);
    const metadata = (kind: ExportKind) => metadataSheet(geneExportProvenance(
      kind, popData, modalPathway?.leadingEdge.length ?? 1, popData.groups, contrasts, exportSettings,
    ));
    // The filename keeps naming the active contrast only, as it always has; the
    // Metadata sheet records every contrast slice the workbook covers.
    const subject = trackSubject(popData);

    if (modalPathway) {
      // The Metadata sheet records the QC ledger, which loads on the first export.
      runModalExport(() => withExportEvidence(() => writeWorkbook(
        exportName(subject, [`${modalGene}_${modalPathway.pathway}`], 'xlsx'),
        [...pathwayDetailSheets(modalPathway, popData, contrastSlices, { queryGene: modalGene }), metadata('gene_pathway_detail')],
      )));
    } else {
      const pathwayRows = modalPathways.map((p) => ({
        Database: p.db,
        Pathway: p.pathway,
        NES: p.NES,
        FDR: p.padj,
        PValue: p.pval,
        Size: p.size,
        LeadingEdgeCount: (p.leadingEdge ?? []).length,
      }));
      const de = popData.deByGene[modalGene];
      const geneCtx = [{
        Gene: modalGene,
        Population: meta.code,
        logFC: de?.logFC ?? '',
        PValue: de?.PValue ?? '',
        FDR: de?.FDR ?? '',
        Stars: pToStar(de?.PValue ?? 1),
        ...groupMeanColumns(popData, modalGene),
        PathwayCount: modalPathways.length,
      }];
      runModalExport(() => withExportEvidence(() => writeWorkbook(exportName(subject, [`${modalGene}_leading_pathways`], 'xlsx'), [
        { name: 'Pathways', rows: pathwayRows },
        { name: 'GeneContext', rows: geneCtx },
        { name: 'GeneCPM', rows: rawValueRows(popData, [modalGene]) },
        metadata('gene_leading_pathways'),
      ])));
    }
  }, [modalGene, modalPathway, modalPathways, popData, contrastSlices, runModalExport, exportSettings]);

  // The volcano's Export menu: the panel offers the whole results table, the
  // figure and the threshold-passing genes; the selected genes' statistics and
  // per-sample values (the same files as the Bar charts pop-up's, for the
  // comparison on screen) are this tab's to add.
  const volcanoExport = useMemo<VolcanoExportMenu>(() => {
    const dataset = popData.dataset;
    const population = popData.meta?.label || popData.meta?.code;
    const contrastLabel = popData.contrast?.label;
    return {
      figureTitle: [dataset?.name, population, contrastLabel].filter(Boolean).join(' · '),
      figureSubtitle: [dataset?.organism, dataset?.preparation, dataset?.geo, 'HypoExplorer'].filter(Boolean).join(' · '),
      settings: exportSettings,
      selectedItems: (close, run) => (
        <MenuGroup heading={hasGenes ? `Selected genes · ${selectedGenes.length.toLocaleString()}` : 'Selected genes · none yet'}>
          <MenuItem hint="statistics and per-sample values" disabled={!hasGenes}
            title={hasGenes ? undefined : 'Select genes on the plot or in the search box first'}
            onSelect={() => { close(); run(() => withExportEvidence(() => exportGenesCSV(selectedGenes, popData, { settings: exportSettings }))); }}>
            CSV (.csv)
          </MenuItem>
          <MenuItem hint="with a raw-values sheet" disabled={!hasGenes}
            title={hasGenes ? undefined : 'Select genes on the plot or in the search box first'}
            onSelect={() => { close(); run(() => withExportEvidence(() => exportGenesExcel(selectedGenes, popData, { settings: exportSettings }))); }}>
            Excel (.xlsx)
          </MenuItem>
        </MenuGroup>
      ),
    };
  }, [popData, selectedGenes, hasGenes, exportSettings]);

  return (
    <div className="explorer-tab" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Main content — the volcano fills the view. Its toolbar row starts
          with the shared picker's search and Gene list menu; the selection
          (count, the view buttons, Clear all, chips) is a strip under that
          row once a gene is picked. The bar charts and summary table open on
          demand as modals (below). */}
      <div className="gene-plot-panel" style={{ flex: 1, minHeight: 0, padding: '6px 8px 8px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <VolcanoPlot
          selectedGenes={selectedGenes}
          volcano={volcano}
          onAddGene={addGene}
          onRemoveGene={removeGene}
          onAddGenes={addAllPassing}
          popData={popData}
          display={volcanoDisplay}
          toolbarLead={<GenePickerSearch selection={selection} filenameParts={[popData.dataset?.id, popData.meta?.code].filter(Boolean)} onReplace={selectionUndo.replace} onAdd={addAllPassing} />}
          tableMemory={volcanoTableMemory}
          exportMenu={volcanoExport}
          toolbarBelow={
            <GeneSelectionBar selection={selection} reserve notice={selectionUndo.notice}>
              <button type="button" onClick={() => setViewModal('charts')}
                title="Open the per-gene bar charts in a pop-up"
                className="gx-btn">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <line x1="6" y1="20" x2="6" y2="11" />
                  <line x1="12" y1="20" x2="12" y2="5" />
                  <line x1="18" y1="20" x2="18" y2="14" />
                </svg>
                Bar charts
              </button>
              <button type="button" onClick={() => setViewModal('table')}
                title="Open the summary table in a pop-up"
                className="gx-btn">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
                  <line x1="3" y1="9.5" x2="21" y2="9.5" />
                  <line x1="9.5" y1="9.5" x2="9.5" y2="19.5" />
                </svg>
                Summary table
              </button>
              {/* Gated on the DATASET as well: a single-contrast study has no
                  second comparison to read a gene across. */}
              {hasContrastMatrix && (
                <button type="button" onClick={() => setViewModal('contrasts')}
                  title="View the selected genes across all comparisons in this study"
                  className="gx-btn">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
                    <line x1="3" y1="9.5" x2="21" y2="9.5" />
                    <line x1="9" y1="4.5" x2="9" y2="19.5" />
                    <line x1="15" y1="4.5" x2="15" y2="19.5" />
                  </svg>
                  Across comparisons
                </button>
              )}
            </GeneSelectionBar>
          }
        />
      </div>

      {/* Bar charts pop-up */}
      {viewModal === 'charts' && (
        <Modal
          title={modalTitle('Bar charts')}
          // The empty state is a paragraph and a search box; the default 80vh
          // would frame it in an acre of nothing. The chart grid still gets the
          // full pane the moment there is something to draw.
          {...(hasGenes ? {} : { height: 'auto' })}
          onClose={() => setViewModal(null)}
          headerRight={hasGenes ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {hasConditionsMode && (
                <fieldset aria-label="Chart mode" className="gx-seg motion-indicator motion-indicator--fill" ref={chartModeSeg} style={{ marginRight: 4 }}>
                  {([
                    ['contrast', 'Active comparison', 'Two bars: the arms of the comparison the explorer is showing'],
                    ['conditions', `All ${designGroups.length} conditions`,
                      'One bar per design cell, with every declared comparison bracketed by its own p-value'],
                  ] as const).map(([mode, label, title]) => (
                    <button key={mode} type="button" onClick={() => setChartMode(mode)}
                      aria-pressed={chartMode === mode} title={title}>
                      <span className="bold-stable" data-text={label}>{label}</span>
                    </button>
                  ))}
                </fieldset>
              )}
              <ChartScaleToggle style={{ marginRight: 4 }} />
              <ExportButton onClick={() => runCSVExport(() => withExportEvidence(() => exportGenesCSV(selectedGenes, popData, exportScope)))}
                busy={exportingCSV} done={doneCSV} busyLabel="Preparing…" spinnerSize={11} disabled={exportingPNG} style={btnStyle}
                title={exportingPNG ? 'Wait for the PNG to finish' : 'Download the selected genes\' statistics and per-sample values as CSV'}>
                Download CSV
              </ExportButton>
              <ExportButton onClick={() => runExcelExport(() => withExportEvidence(() => exportGenesExcel(selectedGenes, popData, exportScope)))}
                busy={exportingExcel} done={doneExcel} busyLabel="Preparing…" spinnerSize={11} disabled={exportingPNG} style={btnStyle}
                title={exportingPNG ? 'Wait for the PNG to finish' : 'Download the selected genes\' statistics and per-sample values as Excel'}>
                Download Excel
              </ExportButton>
              <ExportButton onClick={exportChartsPNG} busy={exportingPNG} done={donePNG} busyLabel="Preparing…" spinnerSize={11}
                style={btnStyle}
                title={!showAllCharts && selectedGenes.length > CHART_CAP
                  ? `Download all ${selectedGenes.length.toLocaleString()} charts as PNG (draws every chart first)`
                  : 'Download the charts as PNG'}>
                Download PNG
              </ExportButton>
            </div>
          ) : undefined}
        >
          {!hasGenes ? <SelectGenesPrompt view="charts" selection={selection} /> : (
          <div style={{ padding: 8 }}>
            {conditionsMode && (
              <div style={{
                fontSize: 11.5, lineHeight: 1.5, color: 'var(--text-muted)', fontFamily: FONT_SANS,
                marginBottom: 8, maxWidth: '92ch',
              }}>
                All conditions share one axis. Each bracket marks a comparison, with stars based on
                its raw p-value. {prefersCoarsePointer()
                  ? "Tap a chart for each comparison's log₂FC, p and FDR."
                  : "Hover over a bracket for that comparison's log₂FC, p and FDR, or click the chart for all of them."}
              </div>
            )}
            {/* A four-condition tile needs the width its labels take; the
                two-bar tile keeps the denser grid it has always had. */}
            <div id="bar-chart-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${conditionsMode ? 340 : 260}px), 1fr))`, gap: 8 }}>
              {chartGenes.map((gene) => (
                <BarSEMChart
                  key={gene}
                  gene={gene}
                  onRemove={() => removeGene(gene)}
                  popData={popData}
                  contrast={popData.contrast}
                  groups={conditionsMode ? designGroups : undefined}
                  comparisons={conditionsMode ? comparisonsFor(gene) : undefined}
                  onShowPathways={setModalGene}
                />
              ))}
            </div>
            {!showAllCharts && selectedGenes.length > CHART_CAP && (
              <div style={{ textAlign: 'center', padding: '10px 0 4px' }}>
                <button type="button" className="gx-btn" onClick={() => setShowAllCharts(true)}
                  title="Drawing every chart can take a while for a long selection">
                  Show charts for all {selectedGenes.length.toLocaleString()} genes
                </button>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, fontFamily: FONT_SANS }}>
                  The first {CHART_CAP} are shown. The downloads and the summary table cover every gene.
                </div>
              </div>
            )}
          </div>
          )}
        </Modal>
      )}

      {/* Across-comparisons matrix pop-up (multi-contrast datasets only) */}
      {viewModal === 'contrasts' && hasContrastMatrix && (
        <Modal
          title={modalTitle('Across comparisons')}
          width="min(1000px, 94vw)" height="auto"
          onClose={() => setViewModal(null)}
        >
          {!hasGenes ? <SelectGenesPrompt view="contrasts" selection={selection} /> : (
          <ContrastMatrix
            selectedGenes={selectedGenes}
            slices={contrastSlices ?? []}
            activeContrastId={popData.contrast?.id}
            onRemove={removeGene}
          />
          )}
        </Modal>
      )}

      {/* Summary table pop-up */}
      {viewModal === 'table' && (
        <Modal
          title={modalTitle('Summary table')}
          width="70vw" height="auto"
          onClose={() => setViewModal(null)}
        >
          {!hasGenes
            ? <SelectGenesPrompt view="table" selection={selection} />
            : <SummaryTable selectedGenes={selectedGenes} onRemove={removeGene} popData={popData} exportSettings={exportSettings} scrollMaxHeight="65vh" />}
        </Modal>
      )}

      {/* Leading-edge pathway modal */}
      {modalGene && (
        <Modal
          // The visible title is markup (mono gene name, muted count) and swaps
          // to the pathway name in the detail view; the dialog's name stays put.
          ariaLabel={`Pathways where ${modalGene} is a leading gene`}
          title={<>
            {modalPathway && (
              <button type="button" className="btn" onClick={backToList}
                style={{ fontSize: 12, padding: '4px 10px', fontFamily: FONT_SANS, fontWeight: 400, marginRight: 8 }}
              >← Back to pathway list</button>
            )}
            {modalPathway
              ? modalPathway.pathway
              : <>Pathways where <span style={{ fontFamily: FONT_MONO }}>{modalGene}</span> is a leading gene <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>· {modalPathways.length}</span></>}
          </>}
          headerRight={
            <ExportButton
              onClick={exportModal}
              busy={exportingModal} done={doneModal} busyLabel="Preparing…" spinnerSize={11}
              disabled={!modalPathway && modalPathways.length === 0}
              title={modalPathway
                ? 'Download pathway metadata, leading-edge gene statistics, and per-sample values as Excel'
                : 'Download the pathway list with this gene\'s DE context and per-sample values as Excel'}
              style={{ fontSize: 12, padding: '4px 12px', fontFamily: FONT_SANS, fontWeight: 500, flexShrink: 0 }}
            >Download Excel</ExportButton>
          }
          onClose={closeModal}
        >
          {/* Keyed by what it shows, so the list and a pathway's detail
              cross-fade as one replaces the other. */}
          <div key={modalPathway ? `detail:${modalPathway.db}:${modalPathway.pathway}` : 'list'} className="motion-fade"
            style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
            {modalPathway ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* The modal's own header carries both ways out (the list and
                    Close), so the panel shows no third. Its add button names
                    what it does here: the selection is right behind the modal. */}
                <PathwayDetailPanel
                  pathway={modalPathway}
                  onClose={backToList}
                  showClose={false}
                  popData={popData}
                  contrastSlices={contrastSlices}
                  showGenes={modalShowGenes}
                  setShowGenes={setModalShowGenes}
                  onSendGenes={addAllPassing}
                  sendNotice={selectionUndo.notice}
                  sendTarget="selection"
                />
              </div>
            ) : modalPathways.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                {modalGene} is not a leading-edge gene in any pathway for this population.
              </div>
            ) : (
              <div style={{ flex: 1, overflowY: 'auto', scrollPaddingTop: 32 }}
                ref={(el) => { if (el && listScroll.current) el.scrollTop = listScroll.current; }}
                onScroll={(e) => { listScroll.current = e.currentTarget.scrollTop; }}>
                <table aria-label={`Pathways where ${modalGene} is a leading gene`} style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-panel)', position: 'sticky', top: 0, zIndex: 1, borderBottom: '1px solid var(--border-dark)' }}>
                      <th style={{ ...LP_TH, padding: '6px 10px', textAlign: 'left' }}>DB</th>
                      <th style={{ ...LP_TH, padding: '6px 10px', textAlign: 'left' }}>Pathway</th>
                      <th style={{ ...LP_TH, padding: '6px 10px' }}>NES</th>
                      <th style={{ ...LP_TH, padding: '6px 10px' }}>FDR</th>
                      <th style={{ ...LP_TH, padding: '6px 10px' }}><i>p</i></th>
                      <th style={{ ...LP_TH, padding: '6px 10px' }}>Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {modalPathways.map((p) => (
                      <tr key={`${p.pathway}\x00${p.db}`}
                        className="hover-row"
                        tabIndex={0}
                        onClick={() => setModalPathway(p)}
                        onKeyDown={(e) => activateRow(e, () => setModalPathway(p))}
                        style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                      >
                        <td style={{ ...LP_TD, padding: '6px 10px', textAlign: 'left' }}>
                          <DbPill db={p.db} />
                        </td>
                        <td style={{ ...LP_TD, padding: '6px 10px', textAlign: 'left' }}>{p.pathway}</td>
                        <td style={{ ...LP_TD, padding: '6px 10px', color: directionTextColor(effectDirection(p.NES), significanceTier(p.padj, p.pval)), fontWeight: 600 }}>
                          {typeof p.NES === 'number' ? fmtSigned(p.NES, 3) : MISSING}
                        </td>
                        {/* A missing value is the en dash everywhere (fmtP's own
                            rule), with the words for a screen reader. */}
                        <td style={{ ...LP_TD, padding: '6px 10px' }}>
                          {p.padj == null || Number.isNaN(p.padj) ? MISSING : fmtP(p.padj)}
                        </td>
                        <td style={{ ...LP_TD, padding: '6px 10px' }}>
                          {p.pval == null || Number.isNaN(p.pval) ? MISSING : fmtP(p.pval)}
                        </td>
                        <td style={{ ...LP_TD, padding: '6px 10px' }}>{typeof p.size === 'number' ? p.size : MISSING}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
