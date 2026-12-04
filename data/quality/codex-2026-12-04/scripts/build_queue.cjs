// Builds queue.json for the 2026-12-04 pipeline/design pass from the committed quality ledger.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../../../..');
const q = require(path.join(root, 'data/quality/assessments.generated.json'));
const plan = {
  source_integrity: [['GSE185074', 'pipelineQc', 'source_integrity'], ['GSE205313', 'pipelineQc', 'source_integrity'], ['GSE87544', 'pipelineQc', 'source_integrity']],
  blocking_sensitivity: ['GSE236077', 'GSE289461', 'GSE201408', 'GSE135007', 'GSE247825', 'GSE229159'].map((a) => [a, 'pipelineQc', 'reviewed_source_model_limitations']),
  species_mapping: [['GSE314184', 'pipelineQc', 'source_species_feature_mapping'], ['GSE314184', 'pipelineQc', 'source_pairing_model']],
  replication_crosswalk: ['GSE284408', 'GSE235479', 'GSE294478', 'GSE157077', 'GSE329555', 'GSE224780', 'GSE229838', 'GSE234483', 'GSE252779', 'GSE254155', 'GSE212491', 'GSE280030', 'GSE160467', 'GSE270378', 'GSE275887', 'GSE253875', 'GSE218188'].map((a) => [a, 'experimentalDesign', 'independent_replication']),
};
const dsRoot = path.join(root, 'geo_replication/datasets');
const dirs = fs.existsSync(dsRoot) ? fs.readdirSync(dsRoot) : [];
const out = new Map();
for (const [category, rows] of Object.entries(plan)) for (const [acc, dim, id] of rows) {
  const rec = q.records.find((r) => r.accession === acc);
  if (!rec) throw new Error(`no record ${acc}`);
  const check = rec[dim].checks.find((c) => c.id === id);
  if (!check) throw new Error(`no ${dim}/${id} for ${acc}`);
  const entry = out.get(rec.datasetId) ?? {
    datasetId: rec.datasetId, accession: acc, category,
    datasetDirs: dirs.filter((d) => d.startsWith(`${acc}_`)).map((d) => `geo_replication/datasets/${d}`),
    checks: [],
  };
  entry.checks.push({ dimension: dim, id, status: check.status, note: check.note, evidence: check.evidence ?? [] });
  out.set(rec.datasetId, entry);
}
const queue = [...out.values()];
fs.writeFileSync(path.join(__dirname, '../queue.json'), JSON.stringify(queue, null, 1) + '\n');
fs.writeFileSync(path.join(__dirname, 'all.txt'), queue.map((e) => e.datasetId).join('\n') + '\n');
console.log(queue.map((e) => `${e.category}\t${e.accession}\t${e.datasetId}\t${e.datasetDirs.join(',')}`).join('\n'));
