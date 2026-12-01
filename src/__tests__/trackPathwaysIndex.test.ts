// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetTrackCache } from '../data/loadTrack';
import { openQueryIndex, type QueryManifest, type TrackPathwayRow } from '../data/queryIndex';
import { MANIFEST_FILE, MANIFEST_GLOBAL, queryProductText, trackPathwaysFile, trackPathwaysGlobal } from '../data/queryWire';
import { BULK_DATASET_FIXTURE } from './fixtures';

// The track-pathways family: one file per pathway-capable track under the
// build prefix, read by the search portal's condition-pathways card. A file is
// addressed by the track's MANIFEST POSITION, so the loader must refuse one
// whose build stamp or track identity disagrees with the manifest it was
// opened against: either pairing would list another track's pathways.

const DS = BULK_DATASET_FIXTURE;
const BUILD_ID = 'tpbuild1';

const MANIFEST: QueryManifest = {
  v: 2,
  buildId: BUILD_ID,
  geneShards: 512,
  pathwayShards: 256,
  dbNames: ['GO_BP', 'HALLMARK'],
  tracks: [
    { ds: DS.id, trackId: 'whole', label: 'Whole hypothalamus', type: 'Tissue', lowPower: false },
    { ds: DS.id, trackId: 'arcuate', label: 'Arcuate', type: 'Tissue', lowPower: false },
  ],
  trackPathways: { fdr: 0.05, tracks: [0, 1] },
};

const ROWS: TrackPathwayRow[] = [
  ['HALLMARK_INFLAMMATORY_RESPONSE', 2.1, 0.0004, 180, 1, 2, 2],
  ['GOBP_FEEDING_BEHAVIOR', -1.7, 0.03, 64, 0, 1, 2],
];

/** The file exactly as scripts/build_query_index.mts writes it. */
function emitted(payload: unknown, global: string): string {
  return queryProductText('test', global, payload);
}

/** Serve `files` (URL substring -> emitted text); anything else 404s. */
function stubScripts(files: Record<string, string>) {
  const orig = document.createElement.bind(document);
  const requested: string[] = [];
  vi.spyOn(document, 'createElement').mockImplementation((tag: any) => {
    const el = orig(tag);
    if (tag === 'script') {
      setTimeout(() => {
        const src: string = el.src || '';
        requested.push(src);
        const hit = Object.keys(files).find((k) => src.includes(k));
        if (!hit) { el.onerror?.(new Event('error')); return; }
        const text = files[hit];
        const global = /var (\w+) = /.exec(text)![1];
        (window as any)[global] = JSON.parse(text.slice(text.indexOf('= ') + 2).replace(/;\s*$/, ''));
        el.onload?.(new Event('load'));
      }, 0);
    }
    return el;
  });
  return { requested };
}

/** Forget every loaded file: the bundle cache and the globals the stub assigned. */
function reset() {
  vi.restoreAllMocks();
  _resetTrackCache();
  delete (window as any)[MANIFEST_GLOBAL];
  for (const i of [0, 1]) delete (window as any)[trackPathwaysGlobal(i)];
}

beforeEach(reset);
afterEach(reset);

describe('track-pathways wire names', () => {
  it('pads the manifest position like every other shard name', () => {
    expect(trackPathwaysFile(7)).toBe('trackpaths/t007.js');
    expect(trackPathwaysGlobal(7)).toBe('HX_QUERY_TRACKPATHS_007');
    expect(trackPathwaysFile(1234)).toBe('trackpaths/t1234.js');
  });
});

/** The index opened over `manifest`, with `files` served beside it. */
async function openWith(files: Record<string, string>, manifest: QueryManifest = MANIFEST) {
  const stub = stubScripts({ [`/query/${MANIFEST_FILE}`]: emitted(manifest, MANIFEST_GLOBAL), ...files });
  const index = await openQueryIndex();
  if (!index) throw new Error('the test manifest did not open');
  return { index, ...stub };
}

describe('the track-pathways family', () => {
  it('is offered only when built at the client’s own cutoff', async () => {
    expect((await openWith({})).index.trackPathways?.size).toBe(2);
    reset();
    expect((await openWith({}, { ...MANIFEST, trackPathways: undefined })).index.trackPathways).toBeNull();
    reset();
    expect((await openWith({}, { ...MANIFEST, trackPathways: { fdr: 0.1, tracks: [0] } })).index.trackPathways).toBeNull();
  });

  it('says which manifest positions have a file', async () => {
    const { index } = await openWith({}, { ...MANIFEST, trackPathways: { fdr: 0.05, tracks: [1] } });
    expect([index.trackPathways?.has(0), index.trackPathways?.has(1)]).toEqual([false, true]);
  });

  it('round-trips an emitted file into its rows, requesting only that track', async () => {
    const { index, requested } = await openWith({
      [`/query/${BUILD_ID}/trackpaths/t001.js`]: emitted(
        { b: BUILD_ID, d: { ds: DS.id, trackId: 'arcuate', rows: ROWS } }, trackPathwaysGlobal(1),
      ),
    });
    await expect(index.trackPathways!.rows(1)).resolves.toEqual(ROWS);
    expect(requested.filter((r) => r.includes('trackpaths'))).toEqual([expect.stringContaining(`/query/${BUILD_ID}/trackpaths/t001.js`)]);
  });

  it('reads an empty list as a measured none, not as unavailable', async () => {
    const { index } = await openWith({
      'trackpaths/t000.js': emitted({ b: BUILD_ID, d: { ds: DS.id, trackId: 'whole', rows: [] } }, trackPathwaysGlobal(0)),
    });
    await expect(index.trackPathways!.rows(0)).resolves.toEqual([]);
  });

  it('refuses a file stamped by another build', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { index } = await openWith({
      'trackpaths/t000.js': emitted({ b: 'otherbuild', d: { ds: DS.id, trackId: 'whole', rows: ROWS } }, trackPathwaysGlobal(0)),
    });
    await expect(index.trackPathways!.rows(0)).resolves.toBeNull();
  });

  it('refuses a file that names a different track than the manifest position', async () => {
    const { index } = await openWith({
      'trackpaths/t000.js': emitted({ b: BUILD_ID, d: { ds: DS.id, trackId: 'arcuate', rows: ROWS } }, trackPathwaysGlobal(0)),
    });
    await expect(index.trackPathways!.rows(0)).resolves.toBeNull();
  });

  it('resolves null, never rejects, when the file is missing or the position is out of range', async () => {
    const { index } = await openWith({});
    await expect(index.trackPathways!.rows(0)).resolves.toBeNull();
    await expect(index.trackPathways!.rows(9)).resolves.toBeNull();
  });
});

describe('the index handle', () => {
  it('finds a dataset\'s tracks and one track\'s position from the manifest', async () => {
    const { index } = await openWith({});
    expect(index.tracksOf(DS.id).map((t) => [t.idx, t.entry.trackId])).toEqual([[0, 'whole'], [1, 'arcuate']]);
    expect(index.trackIndex(DS.id, 'arcuate')).toBe(1);
    expect(index.trackIndex(DS.id, 'nowhere')).toBeUndefined();
    expect(index.tracksOf('not-indexed')).toEqual([]);
  });

  it('reads every file from the one data origin, whichever studies a caller has in hand', async () => {
    const { index, requested } = await openWith({
      'trackpaths/t000.js': emitted({ b: BUILD_ID, d: { ds: DS.id, trackId: 'whole', rows: [] } }, trackPathwaysGlobal(0)),
    });
    await index.trackPathways!.rows(0);
    // BUNDLE_BASE is '' under test: every request is the same-origin /query/ tree.
    expect(requested.every((r) => new URL(r, location.href).pathname.startsWith('/query/'))).toBe(true);
  });

  it('opens as null when the manifest is missing or built with other shard counts', async () => {
    stubScripts({});
    await expect(openQueryIndex()).resolves.toBeNull();
    reset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubScripts({ [`/query/${MANIFEST_FILE}`]: emitted({ ...MANIFEST, geneShards: 7 }, MANIFEST_GLOBAL) });
    await expect(openQueryIndex()).resolves.toBeNull();
  });
});
