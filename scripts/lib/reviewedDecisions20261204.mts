/**
 * Reviewed decisions from the 2026-12-04 pipeline/design pass (data/quality/codex-2026-12-04/).
 *
 * Each decision was proposed by one reviewer, checked by an independent refuter and approved by the
 * maintainer. The decision files pin every file a decision rests on. Every rebuild re-verifies those
 * pins, the registered configuration and the arm membership; if any differs, the earlier check is
 * kept with a note saying why the decision was not applied. A decision only replaces a check whose
 * earlier status is not_assessed, so it can never override a failure or a recorded review.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { QualityCheck, QualityStatus } from '../../src/data/qualityChecks';

export const REVIEWED_DECISIONS_READER = 'scripts/lib/reviewedDecisions20261204.mts';
export const SOURCE_REPLAY_DECISIONS = 'data/quality/codex-2026-12-04/source-replay-decisions.json';
export const REPLICATION_DECISIONS = 'data/quality/codex-2026-12-04/replication-decisions.json';

export interface Pin { path: string; sha256: string; bytes: number; scheme: 'exact' | 'crlf-to-lf' }
const TEXT = /\.(?:ts|tsx|mts|cjs|mjs|js|json|csv|tsv|txt|xml|md|r|py|log|soft|html)$/i;

/** Text pins tolerate checkout line endings; every other file is pinned by its exact bytes. */
export function pinOf(path: string, bytes: Buffer): Pin {
  const text = TEXT.test(path);
  const payload = text ? Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : bytes;
  return { path, sha256: createHash('sha256').update(payload).digest('hex'), bytes: payload.length, scheme: text ? 'crlf-to-lf' : 'exact' };
}

type Io = { readBytes: (absolutePath: string) => Buffer; fingerprint: (absolutePath: string) => string };

function verifier(root: string, io: Io) {
  const absolute = (path: string): string => {
    const target = resolve(root, path);
    const within = relative(resolve(root), target);
    if (!path || isAbsolute(path) || path.includes('\\') || !within || within.startsWith('..') || isAbsolute(within)) throw new Error(`Invalid evidence path: ${path}`);
    return target;
  };
  return {
    load<T>(path: string): T | null {
      const target = absolute(path);
      if (!existsSync(target)) return null;
      io.fingerprint(target);
      return JSON.parse(io.readBytes(target).toString('utf8')) as T;
    },
    check(pins: Pin[]): void {
      for (const pin of pins) {
        const target = absolute(pin.path);
        if (!existsSync(target)) throw new Error(`Missing evidence: ${pin.path}`);
        const current = pinOf(pin.path, io.readBytes(target));
        if (current.sha256 !== pin.sha256 || current.bytes !== pin.bytes || current.scheme !== pin.scheme) throw new Error(`Changed evidence: ${pin.path}`);
      }
    },
  };
}

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sorted(v)])) : value;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

interface SourceReplayRecord {
  datasetId: string; accession: string; note: string;
  registeredInput: Pin; replayedInput: Pin; producer: Pin; pins: Pin[];
}
interface ReplicationRecord {
  datasetId: string; accession: string; contrastId: string; status: QualityStatus; note: string;
  config: Record<string, string>; baseline: string[]; cases: string[]; mapping: Pin; pins: Pin[];
}
interface DecisionDocument<T> { schemaVersion: 1; version: string; reviewedAt: string; records: T[] }

function finish(previous: QualityCheck, evidence: string[], status: QualityStatus, note: string): QualityCheck {
  return { ...previous, status, note, evidence: [...new Set([...(previous.evidence ?? []), ...evidence])] };
}

/** Source integrity proven by a byte-identical replay of the registered preparation from fresh official downloads. */
export function createReviewedSourceReplayReader(root: string, io: Io) {
  const v = verifier(root, io);
  io.fingerprint(resolve(root, REVIEWED_DECISIONS_READER));
  const document = v.load<DecisionDocument<SourceReplayRecord>>(SOURCE_REPLAY_DECISIONS);
  return {
    evaluate({ datasetId, previous }: { datasetId: string; previous: QualityCheck }): QualityCheck | null {
      const record = document?.schemaVersion === 1 ? document.records.find((entry) => entry.datasetId === datasetId) : undefined;
      if (!record || previous.status !== 'not_assessed') return null;
      const evidence = [SOURCE_REPLAY_DECISIONS, REVIEWED_DECISIONS_READER, record.registeredInput.path, record.replayedInput.path, record.producer.path, ...record.pins.map((pin) => pin.path)];
      try {
        if (record.registeredInput.scheme !== 'exact' || record.replayedInput.scheme !== 'exact'
          || record.registeredInput.sha256 !== record.replayedInput.sha256 || record.registeredInput.bytes !== record.replayedInput.bytes) throw new Error('the replay is not byte-identical to the registered input');
        v.check([record.registeredInput, record.replayedInput, record.producer, ...record.pins]);
      } catch (error) {
        return finish(previous, evidence, previous.status, `${previous.note} The reviewed source replay (${document!.reviewedAt}) was not applied: ${error instanceof Error ? error.message : String(error)}.`);
      }
      return finish(previous, evidence, 'pass', `${record.note} Reviewed decision ${document!.reviewedAt} (${document!.version}).`);
    },
  };
}

/** Independent-replication decisions for one exact dataset/contrast, configuration and arm membership. */
export function createReviewedReplicationReader(root: string, io: Io) {
  const v = verifier(root, io);
  io.fingerprint(resolve(root, REVIEWED_DECISIONS_READER));
  const document = v.load<DecisionDocument<ReplicationRecord>>(REPLICATION_DECISIONS);
  return {
    evaluate({ datasetId, contrastId, config, baseline, cases, previous }: {
      datasetId: string; contrastId: string; config: Record<string, string> | undefined; baseline: string[]; cases: string[]; previous: QualityCheck;
    }): QualityCheck | null {
      const record = document?.schemaVersion === 1 ? document.records.find((entry) => entry.datasetId === datasetId && entry.contrastId === contrastId) : undefined;
      if (!record || previous.status !== 'not_assessed') return null;
      const evidence = [REPLICATION_DECISIONS, REVIEWED_DECISIONS_READER, record.mapping.path, ...record.pins.map((pin) => pin.path)];
      try {
        if (!['pass', 'review'].includes(record.status)) throw new Error(`unsupported status ${record.status}`);
        if (!same(config ?? null, record.config)) throw new Error('the registered configuration differs');
        if (!same([...baseline].sort(), [...record.baseline].sort()) || !same([...cases].sort(), [...record.cases].sort())) throw new Error('the arm membership differs');
        v.check([record.mapping, ...record.pins]);
      } catch (error) {
        return finish(previous, evidence, previous.status, `${previous.note} The reviewed replication decision (${document!.reviewedAt}) was not applied: ${error instanceof Error ? error.message : String(error)}.`);
      }
      return finish(previous, evidence, record.status, `${record.note} Reviewed decision ${document!.reviewedAt} (${document!.version}).`);
    },
  };
}
