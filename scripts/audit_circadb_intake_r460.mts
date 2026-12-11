// Source-bound value/model/output audit for the CircaDB hypothalamic time-course intake.
//   npx tsx scripts/audit_circadb_intake_r460.mts [--check]
// It re-extracts every value from the retained ORIGINAL files with code
// independent of sources/prepare_inputs.py, and traces it through the prepared
// matrix, the pre-fit symbol averaging, the public expression table, the DE
// table (unadjusted group effects and t = logFC/SE), the explorer bundles and
// the time-series sibling. A missing source, changed value, stale provenance or
// unreviewed phase assignment fails. Empirical-Bayes hyperparameters, CEL
// normalization, CircaDB's own undocumented processing and author concordance
// are outside this audit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { DATASETS } from '../src/data/datasets';
import { strictSiblingPathwaysFor } from '../src/data/rawTrack';
import type { PathwaySibling, RawTrack, TimeSeriesBundle } from '../src/types';
import { roundEffect, roundProb } from './lib/bundleSlim.mjs';
import { readVerifiedFgseaSet } from './lib/fgseaProvenance.mjs';
import { normalizeGene } from './lib/geneSymbol.mjs';
import { CIRCADB_INTAKE, readAdditiveIntake } from './lib/historicalEvidence.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INTAKE = 'data/intake/circadb-2026-11-20';
const MANIFEST = `${INTAKE}/studies.json`, ANALYSES = `${INTAKE}/analyses.json`, AUDIT = `${INTAKE}/audit.generated.json`;
const PRODUCER = 'scripts/regen-r460/run_circadb_r460.R';
const DEPENDENCIES = [PRODUCER, 'scripts/lib/de_common.R', `${INTAKE}/sources/prepare_inputs.py`,
  `${INTAKE}/sources/fetch_circadb_assay.py`, 'scripts/build_circadb_bundles_r460.mts', 'scripts/audit_circadb_intake_r460.mts'];
const fingerprints: Record<string, string> = {};
assert.ok(process.argv.slice(2).every(arg => arg === '--check'), 'Only --check is supported');
assert.equal(MANIFEST, CIRCADB_INTAKE);

function bytes(path: string): Buffer {
  assert.ok(path && !isAbsolute(path) && !path.includes('\\') && !path.split('/').some(part => part === '' || part === '..' || part === '.'), `Unsafe evidence path: ${path}`);
  const body = readFileSync(resolve(ROOT, path));
  fingerprints[path] = createHash('sha256').update(body).digest('hex');
  return body;
}
const sha = (path: string): string => { bytes(path); return fingerprints[path]; };
const text = (path: string): string => { const body = bytes(path); return (path.endsWith('.gz') ? gunzipSync(body) : body).toString('utf8'); };
function table(path: string): Record<string, string>[] {
  const lines = text(path).trimEnd().split(/\r?\n/);
  const header = lines.shift()!.split('\t');
  assert.equal(new Set(header).size, header.length, `Duplicate header: ${path}`);
  return lines.filter(Boolean).map((line, index) => {
    const cells = line.split('\t');
    assert.equal(cells.length, header.length, `Malformed row ${index + 2}: ${path}`);
    return Object.fromEntries(header.map((name, column) => [name, cells[column]]));
  });
}
function number(value: string | undefined): number {
  assert.ok(value !== undefined && value !== '' && value !== 'NA', 'Missing numeric value');
  const out = Number(value); assert.ok(Number.isFinite(out), 'Nonfinite numeric value'); return out;
}
function near(actual: number, expected: number, note: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance + 1e-8 * Math.abs(expected), `${note}: ${actual} != ${expected}`);
}
function unique(rows: Record<string, string>[], key: string, label: string): Map<string, Record<string, string>> {
  assert.ok(rows.every(row => row[key]), `Missing ${key}: ${label}`);
  const out = new Map(rows.map(row => [row[key], row]));
  assert.equal(out.size, rows.length, `Duplicate ${key}: ${label}`); return out;
}
function jsonp<T>(path: string): T {
  return JSON.parse(bytes(path).toString('utf8').replace(/^var [A-Za-z0-9_$]+ = /, '').replace(/;\s*$/, ''));
}
const cells = (line: string) => line.split('\t').map(value => value.replace(/^"|"$/g, ''));

/** probe -> final log2 values in samplesheet order, derived from the ORIGINAL file only. */
type Original = { values: Map<string, number[]>; rule: string };
const positiveLog2 = (value: number, note: string): number => { assert.ok(value > 0, `${note}: non-positive linear value`); return Math.log2(value); };
function geoOriginal(path: string, sheet: Record<string, string>[], titlePrefix: string, log2: boolean): Original {
  const lines = text(path).split(/\r?\n/);
  const begin = lines.indexOf('!series_matrix_table_begin'), end = lines.indexOf('!series_matrix_table_end');
  assert.ok(begin >= 0 && end > begin + 1, `Series matrix table absent: ${path}`);
  const header = cells(lines[begin + 1]);
  const titles = cells(lines.find(line => line.startsWith('!Sample_title'))!).slice(1);
  assert.equal(titles.length, header.length - 1, 'Series titles do not match data columns');
  // The reviewed selection is exactly every GSM titled <prefix>CT<n>: no other
  // tissue, no duplicate and no omission can pass.
  const pattern = new RegExp(`^${titlePrefix}CT\\d+$`);
  const reviewed = titles.map((title, index) => ({ title, gsm: header[index + 1] })).filter(({ title }) => pattern.test(title));
  assert.equal(reviewed.length, 24, `${path}: expected 24 ${titlePrefix} arrays`);
  assert.deepEqual(sheet.map(row => row.source_column).sort(), reviewed.map(({ gsm, title }) => `${gsm} ${title}`).sort(),
    `${path}: samplesheet does not use exactly the reviewed ${titlePrefix} arrays`);
  const columns = sheet.map(row => {
    const [gsm, title] = row.source_column.split(' ');
    const column = header.indexOf(gsm);
    assert.ok(column > 0 && titles[column - 1] === title, `${row.sample}: GSM/title binding changed (${row.source_column})`);
    assert.equal(Number(/CT(\d+)$/.exec(title)?.[1]), number(row.ct), `${row.sample}: CT differs from the GEO sample title`);
    return column;
  });
  const values = new Map<string, number[]>();
  for (const line of lines.slice(begin + 2, end)) {
    if (!line) continue;
    const row = cells(line);
    assert.ok(!values.has(row[0]), `Duplicate source probe ${row[0]}`);
    values.set(row[0], columns.map(column => (log2 ? positiveLog2(number(row[column]), row[0]) : number(row[column]))));
  }
  return { values, rule: log2 ? 'log2(deposited linear value)' : 'deposited log2 value unchanged' };
}
function pandaOriginal(path: string, sheet: Record<string, string>[]): Original {
  const lines = text(path).split(/\r\n|\r|\n/).filter(Boolean);
  const header = lines[0].split(',');
  // Each unit is one timepoint: the log2 mean of its rep1 and rep2 arrays. Every
  // released array must be used exactly once.
  const used: string[] = [];
  const pairs = sheet.map(row => {
    const names = row.source_column.split('+');
    assert.equal(names.length, 2, `${row.sample}: a Panda unit must name its two replicate arrays`);
    return names.map((name, index) => {
      const match = /^scn_ct(\d+)_rep([12])\.cel$/.exec(name);
      assert.ok(match && Number(match[1]) === number(row.ct) && Number(match[2]) === index + 1, `${row.sample}: replicate binding changed (${name})`);
      const column = header.indexOf(name);
      assert.ok(column > 0, `${name}: absent from the CircaDB release`);
      used.push(name);
      return column;
    });
  });
  assert.deepEqual([...used].sort(), header.slice(1).sort(), 'Panda units do not use every released array exactly once');
  const values = new Map<string, number[]>();
  for (const line of lines.slice(1)) {
    const row = line.split(',');
    assert.equal(row.length, header.length, `Ragged CircaDB row ${row[0]}`);
    assert.ok(!values.has(row[0]), `Duplicate source probe ${row[0]}`);
    values.set(row[0], pairs.map(([a, b]) => (positiveLog2(number(row[a]), row[0]) + positiveLog2(number(row[b]), row[0])) / 2));
  }
  return { values, rule: 'mean of log2(rep1) and log2(rep2), CircaDB linear gcrma' };
}
function gnf1mOriginal(dir: string, sheet: Record<string, string>[]): Original {
  // Re-assemble the export from the verbatim responses. The receipts must cover
  // the complete reviewed probe inventory, each probe requested exactly once,
  // all from assay 21; a partial or redirected retrieval cannot pass.
  const base = `${dir}/raw/circadb_assay21`;
  const inventory = text(`${dir}/metadata/GPL1073_gene_probe_ids.txt`).split(/\r?\n/).filter(Boolean);
  const receipts = text(`${base}/receipts.jsonl`).trim().split('\n').map(line => JSON.parse(line)).filter(row => row.ok);
  const batches = new Map<number, any>();
  for (const receipt of receipts) {
    assert.ok(!batches.has(receipt.batch), `Duplicate receipt for batch ${receipt.batch}`);
    assert.ok(String(receipt.url).endsWith('assays%5B%5D=21'), `Batch ${receipt.batch} was not a CircaDB assay 21 request`);
    batches.set(receipt.batch, receipt);
  }
  const ordered = [...batches.values()].sort((a, b) => a.batch - b.batch);
  assert.deepEqual(ordered.map(r => r.batch), ordered.map((_, index) => index), 'CircaDB batches are not contiguous');
  assert.deepEqual(ordered.flatMap(r => r.requested), inventory, 'Receipts do not request exactly the reviewed GPL1073 probe inventory');
  const values = new Map<string, number[]>();
  const times = sheet.map(row => number(row.ct));
  for (const receipt of ordered) {
    assert.equal(sha(`${base}/responses/${receipt.file}`), receipt.sha256, `CircaDB response changed: ${receipt.file}`);
    const requested = new Set<string>(receipt.requested);
    const lines = text(`${base}/responses/${receipt.file}`).trimEnd().split(/\r?\n/);
    assert.equal(lines[0], 'Probeset_ID,Symbol,Time,Values,JTKP,JTKQ,JTKperiod,JTKphase,Tissue', 'CircaDB export header changed');
    for (const line of lines.slice(1)) {
      // CircaDB leaves commas inside symbol lists unescaped: anchor both ends.
      const raw = line.split(',');
      assert.ok(raw.length >= 9, `Malformed CircaDB row ${raw[0]}`);
      const fields = [raw[0], raw.slice(1, -7).join(','), ...raw.slice(-7)];
      if (!requested.has(fields[0])) continue;
      assert.deepEqual(fields[2].split(';').map(Number), times, `${fields[0]}: CircaDB time axis differs from the samplesheet`);
      assert.equal(fields[8], 'WT_SCN', `${fields[0]}: response is not CircaDB assay 21`);
      const row = fields[3].split(';').map(value => positiveLog2(Number(value), fields[0]));
      const previous = values.get(fields[0]);
      if (previous) assert.deepEqual(previous, row, `${fields[0]}: conflicting CircaDB responses`);
      values.set(fields[0], row);
    }
  }
  // Every requested probe must come back except the reviewed absences, so an
  // empty or truncated response cannot shrink the fitted universe.
  const absent = inventory.filter(probe => !values.has(probe));
  assert.deepEqual(absent, GNF1M_REVIEWED_ABSENT, `CircaDB returned an unreviewed probe set (absent: ${absent.slice(0, 5).join(', ')})`);
  return { values, rule: 'log2(CircaDB displayed value)' };
}
/** GNF1M gene probes CircaDB does not serve (checked on 2026-11-20). */
const GNF1M_REVIEWED_ABSENT = ['gnf1m00001_at'];

const studies: any[] = JSON.parse(bytes(MANIFEST).toString('utf8'));
const analyses: any[] = JSON.parse(bytes(ANALYSES).toString('utf8'));
for (const path of DEPENDENCIES) sha(path);
const declared = readAdditiveIntake(ROOT).byManifest.get(CIRCADB_INTAKE) ?? new Set();
assert.ok(studies.length > 0 && studies.every(study => declared.has(study.id)), 'Undeclared CircaDB study');
assert.equal(new Set(analyses.map(row => row.analysisId)).size, analyses.length, 'Duplicate analysis ID');
const configs = table('geo_replication/config/datasets.tsv');
const report: any[] = [];
for (const study of studies) {
  const dataset = DATASETS.find(row => row.id === study.id);
  assert.ok(dataset, `Study is not registered: ${study.id}`);
  assert.ok(['pass', 'pass_with_notes'].includes(study.designReview?.replicationStatus), `${study.id}: units unresolved`);
  assert.equal(dataset.expressionUnit, study.expressionUnit);
  assert.equal(dataset.geo ?? '', /^GSE\d+$/.test(study.accession) ? study.accession : '');
  assert.deepEqual(dataset.groups.map(({ key, label }) => ({ key, label })), study.groups.map((group: any) => ({ key: group.key, label: group.label })));
  assert.equal(dataset.contrasts.length, 1);
  assert.ok(dataset.contrasts[0].exploratory === true && dataset.contrasts[0].baseline === 'day' && dataset.contrasts[0].case === 'night',
    'The night-vs-day contrast must stay exploratory, night minus day');
  assert.ok(dataset.timeSeries?.phaseGroups === true && dataset.timeSeries.timeUnit === 'CT' && dataset.timeSeries.cycleHours === 24,
    'The time course must be declared as one CT series with phase groups');
  const [track] = study.tracks;
  const stem = track.analysisId;
  const sources = table(`${study.dir}/metadata/${stem}_source_files.tsv`);
  assert.ok(sources.length > 0, 'Empty source inventory');
  for (const source of sources) {
    assert.match(source.source_url, /^(https:\/\/ftp\.ncbi\.nlm\.nih\.gov\/geo\/|http:\/\/circadb\.hogeneschlab\.org\/)/, 'Source must come from GEO or CircaDB');
    assert.equal(sha(source.local_path), source.sha256, `Original source changed: ${source.local_path}`);
    assert.equal(bytes(source.local_path).length, number(source.bytes), `Original source size changed: ${source.local_path}`);
  }
  for (const path of study.designReview.evidencePaths) sha(path);
  const sheet = table(track.samplesheet).filter(row => row.included === 'true');
  unique(sheet, 'sample', track.samplesheet); unique(sheet, 'biological_unit', track.samplesheet);
  for (const row of sheet) assert.equal(row.group, number(row.ct) % 24 < 12 ? 'day' : 'night', `${row.sample}: phase group disagrees with CT`);
  const sourcePath = (pattern: RegExp) => { const hits = sources.map(row => row.local_path).filter(path => pattern.test(path)); assert.equal(hits.length, 1, `Source ${pattern} missing or ambiguous`); return hits[0]; };
  const original = study.accession === 'GSE54650' ? geoOriginal(sourcePath(/GSE54650_series_matrix\.txt\.gz$/), sheet, 'Hyp_', true)
    : study.accession === 'GSE70384' ? geoOriginal(sourcePath(/GSE70384_series_matrix\.txt\.gz$/), sheet, 'SCN_', false)
      : study.accession === 'PANDA2002' ? pandaOriginal(sourcePath(/SCN_2002_U74Av1_gcrma\.csv$/), sheet)
        : study.accession === 'GNF1M' ? gnf1mOriginal(study.dir, sheet) : assert.fail(`Unknown source ${study.accession}`);
  // Platform annotation: one symbol paired with one Entrez ID, otherwise unlabelled.
  const annotLines = text(sourcePath(/\.annot\.gz$/)).split(/\r?\n/);
  const aStart = annotLines.indexOf('!platform_table_begin'), aEnd = annotLines.indexOf('!platform_table_end');
  const aHeader = cells(annotLines[aStart + 1]), iSym = aHeader.indexOf('Gene symbol'), iId = aHeader.indexOf('Gene ID');
  assert.ok(aStart >= 0 && aEnd > aStart && iSym > 0 && iId > 0, 'Platform annotation table absent');
  const annotation = new Map(annotLines.slice(aStart + 2, aEnd).filter(Boolean).map(line => { const row = cells(line); return [row[0], row] as const; }));
  const prepared = table(track.matrix);
  assert.equal(prepared.length, original.values.size, 'Prepared matrix omits or adds source probes');
  let labelled = 0;
  for (const row of prepared) {
    const source = original.values.get(row.gene_id); assert.ok(source, `${row.gene_id}: absent from the original source`);
    sheet.forEach((sample, index) => { near(number(row[sample.sample]), source[index], `${row.gene_id}/${sample.sample}: prepared value`, 1e-12); });
    const platform = annotation.get(row.gene_id);
    const symbol = platform?.[iSym]?.trim() ?? '', entrez = platform?.[iId]?.trim() ?? '';
    const single = symbol !== '' && /^\d+$/.test(entrez) && !symbol.includes('///');
    assert.equal(row.symbol, single ? symbol : '', `${row.gene_id}: symbol not bound to the platform annotation`);
    assert.equal(row.entrez, single ? entrez : '', `${row.gene_id}: Entrez not bound to the platform annotation`);
    labelled += single ? 1 : 0;
  }
  // Pre-fit averaging through the producer's feature map, then public expression.
  const mapping = unique(table(`${study.dir}/processed/${stem}_feature_map.tsv.gz`), 'feature_id', 'Feature map');
  assert.equal(mapping.size, prepared.length, 'Feature map does not cover the prepared matrix');
  const expected = new Map<string, { sum: number[]; count: number; published: boolean }>();
  for (const row of prepared) {
    const feature = mapping.get(row.gene_id)!; assert.ok(feature, `Missing feature ${row.gene_id}`);
    const published = feature.status === 'mapped' || feature.status.startsWith('disambiguated_by_');
    if (feature.status === 'mapped') assert.equal(feature.symbol, normalizeGene(row.symbol), `${row.gene_id}: symbol rebound`);
    const key = published ? feature.symbol : feature.feature_id;
    const entry = expected.get(key) ?? { sum: sheet.map(() => 0), count: 0, published };
    assert.equal(entry.published, published, 'Ambiguous fit-row collision');
    sheet.forEach((sample, index) => { entry.sum[index] += number(row[sample.sample]); });
    entry.count++; expected.set(key, entry);
  }
  const model = unique(table(`${study.dir}/processed/${stem}_model_input.tsv.gz`), 'gene_id', 'model input');
  assert.equal(model.size, expected.size, 'Extra or missing model features');
  for (const [key, entry] of expected) {
    const row = model.get(key); assert.ok(row, `Missing model feature ${key}`);
    sheet.forEach((sample, index) => { near(number(row[sample.sample]), entry.sum[index] / entry.count, `${key}/${sample.sample}: pre-fit averaging`); });
  }
  const expression = unique(table(`${study.dir}/processed/${stem}_expression.tsv.gz`), 'gene_id', 'expression');
  assert.deepEqual(new Set(expression.keys()), new Set([...expected].filter(([, e]) => e.published).map(([key]) => key)), 'Public expression symbols changed');
  for (const [key, row] of expression) for (const sample of sheet) near(number(row[sample.sample]), number(model.get(key)![sample.sample]), `${key}: public expression`);

  // Model, provenance and public DE.
  const matching = analyses.filter(row => row.studyId === study.id && row.track === track.id && row.contrast === 'night_vs_day');
  assert.equal(matching.length, 1, 'Missing or duplicate analysis binding');
  const analysis = matching[0], prefix = `${study.dir}/processed/${analysis.analysisId}`;
  const day = sheet.filter(row => row.group === 'day'), night = sheet.filter(row => row.group === 'night');
  assert.equal(analysis.control, day.length); assert.equal(analysis.case, night.length);
  const config = configs.filter(row => row.id === analysis.analysisId); assert.equal(config.length, 1, 'Configuration missing or duplicated');
  assert.deepEqual({ dir: config[0].dir, organism: config[0].organism, input_kind: config[0].input_kind, input_path: config[0].input_path,
    samplesheet: config[0].samplesheet, batch_var: config[0].batch_var },
  { dir: study.dir.replace(/^geo_replication\//, ''), organism: 'Mus musculus', input_kind: 'matrix',
    input_path: `${prefix}_model_input.tsv.gz`.replace(/^geo_replication\//, ''),
    samplesheet: analysis.analysisSamplesheet.replace(/^geo_replication\//, ''), batch_var: 'NA' });
  // The fitted samplesheet must code exactly day as control and night as case.
  assert.equal(analysis.analysisSamplesheet, `${study.dir}/metadata/${analysis.analysisId}_analysis_samplesheet.tsv`);
  assert.deepEqual(table(analysis.analysisSamplesheet).map(row => ({ sample: row.sample, group: row.group })),
    sheet.map(row => ({ sample: row.sample, group: row.group === 'night' ? 'case' : 'control' })), 'Fitted samplesheet changed or reversed');
  assert.deepEqual(analysis.samples, sheet.map(row => row.sample), 'Fitted sample list changed');
  const provenance = Object.fromEntries(table(analysis.provenance).map(row => [row.key, row.value]));
  for (const [key, value] of Object.entries({ generator: PRODUCER, generator_sha256: sha(PRODUCER), generator_2: 'scripts/lib/de_common.R',
    generator_2_sha256: sha('scripts/lib/de_common.R'), input_manifest: MANIFEST, input_manifest_sha256: sha(MANIFEST),
    input_matrix: track.matrix, input_matrix_sha256: sha(track.matrix), input_samplesheet: track.samplesheet, input_samplesheet_sha256: sha(track.samplesheet),
    contrast: 'night_vs_day', accession: study.accession, expression_unit: study.expressionUnit, limma_version: '3.68.4',
    input_kind: 'matrix_log', method: 'limma', coef: 'groupcase', design: '(Intercept) + groupcase' })) {
    assert.equal(provenance[key], value, `${analysis.analysisId}: stale or incompatible provenance ${key}`);
  }
  assert.match(provenance.r_version ?? '', /^R version 4\.6\.0(?: |$)/);
  assert.equal(number(provenance.residual_df), day.length + night.length - 2);
  for (const [key, value] of Object.entries(provenance)) {
    if (key.startsWith('input_') && key.endsWith('_sha256')) assert.equal(sha(provenance[key.slice(0, -7)]), value, 'Pinned input changed');
    if (key.startsWith('output_') && key.endsWith('_sha256')) assert.equal(sha(`${study.dir}/processed/${provenance[key.slice(0, -7)]}`), value, 'Pinned output changed');
  }
  const sourceDe = unique(table(`${prefix}_DE.tsv`), 'symbol', 'DE'), se = unique(table(`${prefix}_SE.tsv`), 'id', 'SE');
  const raw = jsonp<RawTrack>(`public/datasets/${dataset.id}/track_${track.id}.js`);
  const sibling = jsonp<PathwaySibling>(`public/datasets/${dataset.id}/track_${track.id}.pathways.js`);
  assert.equal(raw.meta?.expressionUnit, study.expressionUnit);
  assert.deepEqual(raw.meta?.groupSamples?.day, day.map(row => row.sample));
  assert.deepEqual(raw.meta?.groupSamples?.night, night.map(row => row.sample));
  const mean = (row: Record<string, string>, samples: Record<string, string>[]) => samples.reduce((sum, s) => sum + number(row[s.sample]), 0) / samples.length;
  assert.equal(raw.de.length, sourceDe.size);
  for (const output of raw.de) {
    const source = sourceDe.get(output.gene), coefficient = se.get(output.gene), input = model.get(output.gene);
    assert.ok(source && coefficient && input && raw.cpm?.[output.gene], `${output.gene}: DE/SE/input binding changed`);
    near(number(source.logFC), mean(input, night) - mean(input, day), `${output.gene}: independently computed night - day effect`);
    near(number(source.stat), number(source.logFC) / number(coefficient.se), `${output.gene}: moderated t/SE`);
    assert.equal(output.logFC, +number(source.logFC).toFixed(4) || 0); assert.equal(output.PValue, roundProb(number(source.pvalue)));
    assert.equal(output.FDR, roundProb(number(source.padj))); assert.equal(output.se, roundEffect(number(coefficient.se)));
    assert.deepEqual(raw.cpm[output.gene], raw.meta!.sampleOrder!.map(sample => number(expression.get(output.gene)![sample])), `${output.gene}: bundled values changed`);
  }
  const verified = readVerifiedFgseaSet(resolve(ROOT, `${prefix}_DE.tsv`), { expectedSpecies: 'Mus musculus' });
  const pathways = strictSiblingPathwaysFor(sibling, 'night_vs_day', 'night_vs_day');
  assert.ok(pathways.db, 'Pathway sibling cannot be attributed'); assert.deepEqual(pathways.db, verified.publicBlock);

  // The time-series sibling: every sample of the course, in CT order, one arm.
  const series = jsonp<TimeSeriesBundle>(`public/datasets/${dataset.id}/timeseries_${track.id}.js`);
  const byTime = [...sheet].sort((a, b) => number(a.ct) - number(b.ct) || a.sample.localeCompare(b.sample));
  assert.deepEqual(series.meta.arms.map(arm => arm.key), ['course']);
  assert.equal(series.meta.trackId, track.id); assert.equal(series.meta.cycleHours, 24);
  assert.equal(series.meta.timeUnit, 'CT'); assert.equal(series.meta.expressionUnit, study.expressionUnit);
  // One replicate index per (time) in CT order, 1-based.
  const seen = new Map<number, number>();
  const expectedSamples = byTime.map(row => {
    const time = number(row.ct), replicate = (seen.get(time) ?? 0) + 1; seen.set(time, replicate);
    return { id: row.sample, arm: 'course', time, replicate };
  });
  assert.deepEqual(series.meta.samples, expectedSamples, 'Time-series samples changed');
  assert.deepEqual(series.meta.timepoints, [...seen.keys()].sort((a, b) => a - b), 'Time-series timepoints changed');
  assert.equal(series.meta.nGenes, raw.de.length);
  assert.deepEqual(Object.keys(series.values), raw.de.map(row => row.gene), 'Time-series genes differ from the DE table');
  for (const [gene, values] of Object.entries(series.values)) {
    const row = expression.get(gene)!;
    assert.equal(values.length, byTime.length, `${gene}: time-series length changed`);
    values.forEach((value, index) => { near(value as number, +number(row[byTime[index].sample]).toFixed(4), `${gene}: time-series value`, 1e-12); });
  }
  report.push({ datasetId: study.id, accession: study.accession, track: track.id, contrast: 'night_vs_day', analysisId: analysis.analysisId,
    sourceIntegrity: 'pass', preparedInputTrace: 'pass', annotationTrace: 'pass', expressionTrace: 'pass', modelEffectTrace: 'pass',
    deTrace: 'pass', pathwayProvenance: 'pass', timeSeriesTrace: 'pass', valueRule: original.rule,
    sourceProbes: prepared.length, labelledProbes: labelled, publicGenes: raw.de.length, arrays: sheet.length,
    day: day.length, night: night.length, timepoints: series.meta.timepoints, fdr05: raw.de.filter(row => row.FDR < 0.05).length,
    biologicalUnit: study.designReview.biologicalUnit });
}
assert.equal(report.length, analyses.length, 'Unclaimed intake analysis');
const document = `${JSON.stringify({ schemaVersion: 1,
  scope: 'Checksummed GEO/CircaDB sources; every prepared value re-extracted from the original file; platform-annotation symbol binding; pre-fit averaging, public expression, independently recomputed night-minus-day effects, t = logFC/SE, bundles, pathways and the time-series sibling. Empirical-Bayes hyperparameters, CEL normalization, CircaDB processing and author concordance are outside this audit.',
  fingerprints, analyses: report }, null, 2)}\n`;
if (process.argv.includes('--check')) assert.equal(readFileSync(resolve(ROOT, AUDIT), 'utf8').replace(/\r\n/g, '\n'), document, 'CircaDB intake audit is stale');
else writeFileSync(resolve(ROOT, AUDIT), document);
console.log(`CircaDB source/model/output audit ${process.argv.includes('--check') ? 'current' : 'written'}: ${report.length} studies`);
