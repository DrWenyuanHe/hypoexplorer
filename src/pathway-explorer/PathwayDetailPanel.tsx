import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { UP_TEXT_COLOR, DOWN_TEXT_COLOR, FONT_MONO, FONT_SANS } from '../styles/constants';
import { DbPill } from '../common/DbPill';
import '../gene-explorer/volcanoToolbar.css';
import { ExportButton } from '../common/ExportButton';
import { LeadingEdgeHeatmap } from './LeadingEdgeHeatmap';
import { RunningScorePlot } from './RunningScorePlot';
import { LeadingEdgeGenesView } from './LeadingEdgeGenesView';
import { PathwayComparisons } from './PathwayComparisons';
import { designCells } from '../data/contrasts';
import type { ContrastSlice } from '../gene-explorer/ContrastMatrix';
import type { PathwayRecordWithDb, PopData } from '../types';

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
}

/** How long "Added ✓" stays on the add button. */
const ADDED_MS = 2000;

export function PathwayDetailPanel({
  pathway, onClose, showClose = true, onExport, exportBusy, popData, contrastSlices, showGenes, setShowGenes, onSendGenes,
  sendTarget = 'gene-explorer',
}: PathwayDetailPanelProps) {
  const leadingEdge = pathway.leadingEdge ?? [];
  const designGroups = useMemo(() => designCells(contrastSlices?.map((slice) => slice.contrast)), [contrastSlices]);
  const [chartMode, setChartMode] = useState<'conditions' | 'contrast'>('conditions');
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
              <ExportButton onClick={onExport} busy={!!exportBusy} busyLabel="Preparing…" spinnerSize={11}
                title={hasConditions
                  ? 'Download pathway metadata, all-condition values, and statistics for each comparison as Excel'
                  : 'Download pathway metadata, leading-edge gene statistics, and per-sample values as Excel'}
                style={{
                  fontSize: 12, padding: '4px 12px', border: '1px solid var(--border)',
                  borderRadius: 3, background: 'var(--bg-app)', cursor: 'pointer',
                  fontFamily: FONT_SANS, fontWeight: 500,
                  color: 'var(--text-primary)',
                }}>
                {/* One workbook, one name: it holds the pathway, its
                    leading-edge statistics and per-sample values whichever
                    view is showing. */}
                Download pathway (Excel)
              </ExportButton>
            )}
            {showClose && (
              <button type="button" onClick={onClose} aria-label="Close pathway detail" title="Close"
                className="modal-close"
                style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: 'var(--text-muted)', lineHeight: 1, padding: '0 4px' }}>×</button>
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
          <span style={{ color: pathway.NES > 0 ? UP_TEXT_COLOR : DOWN_TEXT_COLOR, fontWeight: 600 }}>
            NES {fmtSigned(pathway.NES, 3)}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>FDR {fmtFDR(pathway.padj)}</span>
          <span style={{ color: 'var(--text-muted)' }}><i>p</i> {fmtP(pathway.pval)}</span>
          <span style={{ color: 'var(--text-muted)' }}>n={pathway.size}</span>
        </div>
      </div>

      {hasConditions && (
        <div style={{ padding: '7px 10px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          {/* The same segmented control, order and words as the Gene Explorer's
              bar-chart mode, so the two read as one setting. */}
          <fieldset aria-label="Pathway condition view" className="gx-seg" style={{ margin: '0 0 5px' }}>
            {(['contrast', 'conditions'] as const).map((mode) => (
              <button key={mode} type="button" aria-pressed={chartMode === mode} onClick={() => setChartMode(mode)}>
                {mode === 'conditions' ? `All ${designGroups.length} conditions` : 'Active comparison'}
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
      <div style={{ borderBottom: '1px solid var(--border)', padding: '6px 10px', display: 'flex', gap: 6, flexShrink: 0 }}>
        <button type="button" onClick={() => setShowGenes((g) => !g)}
          style={{ flex: 1, fontSize: 13, fontWeight: 500, padding: '8px 12px', border: '1px solid var(--border)',
            borderRadius: 4, background: showGenes ? '#4C78A8' : 'var(--bg-panel)',
            color: showGenes ? '#fff' : 'var(--text-primary)', cursor: 'pointer',
            textAlign: 'left' }}>
          {showGenes ? '← Heatmap & enrichment' : '⊞ Explore leading-edge genes'}
        </button>
        {onSendGenes && (
          <button type="button"
            onClick={sendGenes}
            disabled={leadingEdge.length === 0}
            title={leadingEdge.length === 0
              ? 'No leading-edge genes for this pathway'
              : sendTarget === 'selection'
                ? `Add all ${leadingEdge.length} leading-edge genes to the selection`
                : `Add all ${leadingEdge.length} leading-edge genes to the Gene Explorer`}
            style={{
              fontSize: 13, fontWeight: 600, padding: '8px 14px',
              border: '1px solid #F28E2B', borderRadius: 4,
              background: leadingEdge.length === 0 ? 'var(--bg-panel)' : '#FFF8F0',
              color: '#F28E2B',
              cursor: leadingEdge.length === 0 ? 'not-allowed' : 'pointer',
              opacity: leadingEdge.length === 0 ? 0.5 : 1,
              whiteSpace: 'nowrap', flexShrink: 0,
            }}>
            {sendTarget === 'selection' ? (
              // Both labels share one grid cell, so the confirmation never
              // changes the button's width.
              <span style={{ display: 'inline-grid' }}>
                <span style={{ gridArea: '1 / 1', visibility: added ? 'hidden' : undefined }}>
                  + Add {leadingEdge.length} to selection
                </span>
                {added && (
                  <span role="status" className="motion-notice" style={{ gridArea: '1 / 1', textAlign: 'center' }}>Added ✓</span>
                )}
              </span>
            ) : `+ Add ${leadingEdge.length} → Gene Explorer`}
          </button>
        )}
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 10px' }}>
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
    </section>
  );
}
