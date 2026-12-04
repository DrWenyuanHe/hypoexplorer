/**
 * Writes the reviewed decision files from the refuter-corrected proposals approved on 2026-12-04.
 *
 *   pnpm exec tsx data/quality/codex-2026-12-04/scripts/build_decisions.mts [--check]
 *
 * Every pin is computed from the file as it is now; a missing file stops the build.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPLICATION_DECISIONS, SOURCE_REPLAY_DECISIONS, pinOf, type Pin } from '../../../../scripts/lib/reviewedDecisions20261204.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PASS = 'data/quality/codex-2026-12-04';
const CHECK = process.argv.includes('--check');
const pin = (path: string): Pin => {
  const absolute = resolve(ROOT, path);
  assert.ok(existsSync(absolute), `missing ${path}`);
  return pinOf(path, readFileSync(absolute));
};
const corrected = (id: string) => JSON.parse(readFileSync(resolve(ROOT, `${PASS}/corrected/${id}.json`), 'utf8'));
const proposalPins = (id: string): Pin[] => [`${PASS}/findings/${id}.json`, `${PASS}/verdicts/${id}.json`, `${PASS}/corrected/${id}.json`].map(pin);
const configs = (() => {
  const [header, ...rows] = readFileSync(resolve(ROOT, 'geo_replication/config/datasets.tsv'), 'utf8').replace(/\r\n/g, '\n').trim().split('\n').map((line) => line.split('\t'));
  return rows.map((cells) => Object.fromEntries(header.map((key, index) => [key, cells[index]])) as Record<string, string>);
})();

const sourceReplays = [
  { id: 'mouse_hypo_astro_hfhs_gse205313', producer: 'scripts/regen-r460/prep_GSE205313_r460.R',
    registered: 'geo_replication/datasets/GSE205313_mmus_hypo_astrocyte_hfhs/raw/GSE205313_hypo_astrocyte_counts.tsv.gz',
    replayed: 'data/internal-qc/codex-2026-12-04/GSE205313/replay/GSE205313_mmus_hypo_astrocyte_hfhs/raw/GSE205313_hypo_astrocyte_counts.tsv.gz' },
  { id: 'mouse_hypo_fasting_gse87544', producer: 'scripts/prep_GSE87544.R',
    registered: 'geo_replication/datasets/GSE87544_mmus_hypothalamus_scrna_fasting/raw/GSE87544_mouse_pseudobulk_counts.tsv.gz',
    replayed: 'data/internal-qc/codex-2026-12-04/GSE87544/replay/GSE87544_pseudobulk-counts.tsv.gz' },
];
const replications = ['mouse_hypo_akkermansia_gse212491', 'mouse_hypo_fasting_gse294478', 'mouse_hypo_cox10_gse224780'];

const sourceDocument = {
  schemaVersion: 1, version: 'reviewed-source-replay-v1', reviewedAt: '2026-12-04',
  policy: 'Source integrity passes when the registered preparation, run on freshly downloaded official files, reproduces the registered input byte for byte. Each decision was proposed by one reviewer, upheld by an independent refuter and approved by the maintainer.',
  records: sourceReplays.map(({ id, producer, registered, replayed }) => {
    const proposal = corrected(id);
    const check = proposal.checks.find((entry: { id: string }) => entry.id === 'source_integrity');
    assert.equal(check?.proposedStatus, 'pass', `${id}: corrected proposal does not propose a pass`);
    const registeredPin = pinOf(registered, readFileSync(resolve(ROOT, registered)));
    const replayedPin = pinOf(replayed, readFileSync(resolve(ROOT, replayed)));
    assert.equal(registeredPin.sha256, replayedPin.sha256, `${id}: replay differs from the registered input`);
    const exclude = new Set([registered, replayed, producer, 'geo_replication/config/datasets.tsv']);
    return { datasetId: id, accession: proposal.accession, note: check.proposedNote,
      registeredInput: registeredPin, replayedInput: replayedPin, producer: pin(producer),
      pins: [...proposalPins(id), ...[...new Set(check.evidence as string[])].filter((path) => !exclude.has(path)).map(pin)] };
  }),
};

const replicationDocument = {
  schemaVersion: 1, version: 'reviewed-replication-v1', reviewedAt: '2026-12-04',
  policy: 'Applies the replication policy of data/internal-qc/replication-2026-09-05/README.md to one exact dataset, comparison, configuration and arm membership. Each decision was proposed by one reviewer, upheld by an independent refuter and approved by the maintainer; it replaces only a not_assessed check.',
  records: replications.map((id) => {
    const proposal = corrected(id);
    const check = proposal.checks.find((entry: { id: string }) => entry.id === 'independent_replication');
    const record = proposal.proposedRecords.find((entry: { ledger: string }) => entry.ledger.endsWith('reviewed-specifications.json')).record;
    const mappingPath = `data/internal-qc/codex-2026-12-04/${proposal.accession}/reviewed-mapping.json`;
    const mapping = JSON.parse(readFileSync(resolve(ROOT, mappingPath), 'utf8')) as { mappings: { sample: string; group: string }[] };
    assert.equal(createHash('sha256').update(JSON.stringify(mapping.mappings)).digest('hex'), record.mappingSha256, `${id}: mapping differs from the proposed record`);
    assert.equal(record.contrasts.length, 1, `${id}: expected one comparison`);
    assert.equal(record.proposedStatus, check.proposedStatus, `${id}: record and check disagree`);
    assert.equal(record.note, check.proposedNote, `${id}: record and check notes differ`);
    const current = configs.find((row) => row.id === record.configId);
    assert.ok(current && JSON.stringify(current) === JSON.stringify(record.config), `${id}: configuration differs from the current datasets.tsv row`);
    const arm = (group: string) => mapping.mappings.filter((entry) => entry.group === group).map((entry) => entry.sample);
    return { datasetId: id, accession: proposal.accession, contrastId: record.contrasts[0], status: record.proposedStatus, note: record.note,
      config: record.config, baseline: arm('control'), cases: arm('case'), mapping: pin(mappingPath),
      pins: [...proposalPins(id), ...[...new Set([record.sheet.path ?? record.sheet, ...check.evidence as string[], ...record.sources.map((source: { path: string }) => source.path)])]
        .filter((path) => path !== mappingPath && path !== 'geo_replication/config/datasets.tsv').map(pin)] };
  }),
};

for (const [path, document] of [[SOURCE_REPLAY_DECISIONS, sourceDocument], [REPLICATION_DECISIONS, replicationDocument]] as const) {
  const text = `${JSON.stringify(document, null, 2)}\n`;
  const target = resolve(ROOT, path);
  if (CHECK) assert.equal(existsSync(target) ? readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : null, text, `${path} is stale`);
  else writeFileSync(target, text);
  console.log(`${CHECK ? 'Current' : 'Wrote'} ${path}: ${document.records.length} records, ${document.records.reduce((n, r) => n + r.pins.length, 0)} pins`);
}
