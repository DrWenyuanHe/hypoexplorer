import type { ReactNode } from 'react';
import { ResponsiveSidebar } from '../common/ResponsiveSidebar';
import { LoadFailed } from '../common/LoadFailed';
// Left-side study navigation. Each row selects the volcano and discloses
// sample counts, evidence and explorer navigation on demand.

import { useBundleProgress } from '../data/useBundleProgress';
import { contrastArmCounts } from '../data/contrasts';
import { trackLabel } from '../data/datasetMeta';
import { fmtBytes } from '../utils/format';
import { isLowPower } from '../utils/qcFlags';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { COLOR_WARNING_TEXT, FONT_MONO } from '../styles/constants';
import type { CompareColumn } from '../compare/compareColumns';
import { DatasetVerificationLink } from '../common/DatasetVerificationContext';
import { groupSizeText } from '../common/studyWording';
import type { CompareSetItem } from './compareSetStore';
import { isMultiTrack } from './compareSetColumns';
import type { CompareSetColumnState } from './useCompareSetColumns';

interface StudyRowProps {
  state: CompareSetColumnState;
  column: CompareColumn;
  selected: boolean;
  /** Omitted when there is no volcano to pick (the Pathways view): the name is then plain text. */
  onSelect?: (key: string) => void;
  onRemove: (item: CompareSetItem) => void;
  onOpenDataset: (datasetId: string, trackId?: string) => void;
}

/**
 * The row's one status line. It is there for the row's whole life, so the row
 * keeps its height as the study loads: "Loading · 1.2 MB / 2.5 MB" becomes
 * "Ready · 18,432 genes" in the same place. (A failed load says so through the
 * shared LoadFailed line instead, in that same place.)
 */
function statusLine(state: CompareSetColumnState, progress: { loaded: number; total: number | null } | null): { text: string; warn: boolean } {
  switch (state.status) {
    case 'loading': {
      if (progress?.total) return { text: `Loading · ${fmtBytes(progress.loaded)} / ${fmtBytes(progress.total)}`, warn: false };
      if (state.expectedBytes) return { text: `Loading · ~${fmtBytes(state.expectedBytes)}`, warn: false };
      return { text: 'Loading…', warn: false };
    }
    case 'failed':
      return { text: 'Could not load this study.', warn: true };
    case 'unknown-track':
      return { text: 'Track not in this study', warn: true };
    case 'ready':
      return { text: `Ready · ${(state.popData?.geneNames.length ?? 0).toLocaleString()} genes`, warn: false };
  }
}

function StudyRow({ state, column, selected, onSelect, onRemove, onOpenDataset }: StudyRowProps) {
  const progress = useBundleProgress(state.status === 'loading' ? state.trackUrl : null);
  const ds = state.dataset;
  const { trackId } = state.item;
  const counts = contrastArmCounts(state.contrast, state.popData, state.meta, trackId);
  const sizeText = groupSizeText(state.contrast ? [state.contrast.caseGroup, state.contrast.baseline] : []);
  const lowPower = isLowPower(state.meta?.qcFlags?.[trackId]);
  const status = statusLine(state, progress);

  return (
    <fieldset
      style={{
        display: 'flex', flexDirection: 'column', gap: 4, margin: 0, minInlineSize: 0,
        padding: '8px 10px', border: 0,
        borderLeft: `3px solid ${selected ? 'var(--color-selected)' : 'transparent'}`,
        background: selected ? 'var(--row-selected)' : 'transparent',
        // The selection moves between rows: both ends ease on the fast step.
        transition: 'background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)',
      }}
    >
      <legend style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
        {column.label}
      </legend>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
          <span aria-hidden="true" style={{ width: 7, height: 7, marginTop: 5, borderRadius: '50%', background: column.color, flexShrink: 0 }} />
          {onSelect ? (
            <button type="button" onClick={() => onSelect(state.key)}
              className="compare-set-study"
              aria-label={`Show volcano for ${column.label}`}
              aria-pressed={selected}
              title="Show this study's volcano"
              style={{
                flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: 0,
                cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600,
                color: 'var(--text-primary)', lineHeight: 1.3,
              }}>
              {ds?.name ?? state.item.datasetId}
            </button>
          ) : (
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.3 }}>
              {ds?.name ?? state.item.datasetId}
            </span>
          )}
        {/* The shared × (motion.css .icon-x); .compare-set-remove is its size here. */}
        <button type="button" className="icon-x compare-set-remove" onClick={() => onRemove(state.item)}
          aria-label={`Remove ${column.label} from compare set`}>
          ×
        </button>
      </div>
      {(isMultiTrack(state) || !ds) && (
        <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: 'var(--text-mono)' }}>
          {trackLabel(state.meta, trackId)}
        </div>
      )}
      {state.contrast && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{state.contrast.label}</div>}
      {state.status === 'failed' ? (
        // The shared failure line; Try again only when a second read can help.
        <LoadFailed what="this study" detail={state.error} onRetry={state.retry ?? undefined} className="compare-set-failed" />
      ) : (
        // One line, there from the first frame to the last, so the row never
        // loses a line when its study lands. While loading, its words wait out
        // the first beat (a cached study goes straight to "Ready").
        <div role="status" className="compare-set-status" style={{ color: status.warn ? COLOR_WARNING_TEXT : 'var(--text-muted)' }}>
          <span key={state.status} className={state.status === 'loading' ? 'motion-delayed' : undefined}>{status.text}</span>
        </div>
      )}
      <details style={{ fontSize: 11, color: 'var(--text-muted)' }}>
        <summary className="disclosure-summary" style={{ width: 'fit-content' }}>
          <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>Details
        </summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 7 }}>
      {state.contrast && (
        <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* Case first, as the comparison above it is titled ("HFD vs Chow"). */}
          <span>
            {sizeText(counts.nCase ?? null, state.contrast.caseGroup)}
            <span style={{ color: 'var(--text-muted)' }}> vs </span>
            {sizeText(counts.nBaseline ?? null, state.contrast.baseline)}
          </span>
          {lowPower && (
            <PopWarningBadge nNormal={counts.nBaseline ?? undefined} nObese={counts.nCase ?? undefined}
              samplesKept={state.popData?.qc?.samplesKept} compact />
          )}
        </div>
      )}
          {ds && <span style={{ fontStyle: 'italic' }}>{ds.organism}</span>}
          <DatasetVerificationLink datasetId={state.item.datasetId} />
          {ds && <button type="button" className="inline-action" onClick={() => onOpenDataset(ds.id, trackId)}
            style={{ alignSelf: 'flex-start' }}>
            Open in explorer
          </button>}
        </div>
      </details>
    </fieldset>
  );
}

interface CompareSetRailProps {
  states: readonly CompareSetColumnState[];
  columns: readonly CompareColumn[];
  selectedKey: string | null;
  onSelect?: (key: string) => void;
  onRemove: (item: CompareSetItem) => void;
  onOpenDataset: (datasetId: string, trackId?: string) => void;
  /** "Removed X · Undo", in the header row's own slot. */
  undoNotice?: ReactNode;
}

export function CompareSetRail({ states, columns, selectedKey, onSelect, onRemove, onOpenDataset, undoNotice }: CompareSetRailProps) {
  return (
    <ResponsiveSidebar label="Studies in this compare set" summary={`${states.length} ${states.length === 1 ? 'study' : 'studies'}`}>
      {(close) => <>
      {/* The header row is tall enough for the Undo offer, which takes the
          count's place there for as long as it is up. The list under it never
          moves when the offer arrives or runs out. */}
      <div className="compare-set-rail-head">
        <span>Studies</span>
        {undoNotice ?? <span>{states.length}</span>}
      </div>
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, padding: '6px 0' }}>
      {states.map((state, i) => (
        <StudyRow key={state.key} state={state} column={columns[i]} selected={selectedKey === state.key} onSelect={onSelect && ((key) => { onSelect(key); close(); })} onRemove={onRemove} onOpenDataset={onOpenDataset} />
      ))}
      </div>
      </>}
    </ResponsiveSidebar>
  );
}
