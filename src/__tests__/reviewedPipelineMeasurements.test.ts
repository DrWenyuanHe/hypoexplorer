import { describe, expect, it } from 'vitest';
import decisions from '../../data/quality/closable-2026-12-08/pipeline-measurements.json';
import { datasetQuality } from '../data/datasetQualityR460';
import { requireAuthorValidation } from '../data/authorValidation';
import { withReviewedMeasurements, type ReviewedPipelineMeasurement } from '../data/reviewedPipelineMeasurements';
import type { QualityCheck } from '../data/qualityChecks';

const records = decisions.records as ReviewedPipelineMeasurement[];
const check = (status: QualityCheck['status']): QualityCheck => ({
  id: 'reviewed_source_model_limitations', label: 'Reviewed source and model limitations', status, note: 'Sealed note.', evidence: ['sealed.json'],
});
const scope = { datasetId: 'rat_rph_noise_stress_gse229159' };

describe('reviewed pipeline measurements', () => {
  it('adds the GSE229159 exclusion sensitivity to both reviewed scopes without changing their status', () => {
    const record = requireAuthorValidation('rat_rph_noise_stress_gse229159');
    for (const quality of [datasetQuality(record), datasetQuality(record, 'noise_stress_7d_vs_control')]) {
      const reviewed = quality.pipelineQc.checks.find(row => row.id === 'reviewed_source_model_limitations')!;
      expect(reviewed.status).toBe('review');
      expect(quality.pipelineQc.status).toBe('review');
      expect(reviewed.note).toMatch(/quality/);
      expect(reviewed.note).toContain(records[0].note);
      expect(reviewed.evidence).toEqual(expect.arrayContaining(records[0].evidence));
    }
  });

  it('only appends to a check under review, in a matching scope', () => {
    expect(withReviewedMeasurements(check('not_assessed'), scope)).toEqual(check('not_assessed'));
    expect(withReviewedMeasurements(check('pass'), scope)).toEqual(check('pass'));
    expect(withReviewedMeasurements(check('review'), { ...scope, contrastId: 'other' })).toEqual(check('review'));
    expect(withReviewedMeasurements(check('review'), { datasetId: 'mouse_hypo_overfeed_gse247825' })).toEqual(check('review'));
    const applied = withReviewedMeasurements(check('review'), scope);
    expect(applied.status).toBe('review');
    expect(applied.note.startsWith('Sealed note. ')).toBe(true);
    expect(applied.evidence?.[0]).toBe('sealed.json');
  });

  it('pins every evidence path it cites', () => {
    for (const record of records) for (const path of record.evidence) expect(Object.keys(record.pins)).toContain(path);
  });
});
