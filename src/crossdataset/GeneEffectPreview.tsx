import type { ReactNode } from 'react';
import { EffectPreview } from './EffectPreview';
import { useTrackColumn, type TrackColumnPolicy } from '../data/trackColumns';
import { resolveReportedGene } from '../compare/resolveGene';
import { getGroupedValues } from '../utils/sampleValues';
import { fmtSigned } from '../utils/format';
import { BarSEMChart } from '../gene-explorer/BarSEMChart';
import { LoadFailed } from '../common/LoadFailed';
import type { Dataset, ResolvedContrast, TrackRow } from '../types';

interface PreviewProps {
  gene: string;
  dataset: Dataset;
  track: TrackRow;
  contrast: ResolvedContrast | null;
}

// Gene-level only: no pathway sibling, and no meta.js either — the track id
// comes from the report's own row for this dataset, and nothing drawn here
// reads the dataset's meta (it used to borrow the whole explorer store, whose
// meta effect fetched it anyway).
const PREVIEW_POLICY: TrackColumnPolicy = { pathways: 'omit', trackList: 'trust' };

/** The drawn chart (its ~246 px frame) and its caption line, reserved while it loads. */
const EXPRESSION_PREVIEW_HEIGHT = 270;

// Mounted only while requested. Loading uses the same track, contrast, symbol
// resolution and sample-value readers as the full explorer, with no QC/pathways.
function ExpressionPreview({ gene, dataset, track, contrast }: PreviewProps) {
  const column = useTrackColumn({ dataset, trackId: track.trackId, contrast }, PREVIEW_POLICY);
  const { popData } = column;
  // A row read under a renamed symbol (Gm8773 on a Fam237b report) is looked
  // up under the symbol the track stores, or the preview would find nothing;
  // of two rows differing only by case it takes the first, as the report did.
  const record = resolveReportedGene(popData, track.storedAs ?? gene);
  const hasValues = popData && record && getGroupedValues(popData, record.gene, contrast).some((group) => group.n > 0);

  // A track the study does not list will not appear on a second try; a failed load may.
  if (column.status === 'unknown-track') return <div className="report-preview-empty">Sample expression is not available for this population.</div>;
  if (column.status === 'failed') return <div className="report-preview-empty"><LoadFailed what="the expression" onRetry={column.retry} /></div>;
  if (column.status === 'loading') return <div role="status" className="report-preview-empty motion-delayed">Loading expression…</div>;
  if (!popData || !record || !hasValues) return <div className="report-preview-empty">Sample expression is not available for this gene and comparison.</div>;
  return (
    <div className="motion-fade">
      <BarSEMChart gene={record.gene} popData={popData} contrast={contrast} />
      {/* Under the chart it describes, not under a loading or error line. */}
      <div className="report-preview-caption">Bars show group means with SEM; dots show individual samples.</div>
    </div>
  );
}

export function GeneEffectPreview({ children, ...props }: PreviewProps & { children: ReactNode }) {
  const symbol = props.track.storedAs ?? props.gene;
  return <EffectPreview
    label={`Preview ${symbol} expression in ${props.dataset.name}, ${props.track.label}; log2 fold change ${fmtSigned(props.track.logFC, 2)}`}
    previewLabel={`${symbol} expression preview`} closeLabel="Close expression preview"
    heading={props.dataset.name} subheading={props.track.label}
    content={<ExpressionPreview {...props} />}
    contentMinHeight={EXPRESSION_PREVIEW_HEIGHT}>
    {children}
  </EffectPreview>;
}
