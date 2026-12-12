import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessAuthorConcordance } from '../data/authorConcordance';
import { assessCurrentAuthorConcordance } from '../data/authorConcordanceR460';
import { AUTHOR_VALIDATION_REPORT, requireAuthorValidation } from '../data/authorValidation';
import { datasetQuality as sealedDatasetQuality } from '../data/datasetQuality';
import { datasetQuality, qualitySearchText } from '../data/datasetQualityR460';

// The R 4.6.0 regeneration changed every comparison the sealed concordance-reviews.json bound.
// The sealed datasetQuality.ts still reads only that ledger; its successor applies the active
// re-reviews (data/quality/regeneration-r460-2026-09-25/README.md).
const SUCCESSOR_LEDGER = 'data/author-validation/regeneration-r460-2026-09-25/concordance-reviews-r460.json';
const RESTORED = ['chicken_hypo_development_gse104255', 'mouse_arc_corticosterone_gse128148',
  'mouse_arc_hfd_gse284408', 'mouse_hypo_thrb_k146q_gse167105'];
// The 2026-11-21 Codex closure pass added comparison specs and direct reviews that pass
// author-concordance-v2 on their own numbers, without either concordance-review ledger.
const DIRECT_PASSES = ['mouse_gnrh_androgen_gse162563', 'mouse_hypo_fedfast_gse254155',
  'mouse_hypo_insulin_gse132352', 'rat_hypo_ozone_gse133293', 'rat_mbh_perinatal_des_gse225359',
  // 2026-12-08: the GSE132308 full-table ZT6 spec (data/internal-qc/closable-2026-12-08/README.md).
  'mouse_vlpo_galanin_sleep_gse132308',
  // 2026-12-11: the GSE123983 historical-symbol spec (data/author-validation/codex-2026-12-11/README.md).
  'mouse_leprb_stat3_gse123983'];
// The 2026-12-11 Codex pass settled two effect definitions in its own ledger; the sealed
// datasetQuality.ts reads only the original ledger, so it keeps both at review.
const PASS_LEDGER_2026_12_11 = 'data/author-validation/codex-2026-12-11/concordance-reviews.json';
const REVIEWED_2026_12_11 = ['mouse_hypo_celastrol_gse252779', 'mouse_pvn_hfd_gse198437'];
const count = (quality: typeof datasetQuality, key: 'pipelineQc' | 'experimentalDesign' | 'authorConcordance', status: string) =>
  AUTHOR_VALIDATION_REPORT.records.filter((record) => quality(record)[key].status === status).length;

describe('current quality decisions after the R 4.6.0 regeneration', () => {
  it('restores the 36 author-concordance passes through the successor re-reviews', () => {
    expect(count(datasetQuality, 'authorConcordance', 'pass')).toBe(36);
    // Without the later ledgers, the four re-reviewed and two 2026-12-11 comparisons would drop to review.
    expect(count(sealedDatasetQuality, 'authorConcordance', 'pass')).toBe(30);
    for (const id of DIRECT_PASSES) {
      const record = requireAuthorValidation(id);
      expect(datasetQuality(record).authorConcordance.status, id).toBe('pass');
      expect(sealedDatasetQuality(record).authorConcordance.status, id).toBe('pass');
    }
    const changed = AUTHOR_VALIDATION_REPORT.records
      .filter((record) => datasetQuality(record).authorConcordance.status !== sealedDatasetQuality(record).authorConcordance.status)
      .map((record) => record.datasetId).sort();
    expect(changed).toEqual([...RESTORED, ...REVIEWED_2026_12_11].sort());
  });

  it('changes only author concordance, never pipeline QC or experimental design', () => {
    for (const record of AUTHOR_VALIDATION_REPORT.records) {
      const current = datasetQuality(record);
      const sealed = sealedDatasetQuality(record);
      expect(current.internalQc, record.datasetId).toEqual(sealed.internalQc);
      expect(current.pipelineQc, record.datasetId).toEqual(sealed.pipelineQc);
      expect(current.experimentalDesign, record.datasetId).toEqual(sealed.experimentalDesign);
    }
  });

  it.each(RESTORED)('passes %s only through reviews cited from the successor ledger', (id) => {
    const record = requireAuthorValidation(id);
    expect(assessAuthorConcordance(record).status).toBe('review');
    const current = assessCurrentAuthorConcordance(record);
    expect(current.status).toBe('pass');
    const reviewed = current.checks.filter((check) => ['author_cohort', 'author_effects'].includes(check.id) && check.evidence);
    expect(reviewed.length).toBeGreaterThan(0);
    for (const check of reviewed) {
      expect(check.status).toBe('pass');
      expect(check.evidence).toContain(SUCCESSOR_LEDGER);
      expect(check.evidence).not.toContain('data/author-validation/concordance-reviews.json');
    }
    expect(qualitySearchText(record)).toContain('Author concordance passed');
  });

  it.each(REVIEWED_2026_12_11)('passes %s only through its effect review in the 2026-12-11 ledger', (id) => {
    const record = requireAuthorValidation(id);
    expect(assessAuthorConcordance(record).status).toBe('review');
    expect(record.verification.comparability.dimensions.effects.status).toBe('limited');
    const current = assessCurrentAuthorConcordance(record);
    expect(current.status).toBe('pass');
    const effects = current.checks.find((check) => check.id === 'author_effects');
    expect(effects?.status).toBe('pass');
    expect(effects?.evidence?.[0]).toBe(PASS_LEDGER_2026_12_11);
  });

  it('matches the combined quality ledger built by scripts/build_quality_report_r460.mts', () => {
    const report = JSON.parse(readFileSync('data/quality/assessments.generated.json', 'utf8'));
    const passes = report.records.filter((row: { authorConcordance: { status: string } }) => row.authorConcordance.status === 'pass');
    expect(passes).toHaveLength(36);
    for (const id of [...RESTORED, ...DIRECT_PASSES, ...REVIEWED_2026_12_11]) {
      expect(report.records.find((row: { datasetId: string }) => row.datasetId === id).authorConcordance)
        .toEqual(datasetQuality(requireAuthorValidation(id)).authorConcordance);
    }
  });
});
