/**
 * Comparison-scoped source integrity (data/quality/codex-2026-12-04/source-scope-decisions.json).
 *
 * A reviewed record lets a registered comparison pass source integrity when every value it
 * reads equals the complete reconstruction from the authenticated source exactly, while the
 * full registered input still differs in libraries no registered comparison reads. Every rebuild
 * recomputes the comparison from the pinned files. A changed pin, a differing selected value or
 * a difference outside the recorded set leaves the earlier check unchanged.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { QualityCheck } from '../../src/data/qualityChecks';

export const SOURCE_SCOPE_DECISIONS = 'data/quality/codex-2026-12-04/source-scope-decisions.json';
export const SOURCE_SCOPE_READER = 'scripts/lib/sourceComparisonScope.mts';

interface Pin { path: string; sha256: string }
interface ScopeRecord {
  datasetId: string; accession: string; contrastIds: string[]; decision: string;
  registeredInput: Pin; reconstruction: Pin; expectedDifferences: Array<{ feature: string; sample: string }>; evidence: string[];
}
interface ScopeDocument { schemaVersion: 1; version: string; reviewedAt: string; records: ScopeRecord[] }
interface Table { header: string[]; ids: string[]; columns: Map<string, string[]> }

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

function parse(bytes: Buffer): Table {
  const lines = gunzipSync(bytes).toString('utf8').replace(/\r\n/g, '\n').split('\n').filter((line) => line !== '');
  const header = lines[0].split('\t');
  const columns = new Map(header.slice(1).map((name) => [name, [] as string[]]));
  const ids: string[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    if (cells.length !== header.length) throw new Error(`row ${ids.length + 1} has ${cells.length} cells, expected ${header.length}`);
    ids.push(cells[0]);
    header.slice(1).forEach((name, index) => { columns.get(name)!.push(cells[index + 1]); });
  }
  return { header, ids, columns };
}

export function createSourceComparisonScopeReader(root: string, io: { readBytes: (path: string) => Buffer; fingerprint: (path: string) => string }) {
  const decisionsPath = resolve(root, SOURCE_SCOPE_DECISIONS);
  io.fingerprint(resolve(root, SOURCE_SCOPE_READER));
  const document: ScopeDocument | null = existsSync(decisionsPath) ? JSON.parse(io.readBytes(decisionsPath).toString('utf8')) : null;
  const cache = new Map<string, { registered: Table; reconstruction: Table } | string>();

  function load(record: ScopeRecord) {
    if (!cache.has(record.datasetId)) {
      try {
        const tables = [record.registeredInput, record.reconstruction].map((pin) => {
          const path = resolve(root, pin.path);
          if (!existsSync(path)) throw new Error(`Missing evidence: ${pin.path}`);
          const bytes = io.readBytes(path);
          if (sha256(bytes) !== pin.sha256) throw new Error(`Changed evidence: ${pin.path}`);
          return parse(bytes);
        });
        cache.set(record.datasetId, { registered: tables[0], reconstruction: tables[1] });
      } catch (error) { cache.set(record.datasetId, error instanceof Error ? error.message : String(error)); }
    }
    return cache.get(record.datasetId)!;
  }

  return {
    /** The comparison-scoped check, or null when no reviewed record applies. */
    evaluate({ datasetId, contrastId, samples, previous }: { datasetId: string; contrastId: string; samples: string[]; previous: QualityCheck }): QualityCheck | null {
      if (document?.schemaVersion !== 1) return null;
      const record = document.records.find((entry) => entry.datasetId === datasetId && entry.contrastIds.includes(contrastId));
      if (!record || previous.status !== 'not_assessed') return null;
      const evidence = [...new Set([...(previous.evidence ?? []), SOURCE_SCOPE_DECISIONS, SOURCE_SCOPE_READER,
        record.registeredInput.path, record.reconstruction.path, ...record.evidence])];
      const keep = (reason: string): QualityCheck => ({ ...previous, note: `${previous.note} Comparison-scoped review not applied: ${reason}`, evidence });
      const tables = load(record);
      if (typeof tables === 'string') return keep(tables);
      const { registered, reconstruction } = tables;
      if (registered.header.join('\t') !== reconstruction.header.join('\t')) return keep('column order differs from the reconstruction.');
      if (registered.ids.join('\n') !== reconstruction.ids.join('\n')) return keep('feature order differs from the reconstruction.');
      const missing = samples.filter((sample) => !registered.columns.has(sample));
      if (!samples.length || missing.length) return keep(`selected libraries absent from the input: ${missing.join(', ') || 'none selected'}.`);
      const differences: Array<{ feature: string; sample: string; delta: number }> = [];
      for (const [sample, values] of registered.columns) {
        const source = reconstruction.columns.get(sample)!;
        values.forEach((value, row) => {
          const a = Number(value), b = Number(source[row]);
          if (!(Number.isFinite(a) && Number.isFinite(b)) || a !== b) differences.push({ feature: registered.ids[row], sample, delta: Math.abs(a - b) });
        });
      }
      const expected = new Set(record.expectedDifferences.map((entry) => `${entry.feature}\t${entry.sample}`));
      const unexpected = differences.filter((entry) => !expected.has(`${entry.feature}\t${entry.sample}`));
      if (unexpected.length) return keep(`${unexpected.length} difference(s) outside the reviewed set.`);
      const selected = new Set(samples);
      const inSelection = differences.filter((entry) => selected.has(entry.sample));
      if (inSelection.length) return keep(`${inSelection.length} selected value(s) differ from the reconstruction.`);
      const compared = samples.length * registered.ids.length;
      const largest = Math.max(0, ...differences.map((entry) => entry.delta));
      return {
        ...previous, status: 'pass',
        note: `Comparison scope: all ${compared.toLocaleString('en-US')} values in the ${samples.length} selected libraries equal the complete reconstruction from the authenticated official source exactly (binary64, no tolerance). `
          + `The full registered input still differs from that reconstruction in ${differences.length} cell(s) of libraries no registered comparison reads `
          + `(${differences.map((entry) => `${entry.feature} in ${entry.sample}`).join('; ')}; largest difference ${largest}), and no record documents how the workbook was converted. `
          + `Reviewed decision ${document.reviewedAt} (${document.version}).`,
        evidence,
      };
    },
  };
}
