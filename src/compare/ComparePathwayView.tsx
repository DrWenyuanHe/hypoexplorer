import { Fragment, memo, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import type { CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { writeWorkbook } from '../utils/workbook';
import { useExportAction } from '../utils/exportAction';
import { withExportEvidence } from '../utils/lazyExport';
import { columnsSubject, exportName, exportProvenance, metadataSheet } from '../utils/exportProvenance';
import { BarSEMChart } from '../gene-explorer/BarSEMChart';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { DbPill } from '../common/DbPill';
import { ExportButton } from '../common/ExportButton';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { useTabList } from '../common/tabList';
import { EmptyState } from '../common/EmptyState';
import { ChartScaleToggle } from '../common/ChartScaleToggle';
import { DEFAULT_FDR_CUTOFF, isFdrSignificant } from '../statistics/policy';
import { COLOR_WARNING_TEXT, UP_TEXT_COLOR, DOWN_TEXT_COLOR, FONT_MONO, FONT_SANS } from '../styles/constants';
import { usePathwayTable } from '../pathway-explorer/pathwayTable';
import { PathwayToolbar } from '../pathway-explorer/PathwayToolbar';
import { usePathwayView, type PathwayView } from '../explorer/explorerSession';
import { useUndo } from '../common/UndoNotice';
import { POPULATION_NOUN, type ColumnNoun, type CompareColumn } from './compareColumns';
import { cellDE, compareCell } from './compareCell';
import {
  byMaxAbsNES, comparePathwayMatrix, leadingEdgeOverlap, leadingEdgeSheets, ownSpelling,
  pathwayMatrixRows, reportingColumns,
  type ComparePathwayMatrix, type LeadingEdgeGene, type PathwayColumnInput, type PathwayEntry, type UnifiedPathway,
} from './comparePathways';

// Past this many held-out columns the note names the first few and counts the
// rest: a Compare of sixty populations that failed is one line, not sixty.
const ABSENT_NAMED = 6;

interface ComparePathwayViewProps {
  /**
   * Every column of the comparison, each with its load state. The view
   * decides which can be in the matrix (comparePathways.ts): a column still
   * on its way waits outside it, and one that failed or has no enrichment is
   * named above it; either would otherwise print as "not detected" down every
   * row, the one claim this matrix must never make about data nobody read.
   */
  inputs: readonly PathwayColumnInput[];
  /** How the columns are named in prose; populations unless told otherwise. */
  columnNoun?: ColumnNoun;
  /**
   * The search, database filters and open pathway. Held by the PARENT
   * (useComparePathwayView), so switching to Genes and back finds the
   * pathways view as it was left — this component unmounts on that switch.
   * Omitted (a standalone render), the view keeps its own.
   */
  pathwayView?: PathwayView<UnifiedPathway>;
  /**
   * Why the two Excel downloads here must wait, when they must; undefined
   * when they may run. A host that draws this view from a deferred copy of
   * its selection passes it while the copy is behind (CompareTab): a workbook
   * written then would carry a column the reader has just removed. Each
   * button is disabled, says this, and its handler refuses.
   */
  downloadsBlocked?: string;
}

/** The Compare views' pathway state, to be held above ComparePathwayView. */
export function useComparePathwayView(): PathwayView<UnifiedPathway> {
  return usePathwayView<UnifiedPathway>();
}

const LE_VIEWS = ['overlap', 'genes'] as const;
type LeView = typeof LE_VIEWS[number];
const LE_VIEW_LABELS: Record<LeView, string> = { overlap: 'Overlap', genes: 'Gene profiles' };
/** How many leading-edge genes the Overlap table lists. */
const OVERLAP_CAP = 100;

/** The row a pathway's detail opens under, for the focus and the scroll to return to. */
const ROW_ATTR = 'data-pathway-row';

/**
 * Memoised: its host re-renders for things this view does not draw (a tick in
 * the population picker, a population still loading), and the unified matrix
 * is not cheap to draw again for nothing.
 */
export const ComparePathwayView = memo(function ComparePathwayView({
  inputs, columnNoun, pathwayView: heldView, downloadsBlocked: hostBlocked,
}: ComparePathwayViewProps) {
  const ownView = useComparePathwayView();
  const pathwayView = heldView ?? ownView;
  const noun = columnNoun ?? POPULATION_NOUN;
  const matrix = useMemo(() => comparePathwayMatrix(inputs), [inputs]);
  // A column still on its way is in neither the matrix nor columnsNotInMatrix,
  // so a workbook made now could not say it was asked for: both wait for it,
  // in every host (the Compare tab, and the compare set during a retry).
  const downloadsBlocked = hostBlocked
    ?? (matrix.pending > 0 ? `Downloads are available once every selected ${noun.singular}'s pathway table has loaded.` : undefined);
  const { columns, popDataMap } = matrix;

  // Try again unmounts with the columns it retried (they turn from held out to
  // pending), and the keyboard focus it held would fall to the page. Once it is
  // gone, focus goes to its neighbour: the note if it is still shown, else the
  // view itself. A reader who has moved focus elsewhere meanwhile keeps it.
  const viewRoot = useRef<HTMLDivElement>(null);
  const focusAfterRetry = useRef(false);
  const onRetry = useCallback(() => { focusAfterRetry.current = true; }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: matrix is the trigger: it changes when the retried columns leave the note.
  useEffect(() => {
    if (!focusAfterRetry.current) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body) {
      // Still on Try again: its columns have not gone pending yet, so wait.
      if (active.dataset.absentRetry !== undefined) return;
      focusAfterRetry.current = false;
      return;
    }
    focusAfterRetry.current = false;
    const root = viewRoot.current;
    (root?.querySelector<HTMLElement>('[data-absent-note]') ?? root)?.focus();
  }, [matrix]);
  // The Compare view's own pathway view state — the second instance of the
  // slice, over its own row type — held by the parent (see the prop).
  const {
    search: pathwaySearch, setSearch: setPathwaySearch,
    dbFilter: pathwayDBFilter, setDatabaseEnabled,
    selected: selectedPathway, select: setSelectedPathway, deselect,
    resetFilters,
  } = pathwayView;
  // "Clear filters" acts at once and offers the way back. A filter changed by
  // hand afterwards makes the snapshot stale, so the offer is withdrawn.
  const undo = useUndo();
  const { dismiss: dismissUndo, active: undoActive } = undo;
  const filterSig = `${pathwaySearch}|${JSON.stringify(pathwayDBFilter)}`;
  const clearedAt = useRef<string | null>(null);
  const clearFilters = () => {
    const prevSearch = pathwaySearch;
    const prevDb = { ...pathwayDBFilter };
    resetFilters();
    clearedAt.current = null;
    undo.offer('Cleared filters', () => {
      setPathwaySearch(prevSearch);
      for (const [db, on] of Object.entries(prevDb)) setDatabaseEnabled(db, on);
    });
  };
  useEffect(() => {
    if (!undoActive) { clearedAt.current = null; return; }
    if (clearedAt.current === null) { clearedAt.current = filterSig; return; }
    if (clearedAt.current !== filterSig) dismissUndo();
  }, [filterSig, undoActive, dismissUndo]);
  // One busy state per export button: the pathway table's and the leading-edge
  // panel's are different downloads on screen at the same time.
  const { busy: exporting, done: exported, run: runExport } = useExportAction();
  const { busy: exportingLE, done: exportedLE, run: runLEExport } = useExportAction();
  // The open pathway's Overlap / Gene profiles tabs (one detail is open at a time).
  const leTabs = useSelectionIndicator<HTMLDivElement>();
  const [leView, setLeView] = useState<LeView>('overlap');
  const leTabList = useTabList(LE_VIEWS, leView);
  const [showAllProfiles, setShowAllProfiles] = useState(false);
  const PROFILE_CAP = 50;

  // Reset the leading-edge view + profile cap whenever the selected pathway changes
  // (a GO pathway can have 200-300 leading-edge genes; rendering a BarSEMChart per
  // gene per pop unbounded freezes the tab — same cap as LeadingEdgeGenesView).
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedPathway is the reset trigger, not read inside.
  useEffect(() => { setLeView('overlap'); setShowAllProfiles(false); }, [selectedPathway]);

  // The table's own scroller, and the page where the layout stacks.
  const tableScroll = useRef<HTMLDivElement>(null);

  // Opening a row while another's detail is open ABOVE it folds that detail
  // away, and everything under it moves up by its height: the row the reader
  // has just pressed would slide out from under the pointer. The row's place
  // is measured before and after, and the scroller gives the difference back
  // (as the volcano does for its plot), so the pressed row stays where it was.
  const selectFromRow = useCallback((row: HTMLElement, next: UnifiedPathway | null) => {
    const before = row.getBoundingClientRect().top;
    flushSync(() => setSelectedPathway(next));
    let shift = row.getBoundingClientRect().top - before;
    const scroller = tableScroll.current;
    if (shift !== 0 && scroller) {
      const was = scroller.scrollTop;
      scroller.scrollTop = was + shift;
      shift -= scroller.scrollTop - was;
    }
    // Where the panel does not scroll by itself (a phone), the page does.
    if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [setSelectedPathway]);

  // Folding the detail away from inside it (its ×, Escape) removes whatever
  // held the focus there; the focus goes back to the pathway's row.
  const closeDetail = useCallback(() => {
    const row = tableScroll.current?.querySelector<HTMLElement>(`[${ROW_ATTR}][aria-expanded="true"]`);
    flushSync(() => deselect());
    const active = document.activeElement;
    if (row?.isConnected && (!active || active === document.body || !active.isConnected)) row.focus({ preventScroll: true });
  }, [deselect]);

  // Escape folds the open pathway back into the table, as a second press on
  // its row does. Not while a dialog is over it, nor from inside a field.
  const pathwayOpen = selectedPathway != null;
  useEffect(() => {
    if (!pathwayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [role="menu"]')) return;
      closeDetail();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pathwayOpen, closeDetail]);

  // Every (db, pathway) across the matrix's columns, ranked by the strongest
  // |NES| it reaches in any of them (precomputed per row, so the comparator
  // stays O(1) per comparison).
  const unifiedPathways = matrix.rows;

  const {
    filtered, displayed, setPage, pageSize, setPageSize, totalPages, safePage,
  } = usePathwayTable<UnifiedPathway>({
    rows: unifiedPathways,
    search: pathwaySearch,
    dbFilter: pathwayDBFilter,
    compare: byMaxAbsNES,
    initialPageSize: 50,
    selected: selectedPathway,
    onDeselect: deselect,
    // A pathway missing from the rows while columns are still arriving may be
    // in one of them: kept open while it passes the filters, until they land.
    rowsPending: matrix.pending > 0,
  });

  // The held selection is only an identity (db + pathway): it outlives a
  // switch to Genes, where columns may be added or removed, so its own `pops`
  // can be stale. Everything derived from the open pathway reads the CURRENT
  // row for that identity.
  const openPathway = useMemo<UnifiedPathway | null>(() => {
    if (!selectedPathway) return null;
    return unifiedPathways.find((p) => p.db === selectedPathway.db && p.pathway === selectedPathway.pathway) ?? null;
  }, [selectedPathway, unifiedPathways]);

  // The open pathway's leading-edge genes across the columns, most shared first.
  const leOverlap = useMemo<LeadingEdgeGene[]>(
    () => (openPathway ? leadingEdgeOverlap(matrix, openPathway) : []),
    [openPathway, matrix],
  );

  // Both workbooks' Metadata sheets record the QC ledger, which loads on the
  // first export (withExportEvidence). Both refuse while the host holds the
  // downloads back, however the press arrived: the buttons are disabled too,
  // but the file must not depend on that.
  //
  // A workbook holds only the matrix's columns. Every column asked for but
  // held out is recorded with its reason, so a file made for e9 and i23 with
  // i23's table unread is not mistaken for one made for e9 alone.
  const notInMatrix = matrix.absent.length === 0 ? {} : {
    columnsNotInMatrix: matrix.absent.map(({ column, reason }) => ({ key: column.key, label: column.label, reason })),
  };
  const exportPathwayExcel = () => !downloadsBlocked && runExport(() => withExportEvidence(() => {
    const rows = pathwayMatrixRows(matrix, filtered);
    const subject = columnsSubject(columns, popDataMap);
    return writeWorkbook(exportName(subject, ['pathway_compare'], 'xlsx'), [
      { name: 'PathwayCompare', rows },
      metadataSheet(exportProvenance('pathway_compare', subject, {
        search: pathwaySearch, dbFilter: { ...pathwayDBFilter }, rowCount: rows.length,
        rowSelection: 'Rows passing the database and search filters, ranked by the strongest |NES| in any column; paging does not limit the export.',
        ...notInMatrix,
      })),
    ]);
  }));

  const exportLeadingEdgeXLSX = () => openPathway && !downloadsBlocked && runLEExport(() => withExportEvidence(() => {
    const { genes, rawValues } = leadingEdgeSheets(matrix, openPathway, leOverlap, noun);
    const subject = columnsSubject(columns, popDataMap);
    return writeWorkbook(exportName(subject, ['compare_leadingedge', openPathway.pathway], 'xlsx'), [
      { name: 'LeadingEdgeGenes', rows: genes },
      { name: 'RawValues', rows: rawValues },
      metadataSheet(exportProvenance('compare_leadingedge', subject, {
        selectedPathway: { database: openPathway.db, pathway: openPathway.pathway },
        leadingEdgeGenes: leOverlap.length,
        ...notInMatrix,
      })),
    ]);
  }));

  // Size only: the button is a .btn (ExportButton's default), which owns its fill, hover and press.
  const btnStyle: CSSProperties = { fontSize: 11, padding: '2px 8px', border: '1px solid var(--border)', borderRadius: 3 };

  const shortLabel = (col: CompareColumn) => col.shortLabel ?? col.label;

  function renderPathwayDetail(p: UnifiedPathway) {
    const nDetected = reportingColumns(matrix, p);
    return (
      <div className="motion-reveal" style={{ padding: '12px 16px', fontFamily: FONT_SANS }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <DbPill db={p.db} fontSize={9} padding="1px 5px" borderRadius={2} />
              <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>{p.pathway}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
              Size: {p.size} genes · {nDetected} / {columns.length} {noun.plural} detected
            </div>
          </div>
          {/* .icon-x: the hover wash, press and focus ring every × shares. */}
          <button type="button" onClick={closeDetail} aria-label="Close pathway detail"
            className="icon-x" style={{ fontSize: 18, padding: '0 4px' }}>×</button>
        </div>

        {/* Two columns in both leading-edge views: the statistics on the left,
            and on the right the leading-edge header (title, tabs, scale,
            download) over the view's table. The header used to sit in a grid
            that collapsed to one column for "Gene profiles", which carried the
            tabs the reader had just pressed down the page and to the left. The
            charts, which need the full width, are a row of their own below. */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(420px, 480px) 1fr',
          gap: 20,
        }}>
          {/* Left: NES chart + stats */}
          <div>
            <div style={{
              fontSize: 11, fontWeight: 600, color: 'var(--text-muted)',
              marginBottom: 6, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
            }}>
              <span>NES across {noun.plural}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 400, fontFamily: FONT_MONO, fontSize: 10 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 11, height: 11, background: columns[0]?.color || '#4C78A8', borderRadius: 2, border: '0.5px solid var(--text-primary)' }} /> FDR &lt; {DEFAULT_FDR_CUTOFF}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 11, height: 11, background: '#CBD5E0', opacity: 0.5, borderRadius: 2 }} /> FDR ≥ {DEFAULT_FDR_CUTOFF}
                </span>
              </span>
            </div>
            {(() => {
              const bars = columns
                .map((col) => ({ col, data: p.pops[col.key] }))
                .filter((b): b is { col: CompareColumn; data: PathwayEntry } => !!b.data);
              if (!bars.length) return <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>No data for selected {noun.plural}.</div>;

              const maxNES = Math.max(...bars.map((b) => Math.abs(b.data.NES)), 0.5);
              // The label gutter grows with the longest column label: a
              // population id fits in 40px, a dataset accession does not.
              const longest = Math.max(0, ...bars.map((b) => shortLabel(b.col).length));
              const padL = Math.min(160, Math.max(40, 8 + 6.2 * longest));
              const barH = 22, gap = 4, padR = 130;
              const chartW = 400 + padL, chartH = bars.length * (barH + gap) + gap;
              const centerX = padL + (chartW - padL - padR) / 2;
              const scale = (chartW - padL - padR) / 2 / maxNES;

              return (
                <svg width={chartW} height={chartH} style={{ display: 'block', fontFamily: FONT_MONO }} role="img" aria-label="Pathway NES comparison chart">
                  <line x1={centerX} y1={0} x2={centerX} y2={chartH} stroke="var(--border-dark)" strokeWidth={0.5} />
                  {bars.map((b, i) => {
                    const y = gap + i * (barH + gap);
                    const w = Math.abs(b.data.NES) * scale;
                    const x = b.data.NES >= 0 ? centerX : centerX - w;
                    const isSig = isFdrSignificant(b.data.padj);
                    const barFill = isSig ? b.col.color : '#CBD5E0';
                    const barOp = isSig ? 1 : 0.22;
                    return (
                      <g key={b.col.key}>
                        <text x={padL - 4} y={y + barH / 2 + 4} fontSize={10} textAnchor="end"
                          fill={b.col.color} fontWeight={isSig ? 600 : 400}
                          opacity={isSig ? 1 : 0.75}>
                          {shortLabel(b.col)}
                        </text>
                        <rect x={x} y={y} width={w} height={barH}
                          fill={barFill} opacity={barOp} rx={2}
                          stroke={isSig ? 'var(--text-primary)' : 'none'} strokeWidth={isSig ? 0.8 : 0}>
                          <title>{b.col.label}: NES {fmtSigned(b.data.NES, 3)}, FDR {fmtFDR(b.data.padj)}{isSig ? ' (significant)' : ''}</title>
                        </rect>
                        <text x={b.data.NES >= 0 ? centerX + w + 5 : centerX + 5} y={y + barH / 2 + 4}
                          fontSize={9} textAnchor="start"
                          fill={isSig ? 'var(--text-primary)' : 'var(--text-muted)'}
                          fontWeight={isSig ? 600 : 400}>
                          {isSig ? '● ' : '○ '}{fmtSigned(b.data.NES, 2)} · FDR {fmtFDR(b.data.padj)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              );
            })()}

            {/* Per-column stats table */}
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
                Per-{noun.singular} statistics
              </div>
              <table style={{ fontSize: 10, fontFamily: FONT_MONO, borderCollapse: 'collapse', width: '100%' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    <th style={{ padding: '2px 6px', textAlign: 'left', color: 'var(--text-muted)', fontWeight: 500, textTransform: 'capitalize' }}>{noun.singular}</th>
                    <th style={{ padding: '2px 6px', textAlign: 'right', color: 'var(--text-muted)', fontWeight: 500 }}>NES</th>
                    <th style={{ padding: '2px 6px', textAlign: 'right', color: 'var(--text-muted)', fontWeight: 500 }}>p</th>
                    <th style={{ padding: '2px 6px', textAlign: 'right', color: 'var(--text-muted)', fontWeight: 500 }}>FDR</th>
                  </tr>
                </thead>
                <tbody>
                  {columns.map((col) => {
                    const d = p.pops[col.key];
                    const qc = col.qc;
                    const warn = qc && qc.is3v3 === false ? (
                      <span style={{ marginLeft: 4 }}>
                        <PopWarningBadge is3v3={false} nNormal={qc.nNormal} nObese={qc.nObese} samplesKept={qc.samplesKept} compact />
                      </span>
                    ) : null;
                    if (!d) return (
                      <tr key={col.key} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '2px 6px', color: col.color, fontWeight: 500 }}>{col.label}{warn}</td>
                        <td colSpan={3} style={{ padding: '2px 6px', textAlign: 'center', color: 'var(--text-muted)' }}>not detected</td>
                      </tr>
                    );
                    const isSig = isFdrSignificant(d.padj);
                    return (
                      <tr key={col.key} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '2px 6px', color: col.color, fontWeight: 500 }}>{col.label}{warn}</td>
                        <td style={{ padding: '2px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          color: d.NES > 0 ? UP_TEXT_COLOR : DOWN_TEXT_COLOR, fontWeight: 600 }}>
                          {fmtSigned(d.NES, 3)}
                        </td>
                        <td style={{ padding: '2px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtP(d.pval)}
                        </td>
                        <td style={{ padding: '2px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          color: isSig ? 'var(--text-primary)' : 'var(--text-muted)', fontWeight: isSig ? 600 : 400 }}>
                          {fmtFDR(d.padj)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Leading-edge (tabs) */}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 8px', marginBottom: 6 }}>
              {/* The same words in both views, so the tabs beside it never
                  shift; what a view leaves out is said under its table. */}
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>
                Leading-edge genes ({leOverlap.length})
              </span>
              {/* A tab list like every other (common/tabList): arrow keys move
                  between the tabs, and the underline is the list's sliding
                  indicator (motion.css). */}
              <div role="tablist" aria-label="Leading-edge view" className="motion-indicator" ref={leTabs} style={{ display: 'flex', gap: 4 }}>
                {LE_VIEWS.map((v, index) => (
                  <button key={v} type="button" {...leTabList.tabProps(v, index)} onClick={() => setLeView(v)}
                    className={leView === v ? 'tab-btn tab-btn--active' : 'tab-btn'}
                    style={{ fontSize: 10, padding: '1px 7px 3px' }}>
                    <span className="bold-stable" data-text={LE_VIEW_LABELS[v]}>{LE_VIEW_LABELS[v]}</span>
                  </button>
                ))}
              </div>
              {/* The workbook holds the leading edge whichever view shows it,
                  so its download is on both; the scale only concerns the
                  charts. Its place is kept in the Overlap view (hidden, and
                  out of reach), so the row is the same height in both and
                  the tabs do not shift by the difference. */}
              <span style={{ marginLeft: 'auto', display: 'inline-flex', visibility: leView === 'genes' ? undefined : 'hidden' }}
                aria-hidden={leView === 'genes' ? undefined : true} inert={leView === 'genes' ? undefined : true}>
                <ChartScaleToggle />
              </span>
              <ExportButton onClick={exportLeadingEdgeXLSX} busy={exportingLE} done={exportedLE} busyLabel="Preparing…"
                disabled={Boolean(downloadsBlocked)}
                title={downloadsBlocked ?? "Download the leading-edge genes' statistics across the compared columns as Excel"}
                style={{ fontSize: 10, padding: '1px 7px', border: '1px solid var(--border)', borderRadius: 3 }}>
                Download Excel
              </ExportButton>
            </div>

            {leView === 'overlap' ? (
              <div key="overlap" className="motion-fade" {...leTabList.panelProps}>
              <div style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10, fontFamily: FONT_MONO }}>
                  <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-panel)' }}>
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: '2px 4px', textAlign: 'left' }}>Gene</th>
                      <th style={{ padding: '2px 4px', textAlign: 'center' }}>{noun.short}</th>
                      {columns.map((col) => (
                        <th key={col.key} title={col.label} style={{ padding: '2px 4px', textAlign: 'center', color: col.color, fontSize: 9 }}>{shortLabel(col)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {leOverlap.slice(0, OVERLAP_CAP).map(({ gene, count, pops }) => (
                      <tr key={gene} style={{ borderBottom: '1px solid var(--border)', background: count >= nDetected ? 'var(--row-selected)' : 'transparent' }}>
                        <td style={{ padding: '2px 4px' }}>{gene}</td>
                        <td style={{ padding: '2px 4px', textAlign: 'center', fontWeight: 600 }}>{count}/{nDetected}</td>
                        {columns.map((col) => (
                          <td key={col.key} style={{ padding: '2px 4px', textAlign: 'center' }}>
                            {pops.includes(col.key) ? '●' : '–'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {leOverlap.length > OVERLAP_CAP && (
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 4 }}>
                  The first {OVERLAP_CAP} of {leOverlap.length} genes, by how many {noun.plural} share them. The download lists them all.
                </div>
              )}
              </div>
            ) : (
              // Each gene's statistics in every column, beside the pathway's
              // own; its charts follow below, at full width.
              <div key="genes" className="motion-fade" {...leTabList.panelProps}>
                {geneSummary(nDetected)}
              </div>
            )}
          </div>
        </div>

        {leView === 'genes' && (
              <section key="profiles" className="motion-fade" aria-label="Gene profiles" style={{ marginTop: 16 }}>
                {(() => {
                  const profile = ({ gene, count, pops: inPops }: LeadingEdgeGene) => {
                    const inColumns = columns.filter((col) => inPops.includes(col.key));
                    return (
                      <div key={gene} style={{ marginBottom: 16 }}>
                        <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4,
                          fontFamily: FONT_MONO, display: 'flex', alignItems: 'center', gap: 8 }}>
                          {gene}
                          <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 10 }}>
                            ({count}/{nDetected} {noun.plural})
                          </span>
                        </div>
                        <div style={{ display: 'grid',
                          gridTemplateColumns: `repeat(${inColumns.length}, minmax(220px,1fr))`,
                          gap: 8 }}>
                          {inColumns.map((col) => {
                            const pd = popDataMap[col.key];
                            return pd ? (
                              <BarSEMChart key={col.key} gene={ownSpelling(matrix, col, gene)}
                                popData={pd}
                                popLabel={col.chartLabel ?? col.label} />
                            ) : null;
                          })}
                        </div>
                      </div>
                    );
                  };
                  // The profiles past the cap arrive as one group, faded in
                  // together rather than row by row.
                  return (
                    <>
                      {leOverlap.slice(0, PROFILE_CAP).map(profile)}
                      {showAllProfiles && leOverlap.length > PROFILE_CAP && (
                        <div className="motion-fade">{leOverlap.slice(PROFILE_CAP).map(profile)}</div>
                      )}
                    </>
                  );
                })()}
                {leOverlap.length > PROFILE_CAP && (
                  <button type="button" className="btn" onClick={() => setShowAllProfiles((v) => !v)} aria-expanded={showAllProfiles}
                    style={{ fontSize: 11, padding: '4px 12px', margin: '4px 0 10px' }}>
                    {showAllProfiles ? `Show the first ${PROFILE_CAP} gene profiles` : `Show all ${leOverlap.length} gene profiles`}
                  </button>
                )}
              </section>
        )}
      </div>
    );
  }

  /** Every leading-edge gene's statistics in every column: the Gene profiles view's table. */
  function geneSummary(nDetected: number) {
    return (
      <>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', margin: '0 0 4px' }}>
          Gene summary
        </div>
        {/* Bounded like the Overlap table it replaces, so switching views
            does not change the height of the row the two columns share. */}
        <div style={{ border: '1px solid var(--border)', overflow: 'auto', maxHeight: 320 }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 10, fontFamily: FONT_MONO, whiteSpace: 'nowrap' }}>
            <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-panel)' }}>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '3px 6px', textAlign: 'left', color: 'var(--text-muted)', fontWeight: 500 }}>Gene</th>
                <th style={{ padding: '3px 6px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: 500 }}>{noun.short}</th>
                {columns.map((col) => (
                  <Fragment key={col.key}>
                    <th style={{ padding: '3px 6px', textAlign: 'right', color: col.color, fontWeight: 500 }}>{shortLabel(col)} log₂FC</th>
                    <th style={{ padding: '3px 6px', textAlign: 'right', color: col.color, fontWeight: 500 }}>{shortLabel(col)} p</th>
                    <th style={{ padding: '3px 6px', textAlign: 'right', color: col.color, fontWeight: 500 }}>{shortLabel(col)} FDR</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {leOverlap.map(({ gene, count }) => (
                <tr key={gene} style={{ borderBottom: '1px solid var(--border)',
                  background: count >= nDetected ? 'var(--row-selected)' : 'transparent' }}>
                  <td style={{ padding: '3px 6px' }}>{gene}</td>
                  <td style={{ padding: '3px 6px', textAlign: 'center', fontWeight: 600 }}>{count}/{nDetected}</td>
                  {columns.map((col) => {
                    const de = cellDE(compareCell(col, popDataMap, gene));
                    const lfc = de?.logFC ?? null;
                    return (
                      <Fragment key={col.key}>
                        <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                          color: lfc != null ? (lfc > 0 ? UP_TEXT_COLOR : DOWN_TEXT_COLOR) : 'var(--text-muted)', fontWeight: lfc != null ? 600 : 400 }}>
                          {lfc != null ? fmtSigned(lfc, 3) : '–'}
                        </td>
                        <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtP(de?.PValue)}
                        </td>
                        <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtFDR(de?.FDR)}
                        </td>
                      </Fragment>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  // The columns held out for good are named above the matrix, never shown as
  // a column of dashes. One still on its way is not named: that is a wait, and
  // the host's loading line says so.
  const absentNote = matrix.absent.length > 0 && <AbsentNote matrix={matrix} onRetry={onRetry} />;

  if (columns.length === 0) {
    return (
      <div ref={viewRoot} tabIndex={-1} className="focus-handoff" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
        {absentNote}
        {matrix.pending > 0
          // Still arriving: a wait, said as one, and only if it lasts.
          ? <EmptyState style={{ flex: 1 }} title={<span className="motion-delayed">Loading pathway results…</span>} />
          // "Has no enrichment results" is a claim about a table that was
          // read; a column that failed to load says only that, in the note.
          : matrix.absent.every((a) => a.reason === 'no enrichment results')
            ? <EmptyState style={{ flex: 1 }} title={`None of the selected ${noun.plural} includes pathway enrichment.`} />
            : <EmptyState style={{ flex: 1 }} title="No pathway results to compare." hint={`The note above says why each ${noun.singular} is left out.`} />}
      </div>
    );
  }

  return (
    <div ref={viewRoot} tabIndex={-1} className="focus-handoff" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {absentNote}
      {/* Pathway search — own fixed row so DB filters / pagination never push it around */}
      <div style={{ flexShrink: 0, padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 12, minHeight: 27 }}>
        {/* The single-track Pathway Explorer's field: a search input (with the
            browser's own clear ×), the shared .input and its orange focus. */}
        <input
          type="search"
          className="input"
          value={pathwaySearch}
          onChange={(e) => setPathwaySearch(e.target.value)}
          placeholder="Search pathways…"
          aria-label="Search pathways"
          style={{ width: '100%', maxWidth: 360, padding: '4px 8px', fontSize: 12, fontFamily: FONT_SANS, border: '1px solid var(--border-dark)', borderRadius: 4 }}
        />
        {/* "Cleared filters · Undo", beside the filter it put back: on this
            row, which is always there, so its coming and going moves no row
            of the table. */}
        {undo.notice}
      </div>
      {/* DB filters + pagination — the shared toolbar; this view adds no controls
          of its own between them, so it passes no children. */}
      <PathwayToolbar
        dbFilter={pathwayDBFilter}
        onDatabaseToggle={setDatabaseEnabled}
        pageSize={pageSize}
        setPageSize={setPageSize}
        setPage={setPage}
        totalPages={totalPages}
        safePage={safePage}
        total={filtered.length}
        actions={
          <ExportButton onClick={exportPathwayExcel} busy={exporting} done={exported} busyLabel="Preparing…" style={btnStyle}
            disabled={Boolean(downloadsBlocked) || filtered.length === 0}
            title={downloadsBlocked ?? (filtered.length === 0 ? 'No pathways to download with these filters' : undefined)}>
            Download Excel
          </ExportButton>
        }
      />

      {/* Pathway comparison table — full-width with inline accordion row when selected */}
      <div ref={tableScroll} style={{ flex: 1, overflow: 'auto' }}>
        {unifiedPathways.length === 0 ? (
          <EmptyState title={`None of the selected ${noun.plural} includes pathway enrichment.`} />
        ) : displayed.length === 0 ? (
          <EmptyState
            title="No pathways match these filters."
            action={<button type="button" className="inline-action" onClick={clearFilters}>Clear filters</button>}
          />
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: FONT_MONO }}>
            <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-panel)', zIndex: 2 }}>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '4px 6px', textAlign: 'left', fontSize: 10, color: 'var(--text-muted)' }}>Pathway</th>
                <th style={{ padding: '4px 4px', textAlign: 'center', fontSize: 10, color: 'var(--text-muted)' }}>DB</th>
                {columns.map((col) => (
                  <Fragment key={col.key}>
                    <th title={col.label} style={{ padding: '4px 4px', textAlign: 'right', fontSize: 10, borderBottom: `2px solid ${col.color}`, whiteSpace: 'nowrap' }}>
                      {shortLabel(col)} NES
                    </th>
                    <th style={{ padding: '4px 4px', textAlign: 'right', fontSize: 10, borderBottom: `2px solid ${col.color}` }}>
                      FDR
                    </th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayed.map((p) => {
                const isSel = selectedPathway?.pathway === p.pathway && selectedPathway?.db === p.db;
                return (
                  <Fragment key={`${p.db}:${p.pathway}`}>
                    <tr onClick={(e) => selectFromRow(e.currentTarget, isSel ? null : p)}
                      // Reachable and openable from the keyboard: Tab to the
                      // row, Enter or Space opens (or closes) its detail below.
                      // hover-row supplies the hover wash and focus outline.
                      className="hover-row"
                      tabIndex={0}
                      aria-selected={isSel}
                      aria-expanded={isSel}
                      {...{ [ROW_ATTR]: '' }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key !== 'Enter' && e.key !== ' ') return;
                        e.preventDefault();
                        selectFromRow(e.currentTarget, isSel ? null : p);
                      }}
                      style={{
                        borderBottom: isSel ? 'none' : '1px solid var(--border)',
                        cursor: 'pointer',
                        background: isSel ? 'var(--chip-bg)' : undefined,
                      }}>
                      <td style={{ padding: '3px 6px', maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={p.pathway} data-open={isSel || undefined}>
                        {/* Points right when folded, down when the detail is open below. */}
                        <span aria-hidden="true" className="motion-chevron motion-chevron--side"
                          style={{ fontSize: 9, color: 'var(--text-muted)', marginRight: 5 }}>▾</span>
                        <span>{p.pathway}</span>
                      </td>
                      <td style={{ padding: '3px 4px', textAlign: 'center' }}>
                        <DbPill db={p.db} fontSize={9} padding="0 4px" borderRadius={2} />
                      </td>
                      {columns.map((col) => {
                        const d = p.pops[col.key];
                        return (
                          <Fragment key={col.key}>
                            <td style={{
                              padding: '3px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                              color: d ? (d.NES > 0 ? UP_TEXT_COLOR : DOWN_TEXT_COLOR) : 'var(--text-muted)',
                              fontWeight: d && isFdrSignificant(d.padj) ? 600 : 400,
                            }}>
                              {d ? fmtSigned(d.NES, 3) : '–'}
                            </td>
                            <td style={{ padding: '3px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text-muted)' }}>
                              {d ? fmtFDR(d.padj) : '–'}
                            </td>
                          </Fragment>
                        );
                      })}
                    </tr>
                    {isSel && (
                      <tr>
                        <td colSpan={2 + columns.length * 2}
                          style={{
                            padding: 0, background: 'var(--chip-bg)',
                            borderTop: '2px solid var(--color-selected)',
                            borderBottom: '1px solid var(--border)',
                          }}>
                          {renderPathwayDetail(p)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
});

/**
 * "Not in this matrix: e9 (failed to load) · …" — every column held out for
 * good and why, the first few by name and the rest behind "and N more", a
 * disclosure a tap or the keyboard opens (a tooltip alone reached neither),
 * with the shared turning chevron so its state shows. A column whose
 * enrichment table was not read has a ready track, so no failed-load alert
 * offers it a retry: the note does.
 */
function AbsentNote({ matrix, onRetry }: { matrix: ComparePathwayMatrix; onRetry: () => void }) {
  const parts = matrix.absent.map(({ column, reason }) => `${column.label} (${reason})`);
  const named = parts.slice(0, ABSENT_NAMED);
  const rest = parts.slice(ABSENT_NAMED);
  const retries = matrix.absent.flatMap((a) => (a.retry ? [a.retry] : []));
  return (
    // Focusable from script only: where Try again hands focus when it goes.
    <div role="status" data-absent-note tabIndex={-1} className="focus-handoff"
      style={{ flexShrink: 0, padding: '8px 16px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)',
        fontSize: 11, color: COLOR_WARNING_TEXT, lineHeight: 1.5 }}>
      Not in this matrix: {named.join(' · ')}
      {retries.length > 0 && (
        <>
          {' '}
          <button type="button" className="inline-action" data-absent-retry
            onClick={() => { onRetry(); for (const retry of retries) retry(); }}
            aria-label={retries.length === 1 ? 'Try reading the enrichment table again' : `Try reading the ${retries.length} enrichment tables again`}>
            Try again
          </button>
        </>
      )}
      {rest.length > 0 && (
        <details style={{ marginTop: 2 }}>
          <summary className="disclosure-summary">
            <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>
            and {rest.length} more
          </summary>
          <div>{rest.join(' · ')}</div>
        </details>
      )}
    </div>
  );
}
