// Build the CircaDB hypothalamic time-course intake (data/intake/circadb-2026-11-20).
// Analysis values and provenance come from scripts/regen-r460/run_circadb_r460.R
// and the R 4.6.0 FGSEA producer; there is no historical overlay.
//
// Each study ships two products:
//   - the explorer bundles for its one exploratory subjective-night vs
//     subjective-day contrast (track, pathway sibling, meta, QC), and
//   - a time-series sibling holding the WHOLE course as one arm ('course'),
//     because the day/night groups are phase bins of a single wild-type series
//     (TimeSeriesDescriptor.phaseGroups) and a rhythm test needs every phase.
//
// Run after merging config.generated.tsv and running run_fgsea_r460.R.
//   npx tsx scripts/build_circadb_bundles_r460.mts [--check]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineDataset, type DatasetDefinition } from '../src/data/datasets';
import type { Dataset, GeneDERecord, PathwayDatabase, TimeSeriesBundle } from '../src/types';
import { TIME_COURSE_ARM, writeDatasetBundles, writeTimeSeriesBundle } from './lib/bundleWriter.mjs';
import { rankScore } from './lib/deTable.mjs';
import { readVerifiedFgseaSet } from './lib/fgseaProvenance.mjs';
import { assertUniqueKeys, readSymbolDe, readSymbolMatrix, readSymbolSe, readTsv } from './lib/regenTables.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INTAKE = 'data/intake/circadb-2026-11-20';
const MANIFEST = `${INTAKE}/studies.json`;
const ANALYSES = `${INTAKE}/analyses.json`;
const REGISTRY = 'src/data/circadbStudies.generated.json';
const PRODUCER = 'scripts/regen-r460/run_circadb_r460.R';
const CHECK = process.argv.includes('--check');
assert.ok(process.argv.slice(2).every(arg => arg === '--check'), 'Only --check is supported');

// The reviewed source identities; a manifest edit cannot admit another study.
const CIRCADB_IDENTITIES: Record<string, [string, string]> = {
  GSE54650: ['mouse_hypo_circadian_gse54650', 'geo_replication/datasets/GSE54652_mmus_hypo_circadian'],
  GSE70384: ['mouse_scn_circadian_gse70384', 'geo_replication/datasets/GSE70384_mmus_scn_circadian'],
  PANDA2002: ['mouse_scn_circadian_panda2002', 'geo_replication/datasets/PANDA2002_mmus_scn_circadian'],
  GNF1M: ['mouse_scn_circadian_gnf1m', 'geo_replication/datasets/GNF1M_mmus_scn_circadian'],
};

interface Group { key: string; label: string; color?: string }
interface Comparison { id: string; baseline: string; case: string; label?: string; description?: string; exploratory?: boolean }
interface Study {
  id: string; accession: string; dir: string; organism: string; name: string; category: Dataset['category'];
  region: Dataset['region']; preparation: Dataset['preparation']; perturbation: Dataset['perturbation']; modality: string;
  expressionUnit: string; note: string; doi?: string; pmid?: string; groups: Group[]; contrasts: Comparison[];
  timeSeries: { cycleHours: number; timeUnit: 'CT'; design: string };
  tracks: Array<{ id: string; label: string; analysisId: string; matrix: string; samplesheet: string; kind: string }>;
  designReview: { replicationStatus: string; biologicalUnit: string; note: string; evidencePaths: string[] };
}
interface Analysis {
  studyId: string; accession: string; track: string; contrast: string; analysisId: string;
  inputKind: string; counts: string; cpm: string; samplesheet: string; analysisSamplesheet: string;
  provenance: string; sourceSha256: string; deSha256: string; expressionSha256: string; replicationStatus: string;
  samples: string[]; control: number; case: number; nGenes: number;
}
const readJson = <T,>(path: string): T => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
const studies = readJson<Study[]>(MANIFEST);
const analyses = readJson<Analysis[]>(ANALYSES);
assert.ok(studies.length > 0, 'No declared CircaDB intake studies');
for (const study of studies) {
  const binding = CIRCADB_IDENTITIES[study.accession];
  assert.ok(binding && study.id === binding[0] && study.dir === binding[1] && study.organism === 'Mus musculus',
    `Unreviewed CircaDB source identity: ${study.accession}`);
}
assertUniqueKeys(studies.map(study => study.id), 'CircaDB study IDs');
assertUniqueKeys(analyses.map(row => row.analysisId), 'CircaDB analysis IDs');
assert.ok(analyses.every(row => studies.some(study => study.id === row.studyId)), 'Analysis belongs to an undeclared study');

// Subjective day amber, subjective night indigo; the course arm uses the app's control blue.
const GROUP_COLORS: Record<string, string> = { day: '#C98A1B', night: '#3B4F8C' };
const COURSE_COLOR = '#3775BA';

function local(path: string): string {
  assert.ok(path && !isAbsolute(path) && !path.includes('\\') && !path.split('/').some(part => part === '..' || part === '.' || part === ''), `Unsafe intake path: ${path}`);
  const target = resolve(ROOT, path), rel = relative(ROOT, target);
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), `Intake path escaped the repository: ${path}`);
  return target;
}
const hash = (path: string): string => createHash('sha256').update(readFileSync(local(path))).digest('hex');
function table(path: string): Record<string, string>[] {
  const { header, rows } = readTsv(local(path));
  assertUniqueKeys(header, `${path} header`);
  return rows.map(row => Object.fromEntries(header.map((name, index) => [name, row[index]])));
}
// The registry reads "PMID n" in citation prose as the study's own paper (datasetPmid
// falls back to it and links it). A note may cite a related paper's PMID, as the GNF1M
// note does for the GSE3751 series; write that one as "PubMed n" so it is not linked
// as the source. studies.json stays as the R producer's sealed manifest.
function citationProse(study: Study): string {
  return study.note.replace(/\bPMID:?\s*(\d{5,9})/gi, (match, id: string) => (id === study.pmid ? match : `PubMed ${id}`));
}
function definition(study: Study): DatasetDefinition {
  const track = study.tracks[0];
  return {
    id: study.id, name: study.name, organism: study.organism, category: study.category,
    region: study.region, preparation: study.preparation, perturbation: study.perturbation, modality: study.modality,
    featureType: 'gene', featureLabel: 'Gene', supportsPathways: true, isDefault: false,
    defaultTrack: track.id, trackNoun: 'track', trackCategoryOrder: ['Tissue'], expressionUnit: study.expressionUnit,
    citation: citationProse(study), geo: /^GSE\d+$/.test(study.accession) ? study.accession : '', doi: study.doi ?? '', pmid: study.pmid ?? '',
    groups: study.groups.map(group => ({ ...group, color: group.color ?? GROUP_COLORS[group.key] })),
    contrasts: study.contrasts.map((contrast, index) => ({ ...contrast, isDefault: index === 0 })),
    timeSeries: { tracks: [track.id], ...study.timeSeries, phaseGroups: true },
  };
}
function verifyProvenance(study: Study, track: Study['tracks'][number], comparison: Comparison, analysis: Analysis): void {
  const expectedId = comparison === study.contrasts[0] ? track.analysisId : `${track.analysisId}_${comparison.id}`;
  assert.equal(analysis.analysisId, expectedId, 'Analysis ID/contrast binding changed');
  const prefix = `${study.dir}/processed/${analysis.analysisId}`;
  assert.equal(analysis.provenance, `${prefix}_provenance.tsv`);
  assert.equal(analysis.counts, `${study.dir}/processed/${track.analysisId}_model_input.tsv.gz`);
  assert.equal(analysis.cpm, `${study.dir}/processed/${track.analysisId}_expression.tsv.gz`);
  assert.equal(analysis.samplesheet, track.samplesheet);
  assert.equal(analysis.sourceSha256, hash(track.matrix), 'Prepared matrix differs from the fitted input');
  assert.equal(analysis.deSha256, hash(`${prefix}_DE.tsv`));
  assert.equal(analysis.expressionSha256, hash(analysis.cpm));
  const rows = table(analysis.provenance);
  assertUniqueKeys(rows.map(row => row.key), analysis.provenance);
  const provenance = Object.fromEntries(rows.map(row => [row.key, row.value]));
  for (const [key, value] of Object.entries({ generator: PRODUCER, generator_sha256: hash(PRODUCER),
    generator_2: 'scripts/lib/de_common.R', generator_2_sha256: hash('scripts/lib/de_common.R'),
    input_manifest: MANIFEST, input_manifest_sha256: hash(MANIFEST), input_matrix: track.matrix,
    input_matrix_sha256: hash(track.matrix), input_samplesheet: track.samplesheet, input_samplesheet_sha256: hash(track.samplesheet),
    accession: study.accession, track: track.id, contrast: comparison.id, expression_unit: study.expressionUnit,
    input_kind: 'matrix_log', method: 'limma', limma_version: '3.68.4', replication_status: study.designReview.replicationStatus })) {
    assert.equal(provenance[key], value, `${analysis.analysisId}: stale or incompatible provenance ${key}`);
  }
  assert.match(provenance.r_version ?? '', /^R version 4\.6\.0(?: |$)/, 'Analysis did not use R 4.6.0');
  assert.equal(provenance.output_de_sha256, hash(`${prefix}_DE.tsv`));
  assert.equal(provenance.output_se_sha256, hash(`${prefix}_SE.tsv`));
  assert.equal(provenance.output_expression_sha256, hash(analysis.cpm));
  assert.equal(provenance.output_model_input_sha256, hash(analysis.counts));
  const declaredEvidenceKeys = study.designReview.evidencePaths.map((_, index) => `input_design_evidence_${index + 1}`);
  assert.deepEqual(Object.keys(provenance).filter(key => key.startsWith('input_design_evidence_') && !key.endsWith('_sha256')), declaredEvidenceKeys,
    'Provenance does not cover the complete reviewed design evidence');
  study.designReview.evidencePaths.forEach((path, index) => {
    assert.equal(provenance[declaredEvidenceKeys[index]], path);
    assert.equal(provenance[`${declaredEvidenceKeys[index]}_sha256`], hash(path), 'Reviewed design evidence is stale');
  });
}

// Stage the complete writer output, then either compare or publish. A malformed
// later study cannot leave partially rewritten public bundles behind.
const temporaryBase = resolve(ROOT, '.tmp');
mkdirSync(temporaryBase, { recursive: true });
const temporary = mkdtempSync(resolve(temporaryBase, 'circadb-bundles-'));
const registry: DatasetDefinition[] = [];
const files: string[] = [];
try {
  for (const study of studies) {
    assert.ok(['pass', 'pass_with_notes'].includes(study.designReview?.replicationStatus), `${study.accession}: independent units unresolved`);
    assert.ok(study.expressionUnit?.trim() && study.note?.trim() && study.timeSeries?.design?.trim(), 'Study needs its scale, interpretation and time-course design');
    assert.equal(study.timeSeries.cycleHours, 24);
    assert.equal(study.timeSeries.timeUnit, 'CT');
    assert.equal(study.tracks.length, 1, 'The CircaDB intake has one track per study');
    const track = study.tracks[0];
    assert.equal(track.kind, 'matrix_log');
    assert.deepEqual(study.groups.map(group => group.key), ['day', 'night'], 'Groups must be subjective day then night');
    assert.equal(study.contrasts.length, 1, 'One exploratory phase contrast per study');
    const first = study.contrasts[0];
    assert.ok(first.baseline === 'day' && first.case === 'night' && first.exploratory === true && first.description?.trim(),
      'The night-vs-day contrast must be declared exploratory with its reason');
    const sheet = table(track.samplesheet).filter(row => row.included === undefined || row.included.toLowerCase() === 'true');
    assertUniqueKeys(sheet.map(row => row.sample), `${study.accession} samples`);
    assertUniqueKeys(sheet.map(row => row.biological_unit), `${study.accession} biological units`);
    for (const row of sheet) {
      const ct = Number(row.ct);
      assert.ok(Number.isInteger(ct) && ct >= 0, `${study.accession}/${row.sample}: invalid CT`);
      assert.equal(row.group, ct % 24 < 12 ? 'day' : 'night', `${study.accession}/${row.sample}: phase group disagrees with CT`);
    }
    const byTime = [...sheet].sort((a, b) => Number(a.ct) - Number(b.ct) || a.sample.localeCompare(b.sample));
    const groupSamples = Object.fromEntries(study.groups.map(group => [group.key, byTime.filter(row => row.group === group.key).map(row => row.sample)]));
    const sampleOrder = Object.values(groupSamples).flat();
    const bindings = analyses.filter(row => row.studyId === study.id && row.track === track.id);
    assert.equal(bindings.length, 1, `${study.accession}: missing or extra analysis bindings`);
    const analysis = bindings[0];
    assert.equal(analysis.accession, study.accession);
    assert.equal(analysis.contrast, first.id);
    assert.equal(analysis.inputKind, 'matrix');
    verifyProvenance(study, track, first, analysis);
    const baseline = groupSamples.day, cases = groupSamples.night;
    assert.ok(baseline.length >= 3 && cases.length >= 3, 'Contrast lacks reviewed sample support');
    assert.equal(analysis.control, baseline.length); assert.equal(analysis.case, cases.length);
    assert.deepEqual(new Set(analysis.samples), new Set(sampleOrder), 'Fitted samples differ from the declared contrast');
    const expression = readSymbolMatrix(local(analysis.cpm), sampleOrder);
    const dePath = `${study.dir}/processed/${analysis.analysisId}_DE.tsv`;
    const se = readSymbolSe(local(`${study.dir}/processed/${analysis.analysisId}_SE.tsv`));
    const de = readSymbolDe(local(dePath)).map(row => {
      assert.ok(expression.has(row.gene) && se.has(row.gene), `${analysis.analysisId}/${row.gene}: expression or SE is missing`);
      assert.ok(Number.isFinite(row.logFC) && Number.isFinite(row.PValue) && row.PValue >= 0 && row.PValue <= 1
        && Number.isFinite(row.FDR) && row.FDR >= 0 && row.FDR <= 1 && row.method === 'limma', 'Invalid limma DE values');
      const logFC = +row.logFC.toFixed(4);
      return { gene: row.gene, logFC, PValue: row.PValue, FDR: row.FDR, se: se.get(row.gene)!, rank_score: rankScore(logFC, row.FDR) } as GeneDERecord;
    }).sort((a, b) => b.rank_score - a.rank_score);
    assert.equal(de.length, analysis.nGenes);
    assert.ok(de.length >= 100, 'No transcriptome-wide public DE table');
    const pathways: PathwayDatabase = readVerifiedFgseaSet(local(dePath), { expectedSpecies: study.organism }).publicBlock;
    const metadata = definition(study), dataset = defineDataset(metadata);
    const result = writeDatasetBundles(dataset, [{
      trackId: track.id, armKeys: ['day', 'night'], defaultContrastBinding: first, extraContrastBindings: [],
      color: COURSE_COLOR, nSig: de.filter(row => row.FDR < .05).length,
      meta: { code: track.id, label: track.label, type: 'Tissue', nGenes: de.length, sampleOrder, groupSamples, expressionUnit: study.expressionUnit },
      qc: { cluster: track.id, clusterLabel: track.label, minCells: 0, nNormal: baseline.length,
        nObese: cases.length, is3v3: baseline.length === 3 && cases.length === 3, samplesKept: sampleOrder },
      de, deByContrast: {}, cpm: Object.fromEntries(de.map(row => [row.gene, expression.get(row.gene)!])), pathways, pathwaysByContrast: {},
    }], { outRoot: temporary });
    files.push(...result.files);

    // The whole course, in CT order, over the DE table's public genes (rank order).
    const courseOrder = byTime.map(row => row.sample);
    const courseValues = readSymbolMatrix(local(analysis.cpm), courseOrder);
    const replicate = new Map<number, number>();
    const samples = byTime.map(row => {
      const time = Number(row.ct);
      const index = (replicate.get(time) ?? 0) + 1;
      replicate.set(time, index);
      return { id: row.sample, arm: TIME_COURSE_ARM, time, replicate: index };
    });
    const values: Record<string, number[]> = {};
    for (const row of de) values[row.gene] = courseValues.get(row.gene)!.map(value => +value.toFixed(4));
    const series: TimeSeriesBundle = {
      meta: {
        trackId: track.id, label: track.label, cycleHours: study.timeSeries.cycleHours, timeUnit: study.timeSeries.timeUnit,
        expressionUnit: study.expressionUnit,
        arms: [{ key: TIME_COURSE_ARM, label: 'Wild type (whole course)', color: COURSE_COLOR }],
        samples, timepoints: [...replicate.keys()].sort((a, b) => a - b), nGenes: de.length,
      },
      values,
    };
    files.push(writeTimeSeriesBundle(dataset, track.id, series, { outRoot: temporary }).file);
    registry.push(metadata);
    console.log(`${study.accession}: ${de.length} genes, ${sampleOrder.length} units (${baseline.length} day / ${cases.length} night), `
      + `${series.meta.timepoints.length} timepoints, ${de.filter(row => row.FDR < .05).length} FDR < .05`);
  }
  const registryBody = `${JSON.stringify(registry, null, 2)}\n`;
  for (const staged of files) {
    const target = resolve(ROOT, 'public', relative(temporary, staged));
    const body = readFileSync(staged, 'utf8');
    if (CHECK) assert.ok(existsSync(target) && readFileSync(target, 'utf8').replace(/\r\n/g, '\n') === body, `Missing or stale bundle: ${relative(ROOT, target)}`);
    else { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, body); }
  }
  if (CHECK) assert.equal(readFileSync(resolve(ROOT, REGISTRY), 'utf8').replace(/\r\n/g, '\n'), registryBody, 'CircaDB registry sidecar is stale');
  else writeFileSync(resolve(ROOT, REGISTRY), registryBody);
  console.log(`CircaDB bundles and registry ${CHECK ? 'current' : 'written'}: ${studies.length} studies`);
} finally {
  const contained = relative(temporaryBase, temporary);
  assert.ok(contained && !contained.startsWith('..') && !isAbsolute(contained), 'Temporary cleanup escaped its workspace directory');
  rmSync(temporary, { recursive: true, force: true });
}
