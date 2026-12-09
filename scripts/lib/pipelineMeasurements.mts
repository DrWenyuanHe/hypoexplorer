import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Re-verifies the evidence pins of the reviewed pipeline measurements that
 * src/data/reviewedPipelineMeasurements.ts appends to checks under review.
 * A missing or changed evidence file stops the quality build instead of
 * publishing a measurement whose evidence is gone.
 */
export function assertPipelineMeasurementEvidence(root: string): void {
  const path = 'data/quality/closable-2026-12-08/pipeline-measurements.json';
  const document = JSON.parse(readFileSync(resolve(root, path), 'utf8')) as {
    schemaVersion: number; records: { datasetId: string; evidence: string[]; pins: Record<string, string> }[];
  };
  if (document.schemaVersion !== 1 || !Array.isArray(document.records)) throw new Error(`${path}: unsupported schema`);
  for (const record of document.records) {
    for (const evidence of record.evidence) {
      if (!Object.hasOwn(record.pins, evidence)) throw new Error(`${record.datasetId}: evidence ${evidence} is not pinned`);
    }
    for (const [file, sha] of Object.entries(record.pins)) {
      const full = resolve(root, file);
      if (!existsSync(full)) throw new Error(`${record.datasetId}: pinned measurement evidence is missing: ${file}`);
      if (createHash('sha256').update(readFileSync(full)).digest('hex') !== sha) {
        throw new Error(`${record.datasetId}: pinned measurement evidence changed: ${file}`);
      }
    }
  }
}
