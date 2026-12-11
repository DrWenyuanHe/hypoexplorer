import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { QualityCheck } from '../../src/data/qualityChecks';
import { qualityCheck } from './internalQc.mjs';

// The CircaDB intake's source-bound audit as quality-check evidence. It mirrors
// oxtAvpIntakeEvidence.mts, which stays as sealed, with this intake's files,
// audit keys and limits: the time-series sibling is traced too, and a study whose
// values exist only as a CircaDB export has undocumented upstream processing.
export const CIRCADB_INTAKE_DIR = 'data/intake/circadb-2026-11-20';
export const CIRCADB_AUDIT = `${CIRCADB_INTAKE_DIR}/audit.generated.json`;
/** Fingerprints the audit must hold besides each study's own files (scripts/audit_circadb_intake_r460.mts). */
export const CIRCADB_AUDIT_DEPENDENCIES = [
  `${CIRCADB_INTAKE_DIR}/studies.json`, `${CIRCADB_INTAKE_DIR}/analyses.json`,
  'scripts/regen-r460/run_circadb_r460.R', 'scripts/lib/de_common.R',
  `${CIRCADB_INTAKE_DIR}/sources/prepare_inputs.py`, `${CIRCADB_INTAKE_DIR}/sources/fetch_circadb_assay.py`,
  'scripts/build_circadb_bundles_r460.mts', 'scripts/audit_circadb_intake_r460.mts', 'geo_replication/config/datasets.tsv',
] as const;
const AUDIT_KEYS = ['sourceIntegrity', 'preparedInputTrace', 'annotationTrace', 'expressionTrace', 'deTrace',
  'pathwayProvenance', 'modelEffectTrace', 'timeSeriesTrace'] as const;
/** Studies whose values come only from CircaDB's export: no deposited arrays, undocumented processing. */
const EXPORT_ONLY = new Set(['mouse_scn_circadian_gnf1m']);

/** A missing or stale source/output audit cannot supply passing badge evidence. */
export function createCircadbIntakeReader(root: string, read: (path: string) => Buffer) {
  const manifest = `${CIRCADB_INTAKE_DIR}/studies.json`;
  const studies = existsSync(resolve(root, manifest)) ? JSON.parse(read(manifest).toString('utf8')) : [];
  let saved: { current: boolean; records: any[]; fingerprints: Record<string, string> } | undefined;
  function audit() {
    if (saved) return saved;
    if (!existsSync(resolve(root, CIRCADB_AUDIT))) {
      saved = { current: false, records: [], fingerprints: {} };
      return saved;
    }
    const document = JSON.parse(read(CIRCADB_AUDIT).toString('utf8'));
    const pins = Object.entries(document.fingerprints ?? {});
    const current = document.schemaVersion === 1 && CIRCADB_AUDIT_DEPENDENCIES.every(path => document.fingerprints?.[path]) && pins.every(([path, expected]) =>
      existsSync(resolve(root, path)) && createHash('sha256').update(read(path)).digest('hex') === expected);
    saved = { current, records: document.analyses ?? [], fingerprints: document.fingerprints ?? {} };
    return saved;
  }
  return {
    evaluate(datasetId: string, trackId: string, contrastId: string): {
      preparation: QualityCheck; replication: QualityCheck; conservation: QualityCheck; normalization: QualityCheck; effects: QualityCheck;
    } | null {
      const study = studies.find((row: any) => row.id === datasetId);
      if (!study) return null;
      const evidence = [manifest, CIRCADB_AUDIT, ...(study.designReview?.evidencePaths ?? [])];
      const document = audit();
      const records = document.records.filter(row => row.datasetId === datasetId && row.track === trackId && row.contrast === contrastId);
      const record = records.length === 1 ? records[0] : null;
      const track = study.tracks?.find((row: any) => row.id === trackId);
      const contrastIndex = study.contrasts?.findIndex((row: any) => row.id === contrastId) ?? -1;
      const expectedId = track && contrastIndex >= 0 ? contrastIndex === 0 ? track.analysisId : `${track.analysisId}_${contrastId}` : null;
      const prefix = `${study.dir}/processed/${expectedId}`;
      const required = [track?.matrix, track?.samplesheet, `${study.dir}/metadata/${track?.analysisId}_source_files.tsv`,
        `${study.dir}/processed/${track?.analysisId}_model_input.tsv.gz`, `${study.dir}/processed/${track?.analysisId}_expression.tsv.gz`,
        `${study.dir}/processed/${track?.analysisId}_feature_map.tsv.gz`, `${prefix}_DE.tsv`, `${prefix}_SE.tsv`, `${prefix}_provenance.tsv`,
        `public/datasets/${datasetId}/track_${trackId}.js`, `public/datasets/${datasetId}/track_${trackId}.pathways.js`,
        `public/datasets/${datasetId}/timeseries_${trackId}.js`, ...(study.designReview?.evidencePaths ?? [])];
      const valid = document.current && record && record.analysisId === expectedId && required.every(path => path && document.fingerprints[path])
        && AUDIT_KEYS.every(key => record[key] === 'pass') && typeof record.valueRule === 'string' && record.valueRule.length > 0;
      const missing = 'The current source-bound CircaDB audit is missing or stale. No earlier passing result is inherited.';
      const preparation = qualityCheck('prepared_input_trace', 'Prepared matrix and output trace', valid ? 'pass' : 'not_assessed', valid
        ? 'Checksummed original GEO or CircaDB sources, the platform-annotation symbol binding and every prepared log-expression value trace to the current model input and public expression. Published DE, SE, pathways and the time-series sibling match their source outputs.' : missing, evidence);
      const resolved = ['pass', 'pass_with_notes'].includes(study.designReview?.replicationStatus);
      const replication = qualityCheck('independent_replication', 'Independent biological replication', valid && resolved ? 'pass' : 'not_assessed', valid && resolved
        ? `${study.designReview.biologicalUnit}. ${study.designReview.note} The reviewed unit is counted once; animals pooled into one array are not additional replicates.` : missing, evidence);
      const conservation = qualityCheck('count_conservation', 'Count conservation through preparation', valid ? 'not_applicable' : 'not_assessed', valid
        ? 'The input is log-scale microarray expression, not counts. Count conservation is not applicable; the preparation audit verifies the declared value rule instead.' : missing, evidence);
      const exportOnly = EXPORT_ONLY.has(datasetId);
      const normalization = qualityCheck('normalization', 'Normalization and transformation', valid ? exportOnly ? 'review' : 'pass' : 'not_assessed', !valid ? missing : exportOnly
        ? `Every model value is independently re-extracted from the retained CircaDB export and checked against the declared rule (${record.valueRule}), with unambiguous same-symbol probes averaged before fitting and no other transformation. The arrays were never deposited and CircaDB does not document its processing, so the upstream normalization cannot be checked against a primary source.`
        : `Every model value is independently re-extracted from its original file and checked against the declared rule (${record.valueRule}), with unambiguous same-symbol probes averaged before fitting and no other transformation. Upstream array normalization is source-documented; raw CEL normalization is outside this value-trace check.`, evidence);
      const effects = qualityCheck('model_effect_trace', 'Registered model effects and coefficient SE trace', valid ? 'pass' : 'not_assessed', valid
        ? 'For the registered exploratory night-minus-day comparison, every published effect equals the independently computed difference of model-input means, and moderated t equals logFC/SE. Current producer, configuration and output hashes are verified. Empirical-Bayes hyperparameter estimation is not independently reconstructed by this check.' : missing, evidence);
      return { preparation, replication, conservation, normalization, effects };
    },
  };
}
