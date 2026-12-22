// The genes half of a side-by-side comparison: one bar chart per column for
// every selected gene, and the summary table underneath.
//
// Extracted from the Compare tab so the compare-set view — whose columns are
// studies rather than populations — draws the identical grid and table. The
// two differences it needed are props: a leading TALLY column, and columns
// that may be `unavailable` (still loading, failed, or naming a track the
// dataset lacks). Such a column renders its reason; it must never render "No
// detected expression", which is a claim about data nobody has read.

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { pToStar, fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { BarSEMChart } from '../gene-explorer/BarSEMChart';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { IdentityLabel } from '../common/IdentityLabel';
import { LoadFailed } from '../common/LoadFailed';
import { Spinner } from '../common/Spinner';
import { EmptyState } from '../common/EmptyState';
import { ChartScaleToggle } from '../common/ChartScaleToggle';
import { ExportButton } from '../common/ExportButton';
import { useChartScale } from '../common/chartScaleStore';
import { scaleNamePart } from '../utils/chartScale';
import { useExportAction } from '../utils/exportAction';
import { usePresence } from '../common/motion';
import { withExportEvidence } from '../utils/lazyExport';
import { columnsSubject, exportName } from '../utils/exportProvenance';
import { directionTextColor } from '../statistics/direction';
import { COLOR_WARNING_TEXT, FONT_MONO, FONT_SANS } from '../styles/constants';
import type { Direction, PopData } from '../types';
import { ColumnName } from './ColumnName';
import type { CompareColumn } from './compareColumns';
import { cellDE, compareCell, effectTextColor, type UnavailableStatus } from './compareCell';
import { tallyGene } from './compareSummary';
import { useSymbolRenames } from '../data/useSymbolRenames';
import type { SymbolRenames } from '../data/symbolRenames';
import { EXPORT_IGNORE_ATTR, chartTileExport, saveChartPng, saveChartSvg, saveElementPng, untilChartsDrawn } from './compareFigureExport';
import { DownloadIcon, DownloadMenu } from './DownloadMenu';
import './compare.css';

interface CompareGenesViewProps {
  columns: readonly CompareColumn[];
  /** Keyed by `column.key`. */
  popDataMap: Record<string, PopData | null>;
  selectedGenes: readonly string[];
  onRemoveGene: (gene: string) => void;
  /** Lead the summary table with a per-gene tally of significant columns. */
  showTally?: boolean;
  /** Right slot of the summary table's header — the export button. */
  summaryActions?: ReactNode;
  /** A muted note above the grid (the cross-study unit caveat). */
  caveat?: ReactNode;
  emptyState: { title: string; hint: string };
  /** Offer figure downloads: a menu on each chart tile (PNG / SVG) and a PNG
   *  of each gene's row. Off by default so a view opts in. */
  chartDownloads?: boolean;
  /**
   * Why the figure downloads here must wait, when they must; undefined when
   * they may run. A host that draws this view from a deferred copy of its
   * selection passes it while the copy is behind (CompareTab): a download
   * taken then would write a column the reader has just removed. Each button
   * is disabled, says this, and its handler refuses.
   */
  downloadsBlocked?: string;
  /**
   * 'fill' (default): the chart grid scrolls inside the space the parent gives
   * it and the summary table is a short footer under it. 'flow': both take
   * their natural height and the PARENT scrolls, for phones and short
   * windows, where a fixed footer and fixed toolbars left the charts a sliver.
   * 'docked': the parent scrolls too, with whatever it has above the charts,
   * and the summary table stays at the bottom of it (the compare set, whose
   * volcano left the charts a sliver on a laptop).
   */
  layout?: 'fill' | 'flow' | 'docked';
  /**
   * 'wide' (default): one row per gene, four cells per column across — right
   * for a handful of studies, and where the compare-set tally leads each row.
   * 'long': one row per gene × column, read DOWN, so sixty populations are a
   * list you scroll rather than 240 cells you scroll sideways past.
   */
  summaryLayout?: 'wide' | 'long';
  /** Whether the summary table starts open (default) or as a bar to expand. */
  summaryStartsOpen?: boolean;
  /** What one column is, as the dataset names it: "Population" unless told otherwise. */
  columnHeading?: string;
}

/** The attribute each gene's block of charts carries, for whole-grid export. */
export const GENE_BLOCK_ATTR = 'data-compare-gene';
/** The attribute each drawn chart tile carries (its column key), for per-chart export. */
export const TILE_ATTR = 'data-compare-tile';

const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
};

const UNAVAILABLE_LABEL: Record<UnavailableStatus, string> = {
  loading: 'Loading…',
  failed: 'Could not load',
  'unknown-track': 'Track not in this study',
};

/** A chart's caption: the column, and the comparison it shows where that is the column's own. */
function tileLabel(col: CompareColumn): string {
  const label = col.chartLabel ?? col.label;
  return col.contrast ? `${label} · ${col.contrast}` : label;
}

/** The colour of a tally's up or down count: a count of none is no result. */
const tallyColor = (direction: Direction, count: number) => directionTextColor(direction, count > 0 ? 'fdr' : 'none');

/** The table text for a column that has no data to show, and why: the tile's words, in a cell. */
function unavailableText(status: UnavailableStatus): string {
  return status === 'failed' ? 'could not load' : status === 'loading' ? 'loading…' : 'not in this study';
}

// The first cell of every row stays put while the rest scroll: twelve studies
// at four cells each is wider than any screen, and a gene name that scrolls
// away leaves a row of numbers nobody can attribute.
const STICKY_FIRST = {
  position: 'sticky' as const, left: 0, zIndex: 1,
  background: 'var(--bg-panel)', boxShadow: '1px 0 0 var(--border)',
};

/** A column of figures, its header included: both end at the same edge. */
const NUMERIC: CSSProperties = { textAlign: 'right' };

// A figure is one word: "2.6e-5" would otherwise break after its hyphen.
const WIDE_FIGURE: CSSProperties = {
  ...NUMERIC, padding: '3px 4px', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)',
};

// How many genes get a row of bar charts before the grid asks first. A
// volcano's "Add all N" can hand over a few hundred genes at once, and a
// chart per gene per column unbounded freezes the page — the same cap the
// pathway view puts on its gene profiles. The summary table below is not
// capped: a row of numbers is cheap, and it is the table that answers the
// question a list that long asks.
const CHART_CAP = 50;

/**
 * Memoised: its host re-renders for things this view does not draw (a tick in
 * the population picker, a population still loading), and a grid of charts is
 * the most expensive thing on the page to draw again for nothing. So a host
 * passes props that keep their identity while their content is the same.
 */
export const CompareGenesView = memo(function CompareGenesView({
  columns, popDataMap, selectedGenes, onRemoveGene, showTally = false, summaryActions, caveat, emptyState,
  chartDownloads = false, downloadsBlocked, layout = 'fill', summaryLayout = 'wide', summaryStartsOpen = true,
  columnHeading = 'Population',
}: CompareGenesViewProps) {
  const long = summaryLayout === 'long';
  const noun = `this ${columnHeading.toLowerCase()}`;
  // A study that stores a gene under a renamed symbol (Gm8773 for Fam237b) is
  // measured under that symbol once the rename table arrives (compareCell).
  const renames = useSymbolRenames();
  const [showAllCharts, setShowAllCharts] = useState(false);
  // The summary table folds away so the charts can have the room; the
  // numbers it holds are also in the Excel/CSV download. A view may start it
  // folded, as the Compare tab does: the charts are what it opens for.
  const [tableOpen, setTableOpen] = useState(summaryStartsOpen);
  const nRows = selectedGenes.length * columns.length;
  const flow = layout === 'flow';
  const docked = layout === 'docked';
  // A fresh selection gets the cap back: "show all" was an answer about the
  // list that asked, not a standing preference.
  const nGenes = selectedGenes.length;
  useEffect(() => { if (nGenes <= CHART_CAP) setShowAllCharts(false); }, [nGenes]);
  const chartGenes = showAllCharts ? selectedGenes : selectedGenes.slice(0, CHART_CAP);

  // A gene removed from its own row's × takes that × with it. The focus goes
  // to the × of the row that moved into its place, else the last row's, else
  // the gene search: never to the page. Read on the render after the press.
  const gridRef = useRef<HTMLDivElement>(null);
  const removedAt = useRef<number | null>(null);
  const removeFromRow = (gene: string, fromFocus: boolean) => {
    removedAt.current = fromFocus ? selectedGenes.indexOf(gene) : null;
    onRemoveGene(gene);
  };
  useLayoutEffect(() => {
    const at = removedAt.current;
    removedAt.current = null;
    if (at === null) return;
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-remove-gene]');
    const next = (buttons?.length ? buttons[Math.min(at, buttons.length - 1)] : null)
      ?? document.querySelector<HTMLElement>('.gene-picker input[aria-label="Search gene"]');
    next?.focus({ preventScroll: true });
  });

  const geneBlock = (gene: string, row: number) => (
    // The block is what a gene's PNG captures: its name and every tile,
    // minus the buttons marked EXPORT_IGNORE_ATTR.
    <div key={gene} {...{ [GENE_BLOCK_ATTR]: gene }} style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span style={{ fontWeight: 600, fontSize: 13, fontFamily: FONT_MONO }}>{gene}</span>
        <button type="button" aria-label={`Remove ${gene}`} title={`Remove ${gene}`} data-remove-gene=""
          onClick={(e) => removeFromRow(gene, document.activeElement === e.currentTarget)}
          {...{ [EXPORT_IGNORE_ATTR]: '' }} className="icon-x"
          style={{ fontSize: 16, padding: '0 2px' }}>×</button>
        {chartDownloads && <GeneRowPngButton gene={gene} columns={columns} popDataMap={popDataMap} blocked={downloadsBlocked} />}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6 }}>
        {columns.map((col) => {
          const cell = compareCell(col, popDataMap, gene, renames);
          if (cell.kind === 'measured') {
            const { pd, de } = cell;
            // The column's own spelling of the gene, so a mouse column
            // captions its bars Pomc while the row is headed POMC.
            return <ChartTile key={col.key} col={col} pd={pd} gene={de.gene} pValue={de.PValue} downloads={chartDownloads} blocked={downloadsBlocked} />;
          }
          const status = cell.kind === 'unavailable' ? cell.status : undefined;
          return (
            <div key={col.key} style={{
              borderTop: `2px solid ${col.color}`,
              height: 180,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--bg-app)',
              borderRadius: 4,
              gap: 6,
              padding: '0 12px',
              textAlign: 'center',
            }}>
              <IdentityLabel color={col.color} style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', textAlign: 'left' }}>
                {tileLabel(col)}
              </IdentityLabel>
              {status === 'loading' ? (
                <span className="motion-delayed"><Spinner size={12} label={UNAVAILABLE_LABEL.loading} /></span>
              ) : cell.kind === 'unavailable' && status === 'failed' && row === 0 ? (
                // In the first gene's row only: the same alert and button down
                // fifty rows would say one failure fifty times.
                <LoadFailed what={noun} className="compare-tile-failed" onRetry={col.unavailable?.retry}
                  detail={cell.message === UNAVAILABLE_LABEL.failed ? undefined : cell.message} />
              ) : status ? (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {status === 'failed' ? `Could not load ${noun}.` : UNAVAILABLE_LABEL[status]}
                </span>
              ) : (
                <span style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No detected expression
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      {/* Bar chart comparison grid */}
      <div ref={gridRef} style={flow ? { flexShrink: 0, padding: 8 }
        : docked ? { flex: '1 0 auto', padding: 8 }
          : { flex: 1, minHeight: 0, overflowY: 'auto', padding: 8 }}>
        {(caveat || selectedGenes.length > 0) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px 16px', marginBottom: 8 }}>
            {caveat && (
              <div style={{ fontSize: 11, color: 'var(--text-muted)', margin: '2px 4px', flex: '1 1 320px', maxWidth: '110ch', lineHeight: 1.5 }}>
                {caveat}
              </div>
            )}
            {/* Above the grid rather than in the page header: the scale is a fact
                about these bars, and the columns here are often a MIX of units, so
                it wants to sit where the axis it changes is visible. */}
            {selectedGenes.length > 0 && <ChartScaleToggle style={{ marginLeft: 'auto' }} />}
          </div>
        )}
        {selectedGenes.length === 0 ? (
          <EmptyState style={{ height: '100%' }} title={emptyState.title} hint={emptyState.hint} />
        ) : (
          <>
            {chartGenes.slice(0, CHART_CAP).map(geneBlock)}
            {/* The charts past the cap, shown on request, arrive as one group. */}
            {chartGenes.length > CHART_CAP && (
              <div className="motion-fade">{chartGenes.slice(CHART_CAP).map((gene, i) => geneBlock(gene, CHART_CAP + i))}</div>
            )}
          </>
        )}
        {selectedGenes.length > CHART_CAP && (
          <button type="button" className="btn" onClick={() => setShowAllCharts((v) => !v)} aria-expanded={showAllCharts}
            style={{ fontSize: 11, padding: '4px 12px', margin: '4px 0 10px' }}>
            {showAllCharts
              ? `Show the first ${CHART_CAP} charts only`
              : `Show charts for all ${selectedGenes.length} genes (first ${CHART_CAP} shown; the table below lists every gene)`}
          </button>
        )}
      </div>

      {/* Summary table */}
      {selectedGenes.length > 0 && (
        <div className={docked ? 'compare-summary-dock' : undefined} style={flow ? {
          flexShrink: 0, borderTop: '1px solid var(--border)', padding: '4px 8px 8px', background: 'var(--bg-panel)',
        } : {
          // Capped by the viewport too: 200px of a 500px-tall panel was 40% of it.
          flexShrink: 0, borderTop: '1px solid var(--border)', padding: '4px 8px', background: 'var(--bg-panel)',
          // A long table is many short rows; opened on request, it may take
          // half the panel, scrolling under its own sticky header.
          maxHeight: tableOpen ? (long ? 'min(420px, 50vh)' : 'min(200px, 30vh)') : undefined,
          // The wide one scrolls both ways, so it has a pane of its own under
          // the title row: its header holds only inside what scrolls.
          ...(long ? { overflowY: 'auto' } : { display: 'flex', flexDirection: 'column' }),
        }}>
          <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: tableOpen ? 4 : 0 }}>
            <button type="button" onClick={() => setTableOpen((v) => !v)} aria-expanded={tableOpen}
              title={tableOpen ? 'Hide the summary table to give the charts more room' : 'Show the summary table'}
              // .text-action: no fill of its own, an underline on hover, the shared focus ring.
              className="text-action"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 0',
                fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)', fontFamily: FONT_SANS,
              }}>
              <span aria-hidden="true" className="motion-chevron motion-chevron--side" style={{ width: 8, textAlign: 'center' }}>▾</span>
              Compare summary
              <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                {long
                  ? ` · ${nRows} row${nRows === 1 ? '' : 's'} (${selectedGenes.length} gene${selectedGenes.length === 1 ? '' : 's'} × ${columns.length})`
                  : ` · ${selectedGenes.length} gene${selectedGenes.length === 1 ? '' : 's'}`}
                {tableOpen ? '' : ' — show'}
              </span>
            </button>
            {summaryActions}
          </div>
          {tableOpen && long && <div className="motion-reveal compare-long-scroll"><LongSummaryTable columns={columns} popDataMap={popDataMap} genes={selectedGenes} renames={renames} columnHeading={columnHeading} /></div>}
          {tableOpen && !long && <div className="motion-reveal compare-wide-scroll">
            <table style={{ width: '100%', minWidth: 'max-content', borderCollapse: 'separate', borderSpacing: 0, fontSize: 11, fontFamily: FONT_MONO }}>
              <thead>
                <tr>
                  <th style={{ ...STICKY_FIRST, padding: '3px 6px', textAlign: 'left', verticalAlign: 'bottom', borderBottom: '1px solid var(--border)' }}>Gene</th>
                  {showTally && (
                    <th
                      title="A tally of per-study FDR < 0.05 calls. Each FDR was computed within its own study; this is a count, not a combined test."
                      style={{ padding: '3px 6px', textAlign: 'center', verticalAlign: 'bottom', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}
                    >
                      Sig. (tally)
                    </th>
                  )}
                  {columns.map((col) => (
                    <th key={col.key} colSpan={4}
                      style={{ padding: '3px 6px', textAlign: 'center', verticalAlign: 'bottom', borderBottom: `2px solid ${col.color}`, whiteSpace: 'nowrap' }}>
                      <ColumnName col={col} />
                    </th>
                  ))}
                </tr>
                <tr style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  <th style={{ ...STICKY_FIRST, borderBottom: '1px solid var(--border)' }} />
                  {showTally && <th style={{ borderBottom: '1px solid var(--border)' }} />}
                  {columns.map((col) => (
                    <Fragment key={col.key}>
                      <th style={{ ...NUMERIC, padding: '2px 4px', borderBottom: '1px solid var(--border)' }}>log₂FC</th>
                      <th style={{ ...NUMERIC, padding: '2px 4px', borderBottom: '1px solid var(--border)' }}>p</th>
                      <th style={{ ...NUMERIC, padding: '2px 4px', borderBottom: '1px solid var(--border)' }}>FDR</th>
                      <th style={{ padding: '2px 4px', borderBottom: '1px solid var(--border)' }}>Stars</th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {selectedGenes.map((gene) => {
                  const cells = columns.map((col) => compareCell(col, popDataMap, gene, renames));
                  const tally = showTally ? tallyGene(cells) : null;
                  return (
                    <tr key={gene}>
                      <td style={{ ...STICKY_FIRST, padding: '3px 6px', fontWeight: 500, borderBottom: '1px solid var(--border)' }}>{gene}</td>
                      {tally && (
                        <td style={{ padding: '3px 6px', textAlign: 'center', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)' }}>
                          {tally.detected === 0 ? '–' : (
                            <>
                              {`sig ${tally.sig}/${tally.detected}`}
                              <span style={{ color: 'var(--text-muted)' }}> · </span>
                              <span style={{ color: tallyColor('up', tally.up) }}>▲{tally.up}</span>
                              {' '}
                              <span style={{ color: tallyColor('down', tally.down) }}>▼{tally.down}</span>
                            </>
                          )}
                        </td>
                      )}
                      {cells.map((cell) => {
                        const { key } = cell.column;
                        if (cell.kind === 'unavailable') {
                          return (
                            <td key={key} colSpan={4} style={{
                              padding: '3px 4px', textAlign: 'center', borderBottom: '1px solid var(--border)',
                              color: cell.status === 'failed' ? COLOR_WARNING_TEXT : 'var(--text-muted)',
                              fontStyle: 'italic',
                            }}>
                              {unavailableText(cell.status)}
                            </td>
                          );
                        }
                        const de = cellDE(cell);
                        return (
                          <Fragment key={key}>
                            <td style={{ ...WIDE_FIGURE, color: de ? effectTextColor(de.logFC, de.FDR) : undefined }}>
                              {de ? fmtSigned(de.logFC, 3) : '–'}
                            </td>
                            <td style={WIDE_FIGURE}>{de ? fmtP(de.PValue) : '–'}</td>
                            <td style={{ ...WIDE_FIGURE, color: 'var(--text-muted)' }}>{de && de.FDR != null ? fmtFDR(de.FDR) : '–'}</td>
                            <td style={{ padding: '3px 4px', textAlign: 'center', borderBottom: '1px solid var(--border)' }}>{de ? pToStar(de.PValue) : '–'}</td>
                          </Fragment>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}
        </div>
      )}
    </>
  );
});

// ── Long summary table ──────────────────────────────────────────────────────

/**
 * The summary read down: a block per gene, a row per population. The gene is
 * named once, in a cell as tall as its block, where its name follows the rows
 * as they scroll (compare.css .compare-long); a heavier rule separates blocks.
 * So a row of a long block can always be attributed, on a phone too. The
 * header stays in view: `top: 0` of the panel that scrolls the table, or, on
 * a narrow window, of the pane the table scrolls sideways in.
 */
function LongSummaryTable({ columns, popDataMap, genes, renames, columnHeading }: {
  columns: readonly CompareColumn[]; popDataMap: Record<string, PopData | null>; genes: readonly string[];
  renames: SymbolRenames | null; columnHeading: string;
}) {
  return (
    <table className="compare-long">
      <thead>
        <tr>
          <th className="compare-long-gene" style={{ textAlign: 'left' }}>Gene</th>
          <th style={{ textAlign: 'left' }}>{columnHeading}</th>
          <th style={NUMERIC}>log₂FC</th>
          <th style={NUMERIC}>p</th>
          <th style={NUMERIC}>FDR</th>
          <th style={{ textAlign: 'center' }}>Stars</th>
        </tr>
      </thead>
      {genes.map((gene) => (
        <tbody key={gene} data-summary-gene={gene}>
          {columns.map((col, i) => {
            const cell = compareCell(col, popDataMap, gene, renames);
            const de = cellDE(cell);
            return (
              <tr key={col.key}>
                {i === 0 && <td className="compare-long-gene" rowSpan={columns.length}><span>{gene}</span></td>}
                <td className="compare-long-name" title={col.chartLabel ?? col.label}>
                  <IdentityLabel color={col.color}>
                    <span style={{ fontWeight: 600 }}>{col.label}</span>
                    {col.chartLabel && col.chartLabel !== col.label && (
                      <span style={{ color: 'var(--text-muted)', fontFamily: FONT_SANS }}> {col.chartLabel.replace(col.label, '').trim()}</span>
                    )}
                  </IdentityLabel>
                </td>
                {cell.kind === 'unavailable' ? (
                  <td colSpan={4} style={{
                    textAlign: 'center', fontStyle: 'italic',
                    color: cell.status === 'failed' ? COLOR_WARNING_TEXT : 'var(--text-muted)',
                  }}>
                    {unavailableText(cell.status)}
                  </td>
                ) : (
                  <>
                    <td style={{ ...NUMERIC, color: de ? effectTextColor(de.logFC, de.FDR) : undefined }}>
                      {de ? fmtSigned(de.logFC, 3) : '–'}
                    </td>
                    <td style={NUMERIC}>{de ? fmtP(de.PValue) : '–'}</td>
                    <td style={{ ...NUMERIC, color: 'var(--text-muted)' }}>{de && de.FDR != null ? fmtFDR(de.FDR) : '–'}</td>
                    <td style={{ textAlign: 'center' }}>{de ? pToStar(de.PValue) : '–'}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

// ── Figure downloads ────────────────────────────────────────────────────────

const ICON_BTN: CSSProperties = {
  width: 24, height: 24, padding: 0, color: 'var(--text-muted)', border: '1px solid var(--border)', borderRadius: 4,
};

interface ChartTileProps {
  col: CompareColumn; pd: PopData; gene: string; pValue: number | null | undefined;
  downloads: boolean;
  /** Why this tile's downloads must wait (CompareGenesViewProps.downloadsBlocked). */
  blocked?: string;
}

/**
 * A tile draws the same chart for as long as these are the same. The column
 * is compared by what the tile reads from it, not by identity: the columns are
 * rebuilt whenever a population joins or leaves, and the tiles that stayed
 * must not be drawn again for it. `blocked` is compared too, so a tile's menu
 * follows the downloads being held and released; its chart is not drawn again
 * for that (see `chart` in ChartTile).
 */
function sameTile(a: ChartTileProps, b: ChartTileProps): boolean {
  return a.pd === b.pd && a.gene === b.gene && a.pValue === b.pValue && a.downloads === b.downloads
    && a.blocked === b.blocked
    && a.col.key === b.col.key && a.col.label === b.col.label && a.col.chartLabel === b.col.chartLabel
    && a.col.contrast === b.col.contrast
    && a.col.color === b.col.color && a.col.qc === b.col.qc;
}

/**
 * One chart tile, with (when enabled) its own download menu in the corner:
 * this population's chart for this gene as PNG, or as SVG for a figure.
 */
const ChartTile = memo(function ChartTile({ col, pd, gene, pValue, downloads, blocked }: ChartTileProps) {
  const tileRef = useRef<HTMLDivElement>(null);
  const { busy, done, run } = useExportAction();
  const qc = col.qc;
  const chartScale = useChartScale();
  const label = col.chartLabel ?? col.label;
  const caption = tileLabel(col);
  const file = chartTileExport({ pd, gene, label, pValue, chartScale });
  // One element for as long as it draws the same chart: the tile renders
  // again when its downloads are held or released, and React skips an element
  // it has already rendered, so the chart is not drawn again for that.
  const chart = useMemo(
    () => <BarSEMChart gene={gene} popData={pd} contrast={pd.contrast} popLabel={caption} />,
    [gene, pd, caption],
  );
  // The chart chunk loads lazily, so a tile pressed before it lands has no
  // <svg> yet. The save waits a moment for it; only if it still has not drawn
  // does the tile say so, in place (never a blocking alert).
  const [stillDrawing, setStillDrawing] = useState(false);
  // The note leaves as it came (motion-notice), rather than vanishing.
  const drawingNote = usePresence(stillDrawing);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (noteTimer.current) clearTimeout(noteTimer.current); }, []);
  const notDrawn = () => {
    setStillDrawing(true);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => { noteTimer.current = null; setStillDrawing(false); }, 4000);
  };

  const savePng = () => {
    const el = tileRef.current;
    // Refused while held, however the press arrived: the menu item is disabled
    // too, but the file must not depend on that.
    if (!el || blocked) return;
    setStillDrawing(false);
    run(async () => {
      await untilChartsDrawn([el]);
      // Drawn from the chart's own SVG, exactly as in the "individual charts" ZIP.
      const saved = await saveChartPng(el, file.filename('png'), file.caption);
      if (!saved) notDrawn();
      // The tick is for a file that was written.
      return saved;
    });
  };
  const saveSvg = () => {
    const el = tileRef.current;
    if (!el || blocked) return;
    setStillDrawing(false);
    // The SVG's <metadata> records the QC ledger, which loads on the first export.
    run(() => withExportEvidence(async () => {
      await untilChartsDrawn([el]);
      const saved = saveChartSvg(el, file.filename('svg'), file.caption, file.provenance());
      if (!saved) notDrawn();
      return saved;
    }));
  };

  return (
    <div ref={tileRef} {...{ [TILE_ATTR]: col.key }} style={{ borderTop: `2px solid ${col.color}`, position: 'relative' }}>
      {downloads && (
        <div className="compare-tile-download">
          {/* Icon-sized: the icon gives way to a ring while the file is
              prepared, then to a tick (ExportButton, busyLabel=""). */}
          {/* Held like the toolbar's menu: it still opens, its choices are
              disabled and the reason is the first line in it. */}
          <DownloadMenu menuLabel={`Download ${gene} chart for ${label}`} busy={busy} done={done} busyLabel="" align="right"
            title={blocked ?? `Download this chart (${gene}, ${label})`} notice={blocked} triggerStyle={ICON_BTN}
            sections={[{
              heading: `${gene} · ${col.key}`,
              items: [
                { key: 'png', label: 'PNG image', description: 'This chart as shown, at 2× resolution.', onSelect: savePng, disabled: Boolean(blocked) },
                { key: 'svg', label: 'SVG (vector)', description: 'Editable vector for figures; text stays text, colors embedded.', onSelect: saveSvg, disabled: Boolean(blocked) },
              ],
            }]}>
            <DownloadIcon size={13} />
            <span style={VISUALLY_HIDDEN}>Download {gene} chart for {label}</span>
          </DownloadMenu>
        </div>
      )}
      {drawingNote.mounted && (
        <span role="status" className="motion-notice" data-closing={drawingNote.closing || undefined} style={{
          position: 'absolute', top: 32, right: 4, zIndex: 2, padding: '3px 7px',
          background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4,
          fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_SANS,
        }}>
          The chart is still drawing. Try again in a moment.
        </span>
      )}
      {qc && qc.is3v3 === false && (
        // Shifted left of the download button when there is one.
        <div style={{ position: 'absolute', top: 2, right: downloads ? 30 : 2, zIndex: 1 }}>
          <PopWarningBadge is3v3={false} nNormal={qc.nNormal} nObese={qc.nObese} samplesKept={qc.samplesKept} compact />
        </div>
      )}
      {chart}
    </div>
  );
}, sameTile);

/** One gene's row of charts (every column) as a single PNG. */
function GeneRowPngButton({ gene, columns, popDataMap, blocked }: {
  gene: string; columns: readonly CompareColumn[]; popDataMap: Record<string, PopData | null>;
  /** Why the download must wait (CompareGenesViewProps.downloadsBlocked). */
  blocked?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const chartScale = useChartScale();
  const { busy, done, run } = useExportAction();
  const save = () => {
    const block = ref.current?.closest<HTMLElement>(`[${GENE_BLOCK_ATTR}]`);
    // The row is a snapshot of the screen: refused while the screen is behind
    // the selection, whether or not the button was disabled in time.
    if (!block || blocked) return;
    const scale = scaleNamePart(columns.map((col) => popDataMap[col.key]?.expressionUnit), chartScale);
    run(() => saveElementPng(block, exportName(columnsSubject(columns, popDataMap), [gene, 'bar_charts', ...scale], 'png')));
  };
  return (
    <span ref={ref} {...{ [EXPORT_IGNORE_ATTR]: '' }} style={{ marginLeft: 'auto' }}>
      <ExportButton onClick={save} busy={busy} done={done} busyLabel="Preparing…" spinnerSize={10}
        disabled={Boolean(blocked)}
        title={blocked ?? `Download every ${gene} chart in this row as one PNG image`}
        style={{
          gap: 5, fontSize: 11, padding: '2px 8px', border: '1px solid var(--border)',
          color: 'var(--text-muted)', fontFamily: FONT_SANS,
        }}>
        <DownloadIcon size={11} />Download PNG
      </ExportButton>
    </span>
  );
}
