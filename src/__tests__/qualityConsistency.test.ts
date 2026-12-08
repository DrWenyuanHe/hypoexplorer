import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { datasetQuality } from '../data/datasetQualityR460';
import { AUTHOR_VALIDATION_REPORT } from '../data/authorValidation';
import { getInternalQc } from '../data/internalQc';
import { DATASETS } from '../data/datasets';

describe('quality decisions remain consistent across surfaces', () => {
  it('exports the same dataset and comparison decisions as the badge assessment', () => {
    const report = JSON.parse(readFileSync('data/quality/assessments.generated.json', 'utf8'));
    expect(report.records).toHaveLength(AUTHOR_VALIDATION_REPORT.records.length);
    for (const record of AUTHOR_VALIDATION_REPORT.records) {
      const row = report.records.find((r: { datasetId: string }) => r.datasetId === record.datasetId);
      expect(row).toMatchObject(datasetQuality(record));
      for (const id of Object.keys(row.contrasts)) expect(row.contrasts[id]).toEqual(datasetQuality(record, id));
    }
  });
  it('propagates all complete source reconstruction decisions into each registered contrast', () => {
    const sources = JSON.parse(readFileSync('data/internal-qc/source-authenticity-2026-09-05/round4/reader-evaluations.json', 'utf8'));
    expect(sources.records).toHaveLength(12);
    for (const source of sources.records) {
      const dataset = DATASETS.find(row => row.id === source.datasetId)!;
      for (const contrast of dataset.contrasts) {
        const check = getInternalQc(source.datasetId, contrast.id)!.checks.find(row => row.id === 'source_integrity')!;
        expect(check.status, `${source.accession}/${contrast.id}`).toBe(source.status);
        expect(check.note, `${source.accession}/${contrast.id}`).toContain(source.note);
      }
    }
  });
  it('propagates fifth-round source evidence and unresolved findings into every registered contrast', () => {
    const folders = ['round5', 'round5-keyed'];
    const records = folders.flatMap(folder => JSON.parse(readFileSync(`data/internal-qc/source-authenticity-2026-09-05/${folder}/reader-evaluations.json`, 'utf8')).records);
    expect(records).toHaveLength(13);
    expect(new Set(records.map(source => source.datasetId)).size).toBe(13);
    for (const source of records) {
      const dataset = DATASETS.find(row => row.id === source.datasetId)!;
      for (const contrast of dataset.contrasts) {
        const check = getInternalQc(source.datasetId, contrast.id)!.checks.find(row => row.id === 'source_integrity')!;
        expect(check.status, `${source.accession}/${contrast.id}`).toBe(source.status);
        expect(check.note, `${source.accession}/${contrast.id}`).toContain(source.note);
      }
    }
  });
});
