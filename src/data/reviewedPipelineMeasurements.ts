import decisions from '../../data/quality/closable-2026-12-08/pipeline-measurements.json';
import type { QualityCheck } from './qualityChecks';
import type { PipelineReviewScope } from './reviewedPipelineLimitations';

export const PIPELINE_MEASUREMENTS_PATH = 'data/quality/closable-2026-12-08/pipeline-measurements.json';

export interface ReviewedPipelineMeasurement {
  datasetId: string; checkId: string;
  scopes: { trackId: string | null; contrastId: string | null }[];
  note: string; evidence: string[]; pins: Record<string, string>;
}

/**
 * Successor to the sealed reviewed pipeline limitations: adds a maintainer-approved measurement
 * to a check that is already under review. It appends to the note and evidence only, so it can
 * never change a status. scripts/lib/pipelineMeasurements.mts re-verifies the pins at each build.
 */
export function withReviewedMeasurements(check: QualityCheck, scope: PipelineReviewScope,
  records: readonly ReviewedPipelineMeasurement[] = decisions.records as ReviewedPipelineMeasurement[]): QualityCheck {
  if (check.status !== 'review') return check;
  const matches = records.filter(record => record.datasetId === scope.datasetId && record.checkId === check.id
    && record.scopes.some(s => s.trackId === (scope.trackId ?? null) && s.contrastId === (scope.contrastId ?? null)));
  if (matches.length !== 1) return check;
  const [record] = matches;
  return { ...check, note: `${check.note} ${record.note}`,
    evidence: [...(check.evidence ?? []), ...record.evidence, PIPELINE_MEASUREMENTS_PATH] };
}
