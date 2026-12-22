import { Fragment, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { writeWorkbook } from '../utils/workbook';
import { useExportAction } from '../utils/exportAction';
import { withExportEvidence } from '../utils/lazyExport';
import { btnStyle, thStyle, FONT_MONO, FONT_SANS } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import './pathwayTable.css';
import { PathwayDetailPanel } from './PathwayDetailPanel';
import { pathwayDetailWorkbook, pathwayTableWorkbook } from './pathwayExport';
import type { ContrastSlice } from '../gene-explorer/ContrastMatrix';
import { usePathwayTable, PATHWAY_SORTS, PATHWAY_SORT_DIRS, activateRow } from './pathwayTable';
import { PathwayToolbar } from './PathwayToolbar';
import { Modal } from '../common/Modal';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { EmptyState } from '../common/EmptyState';
import { SortableTh } from '../common/SortableTh';
import { ExportButton } from '../common/ExportButton';
import { DbPill } from '../common/DbPill';
import { LoadFailed } from '../common/LoadFailed';
import { Spinner } from '../common/Spinner';
import { useCompactLayout } from '../common/useCompactLayout';
import { useUndo } from '../common/UndoNotice';
import type { PathwayRecordWithDb, PopData } from '../types';
import type { PathwayStatus } from '../data/explorerStore';
import type { PathwayView } from '../explorer/explorerSession';

interface PathwayExplorerTabProps {
  /** The pathway selection, search, DB filter, FDR cutoff and sort as one
   *  value. Owned by App so it survives a tab switch. */
  pathway: PathwayView<PathwayRecordWithDb>;
  popData: PopData;
  /** Where the track's pathway table stands: it arrives after the track, in its own file. */
  pathwayStatus: PathwayStatus;
  onRetryPathways: () => void;
  contrastSlices?: ContrastSlice[];
  onSendGenesToGeneExplorer?: (genes: string[]) => void;
}

/** "GOBP_INSULIN_SECRETION" with a place to break after each underscore, for the narrow table that wraps names. */
const breakable = (name: string) => name.split('_').map((word, i) => (
  // biome-ignore lint/suspicious/noArrayIndexKey: a word's place in the name is its identity
  <Fragment key={i}>{i > 0 && <>_<wbr /></>}{word}</Fragment>
));

/**
 * The table's place while there is not one row to filter. Three different
 * things look like this, and only one of them is a result: the file is still on
 * its way, it did not arrive, or the track has no enrichment results.
 */
function NoPathwayRows({ status, onRetry }: { status: PathwayStatus; onRetry: () => void }) {
  const centred = { height: '100%', minHeight: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--sp-4)' };
  if (status === 'loading') {
    // Held back a beat (.motion-delayed), so a cached file never flashes it.
    return <div className="motion-delayed" style={centred}><Spinner label="Loading the pathway results…" /></div>;
  }
  if (status !== 'ready') {
    return (
      <div style={centred}>
        <LoadFailed variant="block" what="the pathway results"
          onRetry={status === 'unreadable' ? undefined : onRetry} retrying={status === 'retrying'} />
      </div>
    );
  }
  // Nothing to filter: blaming the filters would send the reader looking for a
  // setting that is not there.
  return <EmptyState style={{ height: '100%' }} title="No pathway enrichment results for this track." />;
}

export function PathwayExplorerTab({
  pathway,
  popData,
  pathwayStatus,
  onRetryPathways,
  contrastSlices,
  onSendGenesToGeneExplorer,
}: PathwayExplorerTabProps) {
  const {
    selected: selectedPathway, select: setSelectedPathway, deselect,
    search: pathwaySearch, setSearch: setPathwaySearch,
    dbFilter: pathwayDBFilter, setDatabaseEnabled,
    fdrThresh: pathwayFDRThresh, setFdrThresh: setPathwayFDRThresh,
    sortKey: pathwaySortKey, setSortKey: setPathwaySortKey,
    resetFilters,
  } = pathway;
  const compact = useCompactLayout();
  const { busy: exporting, done: exported, run: runExport } = useExportAction();
  // The detail export's button is rendered by PathwayDetailPanel, so the seam's
  // busy flag is handed down as a prop: the panel disables the button and shows
  // the same Spinner + "Exporting…" label as its siblings, rather than looking
  // idle while the workbook is written.
  const { busy: exportingDetail, done: exportedDetail, run: runDetailExport } = useExportAction();
  const [showGenes, setShowGenes] = useState(false);

  // "Clear filters" acts at once and offers the way back in place of the
  // empty state it replaces; any later change to the filters withdraws it.
  const { offer: offerUndo, dismiss: dismissUndo, notice: undoNotice } = useUndo();
  const clearFilters = useCallback(() => {
    const before = { search: pathwaySearch, dbFilter: { ...pathwayDBFilter }, fdrThresh: pathwayFDRThresh };
    resetFilters();
    offerUndo('Cleared filters', () => {
      setPathwaySearch(before.search);
      for (const [db, enabled] of Object.entries(before.dbFilter)) setDatabaseEnabled(db, enabled);
      setPathwayFDRThresh(before.fdrThresh);
    });
  }, [pathwaySearch, pathwayDBFilter, pathwayFDRThresh, resetFilters, offerUndo, setPathwaySearch, setDatabaseEnabled, setPathwayFDRThresh]);

  // Reset genes view when selected pathway changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedPathway is the reset trigger, not read inside.
  useEffect(() => { setShowGenes(false); }, [selectedPathway]);

  const closeDetail = useCallback(() => { deselect(); setShowGenes(false); }, [deselect]);

  // Export the full pathway detail — pathway metadata + leading-edge gene stats
  // + per-sample values, all through the shared sheet-row builders, named and
  // recorded by the export-provenance module.
  const exportPathwayDetail = useCallback(() => {
    if (!selectedPathway || !popData?.meta) return;
    // The Metadata sheet records the QC ledger, which loads on the first export.
    runDetailExport(() => withExportEvidence(() => {
      const { filename, sheets } = pathwayDetailWorkbook(selectedPathway, popData, contrastSlices);
      return writeWorkbook(filename, sheets);
    }));
  }, [selectedPathway, popData, contrastSlices, runDetailExport]);

  // Rows below the FDR cutoff. A predicate rather than a threshold field, so the
  // shared table never has to know which statistic this view cuts on.
  const withinFDR = useCallback(
    (p: PathwayRecordWithDb) => p.padj <= pathwayFDRThresh,
    [pathwayFDRThresh],
  );
  const compare = useMemo(() => PATHWAY_SORTS[pathwaySortKey] ?? null, [pathwaySortKey]);
  const noRows = popData.allPathways.length === 0;
  // No rows because none arrived (yet): there is no number to state.
  const unread = noRows && pathwayStatus !== 'ready';

  const {
    filtered, displayed, setPage, pageSize, setPageSize, totalPages, safePage,
  } = usePathwayTable<PathwayRecordWithDb>({
    rows: popData.allPathways,
    search: pathwaySearch,
    dbFilter: pathwayDBFilter,
    include: withinFDR,
    compare: compare ?? undefined,
    // The explorer session's, so a track switch (which remounts this tab) keeps it.
    pageSize: pathway.pageSize,
    onPageSizeChange: pathway.setPageSize,
    selected: selectedPathway,
    onDeselect: deselect,
  });
  // A new page starts at its first row.
  const tableScroll = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page is the trigger
  useEffect(() => { if (tableScroll.current) tableScroll.current.scrollTop = 0; }, [safePage]);

  // One sortable column header. A render helper CALLED as a function, never
  // rendered as <Th/>: a component declared in the body is a new type on every
  // render, so React would rebuild the header and drop keyboard focus from the
  // sort button the moment it was used. The direction is the comparator's
  // (PATHWAY_SORT_DIRS) because this table selects a sort rather than toggling
  // one. The headers are the only sort control: a second row of sort buttons
  // above them said the same thing twice.
  const Th = (k: string, label: ReactNode, align: 'left' | 'right') => (
    <SortableTh active={pathwaySortKey === k} dir={PATHWAY_SORT_DIRS[k]}
      onSort={() => setPathwaySortKey(k)} style={thStyle(align)}>
      {label}
    </SortableTh>
  );

  const exportExcel = () => runExport(() => withExportEvidence(() => {
    const { filename, sheets } = pathwayTableWorkbook(popData, filtered, {
      search: pathwaySearch, dbFilter: pathwayDBFilter, fdrThresh: pathwayFDRThresh, sortKey: pathwaySortKey,
    });
    return writeWorkbook(filename, sheets);
  }));

  return (
    <div className="explorer-tab" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Filter row — DB toggles + paging come from the shared toolbar; the
          controls below are this view's own. */}
      <PathwayToolbar
        dbFilter={pathwayDBFilter}
        onDatabaseToggle={(db, enabled) => { dismissUndo(); setDatabaseEnabled(db, enabled); }}
        pageSize={pageSize}
        setPageSize={setPageSize}
        setPage={setPage}
        totalPages={totalPages}
        safePage={safePage}
        total={unread ? null : filtered.length}
        actions={
          <ExportButton onClick={exportExcel} busy={exporting} done={exported} busyLabel="Preparing…" spinnerSize={11}
            disabled={filtered.length === 0}
            title={unread
              ? 'The pathway results have not loaded'
              : noRows
              ? 'No pathway enrichment results to download'
              : filtered.length === 0
              ? 'No pathways to download with these filters'
              : `Download the ${filtered.length.toLocaleString()} pathways these filters show as Excel`}
            style={btnStyle}>
            Download Excel
          </ExportButton>
        }
      >
        {/* 2v3 warning — visible when current pop has is3v3=false */}
        {popData?.qc?.is3v3 === false && (
          <PopWarningBadge
            is3v3={false}
            nNormal={popData.qc.nNormal}
            nObese={popData.qc.nObese}
            samplesKept={popData.qc.samplesKept}
          />
        )}

        {/* Search */}
        {/* .input: the shared field, with its orange focus treatment. */}
        <input
          type="search"
          className="input"
          aria-label="Search pathways"
          value={pathwaySearch}
          onChange={(e) => { dismissUndo(); setPathwaySearch(e.target.value); }}
          placeholder="Search pathways…"
          // It gives way first: at 220px the row needs more than a 1280px
          // window leaves beside the population list, and wrapped to two.
          style={{
            flex: '1 1 160px', minWidth: 0, maxWidth: 220, padding: '4px 8px', fontSize: 12,
            border: '1px solid var(--border-dark)', borderRadius: 4,
            fontFamily: FONT_SANS,
          }}
        />

        {/* FDR filter */}
        <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
          FDR ≤
          <input type="range" min={0.05} max={1.0} step={0.05} value={pathwayFDRThresh}
            aria-label="FDR cutoff" className="gx-range"
            onChange={(e) => { dismissUndo(); setPathwayFDRThresh(+e.target.value); }} style={{ width: 70 }} />
          <span style={{ fontFamily: FONT_MONO, width: 30 }}>{pathwayFDRThresh.toFixed(2)}</span>
        </label>
        {/* "Cleared filters · Undo", beside the filters it put back. */}
        {undoNotice}
      </PathwayToolbar>

      {/* Pathway table — always full width; detail opens in a modal */}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
        {/* biome-ignore lint/a11y/useSemanticElements: div preserves existing flex/scroll layout; region role is intentional */}
        <div ref={tableScroll} className="pathway-table-scroll" role="region" aria-label="Pathway table">
          {noRows ? (
            <NoPathwayRows status={pathwayStatus} onRetry={onRetryPathways} />
          ) : displayed.length === 0 ? (
            <EmptyState
              style={{ height: '100%' }}
              title="No pathways match these filters."
              hint="Try clearing the search, enabling more databases, or raising the FDR cutoff."
              action={
                <button type="button" className="inline-action" onClick={clearFilters}>Clear filters</button>
              }
            />
          ) : (
            <table className="pathway-table">
              <thead>
                <tr>
                  {/* DB and Size do not sort — plain cells, with no button
                      offering a sort that does not exist. */}
                  <th style={thStyle('left')}>DB</th>
                  {Th('name', 'Pathway', 'left')}
                  {Th('nes', 'NES', 'right')}
                  {Th('pval', 'FDR', 'right')}
                  {Th('rawpval', <i>p</i>, 'right')}
                  <th style={thStyle('right')}>Size</th>
                </tr>
              </thead>
              <tbody>
                {displayed.map((p) => {
                  const isSel = selectedPathway?.pathway === p.pathway && selectedPathway?.db === p.db;
                  return (
                    // Zebra, hover and selection are pathwayTable.css's: an
                    // inline background would beat the row's hover.
                    <tr key={`${p.db}-${p.pathway}`}
                      className="hover-row pathway-row"
                      tabIndex={0}
                      aria-selected={isSel}
                      onClick={() => setSelectedPathway(isSel ? null : p)}
                      onKeyDown={(e) => activateRow(e, () => setSelectedPathway(isSel ? null : p))}
                      style={{ cursor: 'pointer' }}>
                      <td style={{ padding: '3px 8px' }}>
                        <DbPill db={p.db} />
                      </td>
                      {/* The column cuts a name only where it has no more room; the row opens the whole of it. */}
                      <td className="pathway-name" style={{ padding: '3px 8px' }} title={p.pathway}>
                        {compact ? breakable(p.pathway) : p.pathway}
                      </td>
                      <td style={{
                        padding: '3px 8px', textAlign: 'right', fontFamily: FONT_MONO,
                        fontWeight: 600, color: directionTextColor(effectDirection(p.NES), significanceTier(p.padj, p.pval)),
                        fontVariantNumeric: 'tabular-nums',
                      }}>
                        {fmtSigned(p.NES, 3)}
                      </td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums' }}>
                        {fmtFDR(p.padj)}
                      </td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums' }}>
                        {fmtP(p.pval)}
                      </td>
                      <td style={{ padding: '3px 8px', textAlign: 'right', fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums' }}>
                        {p.size}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Pathway detail modal — matches the Gene Explorer leading-edge modal.
          The panel brings its own header, title and close button, so the Modal
          renders none: no title, no headerRight, hence no second header. */}
      {selectedPathway && (
        <Modal ariaLabel={`Pathway detail: ${selectedPathway.pathway}`} onClose={closeDetail}>
          <PathwayDetailPanel
            pathway={selectedPathway}
            onClose={closeDetail}
            onExport={exportPathwayDetail}
            exportBusy={exportingDetail}
            exportDone={exportedDetail}
            popData={popData}
            contrastSlices={contrastSlices}
            showGenes={showGenes}
            setShowGenes={setShowGenes}
            onSendGenes={onSendGenesToGeneExplorer ? (genes) => { onSendGenesToGeneExplorer(genes); closeDetail(); } : undefined}
          />
        </Modal>
      )}
    </div>
  );
}
