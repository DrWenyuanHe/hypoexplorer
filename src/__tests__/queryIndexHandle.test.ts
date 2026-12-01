import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { getActiveContrast } from '../data/contrasts';
import { getDataset } from '../data/datasets';
import { loadCardDetail, openQueryIndex, type QueryManifest } from '../data/queryIndex';
import {
  GENE_SHARDS, MANIFEST_FILE, PATHWAY_SHARDS, cardFile, encodeGeneRow, geneShard, geneShardFile,
  indexKey, shardEnvelope, trackPathwaysFile,
} from '../data/queryWire';
import { geneRow } from '../data/crossDatasetRows';
import { loadConditionPathways, resetSearchSummaries } from '../search/searchSummaries';
import type { CrossDatasetGeneReport, Dataset } from '../types';

// The query-index handle's contract, at the seam callers use: one data origin
// whatever studies a caller has in hand, a failed manifest that stays
// retryable, a library card that reads only the catalog this build was made
// against, and the condition-pathways card's three ways of not answering.

// The configured data origin, distinct from any dataset's own field below.
vi.mock('../data/bundleBase', () => ({ BUNDLE_BASE: 'https://data.example', BUNDLE_BASE_IS_CORS_ENABLED: false }));

const queryGeneViaIndex = vi.hoisted(() => vi.fn());
vi.mock('../data/crossDataset', async (original) => ({
  ...await original<typeof import('../data/crossDataset')>(),
  queryGeneViaIndex,
}));

const BUILD = 'handlebuild1';
const MOUSE = getDataset('mouse_hypo_hfd_gse220533')!;
const contrast = getActiveContrast(MOUSE)!;
// The same study, carrying a different origin than the configured one.
const ELSEWHERE: Dataset = { ...MOUSE, bundleBaseUrl: 'https://wrong.example' };

function manifest(over: Partial<QueryManifest> = {}): QueryManifest {
  return {
    v: 2, buildId: BUILD, geneShards: GENE_SHARDS, pathwayShards: PATHWAY_SHARDS, dbNames: ['GO_BP'],
    tracks: [{ ds: MOUSE.id, trackId: MOUSE.defaultTrack, label: 'Whole', type: 'Tissue', lowPower: false }],
    datasets: [{
      ds: MOUSE.id, trackCount: 1, defaultTrack: MOUSE.defaultTrack, trackLabel: 'Whole', nGenes: null,
      nBaseline: null, nCase: null, nVaries: false, lowPowerTracks: 0,
      contrastId: contrast.id, armKeys: [contrast.baseline.key, contrast.caseGroup.key],
    }],
    trackPathways: { fdr: 0.05, tracks: [0] },
    ...over,
  };
}

/** Serve `files` (exact URL -> value); record every request; anything else fails to load. */
function serve(files: () => Record<string, unknown>) {
  const requested: string[] = [];
  _setBundleTransport(async (url): Promise<BundleOutcome> => {
    const path = url.split('?')[0];
    requested.push(path);
    const value = files()[path];
    return value === undefined ? { status: 'load-failed' } : { status: 'ok', value };
  });
  return requested;
}

const origin = 'https://data.example/query';

beforeEach(() => { _resetBundleCache(); resetSearchSummaries(); queryGeneViaIndex.mockReset(); });
afterEach(() => { _setBundleTransport(null); _resetBundleCache(); vi.restoreAllMocks(); });

describe('the query-index handle', () => {
  it('reads every file from the configured data origin, never a dataset\'s own field', async () => {
    const G = indexKey('Pomc');
    const row = encodeGeneRow({ trackIdx: 0, logFC: 1, pval: 0.01, fdr: 0.02, se: 0.1 });
    const requested = serve(() => ({
      [`${origin}/${MANIFEST_FILE}`]: manifest(),
      [`${origin}/${BUILD}/${geneShardFile(geneShard(G))}`]: shardEnvelope(BUILD, { [G]: [row] }),
    }));
    const index = (await openQueryIndex())!;
    expect(index.answers([ELSEWHERE]).ok).toBe(true);
    expect(await index.geneRows('Pomc')).toEqual([row]);
    expect(requested).toEqual([`${origin}/${MANIFEST_FILE}`, `${origin}/${BUILD}/${geneShardFile(geneShard(G))}`]);
  });

  it('keeps a failed manifest retryable: the next open reads it again', async () => {
    let up = false;
    const requested = serve(() => (up ? { [`${origin}/${MANIFEST_FILE}`]: manifest() } : {}));
    await expect(openQueryIndex()).resolves.toBeNull();
    up = true;
    const index = await openQueryIndex();
    expect(index?.manifest.buildId).toBe(BUILD);
    expect(requested.filter((r) => r.endsWith(MANIFEST_FILE))).toHaveLength(2);
  });
});

describe('a library card\'s volcano', () => {
  const catalog = globalThis as unknown as Record<string, unknown>;
  let builtAgainst: unknown;
  beforeEach(() => { builtAgainst = catalog.__QUERY_CATALOG_BUILD_ID__; });
  afterEach(() => { catalog.__QUERY_CATALOG_BUILD_ID__ = builtAgainst; });

  it('reads the catalog this build was made against, from the data origin', async () => {
    catalog.__QUERY_CATALOG_BUILD_ID__ = 'catalogbuild';
    const card = { pts: [[1, 2]], xlim: 1, ymax: 2, ycut: 1.3, track: MOUSE.defaultTrack };
    const url = `${origin}/catalogbuild/${cardFile(MOUSE.id)}`;
    const requested = serve(() => ({ [url]: shardEnvelope('catalogbuild', card) }));
    expect(await loadCardDetail(ELSEWHERE)).toEqual(card);
    expect(requested).toEqual([url]);
  });

  it('asks for nothing when the build was made without a catalog', async () => {
    catalog.__QUERY_CATALOG_BUILD_ID__ = '';
    const requested = serve(() => ({}));
    await expect(loadCardDetail(MOUSE)).resolves.toBeNull();
    expect(requested).toEqual([]);
  });
});

describe('the condition-pathways card\'s ways of not answering', () => {
  // The gene changes (FDR < 0.05) in the study's one track.
  beforeEach(() => {
    const report: CrossDatasetGeneReport = {
      gene: 'POMC', total: 1, loaded: 1,
      groups: [{
        dataset: MOUSE, contrast,
        tracks: [geneRow({ trackId: MOUSE.defaultTrack, label: 'Whole', type: 'Tissue', logFC: 1.5, fdr: 0.001, pval: 1e-5, se: 0.2, lowPower: false })],
      }],
    };
    queryGeneViaIndex.mockResolvedValue(report);
  });

  it('answers over a fresh index that carries the family (the control for the cases below)', async () => {
    serve(() => ({
      [`${origin}/${MANIFEST_FILE}`]: manifest(),
      [`${origin}/${BUILD}/${trackPathwaysFile(0)}`]: shardEnvelope(BUILD, {
        ds: MOUSE.id, trackId: MOUSE.defaultTrack, rows: [['HALLMARK_HYPOXIA', 2, 0.001, 200, 0, 3, 39]],
      }),
    }));
    const answer = await loadConditionPathways('Pomc');
    expect([answer?.read, answer?.corpusTracks, answer?.pathways.map((p) => p.id)]).toEqual([1, 1, ['HALLMARK_HYPOXIA']]);
  });

  it('rejects when the manifest cannot be read, so the card offers Try again', async () => {
    serve(() => ({}));
    await expect(loadConditionPathways('Pomc')).rejects.toThrow(/manifest could not be read/);
  });

  it('shows nothing when the index has no track-pathways family at this cutoff', async () => {
    serve(() => ({ [`${origin}/${MANIFEST_FILE}`]: manifest({ trackPathways: { fdr: 0.1, tracks: [0] } }) }));
    await expect(loadConditionPathways('Pomc')).resolves.toBeNull();
  });

  it('shows nothing when the index is stale for the followed studies', async () => {
    const stale = manifest();
    stale.datasets = stale.datasets!.map((s) => ({ ...s, contrastId: 'some_other_contrast' }));
    serve(() => ({ [`${origin}/${MANIFEST_FILE}`]: stale }));
    await expect(loadConditionPathways('Pomc')).resolves.toBeNull();
  });
});
