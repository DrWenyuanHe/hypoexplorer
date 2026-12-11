// npx tsx --test scripts/lib/upstreamEvidence.test.mts
//
// build_upstream_processing.mts must choose the same record for a row whatever retained
// evidence is laid over the checkout. These tests hold that choice without the retained inputs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  candidateAccession, evidenceCandidates, evidenceKind, pinnedEvidence, selectEvidence, type RankableEvidence,
} from './upstreamEvidence.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const MATRIX = 'geo_replication/datasets/GSE254155_mmus_hypothalamus_fedfast/metadata/GSE254155_series_matrix.txt.gz';
const REVIEW_SOFT = 'data/author-validation/continued-sources/GSE254155/turbo-2026-11-15-design/sources/GSE254155_family.soft.gz';
const QC_SOFT = 'data/internal-qc/replication-2026-09-05/round3-b/sources/GSE254155_family.soft';
const ACCESSIONS = new Set(['GSE254155']);

// Every fixture record states processing, so ranking falls to kind and location: a SOFT outranks a
// series matrix wherever it sits, which is how a retained copy used to take a row over.
const load = (path: string): RankableEvidence => ({ path, kind: evidenceKind(path), processing: ['Reads were aligned with STAR'] });

function choose(paths: string[], options: { pin?: string; rediscover?: boolean; present?: string[] } = {}) {
  const present = new Set(options.present ?? paths);
  return selectEvidence('GSE254155', {
    pin: options.pin,
    rediscover: options.rediscover ?? false,
    candidates: evidenceCandidates(paths, ACCESSIONS).get('GSE254155') ?? [],
    exists: (path) => present.has(path),
    load,
  });
}

test('review copies under data/author-validation are never candidates', () => {
  assert.equal(candidateAccession(REVIEW_SOFT), undefined);
  assert.equal(candidateAccession(MATRIX), 'GSE254155');
  assert.equal(candidateAccession(QC_SOFT), 'GSE254155');
  assert.deepEqual(evidenceCandidates([MATRIX, REVIEW_SOFT], ACCESSIONS).get('GSE254155'), [MATRIX]);
});

test('an extra SOFT under continued-sources does not change the chosen record', () => {
  for (const options of [{ pin: MATRIX }, { pin: MATRIX, rediscover: true }, {}]) {
    const without = choose([MATRIX], options);
    const withReviewCopy = choose([MATRIX, REVIEW_SOFT], options);
    assert.equal(without.evidence?.path, MATRIX, JSON.stringify(options));
    assert.deepEqual(withReviewCopy, without, JSON.stringify(options));
  }
});

test('a pin holds against a better-ranked copy that appears on disk; --rediscover lets it in', () => {
  assert.equal(choose([MATRIX, QC_SOFT], { pin: MATRIX }).evidence?.path, MATRIX);
  assert.equal(choose([MATRIX, QC_SOFT], { pin: MATRIX, rediscover: true }).evidence?.path, QC_SOFT);
  assert.equal(choose([MATRIX, QC_SOFT]).evidence?.path, QC_SOFT, 'an unpinned accession is discovered');
});

test('a missing pinned or overriding record is reported instead of replaced', () => {
  assert.deepEqual(choose([MATRIX, QC_SOFT], { pin: MATRIX, present: [QC_SOFT] }), { evidence: null, missing: MATRIX });
  assert.deepEqual(selectEvidence('GSE254155', {
    forced: MATRIX, rediscover: false, candidates: [QC_SOFT], exists: (path) => path === QC_SOFT, load,
  }), { evidence: null, missing: MATRIX });
});

test('an override wins, and a pin that is not this accession\'s record is chosen afresh', () => {
  const forced = 'data/upstream-processing/2026-09-27/GSE254155-review.json';
  assert.equal(selectEvidence('GSE254155', {
    forced, pin: MATRIX, rediscover: false, candidates: [MATRIX], exists: () => true, load,
  }).evidence?.path, forced);
  assert.equal(choose([MATRIX], { pin: REVIEW_SOFT }).evidence?.path, MATRIX);
  assert.equal(choose([MATRIX], { pin: forced }).evidence?.path, MATRIX);
});

test('pins come from the committed table, NA rows left out, CRLF or not', () => {
  const tsv = 'accession\tevidence_path\tnotes\r\nGSE1\tgeo_replication/datasets/x/GSE1_series_matrix.txt.gz\tNA\r\nGSE2\tNA\tNA\r\n';
  assert.deepEqual([...pinnedEvidence(tsv)], [['GSE1', 'geo_replication/datasets/x/GSE1_series_matrix.txt.gz']]);
});

test('every committed row is pinned to its own record or to an override, never to a review copy', () => {
  const pins = pinnedEvidence(readFileSync(resolve(ROOT, 'geo_replication/config/upstream_processing.tsv'), 'utf8'));
  const overrides = JSON.parse(readFileSync(resolve(ROOT, 'geo_replication/config/upstream_processing.overrides.json'), 'utf8')) as {
    overrides: Record<string, { fields: { evidence_path?: string } }>;
  };
  assert.ok(pins.size > 100, `only ${pins.size} pinned rows`);
  for (const [accession, path] of pins) {
    const forced = overrides.overrides[accession]?.fields.evidence_path;
    assert.ok(forced === path || candidateAccession(path) === accession, `${accession}: ${path}`);
    assert.doesNotMatch(path, /^data\/author-validation\//, accession);
  }
});
