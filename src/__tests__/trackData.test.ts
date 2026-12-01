// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadTrackData, popDataFor } from '../data/trackData';
import { _resetTrackCache } from '../data/loadTrack';
import { getActiveContrast } from '../data/contrasts';
import {
  BULK_DATASET_FIXTURE,
  BULK_TRACK_FIXTURE,
  MULTICONTRAST_DATASET_FIXTURE,
  MULTICONTRAST_TRACK_FIXTURE,
} from './fixtures';
import type { Dataset, PathwayDatabase, RawTrack } from '../types';

// Stub document.createElement so injected <script> tags never hit the network.
// `onAppend` sees the element after loadTrack has set src + onload/onerror, and
// decides what the "response" is. Mirrors loadTrack.test.ts's helper, plus a
// record of every URL asked for — the pathway policy is a claim about which
// bundles are REQUESTED, so the request log is the assertion surface.
function stubScripts(onAppend: (el: any) => void) {
  const orig = document.createElement.bind(document);
  const requested: string[] = [];
  vi.spyOn(document, 'createElement').mockImplementation((tag: any) => {
    const el = orig(tag);
    if (tag === 'script') {
      setTimeout(() => {
        requested.push(String(el.src));
        onAppend(el);
      }, 0);
    }
    return el;
  });
  return { requested };
}

const PATHWAYS: PathwayDatabase = {
  GO_BP: [{ pathway: 'GOBP_LATE', pval: 0.01, padj: 0.02, NES: 1.9, size: 20, leadingEdge: ['LEP'] }],
  HALLMARK: [], KEGG: [], REACTOME: [],
};

// A bulk track with NO pathways block, so 'include' has something to hydrate.
function pathwaylessTrack(): RawTrack {
  const { pathways: _drop, ...rest } = BULK_TRACK_FIXTURE as RawTrack & { pathways?: PathwayDatabase };
  return { ...rest } as RawTrack;
}

const BULK_CONTRAST = getActiveContrast(BULK_DATASET_FIXTURE);

beforeEach(() => { _resetTrackCache(); });

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as any).HX_MOUSE_BULK_HFD_WHOLE;
  delete (window as any).HX_MOUSE_BULK_HFD_WHOLE_PATH;
  delete (window as any).HX_MOUSE_FASTING_TC_WHOLE;
  delete (window as any).HX_MOUSE_FASTING_TC_WHOLE_PATH;
});

describe('loadTrackData — pathway policy', () => {
  it("'omit' never requests the pathway sibling and reports nothing to re-read", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    const { requested } = stubScripts(() => {});

    const { raw, pathwaysReady } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'omit' });
    await expect(pathwaysReady).resolves.toBeNull();

    expect(requested.some((u) => u.includes('.pathways.js'))).toBe(false);
    expect(raw.pathways).toBeUndefined();
    // The popData is legitimately pathway-less — by policy, not by oversight.
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways).toEqual([]);
  });

  it("'include' hydrates the sibling onto the SAME raw and signals a re-read", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) {
        (window as any).HX_MOUSE_BULK_HFD_WHOLE_PATH = PATHWAYS;
        el.onload?.();
      }
    });

    const loaded = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    const { raw, pathwaysReady } = loaded;
    // Resolving before the sibling lands is the point: first paint isn't blocked.
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways).toEqual([]);

    const hydrated = await pathwaysReady;
    await expect(loaded.pathwaysUnreadable).resolves.toBe(false);
    // Same object — popCache's WeakMap key depends on that identity holding.
    expect(hydrated).toBe(raw);
    // And the stale pathway-less transform was dropped, so the re-read is fresh.
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways).toHaveLength(1);
  });

  it("'include' reports nothing to re-read when the bundle already carries pathways", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = BULK_TRACK_FIXTURE;   // has a pathways block
    const { requested } = stubScripts(() => {});

    const { raw, pathwaysReady } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();

    expect(requested.some((u) => u.includes('.pathways.js'))).toBe(false);
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways.length).toBeGreaterThan(0);
  });

  it("'include' degrades to nothing-to-re-read when the sibling is absent", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) el.onerror?.();
    });

    const { raw, pathwaysReady, pathwaysUnreadable } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    // Graceful: resolves null rather than rejecting, so an ignored pathwaysReady
    // can never surface as an unhandled rejection.
    await expect(pathwaysReady).resolves.toBeNull();
    // But no table was read, which a view must not report as "no results";
    // a failed script load stays retryable.
    await expect(pathwaysUnreadable).resolves.toBe('retryable');
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways).toEqual([]);
  });

  it("'include' reports a sibling that loaded without its global as unread for good", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    // The script loads but never sets HX_MOUSE_BULK_HFD_WHOLE_PATH: a miss the
    // bundle seam caches, so asking again cannot read it.
    stubScripts((el) => { if (String(el.src).includes('.pathways.js')) el.onload?.(); });

    const { pathwaysReady, pathwaysUnreadable } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();
    await expect(pathwaysUnreadable).resolves.toBe('final');
  });

  it("'include' reports a sibling it cannot interpret as unread for good, not retryable", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    // Loads, and sets its global, but to something that is no pathway block:
    // the bundle seam caches it as read, so asking again returns the same.
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) {
        (window as any).HX_MOUSE_BULK_HFD_WHOLE_PATH = 'not a pathway block';
        el.onload?.();
      }
    });

    const { pathwaysReady, pathwaysUnreadable } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();
    await expect(pathwaysUnreadable).resolves.toBe('final');
  });

  it.each<[string, unknown]>([
    ['a database that is not a list', { GO_BP: {} }],
    ['a per-contrast block that is not a block', { default: undefined, byContrast: { fast24_vs_fed: 'x' } }],
    ['a global set to null', null],
    ['a row the views cannot draw (no name, no NES)', { GO_BP: [{}] }],
    ['a wrapper missing its byContrast, read as a block naming no database', { default: { GO_BP: [] } }],
    // Issue #133: every PathwayRecord field is required, and a present database is a list.
    ['a row without a leading edge', { GO_BP: [{ pathway: 'GOBP_X', pval: 0.01, padj: 0.02, NES: 1.5, size: 10 }] }],
    ['a row with a null padj, which the FDR filter would read as 0', { GO_BP: [{ pathway: 'GOBP_X', pval: 0.01, padj: null, NES: 1.5, size: 10, leadingEdge: ['LEP'] }] }],
    ['a row with no size', { GO_BP: [{ pathway: 'GOBP_X', pval: 0.01, padj: 0.02, NES: 1.5, leadingEdge: ['LEP'] }] }],
    ['a database that is null, not a list', { GO_BP: null, HALLMARK: [], KEGG: [], REACTOME: [] }],
    // A key no database names: its rows would be walked by the query and the
    // index builder but never checked, and never shown by the track.
    ['a block carrying an unknown database key', { GO_BP: [], EXTRA: [{ pathway: 'X' }] }],
  ])("'include' never attaches %s, and reports it unread for good", async (_name, value) => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) {
        (window as any).HX_MOUSE_BULK_HFD_WHOLE_PATH = value;
        el.onload?.();
      }
    });

    const { raw, pathwaysReady, pathwaysUnreadable } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();
    // Cached by the bundle seam, so a retry would read the same value.
    await expect(pathwaysUnreadable).resolves.toBe('final');
    // Not attached, so building the popData does not fail on it.
    expect(raw.pathways).toBeUndefined();
    expect(raw.pathwaysByContrast).toBeUndefined();
    expect(popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!.allPathways).toEqual([]);
  });

  // The strict row check must not cost a legitimate table: a database may be
  // absent, and [] is a database read with no rows.
  it("'include' attaches a block with absent databases and empty lists, as a read table", async () => {
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    const block = { GO_BP: [{ pathway: 'GOBP_KEPT', pval: 0.01, padj: 0.02, NES: 1.5, size: 10, leadingEdge: ['LEP'] }], HALLMARK: [] };
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) {
        (window as any).HX_MOUSE_BULK_HFD_WHOLE_PATH = block;
        el.onload?.();
      }
    });

    const { raw, pathwaysReady, pathwaysUnreadable } = await loadTrackData(BULK_DATASET_FIXTURE, 'whole', { pathways: 'include' });
    expect(await pathwaysReady).toBe(raw);
    await expect(pathwaysUnreadable).resolves.toBe(false);
    const pd = popDataFor(raw, BULK_DATASET_FIXTURE, BULK_CONTRAST)!;
    expect([pd.hasPathwayTable, pd.allPathways.map((p) => p.pathway)]).toEqual([true, ['GOBP_KEPT']]);
  });

  it("'include' on a dataset without pathway support requests nothing", async () => {
    const noPathways: Dataset = { ...BULK_DATASET_FIXTURE, supportsPathways: false };
    (window as any).HX_MOUSE_BULK_HFD_WHOLE = pathwaylessTrack();
    const { requested } = stubScripts(() => {});

    const { pathwaysReady, pathwaysUnreadable } = await loadTrackData(noPathways, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();
    // Nothing was wanted, so nothing went unread.
    await expect(pathwaysUnreadable).resolves.toBe(false);
    expect(requested.some((u) => u.includes('.pathways.js'))).toBe(false);
  });
});

describe('popDataFor — the contrast the caller passes is the contrast that is used', () => {
  // Regression for the Compare tab: it built popData with neither dataset nor
  // contrast, and buildPopData's old fallback quietly resolved both to the
  // macaque defaults. On a multi-contrast dataset that renders the DEFAULT
  // contrast's DE table while the shell shows another one — a wrong answer that
  // looks like a real one. Both arguments are required now; this pins the
  // behaviour that made the omission matter.
  it('selects the non-default contrast table when asked for it', async () => {
    (window as any).HX_MOUSE_FASTING_TC_WHOLE = MULTICONTRAST_TRACK_FIXTURE;
    stubScripts(() => {});
    const ds = MULTICONTRAST_DATASET_FIXTURE;

    const { raw } = await loadTrackData(ds, 'whole', { pathways: 'omit' });

    const dflt = popDataFor(raw, ds, getActiveContrast(ds))!;
    const refed = popDataFor(raw, ds, getActiveContrast(ds, 'refed_vs_fed'))!;

    expect(dflt.contrast!.id).toBe('fast24_vs_fed');
    expect(dflt.deByGene.IGFBP2!.logFC).toBe(-1.4);
    expect(refed.contrast!.id).toBe('refed_vs_fed');
    expect(refed.deByGene.IGFBP2!.logFC).toBe(0.3);
    expect(refed.groups.map((g) => g.key)).toEqual(['fed', 'refed']);
  });

  it('keys the transform cache by dataset too, so a shared contrast id cannot cross-serve', () => {
    // Two datasets that declare the SAME contrast id but a different expression
    // unit. Keyed on contrast id alone, the second read would serve the first's
    // transform and mislabel the axis.
    const asCpm: Dataset = { ...BULK_DATASET_FIXTURE, id: 'ds_cpm', expressionUnit: 'CPM' };
    const asLog2: Dataset = { ...BULK_DATASET_FIXTURE, id: 'ds_log2', expressionUnit: 'log2-normalized' };
    const raw = BULK_TRACK_FIXTURE;
    const contrast = getActiveContrast(asCpm);

    expect(popDataFor(raw, asCpm, contrast)!.expressionUnit).toBe('CPM');
    expect(popDataFor(raw, asLog2, contrast)!.expressionUnit).toBe('log2-normalized');
  });
});

// ── Multi-contrast pathway siblings ─────────────────────────────────────────
// A sibling bundle is either a plain PathwayDatabase (every legacy bundle) or
// the wrapper `{ default, byContrast }`. rawTrack.test.ts pins the unwrap
// ACCESSORS; these pin the hydration path that uses them, which is where the
// feature actually lives: the wrapper must land on BOTH raw.pathways (so the
// default contrast keeps working) and raw.pathwaysByContrast (so a non-default
// contrast reads its own enrichment). Dropping either half is silent — the
// explorer just serves the default contrast's pathways under every arm label,
// which is the exact failure buildPopData's fallback warning exists to catch.
describe('loadTrackData — pathway sibling shapes', () => {
  const MC = MULTICONTRAST_DATASET_FIXTURE;
  const DEFAULT_PW: PathwayDatabase = {
    GO_BP: [{ pathway: 'GOBP_DEFAULT_BLOCK', pval: 0.01, padj: 0.02, NES: 2.0, size: 20, leadingEdge: ['FOS'] }],
    HALLMARK: [], KEGG: [], REACTOME: [],
  };
  const REFED_ONLY_PW: PathwayDatabase = {
    GO_BP: [{ pathway: 'GOBP_REFED_ONLY', pval: 0.03, padj: 0.06, NES: 1.4, size: 15, leadingEdge: ['IGFBP2'] }],
    HALLMARK: [], KEGG: [], REACTOME: [],
  };

  /** The multi-contrast track with BOTH pathway fields stripped, so 'include' has work to do. */
  function pathwaylessMulticontrast(): RawTrack {
    const { pathways: _p, pathwaysByContrast: _pbc, ...rest } = MULTICONTRAST_TRACK_FIXTURE as RawTrack;
    return { ...rest } as RawTrack;
  }

  function serveSibling(value: unknown) {
    stubScripts((el) => {
      if (String(el.src).includes('.pathways.js')) {
        (window as any).HX_MOUSE_FASTING_TC_WHOLE_PATH = value;
        el.onload?.();
      }
    });
  }

  // The contract stores each contrast's table separately, so one malformed
  // block costs only its own contrast, never the default's readable table.
  it('keeps every valid block when another is malformed', async () => {
    (window as any).HX_MOUSE_FASTING_TC_WHOLE = pathwaylessMulticontrast();
    serveSibling({ default: DEFAULT_PW, byContrast: { refed_vs_fed: { GO_BP: [{}] } } });

    const { raw, pathwaysReady, pathwaysUnreadable } = await loadTrackData(MC, 'whole', { pathways: 'include' });
    expect(await pathwaysReady).toBe(raw);
    await expect(pathwaysUnreadable).resolves.toBe(false);
    expect(raw.pathways).toEqual(DEFAULT_PW);
    expect(raw.pathwaysByContrast?.refed_vs_fed).toBeUndefined();
    expect(popDataFor(raw, MC, getActiveContrast(MC))!.allPathways.map((p) => p.pathway)).toEqual(['GOBP_DEFAULT_BLOCK']);
    // The malformed contrast reads as having no table, not as an empty one.
    const refed = popDataFor(raw, MC, getActiveContrast(MC, 'refed_vs_fed'))!;
    expect([refed.allPathways.length, refed.hasPathwayTable]).toEqual([0, false]);
  });

  it('unwraps the WRAPPER sibling so each contrast reads its own enrichment', async () => {
    (window as any).HX_MOUSE_FASTING_TC_WHOLE = pathwaylessMulticontrast();
    serveSibling({ default: DEFAULT_PW, byContrast: { refed_vs_fed: REFED_ONLY_PW } });

    const { raw, pathwaysReady } = await loadTrackData(MC, 'whole', { pathways: 'include' });
    expect(await pathwaysReady).toBe(raw);

    // The default contrast falls through to the wrapper's `default` block...
    expect(popDataFor(raw, MC, getActiveContrast(MC))!.allPathways.map((p) => p.pathway))
      .toEqual(['GOBP_DEFAULT_BLOCK']);
    // ...and the non-default contrast reads ITS OWN block, not the default's.
    // Serving the default here is the silent-wrong case this test exists for.
    expect(popDataFor(raw, MC, getActiveContrast(MC, 'refed_vs_fed'))!.allPathways.map((p) => p.pathway))
      .toEqual(['GOBP_REFED_ONLY']);
  });

  it('keeps a LEGACY plain-block sibling as the default, with no per-contrast blocks', async () => {
    (window as any).HX_MOUSE_FASTING_TC_WHOLE = pathwaylessMulticontrast();
    serveSibling(DEFAULT_PW);

    const { raw, pathwaysReady } = await loadTrackData(MC, 'whole', { pathways: 'include' });
    expect(await pathwaysReady).toBe(raw);

    expect(raw.pathways).toEqual(DEFAULT_PW);
    expect(raw.pathwaysByContrast).toBeUndefined();
    // The legacy block belongs to the default comparison only.
    expect(popDataFor(raw, MC, getActiveContrast(MC))!.allPathways.map((p) => p.pathway))
      .toEqual(['GOBP_DEFAULT_BLOCK']);
    expect(popDataFor(raw, MC, getActiveContrast(MC, 'refed_vs_fed'))!.allPathways.map((p) => p.pathway))
      .toEqual([]);
  });

  it('reports nothing to re-read when the wrapper carries neither half', async () => {
    (window as any).HX_MOUSE_FASTING_TC_WHOLE = pathwaylessMulticontrast();
    serveSibling({ default: undefined, byContrast: undefined });

    const { raw, pathwaysReady } = await loadTrackData(MC, 'whole', { pathways: 'include' });
    await expect(pathwaysReady).resolves.toBeNull();
    expect(raw.pathways).toBeUndefined();
    expect(raw.pathwaysByContrast).toBeUndefined();
  });
});
