// The query-index build (scripts/build_query_index.mts) over a synthetic
// corpus written by the bundle writer: what the pivot produces from it, and
// what --check says about an index tree that was not just rebuilt.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type QueryIndexBuild, buildQueryIndex, checkQueryIndex, queryIndexGeneration,
} from '../../scripts/build_query_index.mjs';
import { datasetBundlePaths, parseJsonp } from '../../scripts/lib/bundleReader.mjs';
import { type TrackBundlePayload, writeDatasetBundles } from '../../scripts/lib/bundleWriter.mjs';
import { writeIndexGeneration } from '../../scripts/lib/indexProducts.mjs';
import { openQueryCorpus } from '../../scripts/lib/queryIndexCorpus.mjs';
import { defineDataset } from '../data/datasets';
import {
  type BuiltQueryManifest, type ContrastGeneIndexRow, type ShardEnvelope, CONTRAST_GENE_SHARDS, MANIFEST_FILE,
  MANIFEST_GLOBAL, cardFile, contrastGeneShard, contrastGeneShardFile, contrastGeneShardGlobal, decodeContrastGeneRow,
  decodeGeneRow, geneShard, geneShardFile, geneShardGlobal, indexKey, trackPathwaysFile,
} from '../data/queryWire';
import type { Dataset } from '../types';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'queryindexbuild-'));
  tempDirs.push(dir);
  return dir;
}

const SILENT = { log() {}, warn() {}, error() {} };

function dataset(id: string, supportsPathways = true): Dataset {
  return defineDataset({
    id,
    category: 'Diet-induced obesity',
    name: `Synthetic ${id}`,
    organism: 'Mus musculus',
    modality: 'bulk RNA-seq',
    region: 'Whole hypothalamus',
    perturbation: 'Diet & obesity',
    preparation: 'Bulk tissue',
    featureType: 'gene',
    featureLabel: 'Gene',
    supportsPathways,
    citation: 'Synthetic fixture',
    isDefault: false,
    defaultTrack: 'a',
    trackCategoryOrder: ['Tissue'],
    groups: [
      { key: 'control', label: 'Control', color: '#3775BA' },
      { key: 'case', label: 'Case', color: '#B64342' },
    ],
    contrasts: [{ id: 'main', baseline: 'control', case: 'case', isDefault: true }],
  });
}

interface Gene { gene: string; logFC: number; PValue: number; FDR: number; se?: number }

function track(trackId: string, genes: Gene[], pathways = true): TrackBundlePayload {
  return {
    trackId,
    armKeys: ['control', 'case'],
    defaultContrastBinding: { id: 'main', baseline: 'control', case: 'case' },
    color: '#4C78A8',
    meta: {
      code: trackId,
      label: `Track ${trackId}`,
      type: 'Tissue',
      nGenes: genes.length,
      sampleOrder: ['C1', 'K1'],
      groupSamples: { control: ['C1'], case: ['K1'] },
    },
    qc: {
      cluster: trackId, clusterLabel: `Track ${trackId}`, minCells: null,
      nNormal: 1, nObese: 1, is3v3: false, samplesKept: ['C1', 'K1'],
    },
    de: genes.map((g, i) => ({ ...g, logCPM: 2, rank_score: genes.length - i, rankPos: i + 1 })),
    cpm: Object.fromEntries(genes.map((g) => [g.gene, [1, 2]])),
    pathways: pathways
      ? { GO_BP: [
        { pathway: 'GOBP_FEEDING', pval: 0.001, padj: 0.01, NES: 2.1, size: 12, leadingEdge: ['A'] },
        { pathway: 'GOBP_SLEEP', pval: 0.4, padj: 0.6, NES: -0.5, size: 30, leadingEdge: ['B'] },
      ] }
      : null,
  };
}

// FDR 0.04999999 rounds to 0.05 at six digits, which would read as not
// significant; the build must keep it exactly.
const ON_THE_LINE = 0.04999999;

/** Two studies, three tracks; gene A in every track, B in two. */
function writeCorpus(root: string, aLogFC = 1.23456789): Dataset[] {
  const first = dataset('corpus_a');
  const second = dataset('corpus_b', false);
  writeDatasetBundles(first, [
    track('a', [
      { gene: 'A', logFC: aLogFC, PValue: 0.0001, FDR: 0.001, se: 0.2 },
      { gene: 'B', logFC: -0.5, PValue: 0.01, FDR: ON_THE_LINE, se: 0.3 },
    ]),
    track('b', [{ gene: 'A', logFC: 0.4, PValue: 0.2, FDR: 0.5, se: 0.25 }]),
  ], { outRoot: root });
  writeDatasetBundles(second, [
    track('a', [
      { gene: 'A', logFC: -2, PValue: 0.00001, FDR: 0.0001, se: 0.1 },
      { gene: 'B', logFC: 0.1, PValue: 0.9, FDR: 0.95, se: 0.4 },
    ], false),
  ], { outRoot: root });
  return [first, second];
}

function build(root: string, registry: Dataset[]): QueryIndexBuild {
  return buildQueryIndex(openQueryCorpus({ publicRoot: root, registry }), SILENT);
}

function manifestOf(built: QueryIndexBuild): BuiltQueryManifest {
  return parseJsonp<BuiltQueryManifest>(built.pointer, MANIFEST_GLOBAL, MANIFEST_FILE);
}

function shard<T>(built: QueryIndexBuild, file: string, global: string): ShardEnvelope<T> {
  const text = built.products.get(`${built.buildId}/${file}`);
  if (text === undefined) throw new Error(`no product ${file}`);
  return parseJsonp<ShardEnvelope<T>>(text(), global, file);
}

/** Every product's text, in order. */
function texts(built: QueryIndexBuild): Array<[string, string]> {
  return [...built.products].map(([file, text]) => [file, text()]);
}

describe('buildQueryIndex', () => {
  it('pivots one row per track, keeping each track its own se, under one build id', () => {
    const root = tempRoot();
    const built = build(root, writeCorpus(root));
    const manifest = manifestOf(built);
    expect(manifest.buildId).toBe(built.buildId);
    expect(manifest.tracks.map((t) => `${t.ds}/${t.trackId}`)).toEqual(['corpus_a/a', 'corpus_a/b', 'corpus_b/a']);
    expect(manifest.trackCounts).toEqual({ corpus_a: 2, corpus_b: 1 });

    const key = indexKey('A');
    const n = geneShard(key);
    const env = shard<Record<string, number[][]>>(built, geneShardFile(n), geneShardGlobal(n));
    expect(env.b).toBe(built.buildId);
    // Three rows, never pooled into one per study.
    expect(env.d[key].map((row) => decodeGeneRow(row as never))).toEqual([
      { trackIdx: 0, logFC: 1.235, pval: 0.0001, fdr: 0.001, se: 0.2 },
      { trackIdx: 1, logFC: 0.4, pval: 0.2, fdr: 0.5, se: 0.25 },
      { trackIdx: 2, logFC: -2, pval: 0.00001, fdr: 0.0001, se: 0.1 },
    ]);
  });

  it('keeps a probability exactly when rounding it would cross the significance line', () => {
    const root = tempRoot();
    const built = build(root, writeCorpus(root));
    const key = indexKey('B');
    const n = geneShard(key);
    const rows = shard<Record<string, number[][]>>(built, geneShardFile(n), geneShardGlobal(n)).d[key];
    expect(decodeGeneRow(rows[0] as never).fdr).toBe(ON_THE_LINE);
  });

  it('emits a card per study and a track-pathways file per pathway-capable track', () => {
    const root = tempRoot();
    const built = build(root, writeCorpus(root));
    const files = [...built.products.keys()].map((file) => file.slice(built.buildId.length + 1));
    expect(files).toEqual(expect.arrayContaining([cardFile('corpus_a'), cardFile('corpus_b')]));
    // corpus_b has no pathway analysis: no file, so its absence reads as "none run".
    expect(files.filter((file) => file.startsWith('trackpaths/'))).toEqual([trackPathwaysFile(0), trackPathwaysFile(1)]);
    expect(manifestOf(built).trackPathways).toEqual({ fdr: 0.05, tracks: [0, 1] });
  });

  it("indexes each study's other contrasts beside its default, and writes no family without one", () => {
    const plain = tempRoot();
    const plainBuilt = build(plain, writeCorpus(plain));
    expect(manifestOf(plainBuilt).contrastGenes).toBeUndefined();
    expect([...plainBuilt.products.keys()].some((file) => file.includes('contrast-genes/'))).toBe(false);

    const root = tempRoot();
    const study = defineDataset({
      ...dataset('corpus_multi'),
      groups: [
        { key: 'control', label: 'Control', color: '#3775BA' },
        { key: 'case', label: 'Case', color: '#B64342' },
        { key: 'fast', label: 'Fasted', color: '#2E7D32' },
      ],
      contrasts: [
        { id: 'main', baseline: 'control', case: 'case', isDefault: true },
        { id: 'fasting', baseline: 'control', case: 'fast' },
      ],
    });
    const base = track('a', [{ gene: 'A', logFC: 1, PValue: 0.001, FDR: 0.01, se: 0.2 }]);
    writeDatasetBundles(study, [{
      ...base,
      meta: { ...base.meta, sampleOrder: ['C1', 'K1', 'F1'], groupSamples: { control: ['C1'], case: ['K1'], fast: ['F1'] } },
      extraContrastBindings: [{ id: 'fasting', baseline: 'control', case: 'fast' }],
      deByContrast: { fasting: [{ gene: 'A', logFC: -0.75, PValue: 0.02, FDR: 0.04, se: 0.3, logCPM: 2, rank_score: 1, rankPos: 1 }] },
    }], { outRoot: root });
    const built = build(root, [study]);
    expect(manifestOf(built).contrastGenes).toEqual({ shards: CONTRAST_GENE_SHARDS, contrasts: [{ ds: 'corpus_multi', id: 'fasting' }] });

    const key = indexKey('A');
    const n = contrastGeneShard(key);
    const env = shard<Record<string, ContrastGeneIndexRow[]>>(built, contrastGeneShardFile(n), contrastGeneShardGlobal(n));
    expect(env.b).toBe(built.buildId);
    expect(env.d[key].map(decodeContrastGeneRow)).toEqual([
      { trackIdx: 0, contrastIdx: 0, logFC: -0.75, pval: 0.02, fdr: 0.04, se: 0.3 },
    ]);
    // The default contrast's row stays in the gene family, once.
    const g = geneShard(key);
    expect(shard<Record<string, number[][]>>(built, geneShardFile(g), geneShardGlobal(g)).d[key]).toHaveLength(1);
  });

  it('rebuilds an unchanged corpus to the same bytes, and a changed value to a new build id', () => {
    const root = tempRoot();
    const registry = writeCorpus(root);
    const first = build(root, registry);
    const again = build(root, registry);
    expect(again.buildId).toBe(first.buildId);
    expect(again.pointer).toBe(first.pointer);
    expect(texts(again)).toEqual(texts(first));

    const changed = tempRoot();
    const other = build(changed, writeCorpus(changed, 1.3));
    expect(other.buildId).not.toBe(first.buildId);
  });

  // Issue #133: the builder indexes only blocks the app would show
  // (rawTrack.isPathwayBlock), so the indexed and full-download pathway
  // reports agree about a malformed one.
  it('indexes no pathway rows from a block that breaks the dataset contract, and says so', () => {
    const root = tempRoot();
    const registry = writeCorpus(root);
    const sibling = datasetBundlePaths(registry[0], { publicRoot: root }).pathways('b');
    const malformed = { GO_BP: [{ pathway: 'GOBP_FEEDING', pval: 0.001, padj: 0.01, NES: 2.1, size: 12 }] };
    writeFileSync(sibling.file, `var ${sibling.global} = ${JSON.stringify(malformed)};\n`);
    const warnings: string[] = [];
    const built = buildQueryIndex(openQueryCorpus({ publicRoot: root, registry }), { ...SILENT, warn: (line: string) => { warnings.push(line); } });

    // Track b (position 1) keeps its gene rows but carries no pathway file.
    expect(manifestOf(built).trackCounts).toEqual({ corpus_a: 2, corpus_b: 1 });
    expect(manifestOf(built).trackPathways).toEqual({ fdr: 0.05, tracks: [0] });
    expect(warnings.some((line) => line.includes('corpus_a/b: the pathway block does not match the dataset contract'))).toBe(true);
    // Issue #135: the manifest names it, so the indexed query can say so.
    expect(manifestOf(built).refusedPathwayTracks).toEqual([1]);
  });

  // Issue #138: the same bytes the full-download path reads as unreadable are
  // refused here too, not taken for a track without a pathway analysis.
  it.each<[string, string]>([
    ['a global set to null', 'null'],
    ['a string', '"not a sibling"'],
    ['an empty string', '""'],
    ['false', 'false'],
    ['a wrapper whose byContrast is null', '{"byContrast":null}'],
  ])('lists a present pathway file holding %s as refused', (_name, payload) => {
    const root = tempRoot();
    const registry = writeCorpus(root);
    const sibling = datasetBundlePaths(registry[0], { publicRoot: root }).pathways('b');
    writeFileSync(sibling.file, `var ${sibling.global} = ${payload};\n`);
    const built = build(root, registry);
    expect(manifestOf(built).refusedPathwayTracks).toEqual([1]);
    expect(manifestOf(built).trackPathways).toEqual({ fdr: 0.05, tracks: [0] });
  });

  it('writes no refusedPathwayTracks for a corpus with none, so its manifest is unchanged', () => {
    const root = tempRoot();
    expect(manifestOf(build(root, writeCorpus(root)))).not.toHaveProperty('refusedPathwayTracks');
  });

  // The same rows with a different set of track-pathways files must not share
  // an immutable prefix: an empty block emits the file, a refused one does not.
  it('gives an empty block and a refused one different build ids, as their files differ', () => {
    const withBlock = (block: unknown) => {
      const root = tempRoot();
      const registry = writeCorpus(root);
      const sibling = datasetBundlePaths(registry[0], { publicRoot: root }).pathways('b');
      writeFileSync(sibling.file, `var ${sibling.global} = ${JSON.stringify(block)};\n`);
      return build(root, registry);
    };
    const empty = withBlock({});
    const refused = withBlock({ GO_BP: [{ pathway: 'GOBP_FEEDING', pval: 0.001, padj: 0.01, NES: 2.1, size: 12 }] });
    expect(manifestOf(empty).trackPathways?.tracks).toEqual([0, 1]);
    expect(manifestOf(refused).trackPathways?.tracks).toEqual([0]);
    expect(refused.buildId).not.toBe(empty.buildId);
  });

  it('reports tracks it could not index', () => {
    const root = tempRoot();
    const registry = writeCorpus(root);
    unlinkSync(datasetBundlePaths(registry[0], { publicRoot: root }).track('b').file);
    const built = build(root, registry);
    expect(built.skippedTracks).toEqual(['corpus_a/b (bundle missing)']);
    expect(manifestOf(built).trackCounts).toEqual({ corpus_a: 1, corpus_b: 1 });
    expect(built.emptyScaffolds).toEqual([]);
  });

  it('reports a study whose default track declares no samples, and the check refuses it', async () => {
    const root = tempRoot();
    const registry = writeCorpus(root);
    const bundle = datasetBundlePaths(registry[1], { publicRoot: root }).track('a');
    const raw = parseJsonp<{ meta: Record<string, unknown> }>(readFileSync(bundle.file, 'utf8'), bundle.global, bundle.file);
    raw.meta.sampleOrder = [];
    writeFileSync(bundle.file, `var ${bundle.global} = ${JSON.stringify(raw)};\n`);
    const built = build(root, registry);
    expect(built.emptyScaffolds).toEqual(['corpus_b']);
    const outDir = join(root, 'query');
    publish(outDir, built);
    expect(await checkQueryIndex(outDir, built)).toEqual([
      'summary corpus_b has an empty sampleOrder - its default track declares no samples',
    ]);
  }, 60_000);
});

/**
 * Lay a build's files down with plain writes. The shard counts are wire
 * constants, so even this corpus is ~1,300 files; the safe writer's
 * stage-link-unlink per file is exercised once, below, and in
 * indexProducts.test.ts.
 */
function publish(outDir: string, built: QueryIndexBuild): void {
  for (const [file, text] of [...queryIndexGeneration(outDir, built).products]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof text === 'string' ? text : text());
  }
  writeFileSync(join(outDir, MANIFEST_FILE), built.pointer);
}

// Each case lays down a real ~1,300-file tree, so it gets more than the default budget.
describe('checkQueryIndex', { timeout: 60_000 }, () => {
  function published() {
    const root = tempRoot();
    const registry = writeCorpus(root);
    const built = build(root, registry);
    const outDir = join(root, 'query');
    publish(outDir, built);
    return { root, registry, built, outDir };
  }

  it('passes the tree the writer just wrote', async () => {
    const root = tempRoot();
    const built = build(root, writeCorpus(root));
    const outDir = join(root, 'query');
    await writeIndexGeneration(queryIndexGeneration(outDir, built));
    expect(await checkQueryIndex(outDir, built)).toEqual([]);
  });

  it('passes an exact copy, so the plain-write helper stands in for the writer', async () => {
    const { built, outDir } = published();
    expect(await checkQueryIndex(outDir, built)).toEqual([]);
  });

  it('says the index was never built when neither the build nor its manifest exists', async () => {
    const root = tempRoot();
    const built = build(root, writeCorpus(root));
    const outDir = join(root, 'query');
    expect(await checkQueryIndex(outDir, built)).toEqual([
      `none of build ${built.buildId}'s ${built.products.size} files exist under ${outDir}: `
        + 'the index there was built from a different corpus, or not at all',
      `${MANIFEST_FILE} is missing`,
    ]);
  });

  it('fails an altered card file, which the hand-written check never read', async () => {
    const { built, outDir } = published();
    appendFileSync(join(outDir, built.buildId, cardFile('corpus_b')), '\n');
    const failures = await checkQueryIndex(outDir, built);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(new RegExp(`^${built.buildId}/cards/corpus_b\\.js differs from a rebuild \\(at character \\d+`));
  });

  it('fails a missing shard and a stray file under the build prefix', async () => {
    const { built, outDir } = published();
    unlinkSync(join(outDir, built.buildId, geneShardFile(0)));
    mkdirSync(join(outDir, built.buildId, 'genes'), { recursive: true });
    writeFileSync(join(outDir, built.buildId, 'genes', 'g9999.js'), 'var X = 1;\n');
    expect(await checkQueryIndex(outDir, built)).toEqual([
      `${built.buildId}/${geneShardFile(0)} is missing`,
      `${built.buildId}/genes/g9999.js is not a product of this generation`,
    ]);
  });

  it('fails an index built before the corpus changed, in one line for the build and one for the manifest', async () => {
    const { root, registry, built, outDir } = published();
    writeCorpus(root, 1.3);
    const rebuilt = build(root, registry);
    const failures = await checkQueryIndex(outDir, rebuilt);
    expect(rebuilt.buildId).not.toBe(built.buildId);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toBe(`none of build ${rebuilt.buildId}'s ${rebuilt.products.size} files exist under ${outDir}: `
      + 'the index there was built from a different corpus, or not at all');
    expect(failures[1]).toMatch(new RegExp(`^${MANIFEST_FILE.replace('.', '\\.')} differs from a rebuild`));
    // The old generation stays where it was; nothing was rewritten.
    expect(readFileSync(join(outDir, MANIFEST_FILE), 'utf8')).toBe(built.pointer);
  });

  it('refuses a partial corpus unless told the gap is intended', async () => {
    const { root, registry, outDir } = published();
    unlinkSync(datasetBundlePaths(registry[0], { publicRoot: root }).track('b').file);
    const partial = build(root, registry);
    publish(outDir, partial);
    const failures = await checkQueryIndex(outDir, partial);
    expect(failures).toEqual([expect.stringMatching(/^1 declared track\(s\) could not be indexed[\s\S]*corpus_a\/b \(bundle missing\)/)]);
    expect(await checkQueryIndex(outDir, partial, { allowPartial: true })).toEqual([]);
  });
});
