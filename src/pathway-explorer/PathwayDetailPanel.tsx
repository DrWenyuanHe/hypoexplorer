import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { FONT_MONO, FONT_SANS } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import { DbPill } from '../common/DbPill';
import '../gene-explorer/volcanoToolbar.css';
import { ExportButton } from '../common/ExportButton';
import { useModalClose } from '../common/Modal';
import { CONFIRM_DWELL_MS } from '../common/motion';
import { LeadingEdgeHeatmap } from './LeadingEdgeHeatmap';
import { RunningScorePlot } from './RunningScorePlot';
import { LeadingEdgeGenesView } from './LeadingEdgeGenesView';
import { PathwayComparisons } from './PathwayComparisons';
import { designCells } from '../data/contrasts';
import type { ContrastSlice } from '../gene-explorer/ContrastMatrix';
import type { PathwayRecordWithDb, PopData } from '../types';
import { useSelectionIndicator } from '../common/selectionIndicator';
import { useChartMode } from '../common/chartModeStore';

interface PathwayDetailPanelProps {
  pathway: PathwayRecordWithDb;
  onClose: () => void;
  /** Draw the panel's own × (default). A host whose frame already offers the
   *  ways out (the Gene Explorer's modal: its list button and Close) hides it. */
  showClose?: boolean;
  onExport?: () => void;
  /** True while the owner's `onExport` is still writing its workbook. Optional:
   *  a host that doesn't track it (the gene modal renders its own button) gets
   *  the previous always-idle behaviour. */
  exportBusy?: boolean;
  /** The owner's export just handed its file over: the button says so. */
  exportDone?: boolean;
  popData: PopData;
  contrastSlices?: ContrastSlice[];
  showGenes: boolean;
  setShowGenes: Dispatch<SetStateAction<boolean>>;
  onSendGenes?: (genes: string[]) => void;
  /**
   * Where `onSendGenes` puts the genes. 'gene-explorer' (default) leaves for
   * that tab, which is the response; 'selection' adds them to the selection
   * behind this panel, so the button names that and confirms in place.
   */
  sendTarget?: 'gene-explorer' | 'selection';
  /**
   * The host's take-back offer for the add ("Added 12 genes · Undo", from its
   * selection-undo wrapper), shown beside the add button: this panel is where
   * the reader is looking, and often covers the selection itself.
   */
  sendNotice?: ReactNode;
}

/** How long "✓ Added" stays on the add button: the app's one confirmation dwell. */
const ADDED_MS = CONFIRM_DWELL_MS;

export function PathwayDetailPanel({
  pathway, onClose, showClose = true, onExport, exportBusy, exportDone, popData, contrastSlices, showGenes, setShowGenes, onSendGenes,
  sendTarget = 'gene-explorer', sendNotice,
}: PathwayDetailPanelProps) {
  const chartModeSeg = useSelectionIndicator<HTMLFieldSetElement>();
  const viewSeg = useSelectionIndicator<HTMLFieldSetElement>();
  // Inside a Modal (the Pathway Explorer on a phone) the × closes through it,
  // so the dialog plays its exit; beside the table it is the host's close.
  const closePanel = useModalClose(onClose);
  // A new view starts at its top, not wherever the last one was scrolled.
  const bodyRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view switch is the trigger
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [showGenes]);
  const leadingEdge = pathway.leadingEdge ?? [];
  const designGroups = useMemo(() => designCells(contrastSlices?.map((slice) => slice.contrast)), [contrastSlices]);
  // One pick shared with the Gene Explorer's bar charts (chartModeStore); this panel opens on all conditions.
  const [chartMode, setChartMode] = useChartMode('conditions');
  const hasConditions = designGroups.length > 2;
  const conditionsMode = hasConditions && chartMode === 'conditions';
  const displayGroups = conditionsMode ? designGroups : popData.groups;

  // "Added ✓" after an add that stays on this panel; withdrawn after a beat,
  // or at once when the panel shows another pathway.
  const [added, setAdded] = useState(false);
  const addedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (addedTimer.current) clearTimeout(addedTimer.current); }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new pathway withdraws the confirmation.
  useEffect(() => { setAdded(false); }, [pathway]);
  const sendGenes = () => {
    if (!onSendGenes) return;
    onSendGenes(leadingEdge);
    if (sendTarget !== 'selection') return;
    setAdded(true);
    if (addedTimer.current) clearTimeout(addedTimer.current);
    addedTimer.current = setTimeout(() => { addedTimer.current = null; setAdded(false); }, ADDED_MS);
  };

  return (
    <section style={{
      height: '100%', background: 'var(--bg-panel)',
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
    }} aria-label="Pathway detail">
      {/* Header */}
      <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <DbPill db={pathway.db} style={{ fontFamily: FONT_SANS }} />
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            {onExport && (
              <ExportButton onClick={onExport} busy={!!exportBusy} done={exportDone} busyLabel="Preparing…" spinnerSize={11}
                title={hasConditions
                  ? 'Download pathway metadata, all-condition values, and statistics for each comparison as Excel'
                  : 'Download pathway metadata, leading-edge gene statistics, and per-sample values as Excel'}
                style={{ fontSize: 12, padding: '4px 12px', fontFamily: FONT_SANS, fontWeight: 500 }}>
                {/* One workbook, whichever view is showing: the pathway, its
                    leading-edge statistics and per-sample values. So the
                    leading-edge view carries no second download. */}
                Download Excel
              </ExportButton>
            )}
            {showClose && (
              <button type="button" onClick={closePanel} aria-label="Close pathway detail" title="Close"
                // .icon-x supplies the fill, hover wash, press and focus ring;
                // an inline background would beat the wash.
                className="modal-close icon-x"
                style={{ fontSize: 20, padding: '0 4px' }}>×</button>
            )}
          </div>
        </div>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', marginTop: 4, wordBreak: 'break-word', lineHeight: 1.4 }}>
          {pathway.pathway}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
          {popData.contrast?.label ?? 'Active comparison'}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11, fontFamily: FONT_MONO }}>
          <span style={{ color: directionTextColor(effectDirection(pathway.NES), significanceTier(pathway.padj, pathway.pval)), fontWeight: 600 }}>
            NES {fmtSigned(pathway.NES, 3)}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>FDR {fmtFDR(pathway.padj)}</span>
          <span style={{ color: 'var(--text-muted)' }}><i>p</i> {fmtP(pathway.pval)}</span>
          <span style={{ color: 'var(--text-muted)' }}>n = {pathway.size}</span>
        </div>
      </div>

      {hasConditions && (
        <div style={{ padding: '7px 10px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          {/* The same segmented control, order and words as the Gene Explorer's
              bar-chart mode, so the two read as one setting. */}
          <fieldset aria-label="Pathway condition view" className="gx-seg motion-indicator motion-indicator--fill" ref={chartModeSeg} style={{ margin: '0 0 5px' }}>
            {(['contrast', 'conditions'] as const).map((mode) => (
              <button key={mode} type="button" aria-pressed={chartMode === mode} onClick={() => setChartMode(mode)}>
                <span className="bold-stable" data-text={mode === 'conditions' ? `All ${designGroups.length} conditions` : 'Active comparison'}>
                  {mode === 'conditions' ? `All ${designGroups.length} conditions` : 'Active comparison'}
                </span>
              </button>
            ))}
          </fieldset>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Leading-edge genes and gene log₂FC use {popData.contrast?.label ?? 'the active comparison'}.
            {conditionsMode && ' Each enrichment result and significance bracket uses its own comparison.'}
          </div>
        </div>
      )}

      {/* Action row */}
      {/* Which view the body shows: one segmented control, so both choices
          are always named and the pressed one is the view on screen. */}
      <div style={{ borderBottom: '1px solid var(--border)', padding: '6px 10px', display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
        <fieldset aria-label="Pathway detail view" className="gx-seg motion-indicator motion-indicator--fill" ref={viewSeg}>
          {([[false, 'Heatmap & enrichment'], [true, 'Leading-edge genes']] as const).map(([genesView, label]) => (
            <button key={label} type="button" aria-pressed={showGenes === genesView} onClick={() => setShowGenes(genesView)}>
              <span className="bold-stable" data-text={label}>{label}</span>
            </button>
          ))}
        </fieldset>
        {/* The offer sits before the button, at the row's free end, so its
            arrival moves neither the button nor the view switch. */}
        {onSendGenes && sendNotice && <span style={{ marginLeft: 'auto' }}>{sendNotice}</span>}
        {onSendGenes && (
          <button type="button" className="btn"
            onClick={sendGenes}
            disabled={leadingEdge.length === 0}
            title={leadingEdge.length === 0
              ? 'No leading-edge genes for this pathway'
              : sendTarget === 'selection'
                ? `Add all ${leadingEdge.length} leading-edge genes to the selection (you can undo)`
                : `Add all ${leadingEdge.length} leading-edge genes to the Gene Explorer`}
            style={{ fontSize: 12, fontWeight: 600, padding: '4px 12px', whiteSpace: 'nowrap', flexShrink: 0, marginLeft: sendNotice ? undefined : 'auto' }}>
            {sendTarget === 'selection' ? (
              // Both labels share one cell (.motion-swap), so the confirmation
              // cross-fades in and out without changing the button's width.
              <span className="motion-swap">
                <span data-on={!added || undefined} aria-hidden={added || undefined}>+ Add {leadingEdge.length} to selection</span>
                <span data-on={added || undefined} aria-hidden={!added || undefined}>✓ Added</span>
              </span>
            ) : `+ Add ${leadingEdge.length} → Gene Explorer`}
          </button>
        )}
        {sendTarget === 'selection' && (
          <span role="status" className="visually-hidden">
            {added ? `Added ${leadingEdge.length} leading-edge genes to the selection` : ''}
          </span>
        )}
      </div>

      {/* Content: the two views cross-fade as one replaces the other. */}
      {/* The charts hold no control, so the pane is itself a Tab stop: without
          one Safari's keyboard could not scroll it. The genes view has its own. */}
      {/* biome-ignore lint/a11y/useSemanticElements: div preserves the flex/scroll layout; region role is intentional */}
      <div ref={bodyRef} key={showGenes ? 'genes' : 'overview'} className="pathway-detail-body motion-fade"
        role="region" aria-label={showGenes ? 'Leading-edge genes' : 'Heatmap and enrichment'} tabIndex={showGenes ? undefined : 0}
        style={{ flex: 1, overflowY: 'auto', padding: '0 8px 6px' }}>
        {/* The top space scrolls with the content: as the scroller's own padding
            it would hold a stuck table header that far below the edge, with
            rows passing above it. */}
        <div style={{ paddingTop: 8 }}>
        {showGenes ? (
          <LeadingEdgeGenesView pathway={pathway} popData={popData} groups={displayGroups}
            contrastSlices={conditionsMode ? contrastSlices : undefined} />
        ) : (
          <>
            {conditionsMode && contrastSlices && (
              <PathwayComparisons pathway={pathway} slices={contrastSlices} activeContrastId={popData.contrast?.id} />
            )}
            <LeadingEdgeHeatmap leadingEdge={pathway.leadingEdge} popData={popData} groups={displayGroups} />
            <RunningScorePlot pathway={pathway} popData={popData} />
          </>
        )}
        </div>
      </div>
    </section>
  );
}
